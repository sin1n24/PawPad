// 記録と再生、機体ごとの調整、入力の割り当てのテスト
import test from 'node:test';
import assert from 'node:assert/strict';
import { Recorder, formatTime } from '../js/recorder.js';
import { makeTransform } from '../js/robots.js';
import { planBindings, tiltToAxes } from '../js/inputs.js';
import { PRESETS, shareUrl, readHash, validatePanel } from '../js/panels.js';

// ───────── 記録と再生 ─────────
function fakeClock() {
  let t = 0;
  return { now: () => t, advance: (ms) => (t += ms) };
}

test('記録: 開始時点の値と、その後の操作を時刻つきで覚える', () => {
  const clock = fakeClock();
  const rec = new Recorder({ now: clock.now });
  rec.startRecording([[1, 128], [2, 128]]);
  clock.advance(500);
  rec.capture(2, 254);
  clock.advance(1000);
  rec.capture(2, 128);
  clock.advance(250);
  rec.stop();
  assert.deepEqual(rec.events, [[0, 1, 128], [0, 2, 128], [0.5, 2, 254], [1.5, 2, 128]]);
  assert.equal(rec.duration, 1.75);
  assert.equal(rec.state, 'idle');
});

test('記録していないときの操作は覚えない', () => {
  const rec = new Recorder({ now: fakeClock().now });
  rec.capture(1, 200);
  assert.equal(rec.hasData, false);
});

test('再生: 記録した時刻どおりに出力し、終わったら done を呼ぶ', () => {
  const clock = fakeClock();
  const rec = new Recorder({ now: clock.now });
  rec.load({ format: 'pawpad-recording', version: 1, duration: 2, events: [[0, 1, 128], [0.5, 2, 254], [1.5, 2, 128]] });
  const out = [];
  let done = 0;
  rec.play((ch, v) => out.push([ch, v]), () => done++);
  assert.deepEqual(out, [[1, 128]]);
  clock.advance(600);
  rec.advance();
  assert.deepEqual(out, [[1, 128], [2, 254]]);
  clock.advance(1000);
  rec.advance();
  assert.equal(out.length, 3);
  assert.equal(done, 0, '最後の操作のあとも、記録の長さぶんは待つ');
  clock.advance(500);
  rec.advance();
  assert.equal(done, 1);
  assert.equal(rec.state, 'idle');
});

test('くり返し再生: 終わりまで行くと頭に戻る', () => {
  const clock = fakeClock();
  const rec = new Recorder({ now: clock.now });
  rec.load({ format: 'pawpad-recording', duration: 1, events: [[0, 1, 10], [0.5, 1, 20]] });
  rec.loop = true;
  const out = [];
  rec.play((ch, v) => out.push(v));
  clock.advance(1100);
  rec.advance();
  rec.advance();
  assert.deepEqual(out, [10, 20, 10]);
  assert.equal(rec.state, 'playing');
  rec.stop();
});

test('保存と読込: 往復できる。壊れたファイルは拒否', () => {
  const clock = fakeClock();
  const rec = new Recorder({ now: clock.now });
  rec.startRecording([[3, 90]]);
  clock.advance(300);
  rec.capture(3, 120);
  rec.stop();
  const copy = new Recorder({ now: clock.now });
  copy.load(JSON.parse(JSON.stringify(rec.toJSON('テスト'))));
  assert.deepEqual(copy.events, rec.events);
  assert.equal(copy.duration, rec.duration);
  assert.throws(() => copy.load({ format: 'other', events: [] }));
  assert.throws(() => copy.load({ format: 'pawpad-recording', events: [[0, 300, 1]] }));
  assert.throws(() => copy.load({ format: 'pawpad-recording', events: [[0, 1, 255]] }));
  assert.throws(() => copy.load({ format: 'pawpad-recording', events: ['x'] }));
});

test('時間の表示', () => {
  assert.equal(formatTime(0), '0:00.0');
  assert.equal(formatTime(65.25), '1:05.3');
});

// ───────── 機体ごとの調整 ─────────
test('調整: 反転は範囲の中でひっくり返し、トリムは足す', () => {
  const panel = PRESETS.minikawa; // ch1, ch2, ch3 すべて 2〜254
  const t = makeTransform(panel, { 2: { invert: true, trim: 0 }, 1: { invert: false, trim: 3 }, 3: { invert: true, trim: -5 } });
  assert.equal(t(2, 254), 2);
  assert.equal(t(2, 128), 128);
  assert.equal(t(1, 128), 131);
  assert.equal(t(3, 2), 249);
  assert.equal(t(9, 77), 77, '設定のないチャンネルはそのまま');
});

test('調整: 結果は0〜254に収め、スイッチにはトリムをかけない', () => {
  const panel = { widgets: [{ type: 'slider', ch: 1, min: 0, max: 254, x: 0, y: 0, w: 1, h: 1 }, { type: 'toggle', ch: 2, x: 1, y: 0, w: 1, h: 1 }] };
  const t = makeTransform(panel, { 1: { trim: 40 }, 2: { invert: true, trim: 9 } });
  assert.equal(t(1, 250), 254);
  assert.equal(t(2, 1), 0);
  assert.equal(t(2, 0), 1);
});

// ───────── 入力の割り当て ─────────
const stub = (type, extra = {}) => ({ type, ...extra });

test('割り当て: スティック1本なら WASD と矢印の両方、戻りスライダーは右スティック', () => {
  const plan = planBindings([stub('joystick'), stub('slider', { spring: true, vertical: true })]);
  assert.equal(plan.sticks.length, 1);
  assert.equal(plan.sticks[0].pad, 'L');
  assert.equal(plan.sticks[0].hint, 'WASD / 矢印');
  assert.equal(plan.sliders[0].pad, 'R');
  assert.equal(plan.sliders[0].inc, 'KeyI');
});

test('割り当て: スティック2本なら左=WASD・右=矢印、戻りスライダーはトリガー', () => {
  const plan = planBindings([stub('joystick'), stub('slider', { spring: true }), stub('joystick')]);
  assert.deepEqual(plan.sticks.map((s) => [s.pad, s.hint]), [['L', 'WASD'], ['R', '矢印']]);
  assert.equal(plan.sliders[0].pad, 'T');
});

test('割り当て: ボタン・スイッチ・調整・残るスライダー', () => {
  const plan = planBindings([
    stub('button'),
    stub('button'),
    stub('toggle'),
    stub('adjuster'),
    stub('slider', { spring: false }),
    stub('monitor'),
    stub('label'),
  ]);
  assert.deepEqual(plan.buttons.map((b) => b.key), ['Space', 'KeyF']);
  assert.deepEqual(plan.buttons.map((b) => b.pad), [0, 1]);
  assert.equal(plan.toggles[0].key, 'Digit1');
  assert.equal(plan.adjusters[0].inc, 'KeyE');
  assert.equal(plan.nudges[0].pad, 'D');
  assert.equal(plan.sliders.length, 0);
});

test('傾き: 画面の向きごとに前後・左右を取り違えない', () => {
  // 縦持ち: 右に傾けると gamma が増える。奥へ倒すと beta が減る
  assert.deepEqual(tiltToAxes(-10, 20, 0), { steer: 20, throttle: 10 });
  // 横持ち(90°): 左右は beta、前後は gamma
  assert.deepEqual(tiltToAxes(15, 25, 90), { steer: 15, throttle: 25 });
  // 逆の横持ち(270°)は符号が反対
  assert.deepEqual(tiltToAxes(15, 25, 270), { steer: -15, throttle: -25 });
  assert.deepEqual(tiltToAxes(15, 25, -90), { steer: -15, throttle: -25 });
});

// ───────── QRシート用のURL ─────────
test('QRシート: プリセットは短いURL、機体名つきで読み戻せる', () => {
  const url = shareUrl('https://example.test/PawPad/', { presetId: 'minikawa', panel: PRESETS.minikawa, name: 'MiniKawa12' });
  assert.equal(url, 'https://example.test/PawPad/#preset=minikawa&n=MiniKawa12');
  const back = readHash(new URL(url).hash);
  assert.equal(back.presetId, 'minikawa');
  assert.equal(back.name, 'MiniKawa12');
  // シートへ渡すのは # 以降だけ
  assert.equal(shareUrl('', { presetId: 'tank', panel: PRESETS.tank, name: '' }), '#preset=tank');
});

// ───────── パネルの検証 ─────────
test('検証: プリセットは全部通る。スイッチの init は true / false で書ける', () => {
  for (const preset of Object.values(PRESETS)) assert.deepEqual(validatePanel(preset), []);
  const panel = { name: 'x', widgets: [{ type: 'toggle', x: 0, y: 0, w: 2, h: 2, ch: 1, init: true }] };
  assert.deepEqual(validatePanel(panel), []);
  panel.widgets.push({ type: 'slider', x: 2, y: 0, w: 2, h: 2, ch: 2, init: true });
  assert.equal(validatePanel(panel).length, 1, 'スライダーの init は数値');
});
