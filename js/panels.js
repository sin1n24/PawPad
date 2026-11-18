// パネル定義: プリセット、URL共有、ローカル保存
import { WIDGET_TYPES, TEXT_TYPES, outputChannels } from './widgets.js';

/**
 * パネルは 12列×6行（既定）のマス目にウィジェットを置く。
 *   x, y : 左上のマス（0始まり）  w, h : 幅と高さ（マス数）
 * prefix を指定すると、接続時の一覧をその名前で始まる機体だけに絞る。
 */
export const PRESETS = {
  minikawa: {
    name: 'ミニかわロボ',
    prefix: 'MiniKawa',
    cols: 12,
    rows: 6,
    widgets: [
      // ファーム側は 128 を中立として ch1・ch2 をミキシングするので 2〜254（中立128）にする
      { type: 'joystick', label: '走行', x: 0, y: 0, w: 8, h: 6, chX: 1, chY: 2, min: 2, max: 254 },
      { type: 'slider', label: 'アーム', x: 8, y: 0, w: 4, h: 6, ch: 3, min: 2, max: 254, spring: true },
    ],
  },
  tank: {
    name: '左右2本スティック',
    prefix: '',
    cols: 12,
    rows: 6,
    widgets: [
      { type: 'joystick', label: '左', x: 0, y: 0, w: 5, h: 6, chY: 1, min: 2, max: 254 },
      { type: 'slider', label: 'アーム', x: 5, y: 0, w: 2, h: 6, ch: 3, min: 2, max: 254, spring: true },
      { type: 'joystick', label: '右', x: 7, y: 0, w: 5, h: 6, chY: 2, min: 2, max: 254 },
    ],
  },
  sample: {
    name: 'ESP32 Arduino サンプル',
    prefix: '',
    cols: 12,
    rows: 6,
    widgets: [
      { type: 'toggle', label: 'LED (ch1)', x: 0, y: 0, w: 4, h: 2, ch: 1 },
      { type: 'monitor', label: 'アナログ入力 (ch5)', x: 0, y: 2, w: 4, h: 4, ch: 5, unit: '%', min: 0, max: 100 },
      { type: 'slider', label: 'サーボ (ch2)', x: 4, y: 0, w: 4, h: 6, ch: 2, min: 0, max: 180, init: 90 },
      { type: 'slider', label: 'サーボ (ch3)', x: 8, y: 0, w: 4, h: 6, ch: 3, min: 0, max: 180, init: 90 },
    ],
  },
};

export const DEFAULT_PRESET = 'minikawa';
const STORE_KEY = 'pawpad.panels.v1';
const LAST_KEY = 'pawpad.last.v1';

// ───────── 検証 ─────────
export function validatePanel(panel) {
  const errors = [];
  if (!panel || typeof panel !== 'object' || Array.isArray(panel)) return ['パネルはオブジェクトで書いてください'];
  if (!Array.isArray(panel.widgets) || panel.widgets.length === 0) errors.push('widgets が空です');
  const cols = panel.cols ?? 12;
  const rows = panel.rows ?? 6;
  (panel.widgets ?? []).forEach((w, i) => {
    const where = `${i + 1}番目(${w?.label ?? w?.type ?? '?'})`;
    if (!w || !WIDGET_TYPES.includes(w.type)) {
      errors.push(`${where}: type は ${WIDGET_TYPES.join(' / ')} のどれかです`);
      return;
    }
    for (const key of ['x', 'y', 'w', 'h']) {
      if (!Number.isInteger(w[key]) || w[key] < 0) errors.push(`${where}: ${key} は0以上の整数です`);
    }
    if (w.w < 1 || w.h < 1) errors.push(`${where}: w と h は1以上です`);
    if (w.x + w.w > cols || w.y + w.h > rows) errors.push(`${where}: マス目(${cols}×${rows})からはみ出しています`);
    const chs = [w.ch, w.chX, w.chY, w.src, w.dst].filter((c) => c !== undefined && c !== null);
    if (!TEXT_TYPES.includes(w.type) && chs.length === 0) errors.push(`${where}: チャンネルがありません`);
    for (const ch of chs) {
      if (!Number.isInteger(ch) || ch < 0 || ch > 254) errors.push(`${where}: チャンネルは0〜254です`);
    }
    if (w.type === 'connector') {
      if (!Number.isInteger(w.src) || !Number.isInteger(w.dst)) errors.push(`${where}: src（受け取る）と dst（送る）の両方のチャンネルが要ります`);
      else if (w.src === w.dst) errors.push(`${where}: 受け取るチャンネルと送るチャンネルは別にしてください`);
    }
    if (w.type === 'chart') {
      if (w.samples !== undefined && (!Number.isInteger(w.samples) || w.samples < 2 || w.samples > 500)) errors.push(`${where}: samples は2〜500です`);
      if (w.period !== undefined && (!Number.isInteger(w.period) || w.period < 20 || w.period > 10000)) errors.push(`${where}: period は20〜10000（ミリ秒）です`);
    }
    // 表示だけの部品（モニター・グラフ）の min/max は自由。送る値は 0〜254
    const display = w.type === 'monitor' || w.type === 'chart';
    for (const key of ['min', 'max', 'init', 'on', 'off', 'minX', 'maxX', 'minY', 'maxY']) {
      // スイッチの init は「はじめからオンか」の true / false
      if (w.type === 'toggle' && key === 'init' && typeof w.init === 'boolean') continue;
      if (display && (key === 'min' || key === 'max')) {
        if (w[key] !== undefined && (typeof w[key] !== 'number' || !Number.isFinite(w[key]))) errors.push(`${where}: ${key} は数です`);
        continue;
      }
      if (w[key] !== undefined && (typeof w[key] !== 'number' || w[key] < 0 || w[key] > 254)) {
        errors.push(`${where}: ${key} は0〜254です（255は「未受信」の予約値）`);
      }
    }
    if (display && typeof w.min === 'number' && w.min === w.max) errors.push(`${where}: min と max は別の値にしてください`);
  });
  const outs = outputChannels(panel);
  const dup = outs.filter((ch, i) => outs.indexOf(ch) !== i);
  if (dup.length) errors.push(`出力チャンネルが重複しています: ch${[...new Set(dup)].join(', ch')}`);
  return errors;
}

// ───────── URL共有（#p=… にパネルを丸ごと埋め込む） ─────────
function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodePanel(panel) {
  return toBase64Url(JSON.stringify(panel));
}

export function decodePanel(text) {
  return JSON.parse(fromBase64Url(text));
}

/** 共有URLを作る。プリセットそのままなら短い #preset= 形式にする */
export function shareUrl(baseUrl, { presetId, panel, name }) {
  const params = new URLSearchParams();
  if (presetId && PRESETS[presetId] && JSON.stringify(PRESETS[presetId]) === JSON.stringify(panel)) {
    params.set('preset', presetId);
  } else {
    params.set('p', encodePanel(panel));
  }
  if (name) params.set('n', name);
  return `${baseUrl.split('#')[0]}#${params.toString()}`;
}

/** URLの # 以降を読む。{ panel, presetId, name } / 指定なしは null */
export function readHash(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const name = params.get('n') ?? '';
  if (params.has('p')) {
    const panel = decodePanel(params.get('p'));
    const errors = validatePanel(panel);
    if (errors.length) throw new Error(errors[0]);
    return { panel, presetId: null, name };
  }
  if (params.has('preset') && PRESETS[params.get('preset')]) {
    const presetId = params.get('preset');
    return { panel: structuredClone(PRESETS[presetId]), presetId, name };
  }
  return name ? { panel: null, presetId: null, name } : null;
}

// ───────── ローカル保存（この端末のブラウザだけ） ─────────
function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedPanels() {
  const saved = readStore(STORE_KEY, {});
  return saved && typeof saved === 'object' ? saved : {};
}

export function savePanel(panel) {
  const saved = loadSavedPanels();
  saved[panel.name] = panel;
  return writeStore(STORE_KEY, saved);
}

export function removeSavedPanel(name) {
  const saved = loadSavedPanels();
  delete saved[name];
  return writeStore(STORE_KEY, saved);
}

export function loadLast() {
  return readStore(LAST_KEY, null);
}

export function saveLast(state) {
  return writeStore(LAST_KEY, state);
}
