// PawPad 標準ファームの設定（機体名）を、書き込み用の4KBの塊にする。
// ファーム側（firmware/atom/src/main.cpp の loadConfig）と同じ形:
//   0〜7: "PAWCFG1\0"  8〜39: 機体名（\0 終わり、31文字まで）  残り: 0xFF（消去済みのフラッシュと同じ）

export const CONFIG_OFFSET = 0xe000;
export const CONFIG_SIZE = 0x1000;
export const NAME_MAX = 24;

/** 機体名の誤りを返す（問題なければ null） */
export function nameError(name) {
  if (!name) return '名前を入れてください';
  if (name.length > NAME_MAX) return `${NAME_MAX}文字までにしてください`;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return '英数字と - _ だけ使えます';
  return null;
}

/** 名前の頭と番号から機体名を作る（番号が空なら頭だけ） */
export function joinName(base, num) {
  const n = String(num ?? '').trim();
  return `${String(base ?? '').trim()}${n}`;
}

export function configBlock(name) {
  const err = nameError(name);
  if (err) throw new Error(err);
  const block = new Uint8Array(CONFIG_SIZE).fill(0xff);
  block.set(new TextEncoder().encode('PAWCFG1\0'), 0);
  const bytes = new TextEncoder().encode(name);
  block.set(bytes, 8);
  block[8 + bytes.length] = 0;
  return block;
}

/**
 * チップの種類（esptool-js の chip.CHIP_NAME: "ESP32" / "ESP32-S3" / "ESP32-C3" …）から、使うファームを選ぶ。
 * 対応しなければ null
 */
export function firmwareFor(family) {
  if (family === 'ESP32-S3') return { file: 'firmware/bin/pawpad-atom-esp32s3.bin', family };
  if (family === 'ESP32') return { file: 'firmware/bin/pawpad-atom-esp32.bin', family };
  return null;
}
