'use client';

import { useState, useEffect } from 'react';
import type { BusyTexRunner, CompileResult } from 'texlyre-busytex';
import {
  LATEX_WASM_CACHE_NAME,
  LATEX_CHUNK_CACHE_NAME,
  LATEX_CONFIG_CACHE_NAME,
  LATEX_CONFIG_KEY,
  hashLatexSource,
  getCachedCompiledPdf,
  saveCachedCompiledPdf,
  getLatexOfflineStatus,
} from './latexCache';
import { isDemoSessionActive } from './demoSession';

export type LatexEngineType = 'pdflatex' | 'xelatex' | 'lualatex';

export interface LatexCompileStatus {
  phase: 'checking-cache' | 'downloading-engine' | 'initializing' | 'compiling' | 'done' | 'error';
  message: string;
  percent?: number;
}

export interface LatexGlobalCompileState {
  active: boolean;
  phase: LatexCompileStatus['phase'] | 'idle';
  message: string;
  engine: LatexEngineType;
  percent?: number;
}

export interface LatexCompileResponse {
  success: boolean;
  pdf?: Uint8Array;
  log: string;
  fromCache?: boolean;
  offlineBlocked?: boolean;
  demoBlocked?: boolean;
  error?: string;
}

export interface LatexDownloadState {
  active: boolean;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  currentFile: string;
  completedFiles: number;
  totalFiles: number;
  error: string | null;
  mode: 'required' | 'full' | null;
}

export const DEFAULT_LATEX_CDN_URL = 'https://anandgonaboyina.github.io/grindboard-latex-wasm-cdn/busytex';
const CUSTOM_R2_URL_KEY = 'grindboard_latex_wasm_r2_url';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

export function formatEta(etaSeconds: number | null): string {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds < 0) return 'Calculating...';
  const secs = Math.max(1, Math.ceil(etaSeconds));
  if (secs < 60) return `~${secs}s left`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins < 60) return `~${mins}m ${remSecs}s left`;
  const hrs = Math.floor(mins / 60);
  return `~${hrs}h ${mins % 60}m left`;
}

export function getConfiguredLatexWasmBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const custom = localStorage.getItem(CUSTOM_R2_URL_KEY)?.trim();
    if (custom) return custom.replace(/\/+$/, '');
  }
  const envUrl = (process.env.NEXT_PUBLIC_LATEX_WASM_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  return DEFAULT_LATEX_CDN_URL;
}

export async function setCustomLatexWasmBaseUrl(url: string): Promise<void> {
  const clean = url.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    if (clean) localStorage.setItem(CUSTOM_R2_URL_KEY, clean);
    else localStorage.removeItem(CUSTOM_R2_URL_KEY);
  }
  resetLatexRunner();
  await syncBaseUrlToWorkerConfig(getConfiguredLatexWasmBaseUrl());
}

async function syncBaseUrlToWorkerConfig(baseUrl: string): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const cache = await caches.open(LATEX_CONFIG_CACHE_NAME);
    await cache.put(
      LATEX_CONFIG_KEY,
      new Response(baseUrl, { status: 200, headers: { 'Content-Type': 'text/plain' } })
    );
  } catch {
    /* ignore */
  }
}

interface ManifestData {
  preloadPackages?: string[];
  catalogPackages?: string[];
  dataPackages?: string[];
  chunks?: Record<string, string[]>;
  files?: Array<{ name: string; size?: number }>;
}

const FALLBACK_SIZES: Record<string, number> = {
  'busytex_worker.js': 3200,
  'busytex_pipeline.js': 38000,
  'busytex_biber.js': 3700,
  'busytex.js': 272000,
  'busytex.wasm': 32507525,
  'texmf.cnf': 40000,
  'texlive-basic.js': 2091651,
  'texlive-basic.data': 92785062,
  'texlive-recommended.js': 3929114,
  'texlive-recommended.data': 201197697,
  'texlive-extra.js': 7345232,
  'texlive-extra.data': 341568560,
};

async function fetchManifest(baseUrl: string): Promise<ManifestData | null> {
  const manifestUrl = `${baseUrl.replace(/\/+$/, '')}/manifest.json`;
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await caches.open(LATEX_WASM_CACHE_NAME);
      const cached = await cache.match(manifestUrl);
      if (cached && !navigator.onLine) {
        return (await cached.json()) as ManifestData;
      }
      try {
        const res = await fetch(manifestUrl, { mode: manifestUrl.startsWith('http') ? 'cors' : 'same-origin' });
        if (res.ok) {
          await cache.put(manifestUrl, res.clone());
          return (await res.json()) as ManifestData;
        }
      } catch {
        if (cached) return (await cached.json()) as ManifestData;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function joinAssetUrl(baseUrl: string, name: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${name.replace(/^\/+/, '')}`;
}

// ============================================================================
// Persistent Global Streaming Downloader (Single-Flight + Chunk Resumable)
// ============================================================================

const INITIAL_DOWNLOAD_STATE: LatexDownloadState = {
  active: false,
  percent: 0,
  loadedBytes: 0,
  totalBytes: 0,
  speedBytesPerSec: 0,
  etaSeconds: null,
  currentFile: '',
  completedFiles: 0,
  totalFiles: 0,
  error: null,
  mode: null,
};

let downloadState: LatexDownloadState = { ...INITIAL_DOWNLOAD_STATE };
const downloadListeners = new Set<(state: LatexDownloadState) => void>();

function emitDownloadState(patch: Partial<LatexDownloadState>) {
  downloadState = { ...downloadState, ...patch };
  downloadListeners.forEach((fn) => fn(downloadState));
}

export function getLatexDownloadState(): LatexDownloadState {
  return downloadState;
}

export function subscribeLatexDownloadState(fn: (state: LatexDownloadState) => void): () => void {
  downloadListeners.add(fn);
  fn(downloadState);
  return () => {
    downloadListeners.delete(fn);
  };
}

export function useLatexDownloadState(): LatexDownloadState {
  const [state, setState] = useState<LatexDownloadState>(downloadState);
  useEffect(() => subscribeLatexDownloadState(setState), []);
  return state;
}

const INITIAL_COMPILE_STATE: LatexGlobalCompileState = {
  active: false,
  phase: 'idle',
  message: 'Idle',
  engine: 'pdflatex',
};

let globalCompileState: LatexGlobalCompileState = { ...INITIAL_COMPILE_STATE };
const compileListeners = new Set<(state: LatexGlobalCompileState) => void>();

function emitGlobalCompileState(patch: Partial<LatexGlobalCompileState>) {
  globalCompileState = { ...globalCompileState, ...patch };
  compileListeners.forEach((fn) => fn(globalCompileState));
}

export function subscribeLatexCompileState(fn: (state: LatexGlobalCompileState) => void): () => void {
  compileListeners.add(fn);
  fn(globalCompileState);
  return () => {
    compileListeners.delete(fn);
  };
}

export function useLatexCompileState(): LatexGlobalCompileState {
  const [state, setState] = useState<LatexGlobalCompileState>(globalCompileState);
  useEffect(() => subscribeLatexCompileState(setState), []);
  return state;
}

let activeDownloadPromise: Promise<{ ok: boolean; error?: string }> | null = null;
const pendingDownloadFilesQueue = new Set<string>();

async function streamUrlOnce(
  url: string,
  onBytes: (delta: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url, { mode: url.startsWith('http') ? 'cors' : 'same-origin' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
      onBytes(value.byteLength);
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined.buffer;
}

async function streamUrlBytes(
  url: string,
  onBytes: (delta: number) => void
): Promise<ArrayBuffer> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let attemptLoaded = 0;
    try {
      return await streamUrlOnce(url, (delta) => {
        attemptLoaded += delta;
        onBytes(delta);
      });
    } catch (err) {
      lastErr = err;
      if (attemptLoaded > 0) {
        onBytes(-attemptLoaded);
      }
      if (attempt === 3 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'Network error'));
}

function getContentTypeForAsset(name: string): string {
  if (name.endsWith('.wasm')) return 'application/wasm';
  if (name.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (name.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

export type LatexDataTier = 'basic' | 'recommended' | 'extra';

function detectRequiredTierForSource(source: string): LatexDataTier {
  const needsExtra =
    /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\b(?:tcolorbox|forest|enumitem|circuitikz|tikz-|luacode|fontawesome|changepage|titlesec|fancyhdr|pgfplots|minted|mdframed|wrapfig|multicol|algorithm|algpseudocode|ruled|listingsutf8|siunitx|cancel|mathtools|physics|bm|bbm|dsfont)\b|\\newtcolorbox\b|\\begin\{(?:tcolorbox|forest)\}/i.test(
      source
    );
  if (needsExtra) return 'extra';

  const needsRecommended =
    /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\b(?:booktabs|xcolor|listings|tikz|pgf|microtype|parskip|colortbl|setspace|fancyvrb|caption|subcaption|float|multirow|array|tabularx|longtable|lmodern|hyperref)\b|\\usetikzlibrary\b|\\definecolor\b|\\lstdefinestyle\b|\\begin\{(?:tikzpicture|pgfpicture|lstlisting|tabularx)\}/i.test(
      source
    );
  if (needsRecommended) return 'recommended';
  return 'basic';
}

function tierPackageFiles(tier: LatexDataTier): string[] {
  if (tier === 'extra') return ['texlive-extra.js', 'texlive-extra.data'];
  if (tier === 'recommended') return ['texlive-recommended.js', 'texlive-recommended.data'];
  return ['texlive-basic.js', 'texlive-basic.data'];
}

async function resolveBestAvailableTier(requiredTier: LatexDataTier): Promise<LatexDataTier> {
  if (requiredTier === 'extra') return 'extra';
  const status = await getLatexOfflineStatus();
  // Always prefer already-cached texlive-extra so 4,600+ packages are available offline with zero network fetch
  if (status.fullPackReady) return 'extra';
  return requiredTier;
}

function determineNeededFilesForTier(tier: LatexDataTier, manifest: ManifestData | null, includeBiber = false): string[] {
  const core = [
    'busytex_worker.js',
    'busytex_pipeline.js',
    'busytex_biber.js',
    'busytex.js',
    'busytex.wasm',
    'texmf.cnf',
    ...tierPackageFiles(tier),
  ];

  if (includeBiber) {
    core.push('biber.js', 'biber.wasm', 'biber.data');
  }

  if (manifest?.files && manifest.files.length > 0) {
    const existingSet = new Set(manifest.files.map((f) => f.name));
    return core.filter((name) => existingSet.has(name));
  }
  return core;
}

/**
 * Downloads missing files in the background using per-chunk resume in CacheStorage
 * with live MB downloaded, total MB, rolling speed (MB/s), and ETA.
 * Safe to call repeatedly: attaches to the in-flight download without restarting.
 */
export async function ensureAssetsCached(
  targetFiles: string[] | 'all',
  mode: 'required' | 'full' = 'required'
): Promise<{ ok: boolean; error?: string }> {
  const baseUrl = getConfiguredLatexWasmBaseUrl();
  await syncBaseUrlToWorkerConfig(baseUrl);

  if (typeof window === 'undefined' || !('caches' in window)) {
    return { ok: false, error: 'Browser CacheStorage is not available.' };
  }

  const manifest = await fetchManifest(baseUrl);
  const allManifestFiles =
    manifest?.files && manifest.files.length > 0
      ? manifest.files.map((f) => f.name)
      : Object.keys(FALLBACK_SIZES);

  const requestedList =
    targetFiles === 'all'
      ? allManifestFiles.filter((n) => !/^texlive-.*\.txt$|^texmfrepo\.txt$|\.profile$|\.providespackage\.txt$/i.test(n))
      : targetFiles;

  requestedList.forEach((f) => pendingDownloadFilesQueue.add(f));

  if (activeDownloadPromise) {
    return activeDownloadPromise;
  }

  activeDownloadPromise = (async (): Promise<{ ok: boolean; error?: string }> => {
    const wasmCache = await caches.open(LATEX_WASM_CACHE_NAME);
    const chunkCache = await caches.open(LATEX_CHUNK_CACHE_NAME);

    const sizeLookup = new Map<string, number>();
    manifest?.files?.forEach((f) => {
      if (typeof f.size === 'number') sizeLookup.set(f.name, f.size);
    });
    Object.entries(FALLBACK_SIZES).forEach(([k, v]) => {
      if (!sizeLookup.has(k)) sizeLookup.set(k, v);
    });

    const chunksMap = manifest?.chunks || {};
    const processed = new Set<string>();

    const getQueueSnapshot = () =>
      Array.from(pendingDownloadFilesQueue).filter((name) => !processed.has(name));

    let totalBytes = 0;
    let loadedBytes = 0;
    let completedFiles = 0;

    // Pre-scan queue for total bytes and already-cached files/chunks
    const initialQueue = Array.from(pendingDownloadFilesQueue);
    const cachedFileSizes = new Map<string, number>();

    for (const name of initialQueue) {
      const expected = sizeLookup.get(name) || 0;
      totalBytes += expected;
      const url = joinAssetUrl(baseUrl, name);
      if (await wasmCache.match(url)) {
        loadedBytes += expected;
        cachedFileSizes.set(name, expected);
      } else if (Array.isArray(chunksMap[name])) {
        let partialCached = 0;
        for (const pName of chunksMap[name]) {
          const pMatch = await chunkCache.match(joinAssetUrl(baseUrl, pName));
          if (pMatch) {
            const pBuf = await pMatch.arrayBuffer();
            partialCached += pBuf.byteLength;
          }
        }
        loadedBytes += partialCached;
        cachedFileSizes.set(name, partialCached);
      }
    }

    // Check if everything requested is already cached
    const missingAny = initialQueue.some((n) => {
      const expected = sizeLookup.get(n) || 0;
      return (cachedFileSizes.get(n) || 0) < expected || !expected;
    });

    if (!missingAny && initialQueue.length > 0) {
      let allMatch = true;
      for (const n of initialQueue) {
        if (!(await wasmCache.match(joinAssetUrl(baseUrl, n)))) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        pendingDownloadFilesQueue.clear();
        return { ok: true };
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, error: 'OFFLINE_NO_WASM' };
    }

    // Rolling speed samples over the last 4 seconds
    const samples: Array<{ t: number; bytes: number }> = [{ t: performance.now(), bytes: 0 }];
    let networkBytesTotal = 0;
    let lastEmit = 0;

    const updateTelemetry = (currentFile: string, force = false) => {
      const now = performance.now();
      if (!force && now - lastEmit < 160) return;
      lastEmit = now;

      samples.push({ t: now, bytes: networkBytesTotal });
      while (samples.length > 2 && now - samples[0].t > 4000) {
        samples.shift();
      }
      const first = samples[0];
      const dtSec = Math.max(0.25, (now - first.t) / 1000);
      const dBytes = networkBytesTotal - first.bytes;
      const speedBytesPerSec = dBytes > 0 ? dBytes / dtSec : 0;
      const remaining = Math.max(0, totalBytes - loadedBytes);
      const etaSeconds = speedBytesPerSec > 1024 ? remaining / speedBytesPerSec : null;
      const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;

      emitDownloadState({
        active: true,
        percent,
        loadedBytes: Math.min(loadedBytes, totalBytes || loadedBytes),
        totalBytes,
        speedBytesPerSec,
        etaSeconds,
        currentFile,
        completedFiles,
        totalFiles: pendingDownloadFilesQueue.size,
        error: null,
        mode,
      });
    };

    emitDownloadState({
      active: true,
      percent: totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0,
      loadedBytes,
      totalBytes,
      speedBytesPerSec: 0,
      etaSeconds: null,
      currentFile: 'Preparing offline LaTeX download...',
      completedFiles: 0,
      totalFiles: pendingDownloadFilesQueue.size,
      error: null,
      mode,
    });

    try {
      while (true) {
        const remainingQueue = getQueueSnapshot();
        if (remainingQueue.length === 0) break;

        for (const name of remainingQueue) {
          processed.add(name);
          const url = joinAssetUrl(baseUrl, name);
          const existing = await wasmCache.match(url);

          if (!existing) {
            // Adjust totalBytes if another file was added mid-flight
            if (!cachedFileSizes.has(name)) {
              const s = sizeLookup.get(name) || 0;
              totalBytes += s;
            }

            const partList = chunksMap[name];
            const mime = getContentTypeForAsset(name);

            if (Array.isArray(partList) && partList.length > 0) {
              const buffers: ArrayBuffer[] = [];
              for (let pIdx = 0; pIdx < partList.length; pIdx++) {
                const partName = partList[pIdx];
                const partUrl = joinAssetUrl(baseUrl, partName);
                const cachedPart = await chunkCache.match(partUrl);
                if (cachedPart) {
                  buffers.push(await cachedPart.arrayBuffer());
                  continue;
                }

                const label = `${name} (${pIdx + 1}/${partList.length})`;
                updateTelemetry(label, true);
                const buf = await streamUrlBytes(partUrl, (delta) => {
                  loadedBytes += delta;
                  networkBytesTotal += delta;
                  updateTelemetry(label);
                });
                buffers.push(buf);
                await chunkCache.put(
                  partUrl,
                  new Response(buf, { status: 200, headers: { 'Content-Type': mime } })
                );
              }

              await wasmCache.put(
                url,
                new Response(new Blob(buffers, { type: mime }), {
                  status: 200,
                  headers: { 'Content-Type': mime },
                })
              );

              // Clean up assembled temporary chunks to avoid double disk usage
              for (const partName of partList) {
                await chunkCache.delete(joinAssetUrl(baseUrl, partName)).catch(() => {});
              }
            } else {
              updateTelemetry(name, true);
              const buf = await streamUrlBytes(url, (delta) => {
                loadedBytes += delta;
                networkBytesTotal += delta;
                updateTelemetry(name);
              });
              await wasmCache.put(
                url,
                new Response(buf, { status: 200, headers: { 'Content-Type': mime } })
              );
            }
          }

          completedFiles++;
          updateTelemetry(name, true);
        }
      }

      emitDownloadState({
        active: false,
        percent: 100,
        loadedBytes: totalBytes,
        totalBytes,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        currentFile: 'Cached offline!',
        completedFiles,
        totalFiles: pendingDownloadFilesQueue.size,
        error: null,
        mode,
      });

      pendingDownloadFilesQueue.clear();
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) || /Failed to fetch|NetworkError/i.test(msg);
      const friendly = isOffline
        ? 'Connection paused — completed chunks are saved offline. Reconnect and retry to resume.'
        : `Download failed: ${msg}`;
      emitDownloadState({
        active: false,
        error: friendly,
      });
      pendingDownloadFilesQueue.clear();
      return { ok: false, error: isOffline ? 'OFFLINE_NO_WASM' : friendly };
    } finally {
      activeDownloadPromise = null;
    }
  })();

  return activeDownloadPromise;
}

export async function precacheOfflineLatexPack(): Promise<{ ok: boolean; error?: string }> {
  if (isDemoSessionActive()) {
    return {
      ok: false,
      error: 'Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.',
    };
  }
  const baseUrl = getConfiguredLatexWasmBaseUrl();
  const manifest = await fetchManifest(baseUrl);
  // texlive-extra.data is a strict 100% superset of basic + recommended; skip optional biber until needed
  const fullFiles = determineNeededFilesForTier('extra', manifest, false);
  const res = await ensureAssetsCached(fullFiles, 'full');
  if (!res.ok) return res;
  try {
    await getOrInitRunner('extra');
  } catch {
    /* worker initializes on demand */
  }
  return { ok: true };
}

export async function verifyOfflineLatexPack(): Promise<{
  ok: boolean;
  verifiedCount: number;
  totalCount: number;
  repairedCount: number;
  error?: string;
}> {
  if (typeof window === 'undefined' || !('caches' in window)) {
    return {
      ok: false,
      verifiedCount: 0,
      totalCount: 0,
      repairedCount: 0,
      error: 'Browser CacheStorage is not available.',
    };
  }

  const baseUrl = getConfiguredLatexWasmBaseUrl();
  await syncBaseUrlToWorkerConfig(baseUrl);
  const manifest = await fetchManifest(baseUrl);
  const requiredFiles = determineNeededFilesForTier('extra', manifest, false);
  const wasmCache = await caches.open(LATEX_WASM_CACHE_NAME);

  const missingOrCorrupt: string[] = [];
  let verifiedCount = 0;

  for (const name of requiredFiles) {
    const url = joinAssetUrl(baseUrl, name);
    const match = await wasmCache.match(url);
    if (!match) {
      missingOrCorrupt.push(name);
      continue;
    }
    const lenHeader = Number(match.headers.get('content-length') || '0');
    if (lenHeader > 0) {
      verifiedCount++;
    } else {
      const buf = await match.clone().arrayBuffer();
      if (buf.byteLength > 0) verifiedCount++;
      else {
        await wasmCache.delete(url);
        missingOrCorrupt.push(name);
      }
    }
  }

  if (missingOrCorrupt.length === 0) {
    return {
      ok: true,
      verifiedCount,
      totalCount: requiredFiles.length,
      repairedCount: 0,
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      verifiedCount,
      totalCount: requiredFiles.length,
      repairedCount: 0,
      error: `${missingOrCorrupt.length} engine file(s) missing offline (${missingOrCorrupt.slice(0, 2).join(', ')}). Connect to internet and retry.`,
    };
  }

  const repairRes = await ensureAssetsCached(missingOrCorrupt, 'full');
  if (!repairRes.ok) {
    return {
      ok: false,
      verifiedCount,
      totalCount: requiredFiles.length,
      repairedCount: 0,
      error: repairRes.error || 'Failed to repair missing LaTeX engine files.',
    };
  }

  return {
    ok: true,
    verifiedCount: requiredFiles.length,
    totalCount: requiredFiles.length,
    repairedCount: missingOrCorrupt.length,
  };
}

// ============================================================================
// Lazy BusyTeX Worker Singleton + Compile Queue (Single-Tier VFS Mount)
// ============================================================================

let runnerPromise: Promise<BusyTexRunner> | null = null;
let runnerInstance: BusyTexRunner | null = null;
let runnerBaseUrl: string | null = null;
let runnerTier: LatexDataTier | null = null;
let compileQueue: Promise<unknown> = Promise.resolve();

export function resetLatexRunner(): void {
  if (runnerInstance) {
    try {
      runnerInstance.terminate();
    } catch {
      /* ignore */
    }
    runnerInstance = null;
  }
  runnerPromise = null;
  runnerBaseUrl = null;
  runnerTier = null;
}

const TIER_RANK: Record<LatexDataTier, number> = { basic: 1, recommended: 2, extra: 3 };

async function getOrInitRunner(
  tier: LatexDataTier = 'extra',
  onStatus?: (s: LatexCompileStatus) => void
): Promise<BusyTexRunner> {
  const baseUrl = getConfiguredLatexWasmBaseUrl();
  await syncBaseUrlToWorkerConfig(baseUrl);

  // If an existing runner uses a smaller tier than now needed, upgrade cleanly so ls-R reflects the larger tier
  if (runnerTier && TIER_RANK[runnerTier] < TIER_RANK[tier]) {
    resetLatexRunner();
  }

  const activeTier = runnerTier && TIER_RANK[runnerTier] >= TIER_RANK[tier] ? runnerTier : tier;

  if (runnerInstance && runnerInstance.isInitialized() && runnerBaseUrl === baseUrl) {
    return runnerInstance;
  }
  if (runnerPromise && runnerBaseUrl === baseUrl) {
    return runnerPromise;
  }

  runnerBaseUrl = baseUrl;
  runnerTier = activeTier;
  runnerPromise = (async () => {
    const offlineStatus = await getLatexOfflineStatus();
    if (typeof navigator !== 'undefined' && !navigator.onLine && !offlineStatus.wasmReady) {
      throw new Error('OFFLINE_NO_WASM');
    }

    onStatus?.({
      phase: 'initializing',
      message: `Starting offline WebAssembly TeX worker (${activeTier})...`,
      percent: 100,
    });

    const { BusyTexRunner: RunnerClass } = await import('texlyre-busytex');
    // Mount ONLY one standalone tier package so smaller tiers never overwrite /texlive/texmf-dist/ls-R
    const singleTierJs = joinAssetUrl(baseUrl, `texlive-${activeTier}.js`);

    const runner = new RunnerClass({
      busytexBasePath: '/latex-worker',
      engineMode: 'combined',
      preloadDataPackages: [singleTierJs],
      catalogDataPackages: [],
      onDownloadProgress: (p) => {
        onStatus?.({
          phase: 'initializing',
          message: `Mounting TeX Live packages (${p.percent}%)...`,
          percent: p.percent,
        });
      },
    });

    await runner.initialize(true);
    runnerInstance = runner;
    return runner;
  })().catch((err) => {
    runnerPromise = null;
    runnerInstance = null;
    runnerTier = null;
    throw err;
  });

  return runnerPromise;
}

export function compileLatexDocument(
  source: string,
  options: {
    engine?: LatexEngineType;
    rerun?: boolean;
    forceRecompile?: boolean;
    offlineOnly?: boolean;
    onStatus?: (status: LatexCompileStatus) => void;
  } = {}
): Promise<LatexCompileResponse> {
  if (isDemoSessionActive()) {
    const msg = 'Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.';
    options.onStatus?.({ phase: 'done', message: msg, percent: 100 });
    return Promise.resolve({
      success: false,
      log: msg,
      demoBlocked: true,
      error: msg,
    });
  }
  const run = async (): Promise<LatexCompileResponse> => {
    const engine: LatexEngineType = options.engine || 'pdflatex';
    const reportStatus = (nextStatus: LatexCompileStatus) => {
      const isActivePhase =
        nextStatus.phase === 'checking-cache' ||
        nextStatus.phase === 'downloading-engine' ||
        nextStatus.phase === 'initializing' ||
        nextStatus.phase === 'compiling';
      emitGlobalCompileState({
        active: isActivePhase,
        phase: nextStatus.phase,
        message: nextStatus.message,
        engine,
        percent: nextStatus.percent,
      });
      options.onStatus?.(nextStatus);
    };

    reportStatus({ phase: 'checking-cache', message: 'Checking offline PDF cache...' });
    const hash = await hashLatexSource(engine, source);

    if (!options.forceRecompile) {
      const cached = await getCachedCompiledPdf(hash);
      if (cached) {
        reportStatus({ phase: 'done', message: 'Loaded compiled PDF from offline cache', percent: 100 });
        return {
          success: true,
          pdf: cached.pdf,
          log: cached.log,
          fromCache: true,
        };
      }
    }

    try {
      if (options.offlineOnly) {
        const offlineStatus = await getLatexOfflineStatus();
        if (!offlineStatus.fullPackReady) {
          return {
            success: false,
            log: '',
            offlineBlocked: true,
            error: 'Offline TeX pack not downloaded yet (open Export → PDF first to download).',
          };
        }
      }

      const baseUrl = getConfiguredLatexWasmBaseUrl();
      const manifest = options.offlineOnly ? null : await fetchManifest(baseUrl);
      const requiredTier = await resolveBestAvailableTier(detectRequiredTierForSource(source));
      const needsBiber = /\\(?:bibliography|addbibresource|printbibliography)\b/.test(source);
      const neededFiles = determineNeededFilesForTier(requiredTier, manifest, needsBiber);

      if (!options.offlineOnly) {
        reportStatus({
          phase: 'downloading-engine',
          message: 'Ensuring offline TeX packages are cached...',
        });

        const dlRes = await ensureAssetsCached(neededFiles, requiredTier === 'extra' ? 'full' : 'required');
        if (!dlRes.ok) {
          throw new Error(dlRes.error || 'Failed to cache TeX WASM assets');
        }
      }

      const runner = await getOrInitRunner(requiredTier, reportStatus);
      reportStatus({ phase: 'compiling', message: `Compiling with ${engine} (WebAssembly)...`, percent: 100 });

      const { PdfLatex, XeLatex, LuaLatex } = await import('texlyre-busytex');
      const compiler =
        engine === 'xelatex'
          ? new XeLatex(runner)
          : engine === 'lualatex'
          ? new LuaLatex(runner)
          : new PdfLatex(runner);

      const needsRerun =
        options.rerun ??
        /\\(?:tableofcontents|ref|pageref|cite|listoffigures|listoftables)\b|remember picture/.test(source);

      const res: CompileResult = await compiler.compile({
        input: source,
        mainTexPath: 'main.tex',
        rerun: needsRerun,
        verbose: 'info',
      });

      if (res.success && res.pdf && res.pdf.byteLength > 0) {
        const pdfBytes = res.pdf instanceof Uint8Array ? res.pdf : new Uint8Array(res.pdf);
        await saveCachedCompiledPdf(hash, pdfBytes, res.log || '', engine);
        reportStatus({ phase: 'done', message: 'Compiled cleanly', percent: 100 });
        return {
          success: true,
          pdf: pdfBytes,
          log: res.log || '',
          fromCache: false,
        };
      }

      reportStatus({ phase: 'error', message: 'LaTeX compilation reported errors' });
      return {
        success: false,
        pdf: res.pdf && res.pdf.byteLength > 0 ? new Uint8Array(res.pdf) : undefined,
        log: res.log || 'Compilation failed without a detailed log.',
        error: 'Compilation failed — check the TeX log for missing packages or syntax issues.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'OFFLINE_NO_WASM') {
        reportStatus({ phase: 'error', message: 'Offline & LaTeX WASM engine not cached yet' });
        return {
          success: false,
          log: '',
          offlineBlocked: true,
          error: 'You are offline and the one-time TeX WASM engine has not been downloaded yet.',
        };
      }
      reportStatus({ phase: 'error', message: msg });
      return {
        success: false,
        log: msg,
        error: msg,
      };
    }
  };

  const chained = compileQueue.then(run, run);
  compileQueue = chained.catch(() => {});
  return chained;
}
