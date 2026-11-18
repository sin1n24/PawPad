import { PadLink } from './ble.js';
import { toHex } from './protocol.js';
import { createWidget, channelRanges, buzz } from './widgets.js';
import { InputHub } from './inputs.js';
import { Recorder, formatTime } from './recorder.js';
import { loadTuning, saveTuning, makeTransform, TRIM_LIMIT, LOCAL_ROBOT } from './robots.js';
import { Simulator } from './sim/index.js';
import { PanelEditor } from './editor.js';
import {
  PRESETS,
  DEFAULT_PRESET,
  validatePanel,
  shareUrl,
  readHash,
  loadSavedPanels,
  savePanel,
  removeSavedPanel,
  loadLast,
  saveLast,
} from './panels.js';

const $ = (id) => document.getElementById(id);
const link = new PadLink();
const recorder = new Recorder();
const sim = new Simulator({
  canvas: $('simCanvas'),
  hud: $('simHud'),
  banner: $('simBanner'),
  notify: (bytes) => link.injectRx(bytes),
});

const current = { panel: null, presetId: null, widgets: [] };
const raw = new Map(); // ch -> 調整をかける前の値
let tuning = {};
let transform = (ch, v) => v;
let wakeLock = null;
let toastTimer = null;

const inputs = new InputHub({
  onActivity: stopReplay,
  onPad: (connected, id) => toast(connected ? `ゲームパッドをつなぎました：${id.split('(')[0].trim()}` : 'ゲームパッドが外れました'),
});
inputs.enabled = () => !document.querySelector('dialog[open]');

// ───────── 出力の通り道 ─────────
/** 部品 → 記録 → 機体ごとの調整 → 送信キュー */
function output(ch, value) {
  raw.set(ch, value);
  recorder.capture(ch, value);
  link.set(ch, transform(ch, value));
  // コネクターは、画面から送った値も受け取って別のチャンネルへ回す
  for (const w of current.widgets) w.onLocal?.(ch, value);
}

function robotName() {
  return link.state === 'connected' && link.name ? link.name : LOCAL_ROBOT;
}

/** 機体が変わった・調整を変えたときに、変換を作り直して全チャンネルへ反映する */
function refreshTuning() {
  tuning = loadTuning(robotName());
  transform = makeTransform(current.panel, tuning);
  for (const [ch, value] of raw) link.set(ch, transform(ch, value));
}

// ───────── パネル表示 ─────────
function showPanel(panel, presetId = null) {
  recorder.stop();
  current.panel = panel;
  current.presetId = presetId;
  link.queue.clear();
  raw.clear();
  tuning = loadTuning(robotName());
  transform = makeTransform(panel, tuning);

  const root = $('panel');
  for (const w of current.widgets) w.destroy?.();
  current.widgets = [];
  root.replaceChildren();
  root.style.setProperty('--cols', panel.cols ?? 12);
  root.style.setProperty('--rows', panel.rows ?? 6);
  current.widgets = (panel.widgets ?? []).map((cfg) => {
    const widget = createWidget(cfg, output, { onUserInput: stopReplay });
    widget.el.style.gridColumn = `${cfg.x + 1} / span ${cfg.w}`;
    widget.el.style.gridRow = `${cfg.y + 1} / span ${cfg.h}`;
    // 練習中に部品を左右の端へ寄せるための目印
    const middle = (cfg.x + cfg.w / 2) / (panel.cols ?? 12);
    widget.el.classList.add(middle > 0.58 ? 'at-right' : middle < 0.42 ? 'at-left' : 'at-center');
    root.append(widget.el);
    return widget;
  });
  inputs.bind(current.widgets);

  $('panelName').textContent = panel.name || 'PawPad';
  document.title = `${panel.name || 'パネル'} — PawPad`;
  saveLast({ presetId, panel: presetId ? null : panel });
  if (link.state === 'sim') openSimView();
}

function neutralAll() {
  for (const w of current.widgets) w.neutral();
  link.flush();
}

// ───────── 接続 ─────────
const STATUS_TEXT = {
  idle: '未接続',
  connecting: '接続中…',
  connected: '接続中',
  reconnecting: '再接続中…',
  sim: '練習中',
};

function renderState({ state, name }) {
  const status = $('status');
  status.dataset.state = state;
  status.textContent = state === 'connected' && name ? name : STATUS_TEXT[state];
  const open = state === 'idle' || state === 'sim';
  $('btnConnect').textContent = open ? '接続' : '切断';
  $('btnConnect').classList.toggle('primary', open);
  $('btnSim').setAttribute('aria-pressed', String(state === 'sim'));
  $('btnSim').hidden = !open;
  if (state !== 'sim' && sim.running) closeSimView();
  if (state === 'connected') {
    requestWakeLock();
    buzz([15, 40, 15]);
  } else releaseWakeLock();
  refreshTuning();
}

async function onConnectClick() {
  if (link.state !== 'idle' && link.state !== 'sim') {
    recorder.stop();
    neutralAll();
    // 中立値が送り出されるのを少し待ってから切る
    await new Promise((r) => setTimeout(r, 180));
    await link.disconnect();
    return;
  }
  if (!PadLink.supported) {
    showNotice();
    return;
  }
  try {
    await link.connect({ namePrefix: $('inPrefix').value.trim(), showAll: $('inShowAll').checked });
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      // 選択画面を閉じただけ。一覧に出なかったのかもしれないので、1回だけ書き込みページを案内する
      if (!flashHintShown) {
        flashHintShown = true;
        toastLink('ロボットが一覧に出ないときは、PawPad 用のファームを入れると使えます', 'ロボットに書き込む', 'flash.html');
      }
      return;
    }
    if (/Service|互換/.test(connectErrorMessage(err))) {
      toastLink(connectErrorMessage(err), 'PawPad 用のファームを書き込む', 'flash.html');
      return;
    }
    toast(connectErrorMessage(err));
  }
}

function connectErrorMessage(err) {
  if (err?.name === 'SecurityError') return 'Bluetoothの利用が許可されていません';
  if (err?.name === 'NotSupportedError' || /Service/.test(err?.message ?? '')) {
    return 'UGOKU Pad互換の機体ではないようです';
  }
  return `接続できませんでした: ${err?.message ?? err}`;
}

async function requestWakeLock() {
  try {
    if (!wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    /* 省電力モードなどでは取れない。操縦には支障なし */
  }
}

function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

// ───────── シミュレーター ─────────
async function toggleSim() {
  if (link.state === 'sim') {
    recorder.stop();
    await link.disconnect();
    return;
  }
  $('notice').hidden = true;
  await link.startSim((bytes) => sim.receive(bytes));
  openSimView();
}

function openSimView() {
  const kind = sim.start(current.panel);
  document.body.classList.toggle('sim-drive', kind === 'drive');
  document.body.classList.toggle('sim-bench', kind === 'bench');
  $('simHud').hidden = false;
}

function closeSimView() {
  sim.stop();
  document.body.classList.remove('sim-drive', 'sim-bench');
  $('simHud').hidden = true;
}

// ───────── 非対応ブラウザの案内 ─────────
function showNotice() {
  const ua = navigator.userAgent;
  const isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const body = $('noticeBody');
  const noticeLink = $('noticeLink');
  if (isApple) {
    body.textContent =
      'iPhone・iPad のブラウザはBluetooth接続に対応していません。ロボットを動かすには本家アプリ「UGOKU Pad」をお使いください。シミュレーターでの練習は、このままできます。';
    noticeLink.textContent = 'UGOKU Pad を開く（App Store）';
    noticeLink.href = 'https://apps.apple.com/jp/app/ugoku-pad/id6739496098';
    noticeLink.hidden = false;
  } else if (!window.isSecureContext) {
    body.textContent = 'Bluetooth接続は https:// のページでだけ使えます。';
  } else {
    body.textContent = 'ロボットにつなぐには、Android または パソコンの Chrome / Edge で開いてください。シミュレーターでの練習は、このままできます。';
  }
  $('notice').hidden = false;
}

// ───────── メニュー ─────────
function renderPanelList() {
  const list = $('panelList');
  list.replaceChildren();
  const add = (name, note, onPick, selected) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'panel-item';
    if (selected) btn.setAttribute('aria-current', 'true');
    const title = document.createElement('span');
    title.textContent = name;
    const sub = document.createElement('small');
    sub.textContent = note;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      onPick();
      $('dlgMenu').close();
    });
    li.append(btn);
    list.append(li);
  };
  for (const [id, preset] of Object.entries(PRESETS)) {
    add(preset.name, 'プリセット', () => pickPanel(structuredClone(preset), id), current.presetId === id);
  }
  for (const panel of Object.values(loadSavedPanels())) {
    add(
      panel.name,
      'この端末に保存',
      () => pickPanel(structuredClone(panel), null),
      !current.presetId && current.panel?.name === panel.name,
    );
  }
}

function pickPanel(panel, presetId) {
  neutralAll();
  showPanel(panel, presetId);
  $('inPrefix').value = panel.prefix ?? '';
  history.replaceState(null, '', location.pathname + location.search);
  link.queue.resendAll();
}

// ───────── 共有 ─────────
function renderShare() {
  const source = { presetId: current.presetId, panel: current.panel };
  const url = shareUrl(location.href, { ...source, name: $('inShareName').value.trim() });
  $('outShareUrl').value = url;
  $('lnkSheet').href = `sheet.html${shareUrl('', { ...source, name: '' })}`;
  const box = $('qr');
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    box.innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
  } catch {
    box.textContent = 'パネルが大きすぎてQRにできません。URLをコピーして配ってください。';
  }
}

// ───────── 編集 ─────────
function openEditor() {
  $('inPanelJson').value = JSON.stringify(current.panel, null, 2);
  $('editErrors').hidden = true;
  $('btnDeletePanel').hidden = !(current.panel.name in loadSavedPanels());
  $('dlgEdit').showModal();
}

function readEditor() {
  const errorBox = $('editErrors');
  let panel;
  try {
    panel = JSON.parse($('inPanelJson').value);
  } catch (err) {
    errorBox.textContent = `JSONの書き方に誤りがあります: ${err.message}`;
    errorBox.hidden = false;
    return null;
  }
  const errors = validatePanel(panel);
  if (errors.length) {
    errorBox.textContent = errors.join('\n');
    errorBox.hidden = false;
    return null;
  }
  errorBox.hidden = true;
  return panel;
}

// ───────── 画面の上での編集・パネルの管理 ─────────
const editor = new PanelEditor({
  root: $('panel'),
  bar: $('editBar'),
  toast,
  onDone: (panel, { originalName }) => {
    if (!panel) {
      showPanel(current.panel, current.presetId);
      link.queue.resendAll();
      return;
    }
    // プリセットと同じ名前で保存すると見分けがつかないので、名前を変える
    if (Object.values(PRESETS).some((p) => p.name === panel.name)) panel.name = uniqueName(`${panel.name}（自分用）`);
    if (originalName && originalName !== panel.name) removeSavedPanel(originalName);
    pickPanel(panel, null);
    toast(savePanel(panel) ? `「${panel.name}」を保存しました` : '保存できませんでした（ブラウザの保存領域が使えません）');
  },
  onJson: (draft) => {
    showPanel(current.panel, current.presetId);
    openEditor();
    $('inPanelJson').value = JSON.stringify(draft, null, 2);
  },
});

function savedName() {
  return !current.presetId && current.panel?.name && current.panel.name in loadSavedPanels() ? current.panel.name : null;
}

function startEditing(panel, originalName = null) {
  $('dlgMenu').close();
  recorder.stop();
  neutralAll();
  for (const w of current.widgets) w.destroy?.();
  current.widgets = [];
  inputs.bind([]);
  if (sim.running) closeSimView();
  editor.open(panel, { originalName });
}

/** 保存済みの名前と重ならない名前にする */
function uniqueName(base) {
  const taken = new Set([...Object.keys(loadSavedPanels()), ...Object.values(PRESETS).map((p) => p.name)]);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

function duplicatePanel() {
  const copy = structuredClone(current.panel);
  copy.name = uniqueName(`${current.panel.name || 'パネル'} のコピー`);
  pickPanel(copy, null);
  toast(savePanel(copy) ? `「${copy.name}」として保存しました` : '保存できませんでした');
  $('dlgMenu').close();
}

function exportPanel() {
  const panel = current.panel;
  const blob = new Blob([JSON.stringify(panel, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(panel.name || 'panel').replace(/[\\/:*?"<>|]/g, '_')}.pawpad.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** パネル1つ・パネルの配列・{ panels: [...] } のどれでも読める */
async function importPanels(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('JSONのファイルとして読めませんでした');
    return;
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.panels) ? data.panels : [data];
  const ok = [];
  const bad = [];
  for (const panel of list) {
    const errors = validatePanel(panel);
    if (errors.length) {
      bad.push(`${panel?.name ?? '?'}: ${errors[0]}`);
      continue;
    }
    panel.name = uniqueName((panel.name ?? '').trim() || '読み込んだパネル');
    savePanel(panel);
    ok.push(panel);
  }
  if (ok.length) pickPanel(ok[0], null);
  $('dlgMenu').close();
  if (bad.length) toast(`${ok.length}件読み込み、${bad.length}件は読めませんでした（${bad[0]}）`);
  else toast(ok.length === 1 ? `「${ok[0].name}」を読み込みました` : `${ok.length}件のパネルを読み込みました`);
}

let removeArmed = null;
function removePanel() {
  const name = savedName();
  if (!name) return;
  const button = $('btnRemove');
  if (!removeArmed) {
    button.textContent = 'もう一度押すと消します';
    removeArmed = setTimeout(() => {
      removeArmed = null;
      button.textContent = 'この端末から消す';
    }, 3000);
    return;
  }
  clearTimeout(removeArmed);
  removeArmed = null;
  button.textContent = 'この端末から消す';
  removeSavedPanel(name);
  pickPanel(structuredClone(PRESETS[DEFAULT_PRESET]), DEFAULT_PRESET);
  $('dlgMenu').close();
  toast(`「${name}」を消しました`);
}

// ───────── 記録と再生 ─────────
function stopReplay() {
  if (recorder.state !== 'playing') return;
  recorder.stop();
  neutralAll();
}

function replayApply(ch, value) {
  raw.set(ch, value);
  for (const w of current.widgets) w.reflect(ch, value);
  link.set(ch, transform(ch, value));
}

function renderRecorder() {
  const { state } = recorder;
  $('btnRec').textContent = state === 'recording' ? '■ 止める' : '● 記録';
  $('btnRec').classList.toggle('on', state === 'recording');
  $('btnRec').disabled = state === 'playing';
  $('btnPlay').textContent = state === 'playing' ? '■ 止める' : '▶ 再生';
  $('btnPlay').classList.toggle('on', state === 'playing');
  $('btnPlay').disabled = state === 'recording' || !recorder.hasData;
  $('btnRecSave').disabled = state !== 'idle' || !recorder.hasData;
  $('btnRecLoad').disabled = state !== 'idle';
  const total = formatTime(recorder.duration);
  $('recTime').textContent =
    state === 'recording'
      ? formatTime(recorder.position)
      : state === 'playing'
        ? `${formatTime(Math.min(recorder.position, recorder.duration))} / ${total}`
        : recorder.hasData
          ? total
          : '0:00.0';
}

function saveRecording() {
  const blob = new Blob([JSON.stringify(recorder.toJSON(current.panel.name))], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pawpad-${(current.panel.name || 'panel').replace(/[\\/:*?"<>|\s]+/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function loadRecording(file) {
  try {
    recorder.load(JSON.parse(await file.text()));
    toast(`記録を読み込みました（${formatTime(recorder.duration)}）`);
  } catch (err) {
    toast(err instanceof SyntaxError ? 'ファイルを読めませんでした' : err.message);
  }
}

// ───────── 機体ごとの調整 ─────────
function renderTune() {
  const name = robotName();
  $('tuneRobot').textContent = name;
  const rows = $('tuneRows');
  rows.replaceChildren();
  const commit = () => {
    saveTuning(name, tuning);
    refreshTuning();
  };
  for (const range of channelRanges(current.panel)) {
    const t = () => (tuning[range.ch] ??= { invert: false, trim: 0 });
    const row = document.createElement('div');
    row.className = 'tune-row';

    const title = document.createElement('div');
    title.className = 'tune-name';
    title.textContent = range.label;
    const ch = document.createElement('small');
    ch.textContent = `ch${range.ch}`;
    title.append(ch);

    const inv = document.createElement('label');
    inv.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !!tuning[range.ch]?.invert;
    box.addEventListener('change', () => {
      t().invert = box.checked;
      commit();
    });
    const invText = document.createElement('span');
    invText.textContent = '反転';
    inv.append(box, invText);
    row.append(title, inv);

    if (range.kind === 'axis') {
      const trim = document.createElement('div');
      trim.className = 'tune-trim';
      const value = document.createElement('output');
      const paint = () => {
        const v = tuning[range.ch]?.trim ?? 0;
        value.textContent = `トリム ${v > 0 ? '+' : ''}${v}`;
      };
      const step = (d, text, labelText) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'adj-btn small';
        b.textContent = text;
        b.setAttribute('aria-label', `${range.label}のトリムを${labelText}`);
        b.addEventListener('click', () => {
          t().trim = Math.max(-TRIM_LIMIT, Math.min(TRIM_LIMIT, (tuning[range.ch].trim ?? 0) + d));
          paint();
          commit();
        });
        return b;
      };
      trim.append(step(-1, '−', '減らす'), value, step(1, '＋', '増やす'));
      paint();
      row.append(trim);
    }
    rows.append(row);
  }
  if (!rows.children.length) rows.textContent = 'このパネルには調整できる部品がありません。';
}

// ───────── 見た目（シンプル／リッチ／シック） ─────────
// ボタンのid と、ブラウザの帯の色
const SKINS = {
  simple: { button: 'btnSkinSimple', theme: '#15171d' },
  rich: { button: 'btnSkinRich', theme: '#2c1a24' },
  chic: { button: 'btnSkinChic', theme: '#0f1411' },
};

function setSkin(skin, { remember = true } = {}) {
  if (!SKINS[skin]) skin = 'rich';
  if (skin === 'simple') delete document.documentElement.dataset.skin;
  else document.documentElement.dataset.skin = skin;
  for (const [name, { button }] of Object.entries(SKINS)) {
    $(button).setAttribute('aria-pressed', String(name === skin));
  }
  document.querySelector('meta[name="theme-color"]').content = SKINS[skin].theme;
  paintColorList();
  if (remember) storeSetting('pawpad.skin', skin);
}

function storeSetting(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* 覚えられなくても切り替えはできる */
  }
}

// ───────── 色（どの見た目でも選べる。シックでは金属の名前で出す） ─────────
const COLORS = ['std', 'pink', 'sky', 'mint', 'sun', 'grape'];
const COLOR_NAMES = {
  simple: { std: '標準', pink: 'ピンク', sky: '水色', mint: '若葉', sun: '山吹', grape: '藤' },
  chic: { std: '真鍮', pink: 'ローズ', sky: '銀', mint: '翡翠', sun: '金', grape: '紫水晶' },
};

function currentColor() {
  return document.documentElement.dataset.color ?? 'std';
}

function paintColorList() {
  const box = $('colorList');
  const names = COLOR_NAMES[document.documentElement.dataset.skin === 'chic' ? 'chic' : 'simple'];
  if (box.children.length !== COLORS.length) {
    box.replaceChildren(
      ...COLORS.map((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn swatch';
        b.dataset.c = c;
        b.addEventListener('click', () => setColor(c));
        return b;
      }),
    );
  }
  for (const b of box.children) {
    b.textContent = names[b.dataset.c];
    b.setAttribute('aria-pressed', String(b.dataset.c === currentColor()));
  }
}

function setColor(color, { remember = true } = {}) {
  if (!COLORS.includes(color)) color = 'std';
  if (color === 'std') delete document.documentElement.dataset.color;
  else document.documentElement.dataset.color = color;
  paintColorList();
  if (remember) storeSetting('pawpad.color', color === 'std' ? null : color);
}

// ───────── 通信ログ ─────────
const logLines = [];
function addLog(dir, bytes) {
  const time = new Date().toLocaleTimeString('ja-JP', { hour12: false });
  logLines.push(`${time} ${dir === 'tx' ? '送→' : '←受'} ${toHex(bytes)}`);
  if (logLines.length > 60) logLines.shift();
  if ($('dlgLog').open) $('log').textContent = logLines.join('\n');
}

function toast(message) {
  const box = $('toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 4500);
}

/** リンクつきのお知らせ（少し長めに出す） */
let flashHintShown = false;
function toastLink(message, label, href) {
  toast(message);
  const a = document.createElement('a');
  a.href = href;
  a.textContent = label;
  a.className = 'toast-link';
  const box = $('toast');
  box.append(' ', a);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 9000);
}

// ───────── 起動 ─────────
function start() {
  let initial = null;
  let nameFromUrl = '';
  try {
    const fromHash = readHash(location.hash);
    if (fromHash) {
      nameFromUrl = fromHash.name;
      if (fromHash.panel) initial = fromHash;
    }
  } catch (err) {
    toast(`URLのパネルを読めませんでした: ${err.message}`);
  }
  if (!initial) {
    const last = loadLast();
    if (last?.presetId && PRESETS[last.presetId]) {
      initial = { panel: structuredClone(PRESETS[last.presetId]), presetId: last.presetId };
    } else if (last?.panel && validatePanel(last.panel).length === 0) {
      initial = { panel: last.panel, presetId: null };
    }
  }
  if (!initial) initial = { panel: structuredClone(PRESETS[DEFAULT_PRESET]), presetId: DEFAULT_PRESET };

  showPanel(initial.panel, initial.presetId);
  $('inPrefix').value = nameFromUrl || initial.panel.prefix || '';
  renderState({ state: 'idle', name: '' });
  renderRecorder();
  setSkin(document.documentElement.dataset.skin ?? 'simple', { remember: false });
  if (!PadLink.supported) showNotice();
  // マウスのある端末（パソコン）では、最初からキーの割り当てを見せる
  inputs.setHints(window.matchMedia('(hover: hover) and (pointer: fine)').matches);

  link.addEventListener('state', (e) => renderState(e.detail));
  link.addEventListener('error', (e) => toast(e.detail.message));
  link.addEventListener('packet', (e) => addLog(e.detail.dir, e.detail.bytes));
  link.addEventListener('value', (e) => {
    for (const w of current.widgets) w.onValue?.(e.detail.ch, e.detail.value);
  });
  recorder.addEventListener('change', renderRecorder);

  $('btnConnect').addEventListener('click', onConnectClick);
  $('btnSim').addEventListener('click', toggleSim);
  $('btnNoticeSim').addEventListener('click', toggleSim);
  $('btnNoticeClose').addEventListener('click', () => ($('notice').hidden = true));
  $('btnMenu').addEventListener('click', () => {
    if (editor.active) return;
    renderPanelList();
    $('btnRemove').hidden = !savedName();
    $('dlgMenu').showModal();
  });

  // 共有
  $('btnShare').addEventListener('click', () => {
    $('inShareName').value = '';
    renderShare();
    $('dlgShare').showModal();
  });
  $('inShareName').addEventListener('input', renderShare);
  $('btnCopyUrl').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('outShareUrl').value);
      toast('URLをコピーしました');
    } catch {
      $('outShareUrl').select();
      toast('コピーできませんでした。URLを選択したので手動でコピーしてください');
    }
  });

  // 編集・パネルの管理
  $('btnEdit').addEventListener('click', () => startEditing(current.panel, savedName()));
  $('btnNew').addEventListener('click', () => startEditing({ name: uniqueName('新しいパネル'), cols: 12, rows: 6, widgets: [] }));
  $('btnDuplicate').addEventListener('click', duplicatePanel);
  $('btnExport').addEventListener('click', exportPanel);
  $('btnRemove').addEventListener('click', removePanel);
  $('btnImport').addEventListener('click', () => $('inPanelFile').click());
  $('inPanelFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) importPanels(file);
    e.target.value = '';
  });
  $('btnApplyPanel').addEventListener('click', () => {
    const panel = readEditor();
    if (!panel) return;
    pickPanel(panel, null);
    $('dlgEdit').close();
    $('dlgMenu').close();
  });
  $('btnSavePanel').addEventListener('click', () => {
    const panel = readEditor();
    if (!panel) return;
    if (!panel.name) {
      $('editErrors').textContent = '保存するには name を付けてください';
      $('editErrors').hidden = false;
      return;
    }
    pickPanel(panel, null);
    toast(savePanel(panel) ? `「${panel.name}」を保存しました` : '保存できませんでした（ブラウザの保存領域が使えません）');
    $('dlgEdit').close();
    $('dlgMenu').close();
  });
  $('btnDeletePanel').addEventListener('click', () => {
    removeSavedPanel(current.panel.name);
    toast('保存分を消しました');
    $('dlgEdit').close();
    $('dlgMenu').close();
  });

  // 記録と再生
  $('btnRecorder').addEventListener('click', () => {
    $('recBar').hidden = false;
    $('dlgMenu').close();
  });
  $('btnRecClose').addEventListener('click', () => {
    stopReplay();
    recorder.stop();
    $('recBar').hidden = true;
  });
  $('btnRec').addEventListener('click', () => {
    if (recorder.state === 'recording') recorder.stop();
    else recorder.startRecording([...raw]);
  });
  $('btnPlay').addEventListener('click', () => {
    if (recorder.state === 'playing') stopReplay();
    else recorder.play(replayApply, neutralAll);
  });
  $('btnLoop').addEventListener('click', () => {
    recorder.loop = !recorder.loop;
    $('btnLoop').setAttribute('aria-pressed', String(recorder.loop));
  });
  $('btnRecSave').addEventListener('click', saveRecording);
  $('btnRecLoad').addEventListener('click', () => $('inRecFile').click());
  $('inRecFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) loadRecording(file);
    e.target.value = '';
  });

  // 機体ごとの調整
  $('btnTune').addEventListener('click', () => {
    renderTune();
    $('dlgMenu').close();
    $('dlgTune').showModal();
  });
  $('btnTuneReset').addEventListener('click', () => {
    tuning = {};
    saveTuning(robotName(), tuning);
    refreshTuning();
    renderTune();
  });

  // 傾き
  $('btnTilt').addEventListener('click', async () => {
    const want = $('btnTilt').getAttribute('aria-pressed') !== 'true';
    try {
      const on = await inputs.setTilt(want);
      $('btnTilt').setAttribute('aria-pressed', String(on));
      $('dlgMenu').close();
      toast(on ? 'スティックに触れている間、端末の傾きで操縦できます' : '傾きでの操縦を切りました');
    } catch (err) {
      toast(err.message);
    }
  });

  for (const [name, { button }] of Object.entries(SKINS)) {
    $(button).addEventListener('click', () => setSkin(name));
  }

  $('btnFullscreen').addEventListener('click', async () => {
    $('dlgMenu').close();
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
        await screen.orientation?.lock?.('landscape').catch(() => {});
      }
    } catch {
      toast('このブラウザでは全画面にできません');
    }
  });
  $('btnLog').addEventListener('click', () => {
    $('log').textContent = logLines.join('\n') || 'まだ通信していません';
    $('dlgLog').showModal();
  });

  // 画面が裏に回る・閉じるときは必ず中立値を送る（機体側は無通信を検知できないため）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      recorder.stop();
      neutralAll();
    } else if (link.state === 'connected') requestWakeLock();
  });
  window.addEventListener('pagehide', neutralAll);
  window.addEventListener('hashchange', () => location.reload());

  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();

// 動作確認用の窓口（開発者ツールや自動テストから中を見るため）
window.pawpad = { link, sim, recorder, inputs };
