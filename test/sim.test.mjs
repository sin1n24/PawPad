// シミュレーター（仮想ファームと物理）のテスト
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPacket } from '../js/protocol.js';
import { PRESETS } from '../js/panels.js';
import { VirtualFirmware, inferDriveMap, makeNormalizer, driveCommand } from '../js/sim/firmware.js';
import { World, DT, START_Y, ARMS } from '../js/sim/world.js';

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

test('スティックの値 → 車輪の指令（MiniLeopardと同じく (前後±左右)/2）', () => {
  const fw = new VirtualFirmware();
  const map = inferDriveMap(PRESETS.minikawa);
  const norm = makeNormalizer(PRESETS.minikawa);
  fw.receive(buildPacket([[1, 128], [2, 254], [3, 128]])); // 前進いっぱい
  assert.deepEqual(driveCommand(fw, map, norm), { left: 0.5, right: 0.5, arm: 0 });
  fw.receive(buildPacket([[1, 254], [2, 128], [3, 254]])); // 右旋回＋アーム上げ
  assert.deepEqual(driveCommand(fw, map, norm), { left: 0.5, right: -0.5, arm: 1 });
  fw.receive(buildPacket([[1, 254], [2, 254]])); // 斜め: 片方の車輪だけ全開
  assert.deepEqual(driveCommand(fw, map, norm), { left: 1, right: 0, arm: 1 });
});

// 凹凸のない平らなリングで調べる
const flat = (w) => {
  w.mounds = [];
  w.domes = [];
  w.bodies = [w.player];
  return w;
};

test('前進: まっすぐ最高速に近づく', () => {
  const w = flat(new World('free'));
  w.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  const y0 = w.player.y;
  run(w, 0.8);
  const speed = Math.hypot(w.player.vx, w.player.vy);
  assert.ok(speed > 0.14 && speed < 0.17, `speed=${speed}`);
  assert.ok(w.player.y < y0 - 0.08, '画面の奥（上）へ進む');
  assert.ok(Math.abs(w.player.x) < 0.003, 'まっすぐ');
});

test('その場旋回: 右に倒すと時計回り、速すぎない', () => {
  const w = flat(new World('free'));
  const a0 = w.player.a;
  w.setPlayerCommand({ left: 0.5, right: -0.5, arm: 0 });
  run(w, 1);
  const turned = w.player.a - a0;
  // 1秒で約半回転〜1回転弱（以前は1秒で約1回転半していた）
  assert.ok(turned > 2 && turned < 4.5, `turned=${turned}`);
  assert.ok(Math.hypot(w.player.x, w.player.y - START_Y) < 0.01);
});

test('リングから出ると落ちる', () => {
  const w = flat(new World('free'));
  w.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  let fell = false;
  run(w, 4, () => (fell ||= w.player.falling));
  assert.ok(fell);
});

test('リング: 四隅の山は登ると遅くなり、まるい丘より高い', () => {
  const w = new World('free');
  const m = w.mounds[0];
  assert.ok(w.heightAt(m.x, m.y) > w.heightAt(0, 0));
  assert.equal(w.heightAt(0, START_Y), 0, 'スタート位置は平ら');
  // 山に向かって登る
  w.bodies = [w.player];
  w.player.x = m.x;
  w.player.y = m.y + 0.075;
  w.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  let slowest = Infinity;
  run(w, 0.8, (t) => {
    if (t > 0.3) slowest = Math.min(slowest, Math.hypot(w.player.vx, w.player.vy));
  });
  assert.ok(slowest < 0.13, `slowest=${slowest}`);
  assert.ok(w.player.ground > 0, '山の上にいる');
});

test('リング: ふちの棒は押し出しを止め、すき間からは落ちる', () => {
  const rail = new World('free');
  rail.mounds = [];
  rail.domes = [];
  rail.bodies = rail.bodies.filter((b) => b.kind === 'rail' || b === rail.player);
  const r = rail.bodies.find((b) => b.kind === 'rail' && b.x > 0);
  rail.player.x = 0.06;
  rail.player.y = r.y;
  rail.player.a = 0; // 右（棒のほう）を向く
  rail.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  run(rail, 2.5);
  assert.equal(rail.player.falling, false, '棒で止まる');

  const gap = flat(new World('free'));
  gap.player.x = 0.06;
  gap.player.y = -r.y; // 右側の棒がない側
  gap.player.a = 0;
  gap.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  let fell = false;
  run(gap, 2.5, () => (fell ||= gap.player.falling));
  assert.ok(fell, 'すき間からは落ちる');
});

test('箱を押して動かせる', () => {
  const w = new World('free');
  w.mounds = [];
  w.domes = [];
  const box = w.bodies.find((b) => b.kind === 'box');
  box.x = 0;
  box.y = 0;
  box.a = 0;
  w.bodies = [w.player, box];
  w.setPlayerCommand({ left: 0.5, right: 0.5, arm: 0 });
  run(w, 1.2);
  assert.ok(box.y < -0.05, `box.y=${box.y}`);
  assert.ok(finite(w));
});

test('対戦: 動かない相手をCPUが押し出す', () => {
  for (const level of [0, 1, 2]) {
    for (const arm of ARMS.keys()) {
      const w = new World('battle', { level, seed: 7 + arm, arm });
      let result = null;
      run(w, 40, () => {
        if (!result) for (const e of w.takeEvents()) if (e.type === 'result') result = e.result;
      });
      assert.ok(result, `level ${level} arm ${arm}: 40秒以内に決着`);
      assert.equal(result.winner, 'cpu');
      assert.ok(finite(w));
    }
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

const scoop = (arm) => {
  const w = new World('battle', { level: 0, arm });
  w.phase = 'play';
  w.countdown = 0;
  w.cpu.x = 0;
  w.cpu.y = w.player.y - 0.13; // 目の前
  w.cpuState.timer = 999; // CPUは考えない
  w.setPlayerCommand({ left: 0, right: 0, arm: 1 });
  let maxLift = 0;
  run(w, 0.4, () => (maxLift = Math.max(maxLift, w.cpu.lift)));
  return maxLift;
};

test('アーム: すくい上げると相手の踏ん張りが落ちる（どの形でも）', () => {
  for (const arm of ARMS.keys()) {
    const lift = scoop(arm);
    assert.ok(lift > 0.3, `${ARMS[arm].name}: lift=${lift}`);
  }
});

test('アーム: 形ごとに性能が違う（平たい板は強く、長い棒は遠くまで届く）', () => {
  const plate = ARMS.findIndex((a) => a.id === 'plate');
  const pole = ARMS.findIndex((a) => a.id === 'pole');
  assert.ok(scoop(plate) > scoop(pole), '平たい板のほうが強くすくえる');
  assert.ok(ARMS[pole].length > ARMS[plate].length, '長い棒のほうが長い');
  assert.ok(ARMS.some((a) => a.bars.length === 2) && ARMS.some((a) => a.bars.length === 1), '1本と2本がある');
  // アームは四角柱（幅と厚さがある）
  for (const a of ARMS) for (const b of a.bars) assert.ok(b.w > 0 && b.t > 0);
});

test('スラローム: 全ゲートを順に通るとゴール', () => {
  const w = new World('slalom');
  run(w, 3.1);
  assert.equal(w.phase, 'play');
  // ゲートの中心を順番に結ぶ経路を、向きを合わせながら走る
  const points = w.gates.map((g) => [(g.x0 + g.x1) / 2 + 0.03, (g.y0 + g.y1) / 2]);
  let k = 0;
  let done = null;
  run(w, 40, () => {
    if (done) return;
    for (const e of w.takeEvents()) if (e.type === 'result') done = e.result;
    const [tx, ty] = points[Math.min(k, points.length - 1)];
    if (Math.hypot(tx - w.player.x, ty - w.player.y) < 0.03 && k < points.length - 1) k++;
    let err = Math.atan2(ty - w.player.y, tx - w.player.x) - w.player.a;
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const turn = Math.max(-1, Math.min(1, err * 3));
    const go = Math.abs(err) < 0.6 ? 0.8 : 0;
    w.setPlayerCommand({ left: Math.max(-1, Math.min(1, go + turn)) / 2, right: Math.max(-1, Math.min(1, go - turn)) / 2, arm: 0 });
  });
  assert.ok(done, `ゴールできた (gate ${w.gateIndex}/${w.gates.length})`);
  assert.ok(done.time > 3 && done.time < 40);
});