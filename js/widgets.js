// 操作ウィジェット。各ウィジェットは { el, neutral(), sync(), onValue(ch, v) } を返す
import { clampValue } from './protocol.js';

const PAW_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <ellipse cx="50" cy="66" rx="24" ry="19"/>
  <ellipse cx="21" cy="42" rx="9" ry="12" transform="rotate(-18 21 42)"/>
  <ellipse cx="40" cy="26" rx="9.5" ry="13" transform="rotate(-6 40 26)"/>
  <ellipse cx="60" cy="26" rx="9.5" ry="13" transform="rotate(6 60 26)"/>
  <ellipse cx="79" cy="42" rx="9" ry="12" transform="rotate(18 79 42)"/>
</svg>`;

const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback);
const clamp01 = (r) => Math.min(1, Math.max(0, r));
const hasCh = (ch) => Number.isInteger(ch) && ch >= 0 && ch <= 254;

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
  label.textContent = cfg.label ?? '';
  const readout = el('span', 'w-readout');
  label.append(readout);
  root.append(label);
  return { root, readout };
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
  return { cancel: () => (pointerId = null) };
}

function rateToValue(rate, min, max, invert) {
  const r = invert ? 1 - rate : rate;
  return clampValue(min + r * (max - min));
}

// ───────── ジョイスティック ─────────
function joystick(cfg, out) {
  const { root, readout } = shell(cfg, 'joystick');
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

  const emit = () => {
    const vx = rateToValue(rx, min, max, cfg.invertX);
    const vy = rateToValue(ry, min, max, cfg.invertY);
    if (hasCh(chX)) out(chX, vx);
    if (hasCh(chY)) out(chY, vy);
    knob.style.setProperty('--kx', (rx - 0.5) * 2);
    knob.style.setProperty('--ky', (ry - 0.5) * 2);
    readout.textContent = [hasCh(chX) ? vx : null, hasCh(chY) ? vy : null].filter((v) => v !== null).join(' , ');
  };

  trackDrag(area, {
    start: () => {
      startRx = rx;
      startRy = ry;
      root.classList.add('active');
    },
    move: (dx, dy) => {
      // ノブの移動量と指の移動量を1:1に合わせる（ノブの可動域 = 台座の28%）
      const travel = Math.max(1, base.getBoundingClientRect().width * 0.28);
      if (hasCh(chX)) rx = clamp01(startRx + dx / (2 * travel));
      if (hasCh(chY)) ry = clamp01(startRy - dy / (2 * travel));
      emit();
    },
    end: () => {
      root.classList.remove('active');
      if (spring) {
        rx = 0.5;
        ry = 0.5;
        emit();
      }
    },
  });

  emit();
  return {
    el: root,
    sync: emit,
    neutral: () => {
      if (!spring) return;
      rx = 0.5;
      ry = 0.5;
      emit();
    },
  };
}

// ───────── スライダー ─────────
function slider(cfg, out) {
  const { root, readout } = shell(cfg, 'slider');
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

  const emit = () => {
    const v = rateToValue(rate, min, max, cfg.invert);
    out(cfg.ch, v);
    track.style.setProperty('--r', rate);
    readout.textContent = v;
  };

  trackDrag(track, {
    start: () => {
      startRate = rate;
      root.classList.add('active');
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
    sync: emit,
    neutral: () => {
      if (!cfg.spring) return;
      rate = initRate;
      emit();
    },
  };
}

// ───────── ボタン（押している間だけON） ─────────
function button(cfg, out) {
  const { root } = shell(cfg, 'button');
  const on = num(cfg.on, 1);
  const off = num(cfg.off, 0);
  const face = el('button', 'btn-face');
  face.type = 'button';
  face.textContent = cfg.text ?? cfg.label ?? '';
  root.querySelector('.w-label').hidden = !cfg.text;
  root.append(face);

  const set = (pressed) => {
    root.classList.toggle('active', pressed);
    out(cfg.ch, pressed ? on : off);
  };
  trackDrag(face, { start: () => set(true), end: () => set(false) });
  face.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) set(true);
  });
  face.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') set(false);
  });

  set(false);
  return { el: root, sync: () => out(cfg.ch, root.classList.contains('active') ? on : off), neutral: () => set(false) };
}

// ───────── トグルスイッチ ─────────
function toggle(cfg, out) {
  const { root } = shell(cfg, 'toggle');
  const on = num(cfg.on, 1);
  const off = num(cfg.off, 0);
  let state = !!cfg.init;
  const face = el('button', 'tg-face', '<span class="tg-knob"></span>');
  face.type = 'button';
  face.setAttribute('role', 'switch');
  root.append(face);

  const emit = () => {
    face.setAttribute('aria-checked', String(state));
    root.classList.toggle('active', state);
    out(cfg.ch, state ? on : off);
  };
  face.addEventListener('click', () => {
    state = !state;
    emit();
  });

  emit();
  return { el: root, sync: emit, neutral: () => {} };
}

// ───────── アジャスタ（＋／−で刻む。トリム調整向け） ─────────
function adjuster(cfg, out) {
  const { root } = shell(cfg, 'adjuster');
  const min = num(cfg.min, 0);
  const max = num(cfg.max, 254);
  const step = num(cfg.step, 1);
  let value = Math.min(max, Math.max(min, num(cfg.init, Math.round((min + max) / 2))));

  const row = el('div', 'adj-row');
  const minus = el('button', 'adj-btn', '−');
  const display = el('output', 'adj-value');
  const plus = el('button', 'adj-btn', '＋');
  minus.type = plus.type = 'button';
  row.append(minus, display, plus);
  root.append(row);

  const emit = () => {
    display.textContent = value;
    out(cfg.ch, value);
  };
  const bump = (d) => {
    value = Math.min(max, Math.max(min, value + d));
    emit();
  };
  minus.addEventListener('click', () => bump(-step));
  plus.addEventListener('click', () => bump(step));

  emit();
  return { el: root, sync: emit, neutral: () => {} };
}

// ───────── モニター（機体から届いた値と推移） ─────────
function monitor(cfg) {
  const { root } = shell(cfg, 'monitor');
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
    sync: () => {},
    neutral: () => {},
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
  return { el: root, sync: () => {}, neutral: () => {} };
}

const FACTORIES = { joystick, slider, button, toggle, adjuster, monitor, label };

export const WIDGET_TYPES = Object.keys(FACTORIES);

/** 設定からウィジェットを作る。out(ch, value) が送信口 */
export function createWidget(cfg, out) {
  const factory = FACTORIES[cfg.type];
  if (!factory) {
    const root = el('section', 'widget w-text w-error');
    root.textContent = `未対応の種類: ${cfg.type}`;
    return { el: root, sync: () => {}, neutral: () => {} };
  }
  const safeOut = (ch, v) => {
    if (hasCh(ch)) out(ch, v);
  };
  return factory(cfg, safeOut);
}

/** パネルが使う出力チャンネルの一覧（重複検出・表示用） */
export function outputChannels(panel) {
  const list = [];
  for (const w of panel.widgets ?? []) {
    if (w.type === 'monitor' || w.type === 'label') continue;
    for (const ch of [w.ch, w.chX, w.chY]) if (hasCh(ch)) list.push(ch);
  }
  return list;
}
