// 書き込み画面: 機体名の設定ブロックと、チップごとのファームの選び方
import test from 'node:test';
import assert from 'node:assert/strict';
import { configBlock, nameError, joinName, firmwareFor, CONFIG_OFFSET, CONFIG_SIZE } from '../js/fwconfig.js';

test('設定ブロック: ファームの loadConfig と同じ形（PAWCFG1 + 名前 + \\0、残りは 0xFF）', () => {
  const b = configBlock('MiniKawa3');
  assert.equal(b.length, CONFIG_SIZE);
  assert.equal(CONFIG_OFFSET, 0xe000);
  assert.equal(new TextDecoder().decode(b.slice(0, 8)), 'PAWCFG1\0');
  assert.equal(new TextDecoder().decode(b.slice(8, 17)), 'MiniKawa3');
  assert.equal(b[17], 0);
  assert.ok(b.slice(18).every((v) => v === 0xff));
});

test('機体名: 英数字と - _、24文字まで', () => {
  assert.equal(nameError('MiniKawa12'), null);
  assert.equal(nameError('Robo_A-1'), null);
  assert.ok(nameError(''));
  assert.ok(nameError('ミニかわ'));
  assert.ok(nameError('Mini Kawa'));
  assert.ok(nameError('x'.repeat(25)));
  assert.throws(() => configBlock('a b'));
  assert.equal(joinName(' MiniKawa ', 7), 'MiniKawa7');
  assert.equal(joinName('MiniKawa', ''), 'MiniKawa');
});

test('チップに合うファームを選ぶ（ESP32 と ESP32-S3 だけ）', () => {
  assert.match(firmwareFor('ESP32').file, /esp32\.bin$/);
  assert.match(firmwareFor('ESP32-S3').file, /esp32s3\.bin$/);
  assert.equal(firmwareFor('ESP32-C3'), null);
  assert.equal(firmwareFor('ESP8266'), null);
});
