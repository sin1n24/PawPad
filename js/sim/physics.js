// 上から見た2次元の剛体物理（凸多角形どうしの衝突と押し合い）
// 座標: x が右、y が画面手前（下）。角度は画面上で時計回りが正。

export function boxShape(halfLength, halfWidth) {
  return [
    [halfLength, -halfWidth],
    [halfLength, halfWidth],
    [-halfLength, halfWidth],
    [-halfLength, -halfWidth],
  ];
}

export function ngonShape(radius, sides = 8) {
  return Array.from({ length: sides }, (_, i) => {
    const t = (i / sides) * Math.PI * 2;
    return [radius * Math.cos(t), radius * Math.sin(t)];
  });
}

export function makeBody({ x = 0, y = 0, a = 0, shape, mass = 1, height = 0.05, kind = 'box', friction = 0.5, ...rest }) {
  let r2 = 0;
  for (const [px, py] of shape) r2 = Math.max(r2, px * px + py * py);
  return {
    x,
    y,
    a,
    vx: 0,
    vy: 0,
    w: 0,
    z: 0, // 落下中の高さ
    vz: 0,
    shape,
    radius: Math.sqrt(r2),
    mass,
    invMass: mass === Infinity ? 0 : 1 / mass,
    inertia: mass === Infinity ? Infinity : (mass * r2) / 3,
    invInertia: mass === Infinity ? 0 : 3 / (mass * r2),
    height,
    kind,
    friction,
    falling: false,
    fallen: false,
    lift: 0, // アームで持ち上げられている度合い 0〜1
    ...rest,
  };
}

export function worldVerts(b) {
  const c = Math.cos(b.a);
  const s = Math.sin(b.a);
  return b.shape.map(([px, py]) => [b.x + c * px - s * py, b.y + s * px + c * py]);
}

export function localToWorld(b, px, py) {
  const c = Math.cos(b.a);
  const s = Math.sin(b.a);
  return [b.x + c * px - s * py, b.y + s * px + c * py];
}

export function pointInPoly(px, py, verts) {
  let sign = 0;
  for (let i = 0; i < verts.length; i++) {
    const [ax, ay] = verts[i];
    const [bx, by] = verts[(i + 1) % verts.length];
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/** 線分 ab と cd が交わるか */
export function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function project(verts, nx, ny) {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of verts) {
    const d = x * nx + y * ny;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/** 凸多角形どうしの重なり（分離軸判定）。重なっていれば A→B 向きの法線・深さ・接触点 */
export function polyOverlap(va, vb) {
  let best = null;
  for (const verts of [va, vb]) {
    for (let i = 0; i < verts.length; i++) {
      const [ax, ay] = verts[i];
      const [bx, by] = verts[(i + 1) % verts.length];
      let nx = by - ay;
      let ny = -(bx - ax);
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      const [minA, maxA] = project(va, nx, ny);
      const [minB, maxB] = project(vb, nx, ny);
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return null;
      if (!best || overlap < best.depth) best = { nx, ny, depth: overlap };
    }
  }
  return best;
}

export function collide(A, B) {
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const reach = A.radius + B.radius;
  if (dx * dx + dy * dy > reach * reach) return null;
  const va = worldVerts(A);
  const vb = worldVerts(B);
  const hit = polyOverlap(va, vb);
  if (!hit) return null;
  if (hit.nx * dx + hit.ny * dy < 0) {
    hit.nx = -hit.nx;
    hit.ny = -hit.ny;
  }
  // 接触点: 相手の中に入り込んだ頂点の平均
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const [x, y] of vb) {
    if (pointInPoly(x, y, va)) {
      sx += x;
      sy += y;
      n++;
    }
  }
  for (const [x, y] of va) {
    if (pointInPoly(x, y, vb)) {
      sx += x;
      sy += y;
      n++;
    }
  }
  if (n === 0) {
    sx = (A.x + B.x) / 2;
    sy = (A.y + B.y) / 2;
    n = 1;
  }
  hit.px = sx / n;
  hit.py = sy / n;
  return hit;
}

/** 衝突を解く（はね返り＋接触面の摩擦＋めり込み補正）。加えた力積の大きさを返す */
export function resolve(A, B, hit, { restitution = 0.1, friction = 0.35 } = {}) {
  const invSum = A.invMass + B.invMass;
  if (invSum === 0) return 0;

  // めり込み補正
  const push = Math.max(0, hit.depth - 0.0005) * 0.8;
  A.x -= (hit.nx * push * A.invMass) / invSum;
  A.y -= (hit.ny * push * A.invMass) / invSum;
  B.x += (hit.nx * push * B.invMass) / invSum;
  B.y += (hit.ny * push * B.invMass) / invSum;

  const rax = hit.px - A.x;
  const ray = hit.py - A.y;
  const rbx = hit.px - B.x;
  const rby = hit.py - B.y;
  const relVel = () => [
    B.vx - B.w * rby - (A.vx - A.w * ray),
    B.vy + B.w * rbx - (A.vy + A.w * rax),
  ];

  let [rvx, rvy] = relVel();
  const vn = rvx * hit.nx + rvy * hit.ny;
  if (vn > 0) return 0;

  const raN = rax * hit.ny - ray * hit.nx;
  const rbN = rbx * hit.ny - rby * hit.nx;
  const kN = invSum + raN * raN * A.invInertia + rbN * rbN * B.invInertia;
  const jn = (-(1 + restitution) * vn) / kN;
  applyImpulse(A, -jn * hit.nx, -jn * hit.ny, rax, ray);
  applyImpulse(B, jn * hit.nx, jn * hit.ny, rbx, rby);

  // 接触面の摩擦
  [rvx, rvy] = relVel();
  const tx = -hit.ny;
  const ty = hit.nx;
  const vt = rvx * tx + rvy * ty;
  const raT = rax * ty - ray * tx;
  const rbT = rbx * ty - rby * tx;
  const kT = invSum + raT * raT * A.invInertia + rbT * rbT * B.invInertia;
  const jt = Math.max(-friction * jn, Math.min(friction * jn, -vt / kT));
  applyImpulse(A, -jt * tx, -jt * ty, rax, ray);
  applyImpulse(B, jt * tx, jt * ty, rbx, rby);
  return jn;
}

export function applyImpulse(b, jx, jy, rx, ry) {
  b.vx += jx * b.invMass;
  b.vy += jy * b.invMass;
  b.w += (rx * jy - ry * jx) * b.invInertia;
}

/** 力を dt 秒かける（作用点は重心からの相対位置） */
export function applyForce(b, fx, fy, rx, ry, dt) {
  applyImpulse(b, fx * dt, fy * dt, rx, ry);
}

export function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}
