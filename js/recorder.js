// 操作の記録と再生。「どのチャンネルがいつ何の値になったか」を時刻つきで覚える。
const MAX_SECONDS = 300;
const MAX_EVENTS = 30000;

export class Recorder extends EventTarget {
  /** now: 時計（テストで差し替えられる） */
  constructor({ now = () => performance.now() } = {}) {
    super();
    this.now = now;
    this.state = 'idle'; // idle | recording | playing
    this.events = []; // [秒, ch, 値]
    this.duration = 0;
    this.loop = false;
    this.cursor = 0;
    this.startedAt = 0;
    this.timer = null;
  }

  get hasData() {
    return this.events.length > 0;
  }

  /** 経過秒 */
  get position() {
    if (this.state === 'idle') return 0;
    return (this.now() - this.startedAt) / 1000;
  }

  change() {
    this.dispatchEvent(new Event('change'));
  }

  /** 記録を始める。snapshot は開始時点の [ch, 値] の一覧 */
  startRecording(snapshot = []) {
    this.stop();
    this.events = snapshot.map(([ch, v]) => [0, ch, v]);
    this.duration = 0;
    this.startedAt = this.now();
    this.state = 'recording';
    this.timer = setInterval(() => {
      if (this.position >= MAX_SECONDS) this.stop();
      else this.change();
    }, 100);
    this.change();
  }

  /** 操作を1つ記録する（記録中だけ） */
  capture(ch, value) {
    if (this.state !== 'recording' || this.events.length >= MAX_EVENTS) return;
    this.events.push([Math.round(this.position * 1000) / 1000, ch, value]);
  }

  /** 再生する。apply(ch, value) が出力先、done() は最後まで再生し終えたとき */
  play(apply, done) {
    if (!this.hasData) return;
    this.stop();
    this.apply = apply;
    this.done = done;
    this.cursor = 0;
    this.startedAt = this.now();
    this.state = 'playing';
    this.timer = setInterval(() => this.advance(), 20);
    this.advance();
    this.change();
  }

  advance() {
    if (this.state !== 'playing') return;
    const t = this.position;
    while (this.cursor < this.events.length && this.events[this.cursor][0] <= t) {
      const [, ch, value] = this.events[this.cursor++];
      this.apply(ch, value);
    }
    if (t >= this.duration && this.cursor >= this.events.length) {
      if (this.loop) {
        this.cursor = 0;
        this.startedAt = this.now();
      } else {
        const done = this.done;
        this.stop();
        done?.();
        return;
      }
    }
    this.change();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.state === 'recording') this.duration = Math.min(MAX_SECONDS, this.position);
    const was = this.state;
    this.state = 'idle';
    if (was !== 'idle') this.change();
  }

  clear() {
    this.stop();
    this.events = [];
    this.duration = 0;
    this.change();
  }

  toJSON(panelName = '') {
    return { format: 'pawpad-recording', version: 1, panel: panelName, duration: this.duration, events: this.events };
  }

  /** 保存したファイルから読み込む。形式が違えば例外 */
  load(data) {
    if (!data || data.format !== 'pawpad-recording' || !Array.isArray(data.events)) {
      throw new Error('PawPadの記録ファイルではありません');
    }
    const events = [];
    for (const e of data.events.slice(0, MAX_EVENTS)) {
      if (!Array.isArray(e) || e.length !== 3) throw new Error('記録の中身が壊れています');
      const [t, ch, v] = e;
      if (!(t >= 0) || !Number.isInteger(ch) || ch < 0 || ch > 254 || !Number.isInteger(v) || v < 0 || v > 254) {
        throw new Error('記録の中身が壊れています');
      }
      events.push([Math.min(t, MAX_SECONDS), ch, v]);
    }
    events.sort((a, b) => a[0] - b[0]);
    this.stop();
    this.events = events;
    const last = events.length ? events[events.length - 1][0] : 0;
    this.duration = Math.min(MAX_SECONDS, Math.max(Number(data.duration) || 0, last));
    this.change();
  }
}

export function formatTime(seconds) {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}
