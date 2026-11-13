// 画面タッチ以外の入力: ゲームパッド、キーボード、スマホの傾き。
// パネルの部品の並びから、割り当てを自動で決める。
import { buzz } from './widgets.js';

const DEADZONE = 0.14;
const KEY_SLOW = 0.5; // Shift を押している間の倒し量
const NUDGE_PER_SEC = 0.9; // 残るスライダーをキーやボタンで動かす速さ
const TILT_FULL_DEG = 24; // この角度でスティックいっぱい
const TILT_DEAD_DEG = 3;

const KEYSETS = {
  wasd: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', label: 'WASD' },
  arrows: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', label: '矢印' },
};
const SLIDER_KEYS = [
  ['KeyI', 'KeyK', 'I K'],
  ['KeyU', 'KeyJ', 'U J'],
  ['KeyO', 'KeyL', 'O L'],
];
const BUTTON_KEYS = [
  ['Space', 'Space'],
  ['KeyF', 'F'],
  ['KeyG', 'G'],
  ['KeyH', 'H'],
];
const TOGGLE_KEYS = [
  ['Digit1', '1'],
  ['Digit2', '2'],
  ['Digit3', '3'],
  ['Digit4', '4'],
];
const ADJUST_KEYS = [
  ['KeyQ', 'KeyE', 'Q E'],
  ['KeyZ', 'KeyC', 'Z C'],
];

// 標準配置のゲームパッド
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const PAD_BUTTONS = [PAD.A, PAD.B, PAD.X, PAD.Y];
const PAD_TOGGLES = [PAD.LB, PAD.RB, 8, 9];

function dead(v) {
  const a = Math.abs(v);
  if (a < DEADZONE) return 0;
  return (Math.sign(v) * (a - DEADZONE)) / (1 - DEADZONE);
}

/** 部品の並びから割り当て表を作る（テストしやすいよう純粋な関数にしてある） */
export function planBindings(widgets) {
  const pick = (type, test = () => true) => widgets.filter((w) => w.type === type && test(w));
  const joysticks = pick('joystick');
  const springs = pick('slider', (w) => w.spring);
  const stays = pick('slider', (w) => !w.spring);
  const buttons = pick('button');
  const toggles = pick('toggle');
  const adjusters = pick('adjuster');

  const plan = { sticks: [], sliders: [], nudges: [], buttons: [], toggles: [], adjusters: [] };

  joysticks.slice(0, 2).forEach((w, i) => {
    const keys = i === 0 ? [KEYSETS.wasd] : [KEYSETS.arrows];
    if (i === 0 && joysticks.length === 1) keys.push(KEYSETS.arrows); // 1本だけなら矢印でも動く
    plan.sticks.push({ widget: w, keys, pad: i === 0 ? 'L' : 'R', hint: keys.map((k) => k.label).join(' / ') });
  });

  // 戻りスライダー: 空いているスティック → 無ければトリガー(RT−LT)
  let freeStick = joysticks.length < 2 ? 'R' : null;
  let triggersFree = true;
  springs.slice(0, SLIDER_KEYS.length).forEach((w, i) => {
    let pad = null;
    if (freeStick) {
      pad = freeStick;
      freeStick = null;
    } else if (triggersFree) {
      pad = 'T';
      triggersFree = false;
    }
    const [inc, dec, label] = SLIDER_KEYS[i];
    plan.sliders.push({ widget: w, inc, dec, pad, hint: label });
  });

  // 残るスライダー: 押している間じわじわ動く（十字キー上下は最初の1本）
  stays.slice(0, SLIDER_KEYS.length - plan.sliders.length).forEach((w, i) => {
    const [inc, dec, label] = SLIDER_KEYS[plan.sliders.length + i];
    plan.nudges.push({ widget: w, inc, dec, pad: i === 0 ? 'D' : null, hint: label });
  });

  buttons.slice(0, BUTTON_KEYS.length).forEach((w, i) => {
    plan.buttons.push({ widget: w, key: BUTTON_KEYS[i][0], pad: PAD_BUTTONS[i], hint: BUTTON_KEYS[i][1] });
  });
  toggles.slice(0, TOGGLE_KEYS.length).forEach((w, i) => {
    plan.toggles.push({ widget: w, key: TOGGLE_KEYS[i][0], pad: PAD_TOGGLES[i], hint: TOGGLE_KEYS[i][1] });
  });
  adjusters.slice(0, ADJUST_KEYS.length).forEach((w, i) => {
    const [dec, inc, label] = ADJUST_KEYS[i];
    plan.adjusters.push({ widget: w, dec, inc, pad: i === 0 ? 'H' : null, hint: label });
  });
  return plan;
}

/**
 * 端末の傾き(beta, gamma)を、画面の向きに合わせて「前後・左右」に直す。
 * 返り値は度。前に倒す＝throttle が正、右に傾ける＝steer が正。
 */
export function tiltToAxes(beta, gamma, screenAngle) {
  switch (((screenAngle % 360) + 360) % 360) {
    case 90:
      return { steer: beta, throttle: gamma };
    case 270:
      return { steer: -beta, throttle: -gamma };
    case 180:
      return { steer: -gamma, throttle: beta };
    default:
      return { steer: gamma, throttle: -beta };
  }
}

export class InputHub {
  /** onActivity: 何か操作が入ったとき（再生の中断などに使う） / onPad: ゲームパッドの抜き差し */
  constructor({ onActivity, onPad } = {}) {
    this.onActivity = onActivity ?? (() => {});
    this.onPad = onPad ?? (() => {});
    this.plan = planBindings([]);
    this.keys = new Set();
    this.padPrev = [];
    this.padActive = new Map();
    this.tilt = { on: false, zero: null, steer: 0, throttle: 0, sample: null };
    this.last = 0;
    this.showHints = false;
    this.enabled = () => true;

    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.releaseKeys());
    window.addEventListener('gamepadconnected', (e) => this.onPad(true, e.gamepad.id));
    window.addEventListener('gamepaddisconnected', (e) => this.onPad(false, e.gamepad.id));
    this.onOrientation = (e) => this.readTilt(e);
    const loop = (t) => {
      this.frame(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** パネルを切り替えたら呼ぶ */
  bind(widgets) {
    this.releaseKeys();
    this.plan = planBindings(widgets);
    this.padActive.clear();
    this.applyTiltMode();
    this.paintHints();
  }

  setHints(show) {
    this.showHints = show;
    this.paintHints();
  }

  paintHints() {
    const all = [
      ...this.plan.sticks,
      ...this.plan.sliders,
      ...this.plan.nudges,
      ...this.plan.buttons,
      ...this.plan.toggles,
      ...this.plan.adjusters,
    ];
    for (const b of all) b.widget.setHint(this.showHints ? b.hint : '');
  }

  // ───────── キーボード ─────────
  onKey(e, down) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!this.enabled()) return;
    const code = e.code;
    const isShift = code === 'ShiftLeft' || code === 'ShiftRight';
    if (!isShift && !this.usesKey(code)) return;
    e.preventDefault();
    if (down && e.repeat) return;
    if (down) this.keys.add(code);
    else this.keys.delete(code);

    if (down) {
      this.onActivity();
      if (!this.showHints) this.setHints(true);
      for (const b of this.plan.toggles) if (b.key === code) b.widget.flip();
      for (const b of this.plan.adjusters) {
        if (b.inc === code) b.widget.bump(1);
        if (b.dec === code) b.widget.bump(-1);
      }
    }
    this.applyKeys();
  }

  usesKey(code) {
    const p = this.plan;
    return (
      p.sticks.some((b) => b.keys.some((k) => [k.up, k.down, k.left, k.right].includes(code))) ||
      [...p.sliders, ...p.nudges, ...p.adjusters].some((b) => b.inc === code || b.dec === code) ||
      [...p.buttons, ...p.toggles].some((b) => b.key === code)
    );
  }

  applyKeys() {
    const has = (c) => this.keys.has(c);
    const amount = has('ShiftLeft') || has('ShiftRight') ? KEY_SLOW : 1;
    for (const b of this.plan.sticks) {
      let x = 0;
      let y = 0;
      for (const k of b.keys) {
        x += (has(k.right) ? 1 : 0) - (has(k.left) ? 1 : 0);
        y += (has(k.up) ? 1 : 0) - (has(k.down) ? 1 : 0);
      }
      const active = x !== 0 || y !== 0;
      if (active || b.keyActive) b.widget.setAxes(Math.sign(x) * amount, Math.sign(y) * amount);
      b.keyActive = active;
    }
    for (const b of this.plan.sliders) {
      const a = (has(b.inc) ? 1 : 0) - (has(b.dec) ? 1 : 0);
      if (a !== 0 || b.keyActive) b.widget.setAxis(a * amount);
      b.keyActive = a !== 0;
    }
    for (const b of this.plan.buttons) b.widget.setPressed(has(b.key) || !!b.padDown);
  }

  releaseKeys() {
    if (this.keys.size === 0) return;
    this.keys.clear();
    this.applyKeys();
  }

  // ───────── 毎フレーム: ゲームパッド・じわじわ動かす操作・傾き ─────────
  frame(now) {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    if (!this.enabled()) return;

    for (const b of this.plan.nudges) {
      const d = (this.keys.has(b.inc) ? 1 : 0) - (this.keys.has(b.dec) ? 1 : 0);
      if (d) b.widget.nudge(d * NUDGE_PER_SEC * dt);
    }

    const pad = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.connected);
    if (pad) this.readPad(pad, dt);
    this.applyTilt();
  }

  readPad(pad, dt) {
    const ax = (i) => dead(pad.axes[i] ?? 0);
    const btn = (i) => pad.buttons[i]?.value ?? 0;
    const down = (i) => !!pad.buttons[i]?.pressed;
    const edge = (i) => down(i) && !this.padPrev[i];
    const sticks = { L: [ax(0), -ax(1)], R: [ax(2), -ax(3)] };

    // 「触っている間」と「離した直後の1回」だけ反映する（画面タッチと取り合わない）
    const drive = (key, active, apply) => {
      if (active || this.padActive.get(key)) apply();
      if (active && !this.padActive.get(key)) this.onActivity();
      this.padActive.set(key, active);
    };

    for (const b of this.plan.sticks) {
      const [x, y] = sticks[b.pad];
      drive(b, x !== 0 || y !== 0, () => b.widget.setAxes(x, y));
    }
    for (const b of this.plan.sliders) {
      if (!b.pad) continue;
      let a;
      if (b.pad === 'T') a = btn(PAD.RT) - btn(PAD.LT);
      else a = b.widget.vertical ? sticks[b.pad][1] : sticks[b.pad][0];
      if (Math.abs(a) < 0.05) a = 0;
      drive(b, a !== 0, () => b.widget.setAxis(a));
    }
    for (const b of this.plan.nudges) {
      if (b.pad !== 'D') continue;
      const d = (down(PAD.UP) ? 1 : 0) - (down(PAD.DOWN) ? 1 : 0);
      if (d) b.widget.nudge(d * NUDGE_PER_SEC * dt);
    }
    for (const b of this.plan.buttons) {
      const p = down(b.pad);
      if (p !== !!b.padDown) {
        b.padDown = p;
        if (p) this.onActivity();
        b.widget.setPressed(p || this.keys.has(b.key));
      }
    }
    for (const b of this.plan.toggles) {
      if (edge(b.pad)) {
        this.onActivity();
        b.widget.flip();
      }
    }
    for (const b of this.plan.adjusters) {
      if (b.pad !== 'H') continue;
      if (edge(PAD.RIGHT)) b.widget.bump(1);
      if (edge(PAD.LEFT)) b.widget.bump(-1);
    }
    this.padPrev = pad.buttons.map((x) => x.pressed);
  }

  // ───────── 傾き ─────────
  /** 傾き操作を入れる／切る。入れられたかどうかを返す */
  async setTilt(on) {
    if (!on) {
      this.tilt.on = false;
      window.removeEventListener('deviceorientation', this.onOrientation);
      this.applyTiltMode();
      return false;
    }
    if (typeof DeviceOrientationEvent === 'undefined') throw new Error('この端末は傾きを読めません');
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const answer = await DeviceOrientationEvent.requestPermission();
      if (answer !== 'granted') throw new Error('傾きの利用が許可されませんでした');
    }
    this.tilt = { on: true, zero: null, steer: 0, throttle: 0, sample: null };
    window.addEventListener('deviceorientation', this.onOrientation);
    this.applyTiltMode();
    return true;
  }

  applyTiltMode() {
    this.plan.sticks.forEach((b, i) => (b.widget.tiltMode = this.tilt.on && i === 0));
  }

  readTilt(e) {
    if (e.beta === null || e.gamma === null) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    this.tilt.sample = tiltToAxes(e.beta, e.gamma, angle);
  }

  applyTilt() {
    const stick = this.plan.sticks[0];
    const t = this.tilt;
    if (!t.on || !stick) return;
    if (!stick.widget.held || !t.sample) {
      t.zero = null; // 触り直すたびに、そのときの持ち方を「まっすぐ」とする
      return;
    }
    if (!t.zero) {
      t.zero = { ...t.sample };
      buzz(8);
    }
    const norm = (deg) => {
      const a = Math.abs(deg);
      if (a < TILT_DEAD_DEG) return 0;
      return Math.sign(deg) * Math.min(1, (a - TILT_DEAD_DEG) / (TILT_FULL_DEG - TILT_DEAD_DEG));
    };
    stick.widget.setAxes(norm(t.sample.steer - t.zero.steer), norm(t.sample.throttle - t.zero.throttle));
  }
}
