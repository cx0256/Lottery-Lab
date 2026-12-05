const rawCacheName = '__BUILD_CACHE_NAME__';
const cacheName = rawCacheName.startsWith('__') ? 'happy-eight-shell-dev' : rawCacheName;
const shell = [
  './', './index.html', './football.html', './ai.html', './ai-settings.html',
  './football-plan.html', './football-review.html',
  './happy8-jackpot.js', './happy8-prizes.js', './happy8-share.js', './records-analytics.js',
  './football-client.js', './session.js', './theme.js', './app-shell.js',
  './app-ui.css', './manifest.webmanifest', './icon192.png', './icon512.png'
];
const core = [
  './', './football.html', './ai.html', './ai-settings.html', './football-plan.html',
  './app-ui.css', './theme.js', './session.js', './football-client.js',
  './happy8-jackpot.js', './happy8-prizes.js', './happy8-share.js', './records-analytics.js', './app-shell.js'
];
const shellPaths = new Set(shell.map(path => new URL(path, self.location.href).pathname));
const NETWORK_TIMEOUT_MS = 1500;

function isCodeOrDoc(pathname, mode) {
  return mode === 'navigate' || pathname === '/' ||
    pathname.endsWith('.html') || pathname.endsWith('.js') || pathname.endsWith('.css');
}

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await Promise.all(core.map(path => cache.add(new Request(path, { cache: 'reload' })).catch(() => {})));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith('happy-eight-shell-') && name !== cacheName).map(name => caches.delete(name)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !shellPaths.has(url.pathname)) return;

  const cachePromise = caches.open(cacheName).catch(() => null);
  const cached = async () => {
    try { return await (await cachePromise)?.match(request, { ignoreSearch: true }); }
    catch { return undefined; }
  };
  const fetchAndCache = () => fetch(request).then(async response => {
    if (response.ok && !response.redirected) {
      try { await (await cachePromise)?.put(request, response.clone()); } catch {}
    }
    return response;
  }, () => null);
  const unavailable = () => new Response('页面暂不可用，请检查网络连接后重试', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });

  if (isCodeOrDoc(url.pathname, request.mode)) {
    // 1.5s bounded Network-First: fresh updates land on first open; weak/offline network falls back to cache rapidly.
    event.respondWith((async () => {
      const hit = await cached();
      const network = fetchAndCache();
      if (!hit) return (await network) || unavailable();
      const timed = new Promise(resolve => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
      const fresh = await Promise.race([network, timed]);
      if (fresh && fresh.ok) return fresh;
      event.waitUntil(network);
      return hit;
    })());
    return;
  }

  event.respondWith((async () => {
    const hit = await cached();
    if (hit) {
      event.waitUntil(fetchAndCache());
      return hit;
    }
    return (await fetchAndCache()) || unavailable();
  })());
});
