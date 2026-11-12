// 会場の電波が悪くても、一度開いた端末では動くようにする。
// ネットワーク優先・失敗時だけキャッシュ（更新が古いまま残らない）
const CACHE = 'pawpad-v2';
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
  'style.css',
  'icon.svg',
  'manifest.webmanifest',
  'vendor/qrcode.js',
  'js/app.js',
  'js/ble.js',
  'js/protocol.js',
  'js/widgets.js',
  'js/panels.js',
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
