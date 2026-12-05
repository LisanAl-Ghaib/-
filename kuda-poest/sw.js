// Service worker: приложение открывается без сети и ставится на главный экран.
// Сеть — в первую очередь, с проверкой свежести (no-cache), чтобы обновления приходили сразу; кэш — если сети нет.
const CACHE = 'kuda-poest-v3';
const SHELL = [
  './', 'index.html', 'styles.css?v=3', 'manifest.webmanifest',
  'js/app.js?v=3', 'js/logic.js?v=3', 'js/google.js?v=3', 'js/store.js?v=3', 'js/demo.js?v=3',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // запросы к Google и картам не трогаем
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
