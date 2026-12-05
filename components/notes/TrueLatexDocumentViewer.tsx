'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  Terminal,
  CloudDownload,
  CheckCircle2,
  WifiOff,
  AlertTriangle,
  Settings2,
  Trash2,
  Loader2,
  Gauge,
  Clock,
  HardDrive,
} from 'lucide-react';
import { FormattedNoteReader } from './LatexMarkdownEngine';
import {
  compileLatexDocument,
  precacheOfflineLatexPack,
  getConfiguredLatexWasmBaseUrl,
  setCustomLatexWasmBaseUrl,
  useLatexDownloadState,
  formatBytes,
  formatSpeed,
  formatEta,
  LatexEngineType,
  LatexCompileStatus,
} from '@/lib/latexWasmEngine';
import { getLatexOfflineStatus, clearAllOfflineWasmAssets } from '@/lib/latexCache';

function ensureCompleteLatexDocument(source: string): string {
  const trimmed = source.trim();
  if (/\\documentclass\b/.test(trimmed) && /\\begin\{document\}/.test(trimmed)) {
    return trimmed;
  }
  const hasDocEnv = /\\begin\{document\}/.test(trimmed);
  const body = hasDocEnv ? trimmed : `\\begin{document}\n${trimmed}\n\\end{document}`;
  return [
    '\\documentclass[11pt, a4paper]{article}',
    '\\usepackage[margin=0.75in]{geometry}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage{amsmath, amssymb, booktabs, xcolor}',
    body,
  ].join('\n');
}

function PdfCanvasViewer({
  pdfBytes,
  zoom,
  isLight,
}: {
  pdfBytes: Uint8Array;
  zoom: number;
  isLight: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState<number>(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let pdfDoc: { numPages: number; getPage: (n: number) => Promise<any>; destroy?: () => Promise<void> } | null = null;

    async function renderPages() {
      const container = containerRef.current;
      if (!container) return;
      setIsRendering(true);
      setRenderError(null);

      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/latex-worker/pdf.worker.min.mjs';

        const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
        pdfDoc = await loadingTask.promise;
        if (cancelled || !pdfDoc) return;

        setPageCount(pdfDoc.numPages);
        container.innerHTML = '';

        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2.25) : 1.5;

        for (let p = 1; p <= pdfDoc.numPages; p++) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(p);
          const viewport = page.getViewport({ scale: 1.35 * zoom });

          const pageCard = document.createElement('div');
          pageCard.className = `rounded-xl overflow-hidden shadow-xl border mx-auto ${
            isLight ? 'bg-white border-slate-200' : 'bg-white border-slate-700'
          }`;
          pageCard.style.width = `${Math.floor(viewport.width)}px`;
          pageCard.style.maxWidth = '100%';

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.style.display = 'block';

          const ctx = canvas.getContext('2d');
          pageCard.appendChild(canvas);
          container.appendChild(pageCard);

          if (ctx) {
            await page.render({
              canvas,
              canvasContext: ctx,
              viewport,
              transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            }).promise;
          }
        }
        if (!cancelled) setIsRendering(false);
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Failed to render PDF pages');
          setIsRendering(false);
        }
      }
    }

    renderPages();

    return () => {
      cancelled = true;
      pdfDoc?.destroy?.().catch(() => {});
    };
  }, [pdfBytes, zoom, isLight]);

  if (renderError) {
    return (
      <div className={`p-4 rounded-xl border text-xs ${isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-950/30 border-red-500/30 text-red-300'}`}>
        PDF viewer error: {renderError}
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      {isRendering && (
        <div className="flex items-center justify-center gap-2 py-2 text-xs opacity-70">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Rendering {pageCount > 0 ? `${pageCount} pages` : 'PDF'}...</span>
        </div>
      )}
      <div ref={containerRef} className="flex flex-col items-center gap-4 w-full" />
    </div>
  );
}

export function TrueLatexDocumentViewer({
  content,
  title = 'latex-notes',
  isLight,
  katexReady,
  onSwitchToRich,
}: {
  content: string;
  title?: string;
  isLight: boolean;
  katexReady: boolean;
  onSwitchToRich?: () => void;
}) {
  const defaultEngine: LatexEngineType = /\\usepackage\{(?:fontspec|unicode-math)\}/.test(content)
    ? 'xelatex'
    : 'pdflatex';

  const downloadState = useLatexDownloadState();
  const [engine, setEngine] = useState<LatexEngineType>(defaultEngine);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [compileLog, setCompileLog] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineBlocked, setOfflineBlocked] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [status, setStatus] = useState<LatexCompileStatus>({
    phase: 'checking-cache',
    message: 'Preparing LaTeX document...',
  });
  const [zoom, setZoom] = useState(1);
  const [showLog, setShowLog] = useState(false);
  const [showR2Config, setShowR2Config] = useState(false);
  const [showFallbackPreview, setShowFallbackPreview] = useState(false);
  const [r2Input, setR2Input] = useState(() => getConfiguredLatexWasmBaseUrl());
  const [offlineStats, setOfflineStats] = useState<{
    wasmReady: boolean;
    wasmAssetsCount: number;
    cachedPdfsCount: number;
  }>({ wasmReady: false, wasmAssetsCount: 0, cachedPdfsCount: 0 });

  const refreshOfflineStats = async () => {
    const s = await getLatexOfflineStatus();
    setOfflineStats(s);
  };

  useEffect(() => {
    refreshOfflineStats();
  }, [downloadState.active]);

  const runCompile = async (forceRecompile = false) => {
    const doc = ensureCompleteLatexDocument(content);
    setErrorMsg(null);
    setOfflineBlocked(false);

    const res = await compileLatexDocument(doc, {
      engine,
      forceRecompile,
      onStatus: setStatus,
    });

    setCompileLog(res.log || '');
    if (res.success && res.pdf) {
      setPdfBytes(res.pdf);
      setFromCache(Boolean(res.fromCache));
      setErrorMsg(null);
      refreshOfflineStats();
    } else {
      if (res.pdf) setPdfBytes(res.pdf);
      setOfflineBlocked(Boolean(res.offlineBlocked));
      setErrorMsg(res.error || 'Compilation failed');
    }
  };

  useEffect(() => {
    if (!content.trim()) return;
    runCompile(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, engine]);

  const handleDownloadPdf = () => {
    if (!pdfBytes) return;
    const blob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (title || 'notes').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'notes';
    a.href = url;
    a.download = `${safeName}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handleCacheOfflinePack = async () => {
    setErrorMsg(null);
    const res = await precacheOfflineLatexPack();
    await refreshOfflineStats();
    if (res.ok) {
      runCompile(false);
    } else if (res.error && res.error !== 'OFFLINE_NO_WASM') {
      setErrorMsg(res.error);
    }
  };

  const handleSaveR2Url = async () => {
    await setCustomLatexWasmBaseUrl(r2Input);
    setShowR2Config(false);
    refreshOfflineStats();
    runCompile(false);
  };

  const handleClearCache = async () => {
    await clearAllOfflineWasmAssets();
    setPdfBytes(null);
    await refreshOfflineStats();
  };

  const isBusy =
    downloadState.active ||
    status.phase === 'checking-cache' ||
    status.phase === 'downloading-engine' ||
    status.phase === 'initializing' ||
    status.phase === 'compiling';

  return (
    <div className="w-full space-y-3">
      {/* True LaTeX Control Bar */}
      <div
        className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
          isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-900/90 border-slate-800 text-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value as LatexEngineType)}
            title="TeX Engine"
            className={`px-2 py-1 rounded-lg text-[10px] sm:text-xs font-bold border outline-none ${
              isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800 border-slate-700 text-slate-200'
            }`}
          >
            <option value="pdflatex">pdfLaTeX</option>
            <option value="xelatex">XeLaTeX</option>
            <option value="lualatex">LuaLaTeX</option>
          </select>

          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold ${
              offlineStats.wasmReady
                ? isLight
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : isLight
                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {offlineStats.wasmReady ? <CheckCircle2 className="w-3 h-3" /> : <CloudDownload className="w-3 h-3" />}
            <span>{offlineStats.wasmReady ? 'Offline Ready' : downloadState.active ? 'Downloading...' : 'First-Time Setup'}</span>
          </span>

          {!offlineStats.wasmReady && !downloadState.active && (
            <button
              type="button"
              onClick={handleCacheOfflinePack}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              <CloudDownload className="w-3 h-3" />
              <span>Cache Full Offline Pack</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {pdfBytes && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                title="Zoom Out"
                className={`p-1.5 rounded-lg border text-xs ${isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'}`}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[10px] font-bold px-1">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
                title="Zoom In"
                className={`p-1.5 rounded-lg border text-xs ${isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'}`}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => runCompile(true)}
            title="Recompile TeX Document"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold disabled:opacity-40 ${
              isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
            }`}
          >
            <RefreshCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Recompile</span>
          </button>

          {pdfBytes && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              title="Download compiled PDF"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                isLight ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              <Download className="w-3 h-3" />
              <span>PDF</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowLog((s) => !s)}
            title="Toggle TeX Compiler Log"
            className={`p-1.5 rounded-lg border text-[10px] font-bold ${
              showLog
                ? isLight ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300'
                : isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowR2Config((s) => !s)}
            title="CDN Source & Offline Cache Settings"
            className={`p-1.5 rounded-lg border text-[10px] font-bold ${
              showR2Config
                ? isLight ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                : isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* CDN URL & Cache Settings Drawer */}
      {showR2Config && (
        <div className={`p-3 rounded-xl border space-y-2.5 text-xs ${isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-900 border-slate-700 text-slate-200'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-black text-[11px] uppercase tracking-wider">LaTeX WASM CDN Source &amp; Offline Cache</span>
            <span className="text-[10px] opacity-70">
              {offlineStats.wasmAssetsCount} engine files • {offlineStats.cachedPdfsCount} PDFs cached
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={r2Input}
              onChange={(e) => setR2Input(e.target.value)}
              placeholder="https://anandgonaboyina.github.io/grindboard-latex-wasm-cdn/busytex"
              className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-mono outline-none ${
                isLight ? 'bg-white border-slate-300 text-slate-800' : 'bg-slate-950 border-slate-700 text-slate-100'
              }`}
            />
            <button
              type="button"
              onClick={handleSaveR2Url}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shrink-0"
            >
              Save URL
            </button>
            <button
              type="button"
              onClick={handleCacheOfflinePack}
              disabled={downloadState.active}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 disabled:opacity-50"
            >
              Download Full Pack
            </button>
            <button
              type="button"
              onClick={handleClearCache}
              title="Clear cached WASM & PDFs"
              className={`px-2.5 py-1.5 rounded-lg border font-bold text-xs shrink-0 inline-flex items-center gap-1 ${
                isLight ? 'bg-white border-red-200 text-red-600 hover:bg-red-50' : 'bg-slate-800 border-red-500/30 text-red-400 hover:bg-red-500/10'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
          <p className="text-[10px] opacity-75">
            First-time download resumes automatically per chunk if interrupted and persists cleanly in background if you close this modal or switch notes.
          </p>
        </div>
      )}

      {/* Rich Visual First-Time Download & Compile Progress Card */}
      {(downloadState.active || (isBusy && !pdfBytes)) && (
        <div
          className={`p-4 sm:p-5 rounded-2xl border shadow-lg space-y-3.5 ${
            isLight
              ? 'bg-gradient-to-br from-blue-50/90 via-white to-indigo-50/80 border-blue-200 text-slate-800'
              : 'bg-gradient-to-br from-slate-900 via-[#0f172a] to-indigo-950/40 border-blue-500/30 text-slate-100'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className={`p-2.5 rounded-xl shrink-0 ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-300'}`}>
                {downloadState.active ? (
                  <CloudDownload className="w-5 h-5 animate-pulse" />
                ) : (
                  <Loader2 className="w-5 h-5 animate-spin" />
                )}
              </div>
              <div>
                <h3 className="text-xs sm:text-sm font-black tracking-tight">
                  {downloadState.active
                    ? 'Downloading Offline LaTeX Engine (One-Time)'
                    : status.message || 'Compiling True LaTeX PDF...'}
                </h3>
                <p className={`text-[11px] mt-0.5 leading-snug ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  {downloadState.active
                    ? 'Cached permanently in your browser for offline rendering. You can close this modal or keep using the app—download continues in the background without restarting.'
                    : 'Running WebAssembly TeX compiler inside a background worker without blocking the UI.'}
                </p>
              </div>
            </div>
            {downloadState.active && (
              <span className={`text-sm sm:text-base font-black font-mono shrink-0 ${isLight ? 'text-blue-600' : 'text-blue-300'}`}>
                {downloadState.percent}%
              </span>
            )}
          </div>

          {/* Progress Track */}
          <div className={`w-full h-2.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-slate-800'}`}>
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                downloadState.active
                  ? 'bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-400'
                  : 'bg-gradient-to-r from-emerald-500 to-teal-400 animate-pulse'
              }`}
              style={{ width: `${downloadState.active ? Math.max(2, downloadState.percent) : 100}%` }}
            />
          </div>

          {/* Telemetry Pills: Size Downloaded / Speed / ETA / File */}
          {downloadState.active && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${
                  isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800/80 border-slate-700 text-slate-200'
                }`}>
                  <HardDrive className="w-3 h-3 text-blue-500" />
                  <span className="font-mono">
                    {formatBytes(downloadState.loadedBytes)} / {formatBytes(downloadState.totalBytes)}
                  </span>
                </span>

                <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${
                  isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800/80 border-slate-700 text-slate-200'
                }`}>
                  <Gauge className="w-3 h-3 text-emerald-500" />
                  <span className="font-mono">{formatSpeed(downloadState.speedBytesPerSec)}</span>
                </span>

                <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${
                  isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800/80 border-slate-700 text-slate-200'
                }`}>
                  <Clock className="w-3 h-3 text-amber-500" />
                  <span>{formatEta(downloadState.etaSeconds)}</span>
                </span>
              </div>

              <span className={`text-[10px] font-mono truncate max-w-full sm:max-w-[260px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                {downloadState.currentFile} ({downloadState.completedFiles}/{downloadState.totalFiles})
              </span>
            </div>
          )}

          {!pdfBytes && (
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setShowFallbackPreview((v) => !v)}
                className={`text-[10px] font-bold underline opacity-75 hover:opacity-100 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}
              >
                {showFallbackPreview ? 'Hide interim preview' : 'Show interim text preview while loading'}
              </button>
              {onSwitchToRich && (
                <button
                  type="button"
                  onClick={onSwitchToRich}
                  className={`text-[10px] font-bold underline opacity-75 hover:opacity-100 ${isLight ? 'text-indigo-600' : 'text-indigo-300'}`}
                >
                  Switch to Rich View
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Error / Offline Fallback Banner */}
      {(errorMsg || downloadState.error) && (
        <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
          offlineBlocked
            ? isLight ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
            : isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-950/30 border-red-500/30 text-red-300'
        }`}>
          <div className="flex items-center justify-between gap-2 font-bold">
            <span className="flex items-center gap-1.5">
              {offlineBlocked ? <WifiOff className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
              <span>{errorMsg || downloadState.error}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => runCompile(false)}
                className="underline font-black text-[11px]"
              >
                Retry
              </button>
              {onSwitchToRich && (
                <button
                  type="button"
                  onClick={onSwitchToRich}
                  className="underline font-black text-[11px]"
                >
                  Rich View
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TeX Log Output */}
      {showLog && (
        <pre className={`p-3 rounded-xl border text-[10px] font-mono max-h-56 overflow-auto whitespace-pre-wrap ${
          isLight ? 'bg-slate-900 text-slate-200 border-slate-700' : 'bg-black/60 text-slate-300 border-slate-800'
        }`}>
          {compileLog || 'No compiler log output yet.'}
        </pre>
      )}

      {/* Compiled True LaTeX PDF Pages (no raw LaTeX dump during first-time download unless explicitly toggled) */}
      {pdfBytes ? (
        <div className="space-y-2">
          {fromCache && !isBusy && (
            <div className="text-[10px] font-bold opacity-60 text-right">
              Served from offline IndexedDB PDF cache
            </div>
          )}
          <PdfCanvasViewer pdfBytes={pdfBytes} zoom={zoom} isLight={isLight} />
        </div>
      ) : (showFallbackPreview || (errorMsg && !isBusy)) ? (
        <div className="pt-1">
          <FormattedNoteReader content={content} isLight={isLight} katexReady={katexReady} />
        </div>
      ) : null}
    </div>
  );
}
