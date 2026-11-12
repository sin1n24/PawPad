// UGOKU Pad 互換プロトコル（BLE）
// 1パケット = 19バイト固定: (ch, value) × 9組 + XORチェックサム1バイト
// ch 0xFF = 未使用スロット / value 0xFF = 「未受信」扱いなので実値には使わない

export const SERVICE_UUID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
export const CHARACTERISTIC_UUID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';

export const PACKET_LEN = 19;
export const PAIRS_PER_PACKET = 9;
export const UNUSED = 0xff;
export const MAX_CHANNEL = 254;
export const MAX_VALUE = 254;
export const SEND_INTERVAL_MS = 50;

/** 送信値を 0〜254 の整数に丸める（0xFF は予約値なので出さない） */
export function clampValue(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_VALUE, Math.max(0, n));
}

export function isValidChannel(ch) {
  return Number.isInteger(ch) && ch >= 0 && ch <= MAX_CHANNEL;
}

export function checksum(bytes) {
  let x = 0;
  for (let i = 0; i < PACKET_LEN - 1; i++) x ^= bytes[i];
  return x;
}

/** [[ch, value], ...]（最大9組）から19バイトのパケットを作る */
export function buildPacket(pairs) {
  if (pairs.length > PAIRS_PER_PACKET) {
    throw new RangeError(`1パケットに入るのは${PAIRS_PER_PACKET}組までです`);
  }
  const packet = new Uint8Array(PACKET_LEN).fill(UNUSED);
  pairs.forEach(([ch, value], i) => {
    if (!isValidChannel(ch)) throw new RangeError(`不正なチャンネル: ${ch}`);
    packet[2 * i] = ch;
    packet[2 * i + 1] = clampValue(value);
  });
  packet[PACKET_LEN - 1] = checksum(packet);
  return packet;
}

/** 19バイトのパケットを [[ch, value], ...] に分解する。壊れていれば null */
export function parsePacket(bytes) {
  if (!bytes || bytes.length !== PACKET_LEN) return null;
  if (checksum(bytes) !== bytes[PACKET_LEN - 1]) return null;
  const pairs = [];
  for (let i = 0; i < PAIRS_PER_PACKET; i++) {
    const ch = bytes[2 * i];
    if (ch === UNUSED) continue;
    pairs.push([ch, bytes[2 * i + 1]]);
  }
  return pairs;
}

/** 通知を19バイト単位に区切って解釈する（分割されて届いた場合にも対応） */
export class PacketParser {
  constructor() {
    this.buffer = [];
  }

  push(bytes) {
    // ちょうど1パケットで届いたら、溜まった端数は捨てて同期を取り直す
    if (bytes.length === PACKET_LEN) {
      this.buffer.length = 0;
      return parsePacket(bytes) ?? [];
    }
    this.buffer.push(...bytes);
    const out = [];
    while (this.buffer.length >= PACKET_LEN) {
      const chunk = Uint8Array.from(this.buffer.splice(0, PACKET_LEN));
      const pairs = parsePacket(chunk);
      if (pairs) out.push(...pairs);
    }
    return out;
  }

  reset() {
    this.buffer.length = 0;
  }
}

/**
 * 送信キュー。変化したチャンネルだけを 50ms ごとに1パケットへまとめる。
 * - Write Without Response は取りこぼしても再送されないため、確定値を repeat 回送る
 * - 9チャンネルを超える分は次の周期へ回す（同一周期に2パケット送ると
 *   ファーム側が前のパケットを読み落とすため）
 */
export class SendQueue {
  constructor({ repeat = 3 } = {}) {
    this.repeat = repeat;
    this.values = new Map(); // ch -> 最新値
    this.pending = new Map(); // ch -> 残り送信回数
  }

  /** 値を設定する。変化があれば true */
  set(ch, value) {
    if (!isValidChannel(ch)) return false;
    const v = clampValue(value);
    if (this.values.get(ch) === v) return false;
    this.values.set(ch, v);
    this.pending.set(ch, this.repeat);
    return true;
  }

  get(ch) {
    return this.values.get(ch);
  }

  /** 保持している全チャンネルを送り直す（接続直後・再接続時の同期用） */
  resendAll() {
    for (const ch of this.values.keys()) this.pending.set(ch, this.repeat);
  }

  hasPending() {
    return this.pending.size > 0;
  }

  /** 次に送るパケット。送るものが無ければ null */
  nextPacket() {
    if (this.pending.size === 0) return null;
    const pairs = [];
    for (const ch of [...this.pending.keys()].slice(0, PAIRS_PER_PACKET)) {
      pairs.push([ch, this.values.get(ch)]);
      const left = this.pending.get(ch) - 1;
      this.pending.delete(ch);
      // 残りがあれば末尾へ回し、10ch以上でも順番に行き渡るようにする
      if (left > 0) this.pending.set(ch, left);
    }
    return buildPacket(pairs);
  }

  clear() {
    this.values.clear();
    this.pending.clear();
  }
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
