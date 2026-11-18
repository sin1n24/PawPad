// シミュレーター本体。送信パケットを仮想ファームで受け、土俵の上のロボットを動かす。
// 走行に使えるチャンネルが無いパネルでは、部品ベンチ（LEDとサーボの表示）に切り替える。
import { VirtualFirmware, inferDriveMap, makeNormalizer, driveCommand } from './firmware.js';
import { World, DT, LEVELS, ARMS } from './world.js';
import { Renderer } from './render.js';
import { channelRanges, buzz } from '../widgets.js';

const BEST_KEY = 'pawpad.sim.best.v1';
const PREF_KEY = 'pawpad.sim.pref.v1';
const MODES = [
  ['battle', '対戦'],
  ['slalom', 'スラローム'],
  ['free', 'フリー'],
];

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 保存できなくても遊べる */
  }
}

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class Simulator {
  /**
   * canvas: 土俵を描く先  hud: 上の帯  banner: 中央の表示
   * notify(bytes): 仮想ロボットから画面へ値を返す口
   */
  constructor({ canvas, hud, banner, notify }) {
    this.canvas = canvas;
    this.hud = hud;
    this.banner = banner;
    this.notify = notify;
    this.firmware = new VirtualFirmware();
    this.renderer = new Renderer(canvas);
    this.kind = null; // 'drive' | 'bench'
    this.frame = null;
    this.acc = 0;
    this.last = 0;
    const pref = load(PREF_KEY, {});
    this.mode = MODES.some(([m]) => m === pref.mode) ? pref.mode : 'battle';
    this.level = Number.isInteger(pref.level) && LEVELS[pref.level] ? pref.level : 0;
    this.arm = Math.max(0, ARMS.findIndex((a) => a.id === pref.arm));
    this.best = load(BEST_KEY, null);
    this.loop = (t) => this.tick(t);
  }

  get running() {
    return this.kind !== null;
  }

  /** パネルに合わせて始める。'drive' か 'bench' を返す */
  start(panel) {
    this.stop();
    this.panel = panel;
    this.firmware.reset();
    this.map = inferDriveMap(panel);
    this.normalize = makeNormalizer(panel);
    this.kind = this.map ? 'drive' : 'bench';
    if (this.kind === 'drive') {
      this.world = this.makeWorld();
      this.buildDriveHud();
      this.last = 0;
      this.acc = 0;
      this.frame = requestAnimationFrame(this.loop);
    } else {
      this.buildBench();
      this.benchTimer = setInterval(() => this.benchSensors(), 100);
    }
    return this.kind;
  }

  stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    clearInterval(this.benchTimer);
    this.frame = null;
    this.kind = null;
    this.world = null;
    this.hud.replaceChildren();
    this.banner.replaceChildren();
    this.banner.hidden = true;
    this.bannerKey = undefined;
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /** PawPad が送った19バイトがここに届く（実機ならBLEで飛ぶもの） */
  receive(bytes) {
    this.firmware.receive(bytes);
    if (this.kind === 'bench') this.paintBench();
  }

  // ───────── 走行シミュレーター ─────────
  buildDriveHud() {
    const modes = h('div', 'sim-modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', '練習の種類');
    for (const [id, name] of MODES) {
      const b = h('button', 'sim-chip', name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(id === this.mode));
      b.addEventListener('click', () => this.setMode(id));
      modes.append(b);
    }
    this.info = h('div', 'sim-info');
    this.info.setAttribute('aria-live', 'off');
    const right = h('div', 'sim-tools');
    const arm = h('button', 'sim-chip', `アーム: ${ARMS[this.arm].name}`);
    arm.type = 'button';
    arm.title = 'アームの形を変える（四角柱の本数・幅・長さ）';
    arm.addEventListener('click', () => {
      this.arm = (this.arm + 1) % ARMS.length;
      this.savePref();
      this.restart();
    });
    right.append(arm);
    if (this.mode === 'battle') {
      const level = h('button', 'sim-chip', `CPU: ${LEVELS[this.level].name}`);
      level.type = 'button';
      level.addEventListener('click', () => {
        this.level = (this.level + 1) % LEVELS.length;
        this.savePref();
        this.restart();
      });
      right.append(level);
    }
    const retry = h('button', 'sim-chip', 'やり直す');
    retry.type = 'button';
    retry.addEventListener('click', () => this.restart());
    right.append(retry);
    this.hud.replaceChildren(modes, this.info, right);
    this.paintInfo();
    this.showBanner(this.world.phase === 'countdown' ? '3' : null);
  }

  savePref() {
    save(PREF_KEY, { mode: this.mode, level: this.level, arm: ARMS[this.arm].id });
  }

  makeWorld() {
    return new World(this.mode, { level: this.level, arm: this.arm, seed: (Date.now() & 0xffff) | 1 });
  }

  setMode(mode) {
    this.mode = mode;
    this.savePref();
    this.restart();
  }

  restart() {
    this.world = this.makeWorld();
    this.renderer.particles = [];
    this.renderer.confetti = [];
    this.buildDriveHud();
  }

  paintInfo() {
    const w = this.world;
    let text = '';
    if (w.mode === 'battle') text = `あなた ${w.score.player} － ${w.score.cpu} CPU（2本先取）`;
    else if (w.mode === 'slalom') {
      const best = this.best ? `　ベスト ${this.best.toFixed(2)}秒` : '';
      const pen = w.penalty ? `（コーン +${w.penalty}秒）` : '';
      text = `${w.clock.toFixed(1)}秒 ${pen}　ゲート ${Math.min(w.gateIndex + 1, w.gates.length)}/${w.gates.length}${best}`;
    } else text = '箱やコーンを押して練習しよう';
    if (this.info.textContent !== text) this.info.textContent = text;
  }

  showBanner(text, { sub = '', button = false } = {}) {
    const key = `${text}|${sub}|${button}`;
    if (this.bannerKey === key) return;
    this.bannerKey = key;
    this.banner.replaceChildren();
    this.banner.hidden = text === null;
    if (text === null) return;
    this.banner.append(h('div', 'sim-banner-text', text));
    if (sub) this.banner.append(h('div', 'sim-banner-sub', sub));
    if (button) {
      const b = h('button', 'btn primary', 'もう一度');
      b.type = 'button';
      b.addEventListener('click', () => this.restart());
      this.banner.append(b);
    }
  }

  tick(now) {
    this.frame = requestAnimationFrame(this.loop);
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    this.acc += dt;
    const w = this.world;
    while (this.acc >= DT) {
      w.setPlayerCommand(driveCommand(this.firmware, this.map, this.normalize));
      w.step(DT);
      this.acc -= DT;
    }

    for (const e of w.takeEvents()) {
      if (e.type === 'bump') {
        this.renderer.addDust(e.x, e.y, e.impulse);
        if (e.bodies.includes(w.player) && e.impulse > 0.02) buzz(Math.min(40, 10 + e.impulse * 400));
      } else if (e.type === 'fall') {
        this.renderer.shake = 1;
        if (e.body === w.player) buzz([30, 40, 60]);
      } else if (e.type === 'penalty') {
        buzz(25);
      } else if (e.type === 'gate') {
        buzz(10);
      } else if (e.type === 'result' && w.mode === 'battle') {
        if (e.result.winner === 'player') this.renderer.celebrate(e.result.final ? 140 : 50);
      } else if (e.type === 'result' && w.mode === 'slalom') {
        this.renderer.celebrate(e.result.time < (this.best ?? Infinity) ? 140 : 60);
        if (!this.best || e.result.time < this.best) {
          this.best = e.result.time;
          save(BEST_KEY, this.best);
          e.result.record = true;
        }
      }
    }

    if (w.phase === 'countdown') this.showBanner(String(Math.max(1, Math.ceil(w.countdown))));
    else if (w.phase === 'result') {
      const r = w.result;
      this.showBanner(r.text, { sub: r.record ? 'ベスト更新！' : '', button: !!r.final });
    } else if (w.mode === 'slalom' && !w.running && w.gateIndex === 0) {
      this.showBanner('スタート！', { sub: '走り出すと計測が始まります' });
    } else this.showBanner(null);

    this.paintInfo();
    this.renderer.skin = document.documentElement.dataset.skin ?? 'simple';
    this.renderer.color = document.documentElement.dataset.color ?? 'std';
    this.renderer.draw(w, dt);
  }

  // ───────── 部品ベンチ ─────────
  buildBench() {
    const title = h('div', 'sim-info', '仮想ロボット');
    const row = h('div', 'bench');
    this.benchParts = channelRanges(this.panel).map((range) => {
      const part = h('div', 'bench-part');
      const visual =
        range.kind === 'switch'
          ? h('span', 'bench-led')
          : (() => {
              const dial = h('span', 'bench-servo');
              dial.append(h('span', 'bench-horn'));
              return dial;
            })();
      const label = h('span', 'bench-label', `ch${range.ch}`);
      const value = h('span', 'bench-value', '–');
      part.title = range.label;
      part.append(visual, label, value);
      row.append(part);
      return { range, visual, value };
    });
    this.hud.replaceChildren(title, row);
    this.sensorPhase = 0;
    this.paintBench();
  }

  paintBench() {
    for (const { range, visual, value } of this.benchParts ?? []) {
      const v = this.firmware.read(range.ch, null);
      if (v === null) continue;
      value.textContent = v;
      if (range.kind === 'switch') visual.classList.toggle('on', v === range.hi);
      else {
        const n = this.normalize(range.ch, v); // -1〜1
        visual.firstChild.style.transform = `rotate(${n * 90}deg)`;
      }
    }
  }

  /** モニター用に、センサー値のふりをした値を返す（公式ライブラリの write(ch, v) と同じ形） */
  benchSensors() {
    const seen = new Set();
    const monitors = (this.panel.widgets ?? []).filter(
      (w) => (w.type === 'monitor' || w.type === 'chart') && Number.isInteger(w.ch) && !seen.has(w.ch) && seen.add(w.ch),
    );
    if (!monitors.length) return;
    this.sensorPhase += 0.1;
    monitors.forEach((m, i) => {
      const lo = typeof m.min === 'number' ? m.min : 0;
      const hi = typeof m.max === 'number' ? m.max : 100;
      const wave = 0.5 + 0.35 * Math.sin(this.sensorPhase * (0.9 + i * 0.4)) + 0.08 * Math.sin(this.sensorPhase * 3.7);
      const v = Math.max(0, Math.min(254, Math.round(lo + wave * (hi - lo))));
      const packet = new Uint8Array(19);
      for (let k = 0; k < 9; k++) packet[2 * k] = 0xff;
      packet[0] = m.ch;
      packet[1] = v;
      let cs = 0;
      for (let k = 0; k < 18; k++) cs ^= packet[k];
      packet[18] = cs;
      this.notify(packet);
    });
  }
}
