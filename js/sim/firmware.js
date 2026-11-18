// 仮想ファームウェア。
// 公式Arduinoライブラリ(UGOKU-Pad_Controller)の受信処理と同じ手順でパケットを読み、
// チャンネルの値を「左右の車輪とアーム」の指令に直す。
import { channelRanges } from '../widgets.js';

const PACKET_LEN = 19;

export class VirtualFirmware {
  constructor() {
    this.cached = new Map();
    this.packets = 0;
    this.rejected = 0;
  }

  /** ライブラリの readPacket() と同じ: 長さ19・XOR一致のときだけ取り込む。値0xFFは無視 */
  receive(bytes) {
    if (!bytes || bytes.length !== PACKET_LEN) {
      this.rejected++;
      return false;
    }
    let cs = 0;
    for (let i = 0; i < PACKET_LEN - 1; i++) cs ^= bytes[i];
    if (cs !== bytes[PACKET_LEN - 1]) {
      this.rejected++;
      return false;
    }
    for (let i = 0; i < 9; i++) {
      const ch = bytes[2 * i];
      const val = bytes[2 * i + 1];
      if (ch < 255 && val !== 0xff) this.cached.set(ch, val);
    }
    this.packets++;
    return true;
  }

  /** ライブラリの read(ch, fallback) と同じ */
  read(ch, fallback = 0xff) {
    return this.cached.has(ch) ? this.cached.get(ch) : fallback;
  }

  reset() {
    this.cached.clear();
  }
}

/**
 * パネルから「どのチャンネルが何を動かすか」を決める。
 * panel.sim があればそれを使い、無ければ部品の並びから推定する。
 *   { drive: 'mix',  turn, throttle, arm }  スティック1本（左右＝旋回、前後＝前進）
 *   { drive: 'tank', left, right, arm }     左右の車輪を別々に
 * 走行に使えるチャンネルが無ければ null（→ 部品ベンチ表示）
 */
export function inferDriveMap(panel) {
  if (panel.sim && (panel.sim.drive === 'mix' || panel.sim.drive === 'tank')) return { ...panel.sim };
  const widgets = panel.widgets ?? [];
  const isCh = (c) => Number.isInteger(c);
  const used = new Set();
  let map = null;

  const both = widgets.find((w) => w.type === 'joystick' && isCh(w.chX) && isCh(w.chY));
  if (both) {
    map = { drive: 'mix', turn: both.chX, throttle: both.chY };
    used.add(both.chX).add(both.chY);
  } else {
    const singles = widgets
      .filter((w) => (w.type === 'joystick' && isCh(w.chY) && !isCh(w.chX)) || (w.type === 'slider' && w.spring && w.dir !== 'h'))
      .map((w) => (w.type === 'joystick' ? w.chY : w.ch));
    const sticks = widgets.filter((w) => w.type === 'joystick' && isCh(w.chY) && !isCh(w.chX)).map((w) => w.chY);
    const pair = sticks.length >= 2 ? sticks : singles;
    if (pair.length >= 2) {
      map = { drive: 'tank', left: pair[0], right: pair[1] };
      used.add(pair[0]).add(pair[1]);
    }
  }
  if (!map) return null;

  const armSlider = widgets.find((w) => w.type === 'slider' && isCh(w.ch) && !used.has(w.ch));
  const armButton = widgets.find((w) => w.type === 'button' && isCh(w.ch) && !used.has(w.ch));
  if (armSlider) map.arm = armSlider.ch;
  else if (armButton) map.arm = armButton.ch;
  return map;
}

/** チャンネルの値を -1〜1 に直す関数を作る（範囲はパネルの設定から） */
export function makeNormalizer(panel) {
  const ranges = new Map(channelRanges(panel).map((r) => [r.ch, r]));
  return (ch, value) => {
    const r = ranges.get(ch);
    if (!r) return Math.max(-1, Math.min(1, (value - 128) / 126));
    if (r.kind === 'switch') return value === r.hi ? 1 : 0;
    const mid = (r.lo + r.hi) / 2;
    const half = (r.hi - r.lo) / 2 || 1;
    return Math.max(-1, Math.min(1, (value - mid) / half));
  };
}

/**
 * 仮想ファームの「loop()」: 受信済みの値から車輪とアームの指令を作る。
 * ミニかわロボのサンプル（MiniLeopard）と同じく、車輪には (前後 ± 左右) / 2 を出す。
 * スティックをいっぱいに倒しても、車輪は最大の半分で回る。
 */
export function driveCommand(firmware, map, normalize) {
  const get = (ch) => (Number.isInteger(ch) && firmware.cached.has(ch) ? normalize(ch, firmware.cached.get(ch)) : 0);
  let left;
  let right;
  if (map.drive === 'tank') {
    left = get(map.left) / 2;
    right = get(map.right) / 2;
  } else {
    const t = get(map.throttle);
    const s = get(map.turn);
    left = (t + s) / 2;
    right = (t - s) / 2;
  }
  return { left, right, arm: Math.max(0, get(map.arm)) };
}
