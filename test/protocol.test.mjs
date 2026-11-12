// node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPacket, parsePacket, PacketParser, SendQueue, clampValue } from '../js/protocol.js';

// 公式Arduinoライブラリ(readPacket)と同じ受信処理。互換性の基準にする
function firmwareRead(packet) {
  if (packet.length !== 19) return { error: 'length' };
  let cs = 0;
  for (let i = 0; i < 18; i++) cs ^= packet[i];
  if (cs !== packet[18]) return { error: 'checksum' };
  const data = {};
  for (let i = 0; i < 9; i++) {
    const ch = packet[2 * i];
    const val = packet[2 * i + 1];
    if (ch < 255) data[ch] = val;
  }
  return { data };
}

test('パケットは19バイトで、空き枠は0xFF、末尾がXOR', () => {
  const p = buildPacket([[1, 128], [2, 30]]);
  assert.equal(p.length, 19);
  assert.deepEqual([...p.slice(0, 4)], [1, 128, 2, 30]);
  assert.ok([...p.slice(4, 18)].every((b) => b === 0xff));
  assert.equal(p[18], 1 ^ 128 ^ 2 ^ 30); // 0xFFが偶数個なので打ち消し合う
});

test('公式ライブラリの受信処理で読める', () => {
  const { data, error } = firmwareRead(buildPacket([[1, 2], [2, 254], [3, 128]]));
  assert.equal(error, undefined);
  assert.deepEqual(data, { 1: 2, 2: 254, 3: 128 });
});

test('値は0〜254に丸め、0xFFは送らない', () => {
  assert.equal(clampValue(255), 254);
  assert.equal(clampValue(999), 254);
  assert.equal(clampValue(-5), 0);
  assert.equal(clampValue(127.5), 128);
  assert.equal(clampValue(NaN), 0);
  assert.equal(buildPacket([[1, 255]])[1], 254);
});

test('10組以上・不正なチャンネルは拒否', () => {
  assert.throws(() => buildPacket(Array.from({ length: 10 }, (_, i) => [i, 0])));
  assert.throws(() => buildPacket([[255, 0]]));
});

test('機体からの通知（公式ライブラリのwriteChannel相当）を読める', () => {
  // writeChannel(5, 42): ch配列は先頭以外0xFF、値配列は先頭以外0
  const raw = new Uint8Array(19);
  for (let i = 0; i < 9; i++) {
    raw[2 * i] = 0xff;
    raw[2 * i + 1] = 0;
  }
  raw[0] = 5;
  raw[1] = 42;
  let cs = 0;
  for (let i = 0; i < 18; i++) cs ^= raw[i];
  raw[18] = cs;
  assert.deepEqual(parsePacket(raw), [[5, 42]]);
});

test('チェックサム不一致・長さ違いは捨てる', () => {
  const p = buildPacket([[1, 1]]);
  p[1] = 9;
  assert.equal(parsePacket(p), null);
  assert.equal(parsePacket(new Uint8Array(18)), null);
});

test('分割されて届いた通知も組み立てる', () => {
  const parser = new PacketParser();
  const p = buildPacket([[7, 70]]);
  assert.deepEqual(parser.push(p.slice(0, 10)), []);
  assert.deepEqual(parser.push(p.slice(10)), [[7, 70]]);
});

test('送信キュー: 変化したチャンネルだけを送り、確定値を3回送る', () => {
  const q = new SendQueue({ repeat: 3 });
  assert.equal(q.nextPacket(), null);
  q.set(1, 100);
  q.set(1, 128); // 同じ周期内の上書きは最新値だけ
  for (let i = 0; i < 3; i++) assert.deepEqual(firmwareRead(q.nextPacket()).data, { 1: 128 });
  assert.equal(q.nextPacket(), null);
  assert.equal(q.set(1, 128), false); // 変化なしは送らない
  assert.equal(q.nextPacket(), null);
});

test('送信キュー: 10ch以上は周期をまたいで全チャンネルに行き渡る', () => {
  const q = new SendQueue({ repeat: 1 });
  for (let ch = 0; ch < 12; ch++) q.set(ch, ch + 10);
  const first = firmwareRead(q.nextPacket()).data;
  const second = firmwareRead(q.nextPacket()).data;
  assert.equal(Object.keys(first).length, 9);
  assert.equal(Object.keys(second).length, 3);
  assert.deepEqual({ ...first, ...second }, Object.fromEntries(Array.from({ length: 12 }, (_, c) => [c, c + 10])));
  assert.equal(q.nextPacket(), null);
});

test('送信キュー: resendAllで全チャンネルを送り直す（接続直後の同期）', () => {
  const q = new SendQueue({ repeat: 1 });
  q.set(1, 128);
  q.set(3, 90);
  q.nextPacket();
  q.resendAll();
  assert.deepEqual(firmwareRead(q.nextPacket()).data, { 1: 128, 3: 90 });
});
