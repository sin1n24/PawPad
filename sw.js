// 会場の電波が悪くても、一度開いた端末では動くようにする。
// ネットワーク優先・失敗時だけキャッシュ（更新が古いまま残らない）
const CACHE = 'pawpad-v10';
const SHELL = [
  './',
  'index.html',
  'manual.html',
  'manual/01-open.png',
  'manual/02-driving.png',
  'manual/03-menu.png',
  'manual/04-share.png',
  'manual/05-sample.png',
  'manual/06-custom.png',
  'manual/07-record.png',
  'manual/08-tune.png',
  'manual/09-sheet.png',
  'manual/10-rich.png',
  'manual/11-rich-sim.png',
  'manual/12-chic.png',
  'manual/13-chic-sim.png',
  'manual/sim-battle.png',
  'manual/sim-slalom.png',
  'manual/sim-free.png',
  'manual/sim-bench.png',
  'manual/sim-portrait.png',
  'style.css',
  'rich.css',
  'chic.css',
  'colors.css',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
  'manifest.webmanifest',
  'vendor/qrcode.js',
  'js/app.js',
  'js/ble.js',
  'js/protocol.js',
  'js/widgets.js',
  'js/panels.js',
  'js/editor.js',
  'js/inputs.js',
  'js/recorder.js',
  'js/robots.js',
  'js/sheet.js',
  'js/sim/index.js',
  'js/sim/firmware.js',
  'js/sim/physics.js',
  'js/sim/world.js',
  'js/sim/render.js',
  'sheet.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit ?? caches.match('index.html'))),
  );
});
