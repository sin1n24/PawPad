// シミュレーター（仮想ファームと物理）のテスト
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPacket } from '../js/protocol.js';
import { PRESETS } from '../js/panels.js';
import { VirtualFirmware, inferDriveMap, makeNormalizer, driveCommand } from '../js/sim/firmware.js';
import { World, DT, START_Y } from '../js/sim/world.js';

const run = (world, seconds, each) => {
  for (let i = 0; i < seconds / DT; i++) {
    each?.(i * DT);
    world.step(DT);
  }
};
const finite = (world) => world.bodies.every((b) => [b.x, b.y, b.a, b.vx, b.vy, b.w].every(Number.isFinite));

test('仮想ファーム: 正しいパケットだけ取り込み、値0xFFは無視', () => {
  const fw = new VirtualFirmware();
  assert.equal(fw.receive(buildPacket([[1, 200], [2, 30]])), true);
  assert.equal(fw.read(1), 200);
  assert.equal(fw.read(9, 128), 128);
  const bad = buildPacket([[1, 5]]);
  bad[1] = 6;
  assert.equal(fw.receive(bad), false);
  assert.equal(fw.read(1), 200);
  assert.equal(fw.receive(new Uint8Array(18)), false);
  // 空き枠(ch=0xFF, 値=0xFF)は取り込まない
  assert.equal(fw.cached.size, 2);
});

test('走行の割り当て: プリセットから推定できる', () => {
  assert.deepEqual(inferDriveMap(PRESETS.minikawa), { drive: 'mix', turn: 1, throttle: 2, arm: 3 });
  assert.deepEqual(inferDriveMap(PRESETS.tank), { drive: 'tank', left: 1, right: 2, arm: 3 });
  assert.equal(inferDriveMap(PRESETS.sample), null);
});

test('スティックの値 → 車輪の指令', () => {
  const fw = new VirtualFirmware();
  const map = inferDriveMap(PRESETS.minikawa);
  const norm = makeNormalizer(PRESETS.minikawa);
  fw.receive(buildPacket([[1, 128], [2, 254], [3, 128]])); // 前進いっぱい
  assert.deepEqual(driveCommand(fw, map, norm), { left: 1, right: 1, arm: 0 });
  fw.receive(buildPacket([[1, 254], [2, 128], [3, 254]])); // 右旋回＋アーム上げ
  assert.deepEqual(driveCommand(fw, map, norm), { left: 1, right: -1, arm: 1 });
  fw.receive(buildPacket([[1, 128], [2, 2]])); // 後退
  assert.deepEqual(driveCommand(fw, map, norm), { left: -1, right: -1, arm: 1 });
});

test('前進: まっすぐ最高速に近づく', () => {
  const w = new World('free');
  w.bodies = [w.player];
  w.setPlayerCommand({ left: 1, right: 1, arm: 0 });
  const y0 = w.player.y;
  run(w, 0.5);
  const speed = Math.hypot(w.player.vx, w.player.vy);
  assert.ok(speed > 0.5 && speed < 0.56, `speed=${speed}`);
  assert.ok(w.player.y < y0 - 0.18, '画面の奥（上）へ進む');
  assert.ok(Math.abs(w.player.x) < 0.005, 'まっすぐ');
});

test('その場旋回: 右に倒すと時計回り、位置は動かない', () => {
  const w = new World('free');
  w.bodies = [w.player];
  const a0 = w.player.a;
  w.setPlayerCommand({ left: 1, right: -1, arm: 0 });
  run(w, 0.5);
  assert.ok(w.player.a > a0 + 1, `a=${w.player.a - a0}`);
  assert.ok(Math.hypot(w.player.x, w.player.y - START_Y) < 0.01);
});

test('土俵から出ると落ちる', () => {
  const w = new World('free');
  w.bodies = [w.player];
  w.setPlayerCommand({ left: 1, right: 1, arm: 0 });
  let fell = false;
  run(w, 3, () => (fell ||= w.player.falling));
  assert.ok(fell);
});

test('箱を押して動かせる', () => {
  const w = new World('free');
  const box = w.bodies.find((b) => b.kind === 'box');
  box.x = 0;
  box.y = 0;
  box.a = 0;
  w.bodies = [w.player, box];
  w.setPlayerCommand({ left: 1, right: 1, arm: 0 });
  run(w, 0.8);
  assert.ok(box.y < -0.1, `box.y=${box.y}`);
  assert.ok(finite(w));
});

test('対戦: 動かない相手をCPUが押し出す', () => {
  for (const level of [0, 1, 2]) {
    const w = new World('battle', { level, seed: 7 });
    let result = null;
    run(w, 30, () => {
      if (!result) for (const e of w.takeEvents()) if (e.type === 'result') result = e.result;
    });
    assert.ok(result, `level ${level}: 30秒以内に決着`);
    assert.equal(result.winner, 'cpu');
    assert.ok(finite(w));
  }
});

test('対戦: でたらめに動かしても計算が壊れない', () => {
  const w = new World('battle', { level: 2, seed: 3 });
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  let cmd = { left: 0, right: 0, arm: 0 };
  run(w, 40, (t) => {
    if (Math.round(t / DT) % 30 === 0) cmd = { left: rnd(), right: rnd(), arm: rnd() > 0.5 ? 1 : 0 };
    w.setPlayerCommand(cmd);
    if (w.phase === 'result' && w.result.final) w.restart();
  });
  assert.ok(finite(w));
});

test('対戦: カウントダウン中は動けない', () => {
  const w = new World('battle');
  w.setPlayerCommand({ left: 1, right: 1, arm: 0 });
  run(w, 2);
  assert.ok(Math.hypot(w.player.x, w.player.y - START_Y) < 1e-6);
  assert.equal(w.phase, 'countdown');
  run(w, 1.2);
  assert.equal(w.phase, 'play');
});

test('アーム: すくい上げると相手の踏ん張りが落ちる', () => {
  const w = new World('battle', { level: 0 });
  w.phase = 'play';
  w.countdown = 0;
  w.cpu.x = 0;
  w.cpu.y = w.player.y - 0.17; // 目の前
  w.cpuState.timer = 999; // CPUは考えない
  w.setPlayerCommand({ left: 0, right: 0, arm: 1 });
  let maxLift = 0;
  run(w, 0.3, () => (maxLift = Math.max(maxLift, w.cpu.lift)));
  assert.ok(maxLift > 0.5, `lift=${maxLift}`);
});

test('スラローム: 全ゲートを順に通るとゴール', () => {
  const w = new World('slalom');
  run(w, 3.1);
  assert.equal(w.phase, 'play');
  // ゲートの中心を順番に結ぶ経路を、向きを合わせながら走る
  const points = w.gates.map((g) => [(g.x0 + g.x1) / 2 + 0.06, (g.y0 + g.y1) / 2]);
  let k = 0;
  let done = null;
  run(w, 40, () => {
    if (done) return;
    for (const e of w.takeEvents()) if (e.type === 'result') done = e.result;
    const [tx, ty] = points[Math.min(k, points.length - 1)];
    if (Math.hypot(tx - w.player.x, ty - w.player.y) < 0.05 && k < points.length - 1) k++;
    let err = Math.atan2(ty - w.player.y, tx - w.player.x) - w.player.a;
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const turn = Math.max(-1, Math.min(1, err * 3));
    const go = Math.abs(err) < 0.6 ? 0.8 : 0;
    w.setPlayerCommand({ left: Math.max(-1, Math.min(1, go + turn)), right: Math.max(-1, Math.min(1, go - turn)), arm: 0 });
  });
  assert.ok(done, `ゴールできた (gate ${w.gateIndex}/${w.gates.length})`);
  assert.ok(done.time > 3 && done.time < 40);
});
