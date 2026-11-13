// 機体ごとのQRコードを並べて印刷するページ
import { PRESETS, DEFAULT_PRESET, readHash, shareUrl } from './panels.js';

const $ = (id) => document.getElementById(id);
const PAW =
  '<svg viewBox="0 0 100 100" aria-hidden="true"><ellipse cx="50" cy="66" rx="24" ry="19"/><ellipse cx="21" cy="42" rx="9" ry="12" transform="rotate(-18 21 42)"/><ellipse cx="40" cy="26" rx="9.5" ry="13" transform="rotate(-6 40 26)"/><ellipse cx="60" cy="26" rx="9.5" ry="13" transform="rotate(6 60 26)"/><ellipse cx="79" cy="42" rx="9" ry="12" transform="rotate(18 79 42)"/></svg>';

let source = { panel: structuredClone(PRESETS[DEFAULT_PRESET]), presetId: DEFAULT_PRESET };
try {
  const fromHash = readHash(location.hash);
  if (fromHash?.panel) source = fromHash;
} catch (err) {
  $('error').textContent = `URLのパネルを読めなかったので、標準のパネルで作ります（${err.message}）`;
  $('error').hidden = false;
}

const appUrl = new URL('./', location.href).href;
$('panelName').textContent = `パネル: ${source.panel.name ?? ''}`;
$('inPrefix').value = source.panel.prefix || 'Robo';

function clampInt(input, lo, hi, fallback) {
  const n = Math.round(Number(input.value));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

function render() {
  const prefix = $('inPrefix').value.trim();
  const start = clampInt($('inStart'), 0, 9999, 1);
  const count = clampInt($('inCount'), 1, 120, 12);
  const sheet = $('sheet');
  sheet.style.setProperty('--cols', $('inCols').value);
  sheet.replaceChildren();
  $('error').hidden = true;

  for (let i = 0; i < count; i++) {
    const name = `${prefix}${start + i}`;
    const url = shareUrl(appUrl, { presetId: source.presetId, panel: source.panel, name });
    const card = document.createElement('section');
    card.className = 'card';

    const title = document.createElement('div');
    title.className = 'name';
    title.textContent = name;

    const qrBox = document.createElement('div');
    qrBox.className = 'qr';
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      qrBox.innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
    } catch {
      $('error').textContent = 'パネルが大きすぎてQRコードにできません。部品を減らすか、プリセットを使ってください。';
      $('error').hidden = false;
      return;
    }
    card.append(title, qrBox);

    if ($('inSteps').checked) {
      const steps = document.createElement('ol');
      for (const text of ['ロボットの電源を入れる', 'QRコードを読む（Android・パソコン）', `「接続」を押して ${name} を選ぶ`]) {
        const li = document.createElement('li');
        li.textContent = text;
        steps.append(li);
      }
      const foot = document.createElement('div');
      foot.className = 'foot';
      foot.textContent = 'iPhone・iPad はアプリ「UGOKU Pad」で';
      card.append(steps, foot);
    }
    const brand = document.createElement('div');
    brand.className = 'brand';
    brand.innerHTML = `${PAW}<span>PawPad</span>`;
    card.append(brand);
    sheet.append(card);
  }
}

for (const id of ['inPrefix', 'inStart', 'inCount', 'inCols', 'inSteps']) $(id).addEventListener('input', render);
$('btnPrint').addEventListener('click', () => window.print());
render();
