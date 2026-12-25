const CACHE_NAME = 'carlog-static-v12';
const NETWORK_TIMEOUT_MS = 2000;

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

const STATIC_IMAGE_RE = /\.(png|jpe?g|webp|svg|ico)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      // 外部 CDN 採獨立容錯快取，避免離線安裝時中斷核心資源快取
      await Promise.allSettled(
        CDN_ASSETS.map((url) =>
          fetch(url, { mode: 'cors' })
            .then((res) => (res && res.ok ? cache.put(url, res) : null))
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

function isGasEndpoint(hostname) {
  return (
    hostname === 'script.google.com' ||
    hostname === 'script.googleusercontent.com' ||
    hostname.endsWith('.script.google.com') ||
    hostname.endsWith('.script.googleusercontent.com')
  );
}

function fetchWithTimeout(request, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  return fetch(request.url, {
    cache: 'no-cache',
    credentials: 'same-origin',
    signal: controller ? controller.signal : undefined
  }).finally(() => {
    if (timerId) clearTimeout(timerId);
  });
}

async function handleCacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    cache.put(request, response.clone());
  }
  return response;
}

async function handleNetworkFirstWithTimeout(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
    if (response && response.ok) {
      cache.put(request, response.clone());
      return response;
    }
  } catch (_) {
    // 逾時（> 2 秒）、斷線或網路異常時立即退回本地快取
  }

  const cached = await cache.match(request);
  if (cached) return cached;

  if (request.mode === 'navigate') {
    const fallbackIndex = (await cache.match('./index.html')) || (await cache.match('./'));
    if (fallbackIndex) return fallbackIndex;
  }

  return Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // 1. 放行不攔截：非 GET（如 POST 至 GAS）、非 http/https、或 GAS 網域
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isGasEndpoint(url.hostname)) return;

  // 2. 外部 CDN 與本機靜態圖片 → 快取優先（Cache-First）
  const isExternalOrigin = url.origin !== self.location.origin;
  const isStaticImage = STATIC_IMAGE_RE.test(url.pathname);
  if (isExternalOrigin || isStaticImage) {
    event.respondWith(handleCacheFirst(request));
    return;
  }

  // 3. 本站程式碼與設定檔 → 網路優先 ＋ 2 秒逾時退回快取（Network-First with 2s Timeout）
  event.respondWith(handleNetworkFirstWithTimeout(request));
});
