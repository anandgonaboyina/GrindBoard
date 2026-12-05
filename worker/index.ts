/// <reference lib="webworker" />

const OFFLINE_PAGES_CACHE = 'grindboard-offline-pages-v1';
const CRITICAL_ROUTES = ['/dashboard', '/'];

declare const self: ServiceWorkerGlobalScope;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_PAGES_CACHE)
      .then((cache) =>
        Promise.allSettled(
          CRITICAL_ROUTES.map(async (route) => {
            try {
              const res = await fetch(route, { credentials: 'include', cache: 'no-cache' });
              if (res && res.ok) {
                await cache.put(route, res.clone());
              }
            } catch {
              /* ignore individual route warm failures so SW install always succeeds */
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function matchCachedPage(pathname: string): Promise<Response | undefined> {
  const candidates = pathname === '/' ? ['/'] : [pathname, '/dashboard', '/'];
  const offlineCache = await caches.open(OFFLINE_PAGES_CACHE);
  for (const path of candidates) {
    const hit = await offlineCache.match(path, { ignoreSearch: true });
    if (hit) return hit;
  }

  // Fallback to Workbox caches if populated
  const allCacheNames = await caches.keys();
  for (const name of allCacheNames) {
    if (name === OFFLINE_PAGES_CACHE) continue;
    const c = await caches.open(name);
    for (const path of candidates) {
      const hit = await c.match(path, { ignoreSearch: true });
      if (hit) return hit;
    }
  }
  return undefined;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    (async () => {
      // When browser is offline, serve cached HTML immediately without waiting for network failure
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const cachedOffline = await matchCachedPage(url.pathname);
        if (cachedOffline) return cachedOffline;
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);
        const networkRes = await fetch(req, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (networkRes && networkRes.ok) {
          const cache = await caches.open(OFFLINE_PAGES_CACHE);
          cache.put(url.pathname, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      } catch {
        const cachedFallback = await matchCachedPage(url.pathname);
        if (cachedFallback) return cachedFallback;
        return new Response(
          '<!doctype html><html><body style="background:#06060e;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2>Offline</h2><p>Please open GrindBoard online once to cache this page.</p></div></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })()
  );
});

export {};
