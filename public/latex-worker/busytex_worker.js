/* Same-origin BusyTeX Worker Proxy with Cloudflare R2 + CacheStorage Offline Support */
(() => {
  const CONFIG_CACHE = 'grindboard-latex-config-v1';
  const WASM_CACHE = 'grindboard-latex-wasm-v1';
  const CHUNK_CACHE = 'grindboard-latex-chunks-v1';
  const CONFIG_KEY = '/__latex_wasm_r2_config__';

  const queuedEvents = [];
  let upstreamReady = false;
  let upstreamOnMessage = null;
  const preloadedBlobUrls = new Map();
  let manifestChunks = {};
  let activeBaseUrl = '/core/busytex';

  let bootstrapStarted = false;

  // Capture BusyTexRunner's initial postMessage while we bootstrap offline cache & upstream worker
  self.onmessage = (event) => {
    if (upstreamReady && typeof upstreamOnMessage === 'function') {
      upstreamOnMessage.call(self, event);
      return;
    }
    queuedEvents.push(event);
    if (!bootstrapStarted && event?.data && (event.data.busytex_js || event.data.preload_data_packages_js)) {
      bootstrapStarted = true;
      bootstrap();
    }
  };

  async function readBaseUrl() {
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(CONFIG_CACHE);
        const match = await cache.match(CONFIG_KEY);
        if (match) {
          const txt = (await match.text()).trim().replace(/\/+$/, '');
          if (txt) return txt;
        }
      }
    } catch {
      /* ignore */
    }
    return '/core/busytex';
  }

  function joinBase(baseUrl, fileName) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const cleanFile = fileName.replace(/^\/+/, '');
    return `${cleanBase}/${cleanFile}`;
  }

  function isCacheableAsset(url) {
    if (typeof url !== 'string') return false;
    return /\.(?:wasm|data|js|json|tar|gz)(?:[?#].*)?$/i.test(url);
  }

  function getAssetFileName(urlStr) {
    try {
      const clean = urlStr.split('?')[0].split('#')[0];
      return clean.slice(clean.lastIndexOf('/') + 1);
    } catch {
      return '';
    }
  }

  async function fetchChunkedAndCache(urlStr, chunkNames, cache) {
    const base = urlStr.slice(0, urlStr.lastIndexOf('/'));
    const chunkCache = await caches.open(CHUNK_CACHE);
    const parts = [];
    for (const partName of chunkNames) {
      const partUrl = `${base}/${partName}`;
      const cachedPart = await chunkCache.match(partUrl);
      if (cachedPart) {
        parts.push(await cachedPart.arrayBuffer());
        continue;
      }
      const res = await originalFetch(partUrl, {
        mode: partUrl.startsWith('http') ? 'cors' : undefined,
      });
      if (!res || !res.ok) {
        throw new Error(`Failed to fetch chunk ${partName} (${res ? res.status : 'network error'})`);
      }
      const buf = await res.arrayBuffer();
      parts.push(buf);
      try {
        await chunkCache.put(partUrl, new Response(buf, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } }));
      } catch {
        /* ignore */
      }
    }
    const mime = urlStr.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
    const blob = new Blob(parts, { type: mime });
    const assembled = new Response(blob, {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': mime },
    });
    try {
      await cache.put(urlStr, assembled.clone());
      for (const partName of chunkNames) {
        await chunkCache.delete(`${base}/${partName}`).catch(() => {});
      }
    } catch {
      /* ignore quota failures */
    }
    return assembled;
  }

  async function cacheFirstFetch(input, init) {
    const urlStr = typeof input === 'string' ? input : input?.url;
    if (!urlStr || !isCacheableAsset(urlStr) || typeof caches === 'undefined') {
      return originalFetch(input, init);
    }

    const cache = await caches.open(WASM_CACHE);
    const cached = await cache.match(urlStr);
    if (cached) {
      return cached.clone();
    }

    const fileName = getAssetFileName(urlStr);
    const chunkList = fileName && Array.isArray(manifestChunks[fileName]) ? manifestChunks[fileName] : null;
    if (chunkList && chunkList.length > 0) {
      return fetchChunkedAndCache(urlStr, chunkList, cache);
    }

    const response = await originalFetch(urlStr, {
      ...(init || {}),
      mode: urlStr.startsWith('http') ? 'cors' : undefined,
    });
    if (response && response.ok) {
      try {
        await cache.put(urlStr, response.clone());
      } catch {
        /* ignore quota / opaque failures */
      }
    }
    return response;
  }

  const originalFetch = self.fetch.bind(self);
  self.fetch = function patchedFetch(input, init) {
    return cacheFirstFetch(input, init);
  };

  // Patch async XMLHttpRequest (used by Emscripten data package loaders) for offline CacheStorage
  const OriginalXHR = self.XMLHttpRequest;
  if (OriginalXHR) {
    function CachedXHR() {
      const real = new OriginalXHR();
      let method = 'GET';
      let targetUrl = '';
      let isAsync = true;
      let respType = '';
      let overrideMime = null;
      let virtualState = null;

      const listeners = new Map();
      const fire = (type, evt) => {
        const propHandler = proxy['on' + type];
        if (typeof propHandler === 'function') propHandler.call(proxy, evt);
        const set = listeners.get(type);
        if (set) {
          set.forEach((fn) => fn.call(proxy, evt));
        }
      };

      const proxy = {
        open(m, url, asyncFlag = true) {
          method = String(m || 'GET').toUpperCase();
          targetUrl = String(url || '');
          isAsync = asyncFlag !== false;
          return real.open(m, url, asyncFlag);
        },
        setRequestHeader(k, v) {
          return real.setRequestHeader(k, v);
        },
        overrideMimeType(m) {
          overrideMime = m;
          if (real.overrideMimeType) real.overrideMimeType(m);
        },
        abort() {
          return real.abort();
        },
        getResponseHeader(name) {
          return virtualState ? null : real.getResponseHeader(name);
        },
        getAllResponseHeaders() {
          return virtualState ? '' : real.getAllResponseHeaders();
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
          real.addEventListener(type, fn);
        },
        removeEventListener(type, fn) {
          listeners.get(type)?.delete(fn);
          real.removeEventListener(type, fn);
        },
        send(body) {
          if (
            method === 'GET' &&
            isAsync &&
            isCacheableAsset(targetUrl) &&
            typeof caches !== 'undefined'
          ) {
            caches
              .open(WASM_CACHE)
              .then((cache) => cache.match(targetUrl))
              .then(async (cached) => {
                if (cached) {
                  const buf = await cached.arrayBuffer();
                  let respVal = buf;
                  if (respType === '' || respType === 'text') {
                    respVal = new TextDecoder().decode(buf);
                  } else if (respType === 'json') {
                    respVal = JSON.parse(new TextDecoder().decode(buf));
                  } else if (respType === 'blob') {
                    respVal = new Blob([buf]);
                  }
                  virtualState = {
                    readyState: 4,
                    status: 200,
                    statusText: 'OK',
                    response: respVal,
                    responseText: typeof respVal === 'string' ? respVal : '',
                  };
                  fire('readystatechange', { target: proxy });
                  fire('progress', { lengthComputable: true, loaded: buf.byteLength, total: buf.byteLength, target: proxy });
                  fire('load', { target: proxy });
                  fire('loadend', { target: proxy });
                  return;
                }

                const fileName = getAssetFileName(targetUrl);
                const chunkList = fileName && Array.isArray(manifestChunks[fileName]) ? manifestChunks[fileName] : null;
                if (chunkList && chunkList.length > 0) {
                  caches.open(WASM_CACHE).then(async (cache) => {
                    const assembled = await fetchChunkedAndCache(targetUrl, chunkList, cache);
                    const buf = await assembled.arrayBuffer();
                    let respVal = buf;
                    if (respType === '' || respType === 'text') respVal = new TextDecoder().decode(buf);
                    else if (respType === 'json') respVal = JSON.parse(new TextDecoder().decode(buf));
                    else if (respType === 'blob') respVal = new Blob([buf]);
                    virtualState = {
                      readyState: 4,
                      status: 200,
                      statusText: 'OK',
                      response: respVal,
                      responseText: typeof respVal === 'string' ? respVal : '',
                    };
                    fire('readystatechange', { target: proxy });
                    fire('progress', { lengthComputable: true, loaded: buf.byteLength, total: buf.byteLength, target: proxy });
                    fire('load', { target: proxy });
                    fire('loadend', { target: proxy });
                  }).catch((err) => {
                    fire('error', { target: proxy, error: err });
                  });
                  return;
                }

                // Fallback to real network XHR + cache result on success
                real.addEventListener('load', () => {
                  if (real.status === 200 && (real.response instanceof ArrayBuffer || typeof real.response === 'string')) {
                    const mime = overrideMime || (targetUrl.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
                    const payload = real.response instanceof ArrayBuffer ? real.response : real.responseText;
                    caches.open(WASM_CACHE).then((c) => {
                      c.put(targetUrl, new Response(payload, { status: 200, headers: { 'Content-Type': mime } })).catch(() => {});
                    }).catch(() => {});
                  }
                });
                real.send(body);
              })
              .catch(() => {
                real.send(body);
              });
            return;
          }
          return real.send(body);
        },
        get responseType() {
          return respType || real.responseType;
        },
        set responseType(v) {
          respType = v;
          real.responseType = v;
        },
        get timeout() {
          return real.timeout;
        },
        set timeout(v) {
          real.timeout = v;
        },
        get withCredentials() {
          return real.withCredentials;
        },
        set withCredentials(v) {
          real.withCredentials = v;
        },
        get readyState() {
          return virtualState ? virtualState.readyState : real.readyState;
        },
        get status() {
          return virtualState ? virtualState.status : real.status;
        },
        get statusText() {
          return virtualState ? virtualState.statusText : real.statusText;
        },
        get response() {
          return virtualState ? virtualState.response : real.response;
        },
        get responseText() {
          return virtualState ? virtualState.responseText : real.responseText;
        },
        get responseURL() {
          return virtualState ? targetUrl : real.responseURL;
        },
        get upload() {
          return real.upload;
        },
      };

      ['readystatechange', 'load', 'error', 'abort', 'progress', 'loadend', 'timeout'].forEach((evtName) => {
        Object.defineProperty(proxy, 'on' + evtName, {
          configurable: true,
          enumerable: true,
          get() {
            return proxy['_on' + evtName] || null;
          },
          set(fn) {
            proxy['_on' + evtName] = fn;
            real['on' + evtName] = fn;
          },
        });
      });

      return proxy;
    }
    CachedXHR.DONE = 4;
    CachedXHR.HEADERS_RECEIVED = 2;
    CachedXHR.LOADING = 3;
    CachedXHR.OPENED = 1;
    CachedXHR.UNSENT = 0;
    self.XMLHttpRequest = CachedXHR;
  }

  async function preloadScriptAsBlobUrl(url) {
    if (preloadedBlobUrls.has(url)) return preloadedBlobUrls.get(url);
    const res = await cacheFirstFetch(url);
    if (!res || !res.ok) {
      throw new Error(`Failed to load script ${url} (${res ? res.status : 'network error'})`);
    }
    const text = await res.text();
    const blobUrl = URL.createObjectURL(new Blob([text], { type: 'application/javascript' }));
    preloadedBlobUrls.set(url, blobUrl);
    return blobUrl;
  }

  const origImportScripts = self.importScripts.bind(self);

  async function bootstrap() {
    try {
      const baseUrl = await readBaseUrl();
      activeBaseUrl = baseUrl;

      // Load manifest.json first so any chunked .data files (.part000, ...) are known
      try {
        const mRes = await cacheFirstFetch(joinBase(baseUrl, 'manifest.json'));
        if (mRes && mRes.ok) {
          const mJson = await mRes.json();
          if (mJson && typeof mJson.chunks === 'object' && mJson.chunks) {
            manifestChunks = mJson.chunks;
          }
        }
      } catch {
        /* manifest optional */
      }

      const firstInit = queuedEvents.find((ev) => ev?.data && (ev.data.busytex_js || ev.data.preload_data_packages_js));

      const remapLocalPath = (val, fallbackFile) => {
        if (typeof val !== 'string') return joinBase(baseUrl, fallbackFile);
        if (val.startsWith('/latex-worker/')) {
          return joinBase(baseUrl, val.slice('/latex-worker/'.length));
        }
        return val;
      };

      // Preload worker + pipeline + biber + engine JS scripts from CacheStorage / R2 into synchronous Blob URLs
      const coreScripts = [
        joinBase(baseUrl, 'busytex_pipeline.js'),
        joinBase(baseUrl, 'busytex_biber.js'),
      ];
      if (firstInit?.data?.busytex_js) coreScripts.push(remapLocalPath(firstInit.data.busytex_js, 'busytex.js'));
      if (firstInit?.data?.biber_js) coreScripts.push(remapLocalPath(firstInit.data.biber_js, 'biber.js'));
      if (Array.isArray(firstInit?.data?.preload_data_packages_js)) {
        for (const p of firstInit.data.preload_data_packages_js) coreScripts.push(p);
      }
      if (Array.isArray(firstInit?.data?.data_packages_js)) {
        for (const p of firstInit.data.data_packages_js) coreScripts.push(p);
      }

      const workerScriptUrl = joinBase(baseUrl, 'busytex_worker.js');
      const workerBlobUrl = await preloadScriptAsBlobUrl(workerScriptUrl);

      await Promise.all(
        coreScripts.map((u) => preloadScriptAsBlobUrl(u).catch(() => null))
      );

      self.importScripts = function patchedImportScripts(...urls) {
        const mapped = urls.map((u) => {
          if (typeof u !== 'string') return u;
          let resolved = u;
          if (!resolved.startsWith('http://') && !resolved.startsWith('https://') && !resolved.startsWith('blob:') && !resolved.startsWith('/')) {
            resolved = joinBase(baseUrl, resolved.replace(/^\.\//, ''));
          } else if (resolved.startsWith('/latex-worker/')) {
            resolved = joinBase(baseUrl, resolved.slice('/latex-worker/'.length));
          }
          return preloadedBlobUrls.get(resolved) || resolved;
        });
        return origImportScripts(...mapped);
      };

      // Execute upstream busytex_worker.js (which sets self.onmessage)
      origImportScripts(workerBlobUrl);
      upstreamOnMessage = self.onmessage;
      upstreamReady = true;

      // Re-attach wrapper so any further messages flow to upstream handler
      self.onmessage = (event) => {
        if (typeof upstreamOnMessage === 'function') {
          upstreamOnMessage.call(self, event);
        }
      };

      // Replay queued init messages with R2-remapped URLs
      while (queuedEvents.length > 0) {
        const ev = queuedEvents.shift();
        if (ev?.data && ev.data.busytex_js) {
          const remapped = {
            ...ev.data,
            busytex_js: remapLocalPath(ev.data.busytex_js, 'busytex.js'),
            busytex_wasm: remapLocalPath(ev.data.busytex_wasm, 'busytex.wasm'),
            biber_js: remapLocalPath(ev.data.biber_js, 'biber.js'),
            biber_wasm: remapLocalPath(ev.data.biber_wasm, 'biber.wasm'),
            biber_data: remapLocalPath(ev.data.biber_data, 'biber.data'),
          };
          upstreamOnMessage.call(self, { ...ev, data: remapped });
        } else {
          upstreamOnMessage.call(self, ev);
        }
      }
    } catch (err) {
      self.postMessage({
        exception: err instanceof Error ? err.message : String(err || 'Failed to bootstrap offline LaTeX worker'),
      });
    }
  }

  // Bootstraps automatically as soon as BusyTexRunner posts its initialization payload
})();
