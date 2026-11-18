// UGOKU Pad にある部品（折れ線グラフ・コネクター・文字）と、軸ごとの範囲の検証
import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePanel } from '../js/panels.js';
import { outputChannels, channelRanges, TEXT_TYPES, WIDGET_TYPES } from '../js/widgets.js';
import { PARTS } from '../js/editor.js';

const panel = (...widgets) => ({ name: 't', cols: 12, rows: 6, widgets });

test('部品の種類: UGOKU Pad の部品がそろっている', () => {
  for (const t of ['joystick', 'slider', 'button', 'toggle', 'adjuster', 'monitor', 'chart', 'connector', 'title', 'heading', 'note']) {
    assert.ok(WIDGET_TYPES.includes(t), t);
    assert.ok(PARTS[t], `エディターで追加できる: ${t}`);
  }
});

test('文字の部品はチャンネルなしで置ける', () => {
  for (const type of TEXT_TYPES) {
    assert.deepEqual(validatePanel(panel({ type, x: 0, y: 0, w: 4, h: 1, text: 'こんにちは' })), [], type);
  }
});

test('コネクター: 受け取りと送り先が要り、同じではいけない。送り先は重複検出に入る', () => {
  const ok = { type: 'connector', x: 0, y: 0, w: 3, h: 2, src: 5, dst: 6 };
  assert.deepEqual(validatePanel(panel(ok)), []);
  assert.ok(validatePanel(panel({ ...ok, dst: 5 })).some((e) => e.includes('別に')));
  assert.ok(validatePanel(panel({ ...ok, dst: undefined })).length > 0);
  assert.deepEqual(outputChannels(panel(ok)), [6]);
  const dup = panel(ok, { type: 'slider', x: 4, y: 0, w: 2, h: 4, ch: 6 });
  assert.ok(validatePanel(dup).some((e) => e.includes('重複')));
});

test('折れ線グラフ: 点の数と間隔の範囲、min/max は送らないので自由', () => {
  const c = { type: 'chart', x: 0, y: 0, w: 4, h: 3, ch: 5, min: -50, max: 500, samples: 30, period: 100 };
  assert.deepEqual(validatePanel(panel(c)), []);
  assert.ok(validatePanel(panel({ ...c, samples: 1 })).length > 0);
  assert.ok(validatePanel(panel({ ...c, period: 5 })).length > 0);
  assert.ok(validatePanel(panel({ ...c, max: -50 })).some((e) => e.includes('別の値')));
});

test('スティック: 左右と前後で範囲を変えられる', () => {
  const j = { type: 'joystick', x: 0, y: 0, w: 4, h: 4, chX: 1, chY: 2, minX: 0, maxX: 180, minY: 2, maxY: 254 };
  assert.deepEqual(validatePanel(panel(j)), []);
  const r = channelRanges(panel(j));
  assert.deepEqual(r.map(({ ch, lo, hi }) => [ch, lo, hi]), [[1, 0, 180], [2, 2, 254]]);
  assert.ok(validatePanel(panel({ ...j, maxX: 300 })).length > 0);
});

test('エディターの部品の初期値はそのまま正しいパネルになる', () => {
  let next = 1;
  for (const [type, part] of Object.entries(PARTS)) {
    const [w, h] = part.size;
    const cfg = { type, x: 0, y: 0, w, h, ...part.make(() => next++) };
    assert.deepEqual(validatePanel(panel(cfg)), [], type);
  }
});
