const CACHE_NAME = 'carlog-static-v8';
const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './db.js',
  './export_sync.js',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];
const CDN_ASSETS = [
  'https://unpkg.com/dexie@4/dist/dexie.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js',
  'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      // CDN 資源採獨立容錯快取，避免離線安裝時中斷核心資源快取
      await Promise.allSettled(
        CDN_ASSETS.map((url) =>
          fetch(url, { mode: 'cors' })
            .then((res) => (res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Stale-While-Revalidate（僅攔截 GET，絕不干擾 POST 至 GAS）
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(event.request);

      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && (response.status === 200 || response.type === 'opaque')) {
            cache.put(event.request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      if (cachedResponse) {
        // 快取命中：立即回傳確保地下室／弱網秒開，背景更新快取供下次生效
        event.waitUntil(networkFetch);
        return cachedResponse;
      }

      // 快取未命中：走網路並寫入快取
      const networkResponse = await networkFetch;
      if (networkResponse) return networkResponse;
      return Response.error();
    })
  );
});
