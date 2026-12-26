const CACHE_NAME = 'neuralog-v35-0';
const SHELL_ASSETS = [
  './',
  './index.html',
  './telefono.html',
  './pocket.html',
  './ncm.html',
  './console.html',
  './neuralog_avatar.jpg?v=33.0',
  './neuralog_core3d.js?v=34.0',
  './neuralog_device_bridge.js?v=27.0',
  './neuralog_voice_engine.js?v=32.0',
  './config.js?v=31.0',
  './neuralog-os-agent.mjs',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-jarvis.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.url.includes('/api/')) return;
  const isFreshAsset = /\.(html|js|mjs|json)(\?|$)/i.test(req.url) || req.mode === 'navigate';
  event.respondWith(
    fetch(req, isFreshAsset ? { cache: 'no-store' } : undefined)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
