// シミュレーターの描画。上から少し手前に傾けた視点で、物を角柱として立体的に描く
import { worldVerts, localToWorld } from './physics.js';
import { RING_HALF, RING_HEIGHT } from './world.js';

const KY = 0.6; // 奥行きのつぶし具合
const KZ = 0.8; // 高さの見え具合

const TEAM = {
  player: { top: '#ff9a8b', side: '#c2675b', arm: '#ffd0c8', mark: '#7a2c22' },
  cpu: { top: '#6fc7c0', side: '#3d8a85', arm: '#c8efec', mark: '#17504c' },
};
const COLORS = {
  ringTop: '#3a4155',
  ringSide: '#232733',
  ringLine: '#59627d',
  floor: '#262b38',
  floorLine: '#343a4b',
  wall: '#4a5166',
  wallSide: '#2d3242',
  box: '#e7b65a',
  boxSide: '#a97c2c',
  cone: '#ff8a3c',
  coneDark: '#b8551a',
  wheel: '#15171d',
  shadow: 'rgba(0, 0, 0, 0.32)',
  gateNext: '#ff9a8b',
  gateDone: '#7fd6a4',
  gateIdle: '#59627d',
};

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c * k)));
  return `rgb(${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.shake = 0;
    this.w = 0;
    this.h = 0;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return false;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    return true;
  }

  /** 世界座標 → 画面座標 */
  p(x, y, z = 0) {
    return [this.cx + this.scale * x, this.cy + this.scale * KY * y - this.scale * KZ * z];
  }

  poly(points, fill, stroke) {
    const { ctx } = this;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  /** 角柱（底面の多角形を z0〜z1 に押し出したもの） */
  prism(verts, z0, z1, top, side) {
    let cx = 0;
    let cy = 0;
    for (const [x, y] of verts) {
      cx += x;
      cy += y;
    }
    cx /= verts.length;
    cy /= verts.length;
    for (let i = 0; i < verts.length; i++) {
      const [ax, ay] = verts[i];
      const [bx, by] = verts[(i + 1) % verts.length];
      let nx = by - ay;
      let ny = -(bx - ax);
      if (nx * ((ax + bx) / 2 - cx) + ny * ((ay + by) / 2 - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      if (ny <= 0) continue; // 手前を向いた面だけ見える
      const len = Math.hypot(nx, ny) || 1;
      const light = 0.78 + 0.22 * (nx / len);
      this.poly([this.p(ax, ay, z0), this.p(bx, by, z0), this.p(bx, by, z1), this.p(ax, ay, z1)], shade(side, light));
    }
    this.poly(
      verts.map(([x, y]) => this.p(x, y, z1)),
      top,
    );
  }

  shadow(verts) {
    this.poly(
      verts.map(([x, y]) => this.p(x + 0.012, y + 0.016, 0)),
      COLORS.shadow,
    );
  }

  drawRing() {
    const R = RING_HALF;
    const sq = [
      [-R, -R],
      [R, -R],
      [R, R],
      [-R, R],
    ];
    // 土俵の影
    const { ctx } = this;
    this.poly(
      sq.map(([x, y]) => this.p(x * 1.02, y * 1.02 + 0.04, -RING_HEIGHT)),
      'rgba(0, 0, 0, 0.35)',
    );
    this.prism(sq, -RING_HEIGHT, 0, COLORS.ringTop, COLORS.ringSide);
    // 白線
    ctx.lineWidth = Math.max(1.5, this.scale * 0.008);
    const inset = R - 0.05;
    this.poly(
      [
        [-inset, -inset],
        [inset, -inset],
        [inset, inset],
        [-inset, inset],
      ].map(([x, y]) => this.p(x, y)),
      null,
      COLORS.ringLine,
    );
    for (const y of [-0.11, 0.11]) {
      ctx.beginPath();
      ctx.moveTo(...this.p(-0.1, y));
      ctx.lineTo(...this.p(0.1, y));
      ctx.stroke();
    }
  }

  drawFloor(world) {
    const { x0, x1, y0, y1 } = world.bounds;
    this.poly(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].map(([x, y]) => this.p(x, y)),
      COLORS.floor,
    );
    const { ctx } = this;
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.floorLine;
    for (let x = Math.ceil(x0 * 5) / 5; x < x1; x += 0.2) {
      ctx.beginPath();
      ctx.moveTo(...this.p(x, y0));
      ctx.lineTo(...this.p(x, y1));
      ctx.stroke();
    }
    for (let y = Math.ceil(y0 * 5) / 5; y < y1; y += 0.2) {
      ctx.beginPath();
      ctx.moveTo(...this.p(x0, y));
      ctx.lineTo(...this.p(x1, y));
      ctx.stroke();
    }
    // ゲート
    world.gates.forEach((g, i) => {
      const next = i === world.gateIndex;
      const color = g.passed ? COLORS.gateDone : next ? COLORS.gateNext : COLORS.gateIdle;
      ctx.strokeStyle = color;
      ctx.lineWidth = next ? Math.max(3, this.scale * 0.016) : Math.max(1.5, this.scale * 0.008);
      ctx.setLineDash(g.finish ? [this.scale * 0.03, this.scale * 0.03] : []);
      ctx.beginPath();
      ctx.moveTo(...this.p(g.x0, g.y0));
      ctx.lineTo(...this.p(g.x1, g.y1));
      ctx.stroke();
      ctx.setLineDash([]);
      const [lx, ly] = this.p((g.x0 + g.x1) / 2 - 0.07, (g.y0 + g.y1) / 2, 0.02);
      ctx.fillStyle = color;
      ctx.font = `700 ${Math.max(11, this.scale * 0.055)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.finish ? 'G' : String(i + 1), lx, ly);
    });
  }

  drawRobot(b) {
    const team = TEAM[b.team] ?? TEAM.cpu;
    const { spec } = b;
    const z = b.z + b.lift * 0.03;
    const { ctx } = this;

    // 車輪（奥のものから）
    const wheels = [-1, 1]
      .map((side) => {
        const cyl = side * (spec.halfWidth + 0.011);
        const verts = [
          localToWorld(b, 0.032, cyl - 0.011),
          localToWorld(b, 0.032, cyl + 0.011),
          localToWorld(b, -0.032, cyl + 0.011),
          localToWorld(b, -0.032, cyl - 0.011),
        ];
        return { verts, y: localToWorld(b, 0, cyl)[1] };
      })
      .sort((p, q) => p.y - q.y);
    this.prism(wheels[0].verts, z, z + 0.05, '#2a2e3a', COLORS.wheel);
    this.prism(worldVerts(b), z + 0.012, z + b.height, team.top, team.side);
    this.prism(wheels[1].verts, z, z + 0.05, '#2a2e3a', COLORS.wheel);

    // 天面の肉球マーク（機体と一緒に回る）
    const [ox, oy] = this.p(b.x, b.y, z + b.height);
    const c = Math.cos(b.a);
    const s = Math.sin(b.a);
    ctx.save();
    ctx.transform(this.scale * c, this.scale * KY * s, -this.scale * s, this.scale * KY * c, ox, oy);
    ctx.fillStyle = team.mark;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(-0.012, 0, 0.022, 0.026, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const [px, py] of [
      [0.018, -0.033],
      [0.034, -0.012],
      [0.034, 0.012],
      [0.018, 0.033],
    ]) {
      ctx.beginPath();
      ctx.ellipse(px, py, 0.011, 0.009, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // アーム（前のへりを軸に上がる板）
    const hingeZ = z + 0.02;
    const reach = spec.halfLength + spec.armLength * Math.cos(b.arm);
    const tipZ = hingeZ + spec.armLength * Math.sin(b.arm);
    const aw = spec.halfWidth * 0.8;
    const h0 = localToWorld(b, spec.halfLength, -aw);
    const h1 = localToWorld(b, spec.halfLength, aw);
    const t0 = localToWorld(b, reach, -aw);
    const t1 = localToWorld(b, reach, aw);
    ctx.lineWidth = Math.max(1, this.scale * 0.006);
    this.poly([this.p(...h0, hingeZ), this.p(...h1, hingeZ), this.p(...t1, tipZ), this.p(...t0, tipZ)], team.arm, team.side);
  }

  drawCone(b) {
    const verts = worldVerts(b);
    const z = b.z + b.lift * 0.02;
    const base = verts.map(([x, y]) => this.p(x, y, z));
    this.poly(base, COLORS.coneDark);
    let left = base[0];
    let right = base[0];
    for (const pt of base) {
      if (pt[0] < left[0]) left = pt;
      if (pt[0] > right[0]) right = pt;
    }
    const apex = this.p(b.x, b.y, z + b.height);
    this.poly([left, right, apex], COLORS.cone);
    const mid = (a, t) => [a[0] + (apex[0] - a[0]) * t, a[1] + (apex[1] - a[1]) * t];
    this.poly([mid(left, 0.4), mid(right, 0.4), mid(right, 0.62), mid(left, 0.62)], '#fff3e6');
  }

  drawBody(b) {
    if (b.fallen) return;
    if (b.kind === 'robot') this.drawRobot(b);
    else if (b.kind === 'cone') this.drawCone(b);
    else if (b.kind === 'wall') this.prism(worldVerts(b), 0, b.height, COLORS.wall, COLORS.wallSide);
    else this.prism(worldVerts(b), b.z + b.lift * 0.02, b.z + b.lift * 0.02 + b.height, COLORS.box, COLORS.boxSide);
  }

  addDust(x, y, power) {
    const n = Math.min(8, 2 + Math.round(power * 40));
    for (let i = 0; i < n; i++) {
      const t = Math.random() * Math.PI * 2;
      const v = 0.05 + Math.random() * 0.25;
      this.particles.push({ x, y, z: 0.02, vx: Math.cos(t) * v, vy: Math.sin(t) * v, life: 0.35 + Math.random() * 0.2, age: 0 });
    }
  }

  draw(world, dt) {
    if (!this.resize()) return;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    const view = world.view;
    const pad = 10;
    this.scale = Math.min((this.w - pad * 2) / (view.halfW * 2), (this.h - pad * 2) / (view.halfH * 2 * KY + 0.12 * KZ));
    this.shake = Math.max(0, this.shake - dt * 6);
    const jitter = this.shake * this.scale * 0.012;
    const tall = this.h > this.w * 1.15;
    const usedH = this.scale * (view.halfH * 2 * KY + 0.12 * KZ);
    const baseY = tall ? pad + usedH / 2 + this.scale * 0.04 : this.h / 2 + this.scale * 0.02;
    this.cx = this.w / 2 + (Math.random() - 0.5) * jitter;
    this.cy = baseY + (Math.random() - 0.5) * jitter;
    ctx.lineJoin = 'round';

    const ring = world.ringHalf !== null;
    const order = [...world.bodies].sort((a, b) => a.y - b.y);
    if (ring) {
      // 奥や横へ落ちた物は土俵より先に描く（土俵に隠れる）
      for (const b of order) if (b.falling && b.y <= world.ringHalf) this.drawBody(b);
      this.drawRing();
    } else {
      this.drawFloor(world);
    }
    for (const b of order) if (!b.falling && !b.fallen && b.kind !== 'wall') this.shadow(worldVerts(b));
    for (const b of order) {
      if (ring && b.falling && b.y <= world.ringHalf) continue;
      this.drawBody(b);
    }

    // 砂ぼこり
    this.particles = this.particles.filter((q) => (q.age += dt) < q.life);
    for (const q of this.particles) {
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      const k = q.age / q.life;
      const [px, py] = this.p(q.x, q.y, q.z + k * 0.03);
      ctx.fillStyle = `rgba(243, 238, 232, ${0.5 * (1 - k)})`;
      ctx.beginPath();
      ctx.arc(px, py, this.scale * (0.008 + 0.018 * k), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
