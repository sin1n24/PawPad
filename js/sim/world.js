// シミュレーターの世界: ロボットの走行モデル、土俵、3つのモード、CPUの動き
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

// ロボット（ミニかわロボ級: 16cm × 14cm、250g）
const ROBOT = {
  halfLength: 0.08,
  halfWidth: 0.07,
  track: 0.062, // 重心から車輪まで
  mass: 0.25,
  height: 0.055,
  maxSpeed: 0.55, // m/s
  grip: 0.9, // 進む向きの摩擦
  sideGrip: 0.6, // 横向きの摩擦（横から押されると弱い）
  armLength: 0.075,
  armMax: 1.15, // rad（約66°）
  armSpeed: 9, // rad/s
};

export const RING_HALF = 0.4; // 土俵は 80cm × 80cm
export const START_Y = 0.2; // 開始位置（中心からの距離）
export const RING_HEIGHT = 0.06;
const FIELD = { halfW: 0.78, halfH: 0.5 }; // スラロームの床

export const LEVELS = [
  { name: 'やさしい', speed: 0.5, think: 0.3, armCooldown: 2.6, flank: false },
  { name: 'ふつう', speed: 0.75, think: 0.15, armCooldown: 1.5, flank: true },
  { name: 'つよい', speed: 1, think: 0.06, armCooldown: 0.8, flank: true },
];

export function makeRobot({ x, y, a, team }) {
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
    arm: 0, // アームの角度(rad)
    armW: 0, // アームの角速度
    wheelSpin: [0, 0], // 見た目用
    spec: ROBOT,
  });
}

/** 車輪2つの駆動力と横すべり摩擦をかける。onGround(x, y) が false の車輪は空転する */
export function driveRobot(robot, dt, onGround) {
  const { cmd, spec } = robot;
  const fx = Math.cos(robot.a);
  const fy = Math.sin(robot.a);
  const sx = -fy; // 右向き
  const sy = fx;
  const liftScale = 1 - 0.85 * robot.lift;
  const wheels = [
    [-spec.track, cmd.left],
    [spec.track, cmd.right],
  ];
  wheels.forEach(([side, command], i) => {
    const rx = sx * side;
    const ry = sy * side;
    robot.wheelSpin[i] += command * spec.maxSpeed * dt;
    if (robot.falling || !onGround(robot.x + rx, robot.y + ry)) return;
    const normal = (robot.mass * G) / 2 * liftScale;
    // 車輪の接地点の速度
    const px = robot.vx - robot.w * ry;
    const py = robot.vy + robot.w * rx;
    const vLong = px * fx + py * fy;
    const vSide = px * sx + py * sy;
    // 進む向き: 指令の速さに近づける（摩擦の上限つき）
    let fLong = ((robot.mass / 2) * (command * spec.maxSpeed - vLong)) / 0.05;
    let fSide = ((robot.mass / 2) * -vSide) / 0.025;
    const maxLong = spec.grip * normal;
    const maxSide = spec.sideGrip * normal;
    fLong = Math.max(-maxLong, Math.min(maxLong, fLong));
    fSide = Math.max(-maxSide, Math.min(maxSide, fSide));
    applyForce(robot, fx * fLong + sx * fSide, fy * fLong + sy * fSide, rx, ry, dt);
  });

  // アームはサーボの速さで指令の角度へ
  const target = Math.max(0, Math.min(1, cmd.arm)) * spec.armMax;
  const step = Math.max(-spec.armSpeed * dt, Math.min(spec.armSpeed * dt, target - robot.arm));
  robot.armW = step / dt;
  robot.arm += step;
}

/** アームが届く範囲（ロボットの前） */
export function armZone(robot) {
  const { halfLength, halfWidth, armLength } = robot.spec;
  const reach = halfLength + armLength * Math.cos(robot.arm) + 0.012;
  return [
    localToWorld(robot, halfLength - 0.01, -halfWidth * 0.8),
    localToWorld(robot, reach, -halfWidth * 0.8),
    localToWorld(robot, reach, halfWidth * 0.8),
    localToWorld(robot, halfLength - 0.01, halfWidth * 0.8),
  ];
}

/** 置いてある物（箱・コーン）の床との摩擦 */
function groundFriction(body, dt) {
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
  if (level.flank && dist > 0.32) {
    const side = state.side;
    tx += -Math.sin(foe.a) * 0.13 * side;
    ty += Math.cos(foe.a) * 0.13 * side;
  }
  // 土俵ぎわで外を向いていたら、まず中へ戻る
  const edge = Math.min(world.ringHalf - Math.abs(me.x), world.ringHalf - Math.abs(me.y));
  const outward = (me.x * fx + me.y * fy) / (Math.hypot(me.x, me.y) || 1);
  if (edge < 0.14 && outward > 0.25 && dist > 0.24) {
    tx = 0;
    ty = 0;
  }

  const err = wrapAngle(Math.atan2(ty - me.y, tx - me.x) - me.a);
  const turn = Math.max(-1, Math.min(1, err * 2.4));
  const throttle = Math.abs(err) < 0.9 ? 1 : Math.abs(err) < 1.9 ? 0.25 : -0.3;
  me.cmd.left = Math.max(-1, Math.min(1, throttle + turn)) * level.speed;
  me.cmd.right = Math.max(-1, Math.min(1, throttle - turn)) * level.speed;

  const errFoe = wrapAngle(Math.atan2(dy, dx) - me.a);
  if (dist < 0.215 && Math.abs(errFoe) < 0.5 && state.armWait <= 0) {
    state.armHold = 0.45;
    state.armWait = level.armCooldown;
  }
  me.cmd.arm = state.armHold > 0 ? 1 : 0;
}

// ───────── 世界 ─────────
export class World {
  /** mode: 'battle' | 'slalom' | 'free' */
  constructor(mode = 'battle', { level = 1, seed = 1 } = {}) {
    this.mode = mode;
    this.level = level;
    this.seed = seed;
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

    if (this.mode === 'slalom') {
      this.ringHalf = null;
      this.bounds = { x0: -FIELD.halfW, x1: FIELD.halfW, y0: -FIELD.halfH, y1: FIELD.halfH };
      this.player = makeRobot({ x: -0.62, y: 0.28, a: 0, team: 'player' });
      this.cpu = null;
      this.bodies.push(this.player);
      const xs = [-0.36, -0.12, 0.12, 0.36];
      xs.forEach((x, i) => {
        const y = i % 2 === 0 ? -0.18 : 0.2;
        this.addGate(x, y - 0.15, x, y + 0.15);
      });
      this.addGate(0.62, -0.4, 0.62, -0.08, true);
      // 壁（動かない）
      const wall = (x, y, hl, hw) =>
        this.bodies.push(makeBody({ x, y, shape: boxShape(hl, hw), mass: Infinity, kind: 'wall', height: 0.03 }));
      wall(0, -FIELD.halfH - 0.02, FIELD.halfW + 0.04, 0.02);
      wall(0, FIELD.halfH + 0.02, FIELD.halfW + 0.04, 0.02);
      wall(-FIELD.halfW - 0.02, 0, 0.02, FIELD.halfH);
      wall(FIELD.halfW + 0.02, 0, 0.02, FIELD.halfH);
      return;
    }

    this.ringHalf = RING_HALF;
    this.bounds = { x0: -RING_HALF, x1: RING_HALF, y0: -RING_HALF, y1: RING_HALF };
    this.player = makeRobot({ x: 0, y: START_Y, a: -Math.PI / 2, team: 'player' });
    this.bodies.push(this.player);
    if (this.mode === 'battle') {
      this.cpu = makeRobot({ x: 0, y: -START_Y, a: Math.PI / 2, team: 'cpu' });
      this.bodies.push(this.cpu);
    } else {
      this.cpu = null;
      const box = (x, y) =>
        this.bodies.push(makeBody({ x, y, a: this.random() * 0.6, shape: boxShape(0.05, 0.05), mass: 0.1, height: 0.08, kind: 'box', friction: 0.45 }));
      box(-0.2, -0.08);
      box(0.18, -0.16);
      box(0.02, -0.27);
      this.addCone(-0.27, 0.16);
      this.addCone(0.28, 0.08);
    }
  }

  addCone(x, y) {
    const cone = makeBody({ x, y, shape: ngonShape(0.028, 8), mass: 0.03, height: 0.07, kind: 'cone', friction: 0.5 });
    this.bodies.push(cone);
    return cone;
  }

  addGate(x0, y0, x1, y1, finish = false) {
    const a = this.addCone(x0, y0);
    const b = this.addCone(x1, y1);
    this.gates.push({ x0, y0, x1, y1, finish, cones: [a, b], passed: false });
  }

  onGround(x, y) {
    if (this.ringHalf === null) return true;
    return Math.abs(x) <= this.ringHalf && Math.abs(y) <= this.ringHalf;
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
    const prev = { x: this.player.x, y: this.player.y };

    for (const b of this.bodies) {
      if (b.invMass === 0) continue;
      if (b.kind === 'robot') driveRobot(b, dt, ground);
      else if (!b.falling) groundFriction(b, dt);
      b.lift = Math.max(0, b.lift - 1.6 * dt);
    }

    // アームで相手をすくい上げる
    const robots = this.bodies.filter((b) => b.kind === 'robot' && !b.falling);
    for (const me of robots) {
      if (me.arm < 0.05 && me.armW <= 0) continue;
      const zone = armZone(me);
      for (const other of this.bodies) {
        if (other === me || other.invMass === 0 || other.falling) continue;
        if (!polyOverlap(zone, worldVerts(other))) continue;
        const light = other.kind === 'robot' ? 1 : 2.5;
        if (me.armW > 1.5) {
          other.lift = Math.min(1, other.lift + me.armW * dt * 1.5 * light);
          const kick = 0.035 * me.armW * dt * light;
          other.vx += Math.cos(me.a) * kick;
          other.vy += Math.sin(me.a) * kick;
        }
        // 上げたまま当てていれば、持ち上げを保つ
        other.lift = Math.max(other.lift, Math.min(1, (me.arm / me.spec.armMax) * 0.75));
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
        if (b.z < -0.35 && !b.fallen) {
          b.fallen = true;
          this.events.push({ type: 'fallen', body: b });
        }
      } else if (!this.onGround(b.x, b.y)) {
        b.falling = true;
        this.events.push({ type: 'fall', body: b });
      }
    }

    // 衝突
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const A = this.bodies[i];
          const B = this.bodies[j];
          if ((A.invMass === 0 && B.invMass === 0) || A.falling || B.falling) continue;
          const hit = collide(A, B);
          if (!hit) continue;
          const impulse = resolve(A, B, hit);
          if (pass === 0 && impulse > 0.02) {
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
        this.player = makeRobot({ x: 0, y: START_Y, a: -Math.PI / 2, team: 'player' });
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
    if (this.mode === 'slalom') return { halfW: FIELD.halfW + 0.05, halfH: FIELD.halfH + 0.05 };
    return { halfW: RING_HALF + 0.1, halfH: RING_HALF + 0.12 };
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

export { pointInPoly };
