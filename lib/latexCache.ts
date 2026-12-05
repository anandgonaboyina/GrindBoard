'use client';

const LATEX_DB_NAME = 'GrindboardLatexDB';
const LATEX_DB_VERSION = 1;
const PDF_STORE = 'compiled_pdfs';
const MAX_CACHED_PDFS = 60;

export const LATEX_WASM_CACHE_NAME = 'grindboard-latex-wasm-v1';
export const LATEX_CHUNK_CACHE_NAME = 'grindboard-latex-chunks-v1';
export const LATEX_CONFIG_CACHE_NAME = 'grindboard-latex-config-v1';
export const LATEX_CONFIG_KEY = '/__latex_wasm_r2_config__';

export interface CachedPdfRecord {
  hash: string;
  pdf: ArrayBuffer;
  log: string;
  engine: string;
  updatedAt: number;
  size: number;
}

export async function hashLatexSource(engine: string, source: string): Promise<string> {
  const payload = `${engine}::${source}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(payload);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      /* fallback below */
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `fnv-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}-${payload.length}`;
}

function openLatexDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    const req = indexedDB.open(LATEX_DB_NAME, LATEX_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PDF_STORE)) {
        const store = db.createObjectStore(PDF_STORE, { keyPath: 'hash' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function getCachedCompiledPdf(
  hash: string
): Promise<{ pdf: Uint8Array; log: string; engine: string; updatedAt: number } | null> {
  const db = await openLatexDB();
  if (!db) return null;
  try {
    const record = await new Promise<CachedPdfRecord | null>((resolve) => {
      const tx = db.transaction(PDF_STORE, 'readonly');
      const getReq = tx.objectStore(PDF_STORE).get(hash);
      getReq.onsuccess = () => resolve((getReq.result as CachedPdfRecord) || null);
      getReq.onerror = () => resolve(null);
    });
    if (!record || !record.pdf) return null;
    return {
      pdf: new Uint8Array(record.pdf),
      log: record.log || '',
      engine: record.engine || 'pdflatex',
      updatedAt: record.updatedAt || Date.now(),
    };
  } finally {
    db.close();
  }
}

export async function saveCachedCompiledPdf(
  hash: string,
  pdfBytes: Uint8Array,
  log: string,
  engine: string
): Promise<void> {
  const db = await openLatexDB();
  if (!db) return;
  try {
    const bufferCopy = pdfBytes.slice().buffer;
    const record: CachedPdfRecord = {
      hash,
      pdf: bufferCopy,
      log,
      engine,
      updatedAt: Date.now(),
      size: bufferCopy.byteLength,
    };

    await new Promise<void>((resolve) => {
      const tx = db.transaction(PDF_STORE, 'readwrite');
      const store = tx.objectStore(PDF_STORE);
      store.put(record);

      // Keep cache bounded cleanly to MAX_CACHED_PDFS
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const all = (allReq.result as CachedPdfRecord[]) || [];
        if (all.length > MAX_CACHED_PDFS) {
          all.sort((a, b) => a.updatedAt - b.updatedAt);
          const toDelete = all.slice(0, all.length - MAX_CACHED_PDFS);
          for (const old of toDelete) {
            if (old.hash !== hash) store.delete(old.hash);
          }
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function clearCompiledPdfCache(): Promise<void> {
  const db = await openLatexDB();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(PDF_STORE, 'readwrite');
      tx.objectStore(PDF_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function getLatexOfflineStatus(): Promise<{
  wasmAssetsCount: number;
  wasmReady: boolean;
  fullPackReady: boolean;
  cachedPdfsCount: number;
}> {
  let wasmAssetsCount = 0;
  let wasmReady = false;
  let fullPackReady = false;
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await caches.open(LATEX_WASM_CACHE_NAME);
      const keys = await cache.keys();
      wasmAssetsCount = keys.length;
      const urls = keys.map((k) => k.url);
      const hasWasm = urls.some((u) => /busytex\.wasm/i.test(u));
      const hasWorker = urls.some((u) => /busytex_worker\.js/i.test(u));
      const hasPipeline = urls.some((u) => /busytex_pipeline\.js/i.test(u));
      const hasBasicData = urls.some((u) => /texlive-basic\.data/i.test(u));
      const hasRecData = urls.some((u) => /texlive-recommended\.data/i.test(u));
      const hasExtraData = urls.some((u) => /texlive-extra\.data/i.test(u));
      wasmReady = hasWasm && hasWorker && hasPipeline && (hasBasicData || hasRecData || hasExtraData);
      fullPackReady = hasWasm && hasWorker && hasPipeline && hasExtraData;
    } catch {
      /* ignore */
    }
  }

  let cachedPdfsCount = 0;
  const db = await openLatexDB();
  if (db) {
    try {
      cachedPdfsCount = await new Promise<number>((resolve) => {
        const tx = db.transaction(PDF_STORE, 'readonly');
        const req = tx.objectStore(PDF_STORE).count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => resolve(0);
      });
    } finally {
      db.close();
    }
  }

  return { wasmAssetsCount, wasmReady, fullPackReady, cachedPdfsCount };
}

export async function clearAllOfflineWasmAssets(): Promise<void> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      await caches.delete(LATEX_WASM_CACHE_NAME);
      await caches.delete(LATEX_CHUNK_CACHE_NAME);
    } catch {
      /* ignore */
    }
  }
  await clearCompiledPdfCache();
}
