// 操作ウィジェット。
// 画面のタッチのほか、ゲームパッド・キーボード・傾き・再生からも同じ口で動かせる。
//   共通: el / cfg / type / neutral() / sync() / reflect(ch, v) / setHint(text)
//   joystick: setAxes(x, y)（-1〜1）, held, tiltMode
//   slider  : setAxis(a)（-1〜1, 戻りあり）, nudge(d)（戻りなし）
//   button  : setPressed(bool)     toggle: flip()     adjuster: bump(±1)
//   monitor : onValue(ch, v)
import { clampValue } from './protocol.js';

const PAW_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <ellipse cx="50" cy="66" rx="24" ry="19"/>
  <ellipse cx="21" cy="42" rx="9" ry="12" transform="rotate(-18 21 42)"/>
  <ellipse cx="40" cy="26" rx="9.5" ry="13" transform="rotate(-6 40 26)"/>
  <ellipse cx="60" cy="26" rx="9.5" ry="13" transform="rotate(6 60 26)"/>
  <ellipse cx="79" cy="42" rx="9" ry="12" transform="rotate(18 79 42)"/>
</svg>`;

const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (r) => Math.min(1, Math.max(0, r));
const clampAxis = (a) => Math.min(1, Math.max(-1, a));
const hasCh = (ch) => Number.isInteger(ch) && ch >= 0 && ch <= 254;

/** 押した手ごたえ（対応端末のみ。Androidなど） */
export function buzz(ms = 12) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* 非対応 */
  }
}

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function shell(cfg, type) {
  const root = el('section', `widget w-${type}`);
  if (cfg.color) root.style.setProperty('--accent', cfg.color);
  const label = el('div', 'w-label');
  const text = el('span', 'w-label-text');
  text.textContent = cfg.label ?? '';
  const hint = el('kbd', 'w-hint');
  hint.hidden = true;
  const readout = el('span', 'w-readout');
  label.append(text, hint, readout);
  root.append(label);
  return {
    root,
    readout,
    setHint: (t) => {
      hint.textContent = t ?? '';
      hint.hidden = !t;
    },
  };
}

/** 指1本ぶんのドラッグを追う。複数ウィジェットの同時操作に対応 */
function trackDrag(target, { start, move, end }) {
  let pointerId = null;
  let origin = null;
  target.addEventListener('pointerdown', (e) => {
    if (pointerId !== null) return;
    pointerId = e.pointerId;
    origin = { x: e.clientX, y: e.clientY };
    try {
      target.setPointerCapture(pointerId);
    } catch {
      /* 合成イベントなどでは捕捉できないことがある */
    }
    start?.(e);
    e.preventDefault();
  });
  target.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    move?.(e.clientX - origin.x, e.clientY - origin.y, e);
  });
  const finish = (e) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    end?.(e);
  };
  target.addEventListener('pointerup', finish);
  target.addEventListener('pointercancel', finish);
  target.addEventListener('lostpointercapture', finish);
  target.addEventListener('contextmenu', (e) => e.preventDefault());
}

function rateToValue(rate, min, max, invert) {
  const r = invert ? 1 - rate : rate;
  return clampValue(min + r * (max - min));
}

function valueToRate(value, min, max, invert) {
  if (max === min) return 0;
  const r = clamp01((value - min) / (max - min));
  return invert ? 1 - r : r;
}

// ───────── ジョイスティック ─────────
function joystick(cfg, out, hooks) {
  const { root, readout, setHint } = shell(cfg, 'joystick');
  const chX = cfg.chX;
  const chY = cfg.chY;
  const min = num(cfg.min, 0);
  const max = num(cfg.max, 254);
  const spring = cfg.spring !== false;
  let rx = 0.5;
  let ry = 0.5;
  let startRx = 0.5;
  let startRy = 0.5;

  const area = el('div', 'joy-area');
  const base = el('div', 'joy-base');
  const knob = el('div', 'joy-knob', PAW_SVG);
  base.append(knob);
  area.append(base);
  root.append(area);
  if (hasCh(chX) && !hasCh(chY)) root.classList.add('axis-x');
  if (hasCh(chY) && !hasCh(chX)) root.classList.add('axis-y');

  const paint = () => {
    const vx = rateToValue(rx, min, max, cfg.invertX);
    const vy = rateToValue(ry, min, max, cfg.invertY);
    const kx = (rx - 0.5) * 2;
    const ky = (ry - 0.5) * 2;
    root.style.setProperty('--kx', kx);
    root.style.setProperty('--ky', ky);
    // リッチモードの「つまみが倒した向きへ伸びる」表現用（量0〜1と、画面上の向き）
    root.style.setProperty('--kd', Math.min(1, Math.hypot(kx, ky)).toFixed(3));
    root.style.setProperty('--ka', `${Math.atan2(-ky, kx).toFixed(3)}rad`);
    readout.textContent = [hasCh(chX) ? vx : null, hasCh(chY) ? vy : null].filter((v) => v !== null).join(' , ');
    return [vx, vy];
  };
  const emit = () => {
    const [vx, vy] = paint();
    if (hasCh(chX)) out(chX, vx);
    if (hasCh(chY)) out(chY, vy);
  };

  const api = {
    el: root,
    held: false,
    tiltMode: false,
    hasX: hasCh(chX),
    hasY: hasCh(chY),
    sync: emit,
    setHint,
    neutral: () => {
      if (!spring) return;
      rx = 0.5;
      ry = 0.5;
      emit();
    },
    /** x, y は -1〜1（右・上が正）。null の軸は変えない */
    setAxes: (x, y) => {
      if (x !== null && hasCh(chX)) rx = 0.5 + clampAxis(x) / 2;
      if (y !== null && hasCh(chY)) ry = 0.5 + clampAxis(y) / 2;
      emit();
    },
    reflect: (ch, v) => {
      if (ch === chX) rx = valueToRate(v, min, max, cfg.invertX);
      else if (ch === chY) ry = valueToRate(v, min, max, cfg.invertY);
      else return;
      paint();
    },
  };

  trackDrag(area, {
    start: () => {
      startRx = rx;
      startRy = ry;
      api.held = true;
      root.classList.add('active');
      hooks.onUserInput?.();
    },
    move: (dx, dy) => {
      if (api.tiltMode) return; // 傾き操作中は「触れている間だけ有効」のスイッチ役
      // ノブの移動量と指の移動量を1:1に合わせる（ノブの可動域 = 台座の28%）
      const travel = Math.max(1, base.getBoundingClientRect().width * 0.28);
      if (hasCh(chX)) rx = clamp01(startRx + dx / (2 * travel));
      if (hasCh(chY)) ry = clamp01(startRy - dy / (2 * travel));
      emit();
    },
    end: () => {
      api.held = false;
      root.classList.remove('active');
      if (spring) {
        rx = 0.5;
        ry = 0.5;
        emit();
      }
    },
  });

  emit();
  return api;
}

// ───────── スライダー ─────────
function slider(cfg, out, hooks) {
  const { root, readout, setHint } = shell(cfg, 'slider');
  const min = num(cfg.min, 0);
  const max = num(cfg.max, 254);
  const init = num(cfg.init, cfg.spring ? (min + max) / 2 : min);
  const vertical = cfg.dir !== 'h';
  const initRate = max === min ? 0 : clamp01((init - min) / (max - min));
  let rate = initRate;
  let startRate = rate;

  root.classList.add(vertical ? 'vertical' : 'horizontal');
  const track = el('div', 'sl-track');
  const fill = el('div', 'sl-fill');
  const thumb = el('div', 'sl-thumb');
  track.append(fill, thumb);
  root.append(track);

  const paint = () => {
    const v = rateToValue(rate, min, max, cfg.invert);
    track.style.setProperty('--r', rate);
    readout.textContent = v;
    return v;
  };
  const emit = () => out(cfg.ch, paint());

  trackDrag(track, {
    start: () => {
      startRate = rate;
      root.classList.add('active');
      hooks.onUserInput?.();
    },
    move: (dx, dy) => {
      const rect = track.getBoundingClientRect();
      const length = Math.max(1, vertical ? rect.height - thumb.offsetHeight : rect.width - thumb.offsetWidth);
      rate = clamp01(startRate + (vertical ? -dy : dx) / length);
      emit();
    },
    end: () => {
      root.classList.remove('active');
      if (cfg.spring) {
        rate = initRate;
        emit();
      }
    },
  });

  emit();
  return {
    el: root,
    spring: !!cfg.spring,
    vertical,
    sync: emit,
    setHint,
    neutral: () => {
      if (!cfg.spring) return;
      rate = initRate;
      emit();
    },
    /** 戻りスライダー用: a は -1〜1。0 が初期位置 */
    setAxis: (a) => {
      const c = clampAxis(a);
      rate = c >= 0 ? initRate + c * (1 - initRate) : initRate + c * initRate;
      emit();
    },
    /** その場に残るスライダー用: d だけ動かす */
    nudge: (d) => {
      rate = clamp01(rate + d);
      emit();
    },
    reflect: (ch, v) => {
      if (ch !== cfg.ch) return;
      rate = valueToRate(v, min, max, cfg.invert);
      paint();
    },
  };
}

// ───────── ボタン（押している間だけON） ─────────
function button(cfg, out, hooks) {
  const { root, setHint } = shell(cfg, 'button');
  const on = num(cfg.on, 1);
  const off = num(cfg.off, 0);
  let pressed = false;
  const face = el('button', 'btn-face');
  face.type = 'button';
  face.tabIndex = -1; // キーボード操作は割り当てキーで行う（Spaceの二重入力を避ける）
  face.textContent = cfg.text ?? cfg.label ?? '';
  root.querySelector('.w-label-text').hidden = !cfg.text;
  root.append(face);

  const paint = () => root.classList.toggle('active', pressed);
  const set = (p) => {
    if (p && !pressed) buzz();
    pressed = p;
    paint();
    out(cfg.ch, pressed ? on : off);
  };
  trackDrag(face, {
    start: () => {
      hooks.onUserInput?.();
      set(true);
    },
    end: () => set(false),
  });

  set(false);
  return {
    el: root,
    setHint,
    sync: () => out(cfg.ch, pressed ? on : off),
    neutral: () => set(false),
    setPressed: (p) => {
      if (p !== pressed) set(p);
    },
    reflect: (ch, v) => {
      if (ch !== cfg.ch) return;
      pressed = v === on;
      paint();
    },
  };
}

// ───────── トグルスイッチ ─────────
function toggle(cfg, out, hooks) {
  const { root, setHint } = shell(cfg, 'toggle');
  const on = num(cfg.on, 1);
  const off = num(cfg.off, 0);
  let state = !!cfg.init;
  const face = el('button', 'tg-face', '<span class="tg-knob"></span>');
  face.type = 'button';
  face.tabIndex = -1;
  face.setAttribute('role', 'switch');
  face.setAttribute('aria-label', cfg.label ?? 'スイッチ');
  root.append(face);

  const paint = () => {
    face.setAttribute('aria-checked', String(state));
    root.classList.toggle('active', state);
  };
  const emit = () => {
    paint();
    out(cfg.ch, state ? on : off);
  };
  const flip = () => {
    state = !state;
    buzz();
    emit();
  };
  face.addEventListener('click', () => {
    hooks.onUserInput?.();
    flip();
  });

  emit();
  return {
    el: root,
    setHint,
    sync: emit,
    neutral: () => {},
    flip,
    reflect: (ch, v) => {
      if (ch !== cfg.ch) return;
      state = v === on;
      paint();
    },
  };
}

// ───────── アジャスタ（＋／−で刻む。トリム調整向け） ─────────
function adjuster(cfg, out, hooks) {
  const { root, setHint } = shell(cfg, 'adjuster');
  const min = num(cfg.min, 0);
  const max = num(cfg.max, 254);
  const step = num(cfg.step, 1);
  let value = Math.min(max, Math.max(min, num(cfg.init, Math.round((min + max) / 2))));

  const row = el('div', 'adj-row');
  const minus = el('button', 'adj-btn', '−');
  const display = el('output', 'adj-value');
  const plus = el('button', 'adj-btn', '＋');
  minus.type = plus.type = 'button';
  minus.tabIndex = plus.tabIndex = -1;
  minus.setAttribute('aria-label', '減らす');
  plus.setAttribute('aria-label', '増やす');
  row.append(minus, display, plus);
  root.append(row);

  const paint = () => (display.textContent = value);
  const emit = () => {
    paint();
    out(cfg.ch, value);
  };
  const bump = (dir) => {
    value = Math.min(max, Math.max(min, value + dir * step));
    buzz(8);
    emit();
  };
  minus.addEventListener('click', () => {
    hooks.onUserInput?.();
    bump(-1);
  });
  plus.addEventListener('click', () => {
    hooks.onUserInput?.();
    bump(1);
  });

  emit();
  return {
    el: root,
    setHint,
    sync: emit,
    neutral: () => {},
    bump,
    reflect: (ch, v) => {
      if (ch !== cfg.ch) return;
      value = v;
      paint();
    },
  };
}

// ───────── モニター（機体から届いた値と推移） ─────────
function monitor(cfg) {
  const { root, setHint } = shell(cfg, 'monitor');
  const min = num(cfg.min, 0);
  const max = num(cfg.max, 100);
  const history = [];
  const HISTORY = 80;

  const value = el('div', 'mon-value', '<span class="mon-num">–</span><span class="mon-unit"></span>');
  value.querySelector('.mon-unit').textContent = cfg.unit ?? '';
  const canvas = el('canvas', 'mon-chart');
  root.append(value, canvas);

  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (history.length < 2) return;
    ctx.beginPath();
    history.forEach((v, i) => {
      const x = (i / (HISTORY - 1)) * w;
      const y = h - 2 - clamp01((v - min) / (max - min || 1)) * (h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = getComputedStyle(root).getPropertyValue('--accent') || '#ff9a8b';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  return {
    el: root,
    setHint,
    sync: () => {},
    neutral: () => {},
    reflect: () => {},
    onValue: (ch, v) => {
      if (ch !== cfg.ch) return;
      value.querySelector('.mon-num').textContent = v;
      history.push(v);
      if (history.length > HISTORY) history.shift();
      draw();
    },
  };
}

// ───────── ラベル（説明文） ─────────
function label(cfg) {
  const root = el('section', 'widget w-text');
  root.textContent = cfg.text ?? cfg.label ?? '';
  return { el: root, sync: () => {}, neutral: () => {}, reflect: () => {}, setHint: () => {} };
}

const FACTORIES = { joystick, slider, button, toggle, adjuster, monitor, label };

export const WIDGET_TYPES = Object.keys(FACTORIES);

/**
 * 設定からウィジェットを作る。
 * out(ch, value) が送信口。hooks.onUserInput は画面を直接触ったときに呼ばれる。
 */
export function createWidget(cfg, out, hooks = {}) {
  const factory = FACTORIES[cfg.type];
  if (!factory) {
    const root = el('section', 'widget w-text w-error');
    root.textContent = `未対応の種類: ${cfg.type}`;
    return { el: root, cfg, type: 'label', sync: () => {}, neutral: () => {}, reflect: () => {}, setHint: () => {} };
  }
  const safeOut = (ch, v) => {
    if (hasCh(ch)) out(ch, v);
  };
  const widget = factory(cfg, safeOut, hooks);
  widget.cfg = cfg;
  widget.type = cfg.type;
  return widget;
}

/** パネルが使う出力チャンネルの一覧（重複検出用） */
export function outputChannels(panel) {
  return channelRanges(panel).map((c) => c.ch);
}

/**
 * 出力チャンネルごとの値の範囲と見出し。
 * 機体ごとの調整（反転・トリム）とシミュレーターが使う。
 */
export function channelRanges(panel) {
  const list = [];
  for (const w of panel.widgets ?? []) {
    const name = w.label ?? w.type;
    if (w.type === 'joystick') {
      const lo = num(w.min, 0);
      const hi = num(w.max, 254);
      if (hasCh(w.chX)) list.push({ ch: w.chX, lo, hi, label: `${name}（左右）`, kind: 'axis' });
      if (hasCh(w.chY)) list.push({ ch: w.chY, lo, hi, label: `${name}（前後）`, kind: 'axis' });
    } else if (w.type === 'slider' || w.type === 'adjuster') {
      if (hasCh(w.ch)) list.push({ ch: w.ch, lo: num(w.min, 0), hi: num(w.max, 254), label: name, kind: 'axis' });
    } else if (w.type === 'button' || w.type === 'toggle') {
      if (hasCh(w.ch)) list.push({ ch: w.ch, lo: num(w.off, 0), hi: num(w.on, 1), label: name, kind: 'switch' });
    }
  }
  return list;
}
