/// <reference lib="webworker" />

const OFFLINE_PAGES_CACHE = 'grindboard-offline-pages-v1';
const OFFLINE_MEDIA_CACHE = 'grindboard-offline-media-v1';
const CRITICAL_ROUTES = ['/dashboard', '/'];
const MEDIA_PREFIXES = ['/ringtones/', '/wallpapers/', '/companions/', '/branding/'];

declare const self: ServiceWorkerGlobalScope;

function isMediaRequest(pathname: string): boolean {
  return MEDIA_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

async function createRangeResponse(fullRes: Response, rangeHeader: string): Promise<Response> {
  const buf = await fullRes.arrayBuffer();
  const total = buf.byteLength;
  if (total === 0) {
    return new Response(null, { status: 404, statusText: 'Empty media cache' });
  }
  const match = /bytes=(\d+)-(\d*)/i.exec(rangeHeader);
  if (!match) {
    return new Response(buf, { status: 200, headers: fullRes.headers });
  }
  const start = Math.min(Number(match[1]), Math.max(0, total - 1));
  const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  const sliced = buf.slice(start, end + 1);
  const headers = new Headers(fullRes.headers);
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(sliced.byteLength));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(sliced, {
    status: 206,
    statusText: 'Partial Content',
    headers,
  });
}

async function matchCachedMedia(reqUrl: string, pathname: string): Promise<Response | undefined> {
  // Check Workbox revisioned precaches first so Next.js deploys automatically serve updated default media
  const allCacheNames = await caches.keys();
  for (const name of allCacheNames) {
    if (!name.includes('workbox-precache')) continue;
    const cache = await caches.open(name);
    const hit = await cache.match(reqUrl, { ignoreSearch: true })
      || await cache.match(pathname, { ignoreSearch: true });
    if (hit) return hit;
  }

  const mediaCache = await caches.open(OFFLINE_MEDIA_CACHE);
  const directHit = await mediaCache.match(reqUrl, { ignoreSearch: true })
    || await mediaCache.match(pathname, { ignoreSearch: true });
  if (directHit) return directHit;

  for (const name of allCacheNames) {
    if (name.includes('workbox-precache') || name === OFFLINE_MEDIA_CACHE || name === OFFLINE_PAGES_CACHE) continue;
    const cache = await caches.open(name);
    const hit = await cache.match(reqUrl, { ignoreSearch: true })
      || await cache.match(pathname, { ignoreSearch: true });
    if (hit) return hit;
  }
  return undefined;
}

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
  event.waitUntil(
    caches.delete(OFFLINE_MEDIA_CACHE).catch(() => false).then(() => self.clients.claim())
  );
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
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Serve cached default audio, wallpapers, and companion sprites cleanly (including Range requests) offline
  if (isMediaRequest(url.pathname)) {
    const rangeHeader = req.headers.get('range');
    event.respondWith(
      (async () => {
        const cached = await matchCachedMedia(req.url, url.pathname);
        if (cached && cached.status === 200) {
          const cachedLen = Number(cached.headers.get('content-length') || '-1');
          if (cachedLen !== 0) {
            if (rangeHeader) {
              return createRangeResponse(cached.clone(), rangeHeader);
            }
            return cached;
          }
        }

        try {
          // If browser requested a byte range on an uncached static asset, fetch full asset once to warm offline cache
          if (rangeHeader) {
            const fullRes = await fetch(url.pathname, { credentials: 'include' });
            if (fullRes && fullRes.status === 200) {
              const bodyCheck = await fullRes.clone().arrayBuffer();
              if (bodyCheck.byteLength > 0) {
                const cache = await caches.open(OFFLINE_MEDIA_CACHE);
                await cache.put(url.pathname, fullRes.clone()).catch(() => {});
                return createRangeResponse(fullRes, rangeHeader);
              }
            }
          }
          const networkRes = await fetch(req);
          if (networkRes && networkRes.status === 200) {
            const len = Number(networkRes.headers.get('content-length') || '-1');
            if (len !== 0) {
              const cache = await caches.open(OFFLINE_MEDIA_CACHE);
              cache.put(url.pathname, networkRes.clone()).catch(() => {});
            }
          }
          return networkRes;
        } catch {
          if (cached) {
            return rangeHeader ? createRangeResponse(cached.clone(), rangeHeader) : cached;
          }
          return new Response('', { status: 404, statusText: 'Media offline' });
        }
      })()
    );
    return;
  }

  if (req.mode !== 'navigate') return;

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
