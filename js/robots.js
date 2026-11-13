// 機体ごとの調整（向きの反転とトリム）。機体名ごとにこの端末へ覚える。
import { clampValue } from './protocol.js';
import { channelRanges } from './widgets.js';

const KEY = 'pawpad.robots.v1';
export const TRIM_LIMIT = 40;
export const LOCAL_ROBOT = '（未接続・練習）';

function readAll() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

/** { [ch]: { invert, trim } } */
export function loadTuning(robotName) {
  const t = readAll()[robotName || LOCAL_ROBOT];
  return t && typeof t === 'object' ? t : {};
}

export function saveTuning(robotName, tuning) {
  const all = readAll();
  const clean = {};
  for (const [ch, t] of Object.entries(tuning)) {
    const trim = Math.max(-TRIM_LIMIT, Math.min(TRIM_LIMIT, Math.round(Number(t.trim) || 0)));
    if (t.invert || trim) clean[ch] = { invert: !!t.invert, trim };
  }
  if (Object.keys(clean).length) all[robotName || LOCAL_ROBOT] = clean;
  else delete all[robotName || LOCAL_ROBOT];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/**
 * 送信直前に値を直す関数を作る。
 *   反転: そのチャンネルの範囲の中で上下をひっくり返す（lo + hi − 値）
 *   トリム: 値に足す（スイッチ類には効かせない）
 */
export function makeTransform(panel, tuning) {
  const ranges = new Map(channelRanges(panel).map((r) => [r.ch, r]));
  return (ch, value) => {
    const t = tuning[ch];
    const r = ranges.get(ch);
    if (!t || !r) return value;
    let v = value;
    if (t.invert) v = r.lo + r.hi - v;
    if (t.trim && r.kind === 'axis') v += t.trim;
    return clampValue(v);
  };
}
