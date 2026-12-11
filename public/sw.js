// FolioTide service worker (simple offline shell cache).
// Caches the app shell on install; serves cache-first for same-origin static assets,
// network-first for navigation and API.
const CACHE = 'foliotide-shell-v2';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Precache the shell entry points; other assets will be cached on first fetch.
    const assets = [
      '/',
      '/index.html',
      '/favicon.svg',
      '/books/manifest.json',
      '/books/alices-adventures-in-wonderland.epub',
      '/books/pride-and-prejudice-sampler.epub',
      '/books/frankenstein-sampler.epub',
      '/books/the-great-gatsby.epub',
      '/books/the-adventures-of-sherlock-holmes.epub',
      '/books/the-wonderful-wizard-of-oz.epub',
      '/books/the-yellow-wallpaper.epub',
      '/books/dracula-sampler.epub',
      '/books/a-tale-of-two-cities-sampler.epub',
      '/foliotide-bootstrap.apk',
    ];
    await Promise.all(assets.map(async (url) => {
      try {
        const res = await fetch(url);
        if (res && res.ok) await cache.put(url, res);
      } catch (e) {
        // best-effort precache
      }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API: network-first
  if (url.pathname.startsWith('/api/')) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        return res;
      } catch (e) {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req);
        return cached || new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }

  // Navigation: network-first, fallback to cached shell
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(CACHE);
        cache.put('/index.html', res.clone());
        return res;
      } catch (e) {
        const cache = await caches.open(CACHE);
        return (await cache.match('/index.html')) || (await cache.match('/')) || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }

  // Static assets: cache-first, then network
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        cache.put(req, res.clone());
      }
      return res;
    } catch (e) {
      return cached || new Response('', { status: 504 });
    }
  })());
});
