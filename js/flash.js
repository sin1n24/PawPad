// ロボットに PawPad 標準ファームを書き込む。
// パソコンは Web Serial、Android は WebUSB（web-serial-polyfill）でつなぎ、esptool-js で書く。
import { ESPLoader, Transport } from '../vendor/esptool-js/esptool.js';
import { serial as usbSerial } from '../vendor/web-serial-polyfill/serial.js';
import { CONFIG_OFFSET, configBlock, firmwareFor, joinName, nameError } from './fwconfig.js';

const $ = (id) => document.getElementById(id);
const NAME_KEY = 'pawpad.flash.name';
let busy = false; // 書き込み中

// ───────── 名前 ─────────
function currentName() {
  return joinName($('inBase').value, $('inNum').value);
}

function paintName() {
  const name = currentName();
  $('outName').textContent = name || '（名前なし）';
  const err = nameError(name);
  $('nameError').textContent = err ?? '';
  $('nameError').hidden = !err;
  $('btnFlash').disabled = !!err || busy;
  return !err;
}

try {
  const saved = JSON.parse(localStorage.getItem(NAME_KEY) ?? 'null');
  if (saved) {
    $('inBase').value = saved.base ?? 'MiniKawa';
    // 続けて何台も書くときのために、前回の次の番号を入れておく
    if (Number.isInteger(saved.num)) $('inNum').value = saved.num + 1;
  }
} catch {
  /* 覚えていなくても書き込める */
}

// ───────── つなぎ方 ─────────
function serialApi() {
  if ('serial' in navigator) return { api: navigator.serial, kind: 'Web Serial' };
  if ('usb' in navigator) return { api: usbSerial, kind: 'WebUSB' };
  return null;
}

function showUnsupported() {
  const box = $('unsupported');
  const ua = navigator.userAgent;
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (!window.isSecureContext) box.textContent = 'USBでの書き込みは https:// のページでだけ使えます。';
  else if (apple) box.textContent = 'iPhone・iPad のブラウザはUSBの通信に対応していないので、書き込めません。パソコンかAndroidスマホの Chrome を使ってください。';
  else box.textContent = 'このブラウザはUSBの通信に対応していません。パソコンかAndroidスマホの Chrome または Edge で開いてください。';
  box.hidden = false;
  $('btnFlash').disabled = true;
}

// ───────── 書き込み ─────────
const log = (text) => {
  const box = $('log');
  box.textContent += `${text}\n`;
  box.scrollTop = box.scrollHeight;
};
const terminal = {
  clean: () => ($('log').textContent = ''),
  writeLine: (data) => log(data),
  write: (data) => {
    $('log').textContent += data;
  },
};
const setState = (text, kind = '') => {
  $('state').textContent = text;
  $('state').className = `state ${kind}`;
};
const setBar = (ratio) => ($('bar').style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`);

async function fetchBytes(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`ファームを読み込めませんでした（${res.status}）`);
  return new Uint8Array(await res.arrayBuffer());
}

async function flash() {
  if (!paintName()) return;
  const name = currentName();
  const way = serialApi();
  if (!way) return showUnsupported();
  busy = true;
  paintName();
  setBar(0);
  terminal.clean();
  let transport = null;
  try {
    setState('ロボットを選んでください…');
    let port;
    try {
      port = await way.api.requestPort({});
    } catch (err) {
      if (err?.name === 'NotFoundError') {
        setState('');
        return;
      }
      throw err;
    }
    log(`接続方法: ${way.kind}`);
    transport = new Transport(port, false);
    // WebUSB（スマホ）は速さの指定が効かないことがあるので控えめに
    const loader = new ESPLoader({ transport, baudrate: way.kind === 'WebUSB' ? 115200 : 460800, terminal });
    setState('ロボットとやりとりしています…');
    const desc = await loader.main();
    const family = loader.chip.CHIP_NAME;
    log(`チップ: ${desc}`);
    const fw = firmwareFor(family);
    if (!fw) throw new Error(`このチップ（${family}）には対応していません。ATOM（ESP32）か AtomS3 系（ESP32-S3）を使ってください`);
    setState(`${family} 用のファームを用意しています…`);
    const image = await fetchBytes(fw.file);
    const config = configBlock(name);
    const total = image.length + config.length;
    setState(`書き込んでいます（${name}）…`);
    await loader.writeFlash({
      fileArray: [
        { data: image, address: 0 },
        // 機体名は、ファーム本体（0xE000 は空き）のあとで上書きする
        { data: config, address: CONFIG_OFFSET },
      ],
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (index, written) => setBar(((index === 0 ? 0 : image.length) + written) / total),
    });
    setBar(1);
    await loader.after('hard_reset');
    try {
      localStorage.setItem(NAME_KEY, JSON.stringify({ base: $('inBase').value.trim(), num: $('inNum').value === '' ? null : Number($('inNum').value) }));
    } catch {
      /* 覚えられなくてもよい */
    }
    setState(`できました。「${name}」として起動します。USBを抜いて、電池でつないでください。`, 'ok');
    if (Number.isInteger(Number($('inNum').value)) && $('inNum').value !== '') $('inNum').value = Number($('inNum').value) + 1;
  } catch (err) {
    log(String(err?.stack ?? err));
    setState(`書き込めませんでした：${err?.message ?? err}`, 'ng');
  } finally {
    try {
      await transport?.disconnect();
    } catch {
      /* もう切れている */
    }
    busy = false;
    paintName();
  }
}

$('inBase').addEventListener('input', paintName);
$('inNum').addEventListener('input', paintName);
$('btnFlash').addEventListener('click', flash);
paintName();
if (!serialApi() || !window.isSecureContext) showUnsupported();

// 動作確認用
window.pawpadFlash = { currentName, firmwareFor };
