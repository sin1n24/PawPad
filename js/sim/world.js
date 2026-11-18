// シミュレーターの世界: ロボットの走行モデル、ミニかわロボのリング、3つのモード、CPUの動き
import {
  makeBody,
  boxShape,
  ngonShape,
  worldVerts,
  localToWorld,
  pointInPoly,
  polyOverlap,
  segmentsCross,
  collide,
  resolve,
  applyForce,
  wrapAngle,
} from './physics.js';

export const DT = 1 / 120;
const G = 9.8;

// ロボット（ミニかわロボの規格: スタート時 100×150mm 以内、150g）
const ROBOT = {
  halfLength: 0.06,
  halfWidth: 0.045,
  track: 0.045, // 重心から車輪まで
  mass: 0.15,
  height: 0.04,
  maxSpeed: 0.32, // m/s（車輪の指令が 1 のとき）
  response: 7, // サーボが指令に追いつく速さ（1/秒）
  grip: 0.9, // 進む向きの摩擦
  sideGrip: 0.6, // 横向きの摩擦（横から押されると弱い）
  armMax: 1.15, // rad（約66°）
};

/**
 * アームの種類。四角柱を1本か2本、前のへりの軸で振り上げる。
 * bars: 横位置 y・幅 w・厚さ t（m）、length: 長さ
 * 幅が広いほど相手を大きくすくえる。長いほど遠くに届くが、振りが遅く力も弱い。
 */
export const ARMS = [
  { id: 'plate', name: '平たい板', length: 0.055, bars: [{ y: 0, w: 0.06, t: 0.007 }] },
  { id: 'pole', name: '長い棒', length: 0.095, bars: [{ y: 0, w: 0.012, t: 0.012 }] },
  {
    id: 'twin',
    name: '棒2本',
    length: 0.07,
    bars: [
      { y: -0.028, w: 0.011, t: 0.011 },
      { y: 0.028, w: 0.011, t: 0.011 },
    ],
  },
  {
    id: 'twinplate',
    name: '短い板2枚',
    length: 0.042,
    bars: [
      { y: -0.024, w: 0.03, t: 0.007 },
      { y: 0.024, w: 0.03, t: 0.007 },
    ],
  },
];

/** アームの性能（振りの速さと、すくう力） */
function armStats(arm) {
  const width = arm.bars.reduce((s, b) => s + b.w, 0);
  return {
    speed: 9 * Math.min(1.3, 0.06 / arm.length), // rad/s
    power: Math.min(1.4, 0.45 + width * 13) * Math.sqrt(0.06 / arm.length),
  };
}

// リング: A2（420×594mm）を縦長に置く。ミニかわロボの基準（A3）より広め（ルールでも大会ごとに大きさを変えてよい）。
// 土台の高さがあり、外に出ると落ちる
export const RING = { hw: 0.21, hh: 0.297, height: 0.05 };
export const START_Y = 0.17; // 開始位置（中心からの距離）
const FIELD = { halfW: 0.62, halfH: 0.38 }; // スラロームの床

// リングの凹凸（参考: ミニかわロボのリング例。四隅の台形の山、まるい丘、ふちの棒）
const MOUNDS = [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: sx * 0.152, y: sy * 0.236, base: 0.052, top: 0.024, h: 0.018 })));
const DOMES = [
  { x: 0, y: 0, r: 0.085, h: 0.009 },
  { x: -0.12, y: 0.095, r: 0.052, h: 0.007 },
  { x: 0.12, y: -0.095, r: 0.052, h: 0.007 },
];
// ふちの棒: 左右で互い違い。棒のあるところは押されても落ちにくく、すき間は落ちやすい
const RAILS = [
  { x: -(RING.hw - 0.004), y0: -0.25, y1: -0.04 },
  { x: RING.hw - 0.004, y0: 0.04, y1: 0.25 },
];
const RAIL_H = 0.009;

export const LEVELS = [
  { name: 'やさしい', speed: 0.5, think: 0.3, armCooldown: 2.6, flank: false },
  { name: 'ふつう', speed: 0.75, think: 0.15, armCooldown: 1.5, flank: true },
  { name: 'つよい', speed: 1, think: 0.06, armCooldown: 0.8, flank: true },
];

export function makeRobot({ x, y, a, team, arm = ARMS[0] }) {
  return makeBody({
    x,
    y,
    a,
    shape: boxShape(ROBOT.halfLength, ROBOT.halfWidth),
    mass: ROBOT.mass,
    height: ROBOT.height,
    kind: 'robot',
    team,
    cmd: { left: 0, right: 0, arm: 0 },
    wheel: [0, 0], // サーボが実際に回している速さ（指令に少し遅れる）
    arm: 0, // アームの角度(rad)
    armW: 0, // アームの角速度
    armType: arm,
    armStats: armStats(arm),
    wheelSpin: [0, 0], // 見た目用
    spec: ROBOT,
  });
}

/**
 * 車輪2つの駆動力と横すべり摩擦、坂で下へ引かれる力をかける。
 * onGround(x, y) が false の車輪は空転する。slope(x, y) は地面の傾き [dh/dx, dh/dy]
 */
export function driveRobot(robot, dt, onGround, slope = () => [0, 0]) {
  const { cmd, spec } = robot;
  const fx = Math.cos(robot.a);
  const fy = Math.sin(robot.a);
  const sx = -fy; // 右向き
  const sy = fx;
  const liftScale = 1 - 0.85 * robot.lift;
  const follow = Math.min(1, spec.response * dt);
  const wheels = [
    [-spec.track, cmd.left],
    [spec.track, cmd.right],
  ];
  wheels.forEach(([side, command], i) => {
    robot.wheel[i] += (command - robot.wheel[i]) * follow;
    const speed = robot.wheel[i];
    const rx = sx * side;
    const ry = sy * side;
    robot.wheelSpin[i] += speed * spec.maxSpeed * dt;
    if (robot.falling || !onGround(robot.x + rx, robot.y + ry)) return;
    const normal = (robot.mass * G) / 2 * liftScale;
    // 車輪の接地点の速度
    const px = robot.vx - robot.w * ry;
    const py = robot.vy + robot.w * rx;
    const vLong = px * fx + py * fy;
    const vSide = px * sx + py * sy;
    // 進む向き: 指令の速さに近づける（摩擦の上限つき）
    let fLong = ((robot.mass / 2) * (speed * spec.maxSpeed - vLong)) / 0.05;
    let fSide = ((robot.mass / 2) * -vSide) / 0.025;
    const maxLong = spec.grip * normal;
    const maxSide = spec.sideGrip * normal;
    fLong = Math.max(-maxLong, Math.min(maxLong, fLong));
    fSide = Math.max(-maxSide, Math.min(maxSide, fSide));
    // 坂: 重さの斜面方向の成分で下へ引かれる
    const [gx, gy] = slope(robot.x + rx, robot.y + ry);
    const k = -((robot.mass / 2) * G) / Math.sqrt(1 + gx * gx + gy * gy);
    applyForce(robot, fx * fLong + sx * fSide + k * gx, fy * fLong + sy * fSide + k * gy, rx, ry, dt);
  });

  // アームはサーボの速さで指令の角度へ
  const target = Math.max(0, Math.min(1, cmd.arm)) * spec.armMax;
  const max = robot.armStats.speed * dt;
  const step = Math.max(-max, Math.min(max, target - robot.arm));
  robot.armW = step / dt;
  robot.arm += step;
}

/** アームが届く範囲（棒ごとの、上から見た四角形） */
export function armZones(robot) {
  const { halfLength } = robot.spec;
  const { length, bars } = robot.armType;
  const reach = halfLength + length * Math.cos(robot.arm) + 0.006;
  return bars.map(({ y, w }) => {
    const half = Math.max(0.008, w / 2);
    return [
      localToWorld(robot, halfLength - 0.008, y - half),
      localToWorld(robot, reach, y - half),
      localToWorld(robot, reach, y + half),
      localToWorld(robot, halfLength - 0.008, y + half),
    ];
  });
}

/** 置いてある物（箱・コーン）の床との摩擦と、坂ですべる力 */
function groundFriction(body, dt, slope) {
  const [gx, gy] = slope(body.x, body.y);
  const k = G / Math.sqrt(1 + gx * gx + gy * gy);
  body.vx -= k * gx * dt;
  body.vy -= k * gy * dt;
  const speed = Math.hypot(body.vx, body.vy);
  if (speed > 0) {
    const drop = Math.min(speed, body.friction * G * dt);
    body.vx -= (body.vx / speed) * drop;
    body.vy -= (body.vy / speed) * drop;
  }
  const spinDrop = Math.min(Math.abs(body.w), (body.friction * G * dt) / Math.max(0.02, body.radius * 0.6));
  body.w -= Math.sign(body.w) * spinDrop;
}

// ───────── CPU ─────────
function cpuThink(world, me, foe, level, state, dt) {
  state.timer -= dt;
  state.armHold -= dt;
  state.armWait -= dt;
  if (state.timer > 0) return;
  state.timer = level.think;

  const dx = foe.x - me.x;
  const dy = foe.y - me.y;
  const dist = Math.hypot(dx, dy);
  const fx = Math.cos(me.a);
  const fy = Math.sin(me.a);
  let tx = foe.x;
  let ty = foe.y;

  // 回り込み: 相手の横を狙う
  if (level.flank && dist > 0.17) {
    const side = state.side;
    tx += -Math.sin(foe.a) * 0.07 * side;
    ty += Math.cos(foe.a) * 0.07 * side;
  }
  // リングぎわで外を向いていたら、まず中へ戻る
  const { hw, hh } = world.ring;
  const edge = Math.min(hw - Math.abs(me.x), hh - Math.abs(me.y));
  const outward = (me.x * fx + me.y * fy) / (Math.hypot(me.x, me.y) || 1);
  if (edge < 0.07 && outward > 0.25 && dist > 0.13) {
    tx = 0;
    ty = 0;
  }

  const err = wrapAngle(Math.atan2(ty - me.y, tx - me.x) - me.a);
  const turn = Math.max(-1, Math.min(1, err * 2.4));
  const throttle = Math.abs(err) < 0.9 ? 1 : Math.abs(err) < 1.9 ? 0.25 : -0.3;
  // 車輪には最大で半分（スティックと同じ混ぜ方）
  me.cmd.left = (Math.max(-1, Math.min(1, throttle + turn)) * level.speed) / 2;
  me.cmd.right = (Math.max(-1, Math.min(1, throttle - turn)) * level.speed) / 2;

  const errFoe = wrapAngle(Math.atan2(dy, dx) - me.a);
  const reach = me.spec.halfLength + foe.spec.halfLength + me.armType.length * 0.8 + 0.01;
  if (dist < reach && Math.abs(errFoe) < 0.5 && state.armWait <= 0) {
    state.armHold = 0.45;
    state.armWait = level.armCooldown;
  }
  me.cmd.arm = state.armHold > 0 ? 1 : 0;
}

// ───────── 地形 ─────────
function moundHeight(m, x, y) {
  const d = Math.max(Math.abs(x - m.x), Math.abs(y - m.y));
  if (d >= m.base) return 0;
  if (d <= m.top) return m.h;
  return (m.h * (m.base - d)) / (m.base - m.top);
}
function domeHeight(c, x, y) {
  const r = Math.hypot(x - c.x, y - c.y);
  if (r >= c.r) return 0;
  return (c.h * (1 + Math.cos((Math.PI * r) / c.r))) / 2;
}

// ───────── 世界 ─────────
export class World {
  /** mode: 'battle' | 'slalom' | 'free'  arm: プレイヤーのアーム（ARMS の番号） */
  constructor(mode = 'battle', { level = 1, seed = 1, arm = 0 } = {}) {
    this.mode = mode;
    this.level = level;
    this.seed = seed;
    this.armIndex = ARMS[arm] ? arm : 0;
    this.events = []; // 画面側が読む出来事（衝突・落下など）
    this.score = { player: 0, cpu: 0 };
    this.best = null;
    this.setup();
  }

  random() {
    // 再現できる乱数（テスト用）
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  setup() {
    this.time = 0;
    this.bodies = [];
    this.gates = [];
    this.gateIndex = 0;
    this.penalty = 0;
    this.hitCones = new Set();
    this.runTime = 0;
    this.running = false; // スラロームの計測中
    this.phase = 'countdown'; // countdown → play → result
    this.countdown = this.mode === 'free' ? 0 : 3;
    this.result = null;
    this.resultTimer = 0;
    this.cpuState = { timer: 0, armHold: 0, armWait: 1, side: this.random() < 0.5 ? -1 : 1 };
    if (this.mode === 'free') this.phase = 'play';
    const arm = ARMS[this.armIndex];

    if (this.mode === 'slalom') {
      this.ring = null;
      this.mounds = [];
      this.domes = [];
      this.bounds = { x0: -FIELD.halfW, x1: FIELD.halfW, y0: -FIELD.halfH, y1: FIELD.halfH };
      this.player = makeRobot({ x: -0.5, y: 0.22, a: 0, team: 'player', arm });
      this.cpu = null;
      this.bodies.push(this.player);
      const xs = [-0.3, -0.1, 0.1, 0.3];
      xs.forEach((x, i) => {
        const y = i % 2 === 0 ? -0.14 : 0.16;
        this.addGate(x, y - 0.11, x, y + 0.11);
      });
      this.addGate(0.5, -0.33, 0.5, -0.07, true);
      // 壁（動かない）
      const wall = (x, y, hl, hw) =>
        this.bodies.push(makeBody({ x, y, shape: boxShape(hl, hw), mass: Infinity, kind: 'wall', height: 0.02 }));
      wall(0, -FIELD.halfH - 0.01, FIELD.halfW + 0.02, 0.01);
      wall(0, FIELD.halfH + 0.01, FIELD.halfW + 0.02, 0.01);
      wall(-FIELD.halfW - 0.01, 0, 0.01, FIELD.halfH);
      wall(FIELD.halfW + 0.01, 0, 0.01, FIELD.halfH);
      return;
    }

    this.ring = RING;
    this.mounds = MOUNDS;
    this.domes = DOMES;
    this.bounds = { x0: -RING.hw, x1: RING.hw, y0: -RING.hh, y1: RING.hh };
    for (const r of RAILS) {
      this.bodies.push(
        makeBody({ x: r.x, y: (r.y0 + r.y1) / 2, shape: boxShape(0.004, (r.y1 - r.y0) / 2), mass: Infinity, kind: 'rail', height: RAIL_H }),
      );
    }
    this.player = makeRobot({ x: 0, y: START_Y, a: -Math.PI / 2, team: 'player', arm });
    this.bodies.push(this.player);
    if (this.mode === 'battle') {
      const cpuArm = ARMS[Math.floor(this.random() * ARMS.length)];
      this.cpu = makeRobot({ x: 0, y: -START_Y, a: Math.PI / 2, team: 'cpu', arm: cpuArm });
      this.bodies.push(this.cpu);
    } else {
      this.cpu = null;
      const box = (x, y) =>
        this.bodies.push(makeBody({ x, y, a: this.random() * 0.6, shape: boxShape(0.025, 0.025), mass: 0.04, height: 0.04, kind: 'box', friction: 0.45 }));
      box(-0.09, -0.05);
      box(0.1, -0.13);
      box(0.0, -0.2);
      this.addCone(-0.14, 0.0);
      this.addCone(0.14, 0.07);
    }
  }

  addCone(x, y) {
    const cone = makeBody({ x, y, shape: ngonShape(0.014, 8), mass: 0.015, height: 0.04, kind: 'cone', friction: 0.5 });
    this.bodies.push(cone);
    return cone;
  }

  addGate(x0, y0, x1, y1, finish = false) {
    const a = this.addCone(x0, y0);
    const b = this.addCone(x1, y1);
    this.gates.push({ x0, y0, x1, y1, finish, cones: [a, b], passed: false });
  }

  onGround(x, y) {
    if (!this.ring) return true;
    return Math.abs(x) <= this.ring.hw && Math.abs(y) <= this.ring.hh;
  }

  /** 地面の高さ（リングの凹凸） */
  heightAt(x, y) {
    let h = 0;
    for (const m of this.mounds) h = Math.max(h, moundHeight(m, x, y));
    for (const c of this.domes) h = Math.max(h, domeHeight(c, x, y));
    return h;
  }

  /** 地面の傾き [dh/dx, dh/dy] */
  slopeAt(x, y) {
    const e = 0.002;
    return [
      (this.heightAt(x + e, y) - this.heightAt(x - e, y)) / (2 * e),
      (this.heightAt(x, y + e) - this.heightAt(x, y - e)) / (2 * e),
    ];
  }

  /** プレイヤーの指令（仮想ファームの出力）を入れる */
  setPlayerCommand(cmd) {
    this.playerCmd = cmd;
  }

  restart({ keepScore = false } = {}) {
    if (!keepScore) this.score = { player: 0, cpu: 0 };
    this.setup();
  }

  step(dt = DT) {
    this.time += dt;
    const locked = this.phase === 'countdown';
    if (locked) {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'play';
        this.events.push({ type: 'go' });
      }
    }

    // 指令
    const idle = { left: 0, right: 0, arm: 0 };
    const pc = locked || this.phase === 'result' ? idle : (this.playerCmd ?? idle);
    this.player.cmd.left = pc.left;
    this.player.cmd.right = pc.right;
    this.player.cmd.arm = pc.arm;
    if (this.cpu) {
      if (this.phase === 'play') cpuThink(this, this.cpu, this.player, LEVELS[this.level], this.cpuState, dt);
      else Object.assign(this.cpu.cmd, idle);
    }

    const ground = (x, y) => this.onGround(x, y);
    const slope = (x, y) => this.slopeAt(x, y);
    const prev = { x: this.player.x, y: this.player.y };

    for (const b of this.bodies) {
      if (b.invMass === 0) continue;
      if (b.kind === 'robot') driveRobot(b, dt, ground, slope);
      else if (!b.falling) groundFriction(b, dt, slope);
      b.lift = Math.max(0, b.lift - 1.6 * dt);
    }

    // アームで相手をすくい上げる
    const robots = this.bodies.filter((b) => b.kind === 'robot' && !b.falling);
    for (const me of robots) {
      if (me.arm < 0.05 && me.armW <= 0) continue;
      const zones = armZones(me);
      const { power } = me.armStats;
      for (const other of this.bodies) {
        if (other === me || other.invMass === 0 || other.falling) continue;
        const verts = worldVerts(other);
        if (!zones.some((z) => polyOverlap(z, verts))) continue;
        const light = other.kind === 'robot' ? 1 : 2.5;
        if (me.armW > 1.5) {
          other.lift = Math.min(1, other.lift + me.armW * dt * 1.5 * light * power);
          const kick = 0.025 * me.armW * dt * light * power;
          other.vx += Math.cos(me.a) * kick;
          other.vy += Math.sin(me.a) * kick;
        }
        // 上げたまま当てていれば、持ち上げを保つ
        other.lift = Math.max(other.lift, Math.min(1, (me.arm / me.spec.armMax) * 0.75 * Math.min(1, power)));
      }
    }

    // 移動
    for (const b of this.bodies) {
      if (b.invMass === 0) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.w * dt;
      if (b.falling) {
        b.vz -= G * 0.6 * dt;
        b.z += b.vz * dt;
        if (b.z < -0.25 && !b.fallen) {
          b.fallen = true;
          this.events.push({ type: 'fallen', body: b });
        }
      } else if (!this.onGround(b.x, b.y)) {
        b.falling = true;
        this.events.push({ type: 'fall', body: b });
      } else {
        b.ground = this.heightAt(b.x, b.y);
      }
    }

    // 衝突
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const A = this.bodies[i];
          const B = this.bodies[j];
          if ((A.invMass === 0 && B.invMass === 0) || A.falling || B.falling) continue;
          // 高くすくい上げられた物は、ふちの棒を越えてしまう
          if ((A.kind === 'rail' && B.lift > 0.45) || (B.kind === 'rail' && A.lift > 0.45)) continue;
          const hit = collide(A, B);
          if (!hit) continue;
          const impulse = resolve(A, B, hit);
          if (pass === 0 && impulse > 0.01) {
            this.events.push({ type: 'bump', x: hit.px, y: hit.py, impulse, bodies: [A, B] });
          }
          if (this.mode === 'slalom' && this.running) {
            const cone = A.kind === 'cone' ? A : B.kind === 'cone' ? B : null;
            const other = cone === A ? B : A;
            if (cone && other === this.player && !this.hitCones.has(cone)) {
              this.hitCones.add(cone);
              this.penalty += 1;
              this.events.push({ type: 'penalty', body: cone });
            }
          }
        }
      }
    }

    // 落ちきった箱やコーンは片づける
    if (this.bodies.some((b) => b.fallen && b.kind !== 'robot')) {
      this.bodies = this.bodies.filter((b) => !(b.fallen && b.kind !== 'robot'));
    }

    this.rules(dt, prev);
  }

  rules(dt, prev) {
    if (this.mode === 'battle' && this.phase === 'play') {
      const pOut = this.player.falling;
      const cOut = this.cpu.falling;
      if (pOut || cOut) {
        if (pOut && cOut) this.result = { winner: 'draw', text: 'ひきわけ' };
        else if (cOut) {
          this.score.player++;
          this.result = { winner: 'player', text: '押し出し！ 1本' };
        } else {
          this.score.cpu++;
          this.result = { winner: 'cpu', text: '落ちてしまった…' };
        }
        const done = this.score.player >= 2 || this.score.cpu >= 2;
        this.result.final = done;
        if (done) this.result.text = this.score.player >= 2 ? 'あなたの勝ち！' : 'CPUの勝ち';
        this.phase = 'result';
        this.resultTimer = 2.2;
        this.events.push({ type: 'result', result: this.result });
      }
    } else if (this.mode === 'battle' && this.phase === 'result') {
      this.resultTimer -= dt;
      // 2本先取まで自動で次の取組へ
      if (this.resultTimer <= 0 && !this.result.final) this.restart({ keepScore: true });
    } else if (this.mode === 'free') {
      if (this.player.fallen) {
        this.player = makeRobot({ x: 0, y: START_Y, a: -Math.PI / 2, team: 'player', arm: ARMS[this.armIndex] });
        this.bodies = this.bodies.filter((b) => !(b.kind === 'robot' && b.fallen));
        this.bodies.push(this.player);
      }
    } else if (this.mode === 'slalom' && this.phase === 'play') {
      const moving = Math.hypot(this.player.vx, this.player.vy) > 0.02;
      if (!this.running && moving && this.gateIndex === 0) this.running = true;
      if (this.running) this.runTime += dt;
      const gate = this.gates[this.gateIndex];
      if (gate && segmentsCross(prev.x, prev.y, this.player.x, this.player.y, gate.x0, gate.y0, gate.x1, gate.y1)) {
        gate.passed = true;
        this.gateIndex++;
        this.events.push({ type: 'gate', gate });
        if (gate.finish) {
          this.running = false;
          const total = this.runTime + this.penalty;
          this.result = { winner: 'player', final: true, time: total, text: `ゴール！ ${total.toFixed(2)}秒` };
          this.phase = 'result';
          this.events.push({ type: 'result', result: this.result });
        }
      }
    }
  }

  /** スラロームの現在のタイム（ペナルティ込み） */
  get clock() {
    return this.runTime + this.penalty;
  }

  /** 画面に収める範囲 */
  get view() {
    if (this.mode === 'slalom') return { halfW: FIELD.halfW + 0.03, halfH: FIELD.halfH + 0.03 };
    return { halfW: RING.hw + 0.05, halfH: RING.hh + 0.06 };
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

export { pointInPoly };
