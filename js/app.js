import { PadLink } from './ble.js';
import { toHex } from './protocol.js';
import { createWidget } from './widgets.js';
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

const current = { panel: null, presetId: null, widgets: [] };
let wakeLock = null;
let toastTimer = null;

// ───────── パネル表示 ─────────
function showPanel(panel, presetId = null) {
  current.panel = panel;
  current.presetId = presetId;
  link.queue.clear();

  const root = $('panel');
  root.replaceChildren();
  root.style.setProperty('--cols', panel.cols ?? 12);
  root.style.setProperty('--rows', panel.rows ?? 6);
  current.widgets = (panel.widgets ?? []).map((cfg) => {
    const widget = createWidget(cfg, (ch, v) => link.set(ch, v));
    widget.el.style.gridColumn = `${cfg.x + 1} / span ${cfg.w}`;
    widget.el.style.gridRow = `${cfg.y + 1} / span ${cfg.h}`;
    root.append(widget.el);
    return widget;
  });

  $('panelName').textContent = panel.name || 'PawPad';
  document.title = `${panel.name || 'パネル'} — PawPad`;
  saveLast({ presetId, panel: presetId ? null : panel });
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
  demo: 'デモ',
};

function renderState({ state, name }) {
  const status = $('status');
  status.dataset.state = state;
  status.textContent = state === 'connected' && name ? name : STATUS_TEXT[state];
  $('btnConnect').textContent = state === 'idle' || state === 'demo' ? '接続' : '切断';
  $('btnConnect').classList.toggle('primary', state === 'idle' || state === 'demo');
  if (state === 'connected') requestWakeLock();
  else releaseWakeLock();
}

async function onConnectClick() {
  if (link.state !== 'idle' && link.state !== 'demo') {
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
    if (err?.name === 'NotFoundError') return; // 選択画面を閉じただけ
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

// ───────── 非対応ブラウザの案内 ─────────
function showNotice() {
  const ua = navigator.userAgent;
  const isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const body = $('noticeBody');
  const noticeLink = $('noticeLink');
  if (isApple) {
    body.textContent =
      'iPhone・iPad のブラウザはBluetooth接続に対応していません。同じ機体を操縦できる本家アプリ「UGOKU Pad」をお使いください。';
    noticeLink.textContent = 'UGOKU Pad を開く（App Store）';
    noticeLink.href = 'https://apps.apple.com/jp/app/ugoku-pad/id6739496098';
    noticeLink.hidden = false;
  } else if (!window.isSecureContext) {
    body.textContent = 'Bluetooth接続は https:// のページでだけ使えます。';
  } else {
    body.textContent = 'Android または パソコンの Chrome / Edge で開いてください。';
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
  const url = shareUrl(location.href, {
    presetId: current.presetId,
    panel: current.panel,
    name: $('inShareName').value.trim(),
  });
  $('outShareUrl').value = url;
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
  if (!PadLink.supported) showNotice();

  link.addEventListener('state', (e) => renderState(e.detail));
  link.addEventListener('error', (e) => toast(e.detail.message));
  link.addEventListener('packet', (e) => addLog(e.detail.dir, e.detail.bytes));
  link.addEventListener('value', (e) => {
    for (const w of current.widgets) w.onValue?.(e.detail.ch, e.detail.value);
  });

  $('btnConnect').addEventListener('click', onConnectClick);
  $('btnDemo').addEventListener('click', () => {
    link.startDemo();
    $('notice').hidden = true;
  });
  $('btnMenu').addEventListener('click', () => {
    renderPanelList();
    $('dlgMenu').showModal();
  });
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
  $('btnEdit').addEventListener('click', openEditor);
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
    if (document.visibilityState === 'hidden') neutralAll();
    else if (link.state === 'connected') requestWakeLock();
  });
  window.addEventListener('pagehide', neutralAll);
  window.addEventListener('hashchange', () => location.reload());

  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
