'use client';

import React, { useEffect, useState } from 'react';
import {
  CloudDownload,
  CheckCircle2,
  Loader2,
  Gauge,
  Clock,
  HardDrive,
  Trash2,
  Settings2,
  AlertTriangle,
  Play,
  Terminal,
  Copy,
  X,
  RefreshCw,
} from 'lucide-react';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import { copyText } from './LatexMarkdownEngine';
import { buildLatexAiRulesPrompt } from '@/lib/latexAiPrompts';
import {
  compileLatexDocument,
  precacheOfflineLatexPack,
  verifyOfflineLatexPack,
  getConfiguredLatexWasmBaseUrl,
  setCustomLatexWasmBaseUrl,
  useLatexDownloadState,
  useLatexCompileState,
  formatBytes,
  formatSpeed,
  formatEta,
} from '@/lib/latexWasmEngine';
import { getLatexOfflineStatus, clearAllOfflineWasmAssets } from '@/lib/latexCache';
import { isDemoSessionActive } from '@/lib/demoSession';

interface OfflineStats {
  wasmReady: boolean;
  fullPackReady: boolean;
  wasmAssetsCount: number;
  cachedPdfsCount: number;
}

const SMOKE_TEST_TEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\begin{document}',
  'GrindBoard True \\LaTeX\\ WASM Check: $E = mc^2$.',
  '\\end{document}',
].join('\n');

export function LatexEngineToolbarButton({
  isOpen,
  onToggle,
  isLight,
}: {
  isOpen: boolean;
  onToggle: () => void;
  isLight: boolean;
}) {
  const downloadState = useLatexDownloadState();
  const compileState = useLatexCompileState();
  const [offlineStats, setOfflineStats] = useState<OfflineStats>({
    wasmReady: false,
    fullPackReady: false,
    wasmAssetsCount: 0,
    cachedPdfsCount: 0,
  });

  useEffect(() => {
    let cancelled = false;
    getLatexOfflineStatus().then((stats) => {
      if (!cancelled) setOfflineStats(stats);
    });
    return () => {
      cancelled = true;
    };
  }, [downloadState.active, compileState.active]);

  const badgeLabel = downloadState.active
    ? `TeX ${downloadState.percent}%`
    : compileState.active
    ? 'Compiling...'
    : offlineStats.fullPackReady
    ? 'TeX Offline'
    : offlineStats.wasmReady
    ? 'TeX Basic'
    : 'TeX Engine';

  return (
    <button
      type="button"
      onClick={onToggle}
      title={
        downloadState.active
          ? `Downloading Offline LaTeX Pack: ${downloadState.percent}% (${formatSpeed(downloadState.speedBytesPerSec)}, ${formatEta(downloadState.etaSeconds)})`
          : compileState.active
          ? compileState.message
          : 'Manage True LaTeX Offline Engine, Download Progress & Compiler'
      }
      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-xs font-bold border transition-all active:scale-95 ${
        downloadState.active
          ? isLight
            ? 'bg-blue-50 border-blue-300 text-blue-700 shadow-sm'
            : 'bg-blue-500/20 border-blue-400/40 text-blue-300 shadow-sm'
          : compileState.active
          ? isLight
            ? 'bg-indigo-50 border-indigo-300 text-indigo-700 shadow-sm'
            : 'bg-indigo-500/20 border-indigo-400/40 text-indigo-300 shadow-sm'
          : isOpen
          ? isLight
            ? 'bg-slate-200 border-slate-300 text-slate-800 shadow-sm'
            : 'bg-slate-700 border-slate-600 text-white shadow-sm'
          : offlineStats.fullPackReady
          ? isLight
            ? 'bg-emerald-50/80 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
            : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
          : isLight
          ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
          : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700 text-slate-300'
      }`}
    >
      {downloadState.active ? (
        <CloudDownload className="w-3 h-3 animate-pulse shrink-0" />
      ) : compileState.active ? (
        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
      ) : offlineStats.fullPackReady || offlineStats.wasmReady ? (
        <CheckCircle2 className="w-3 h-3 shrink-0" />
      ) : (
        <CloudDownload className="w-3 h-3 shrink-0" />
      )}
      <span>{badgeLabel}</span>
    </button>
  );
}

export function LatexEngineDrawer({
  isLight = false,
  variant = 'drawer',
  onClose,
  canCompileActiveNote = false,
  onCompileActiveNote,
}: {
  isLight?: boolean;
  variant?: 'drawer' | 'settings';
  onClose?: () => void;
  canCompileActiveNote?: boolean;
  onCompileActiveNote?: () => void;
}) {
  const downloadState = useLatexDownloadState();
  const compileState = useLatexCompileState();
  const [offlineStats, setOfflineStats] = useState<OfflineStats>({
    wasmReady: false,
    fullPackReady: false,
    wasmAssetsCount: 0,
    cachedPdfsCount: 0,
  });
  const [showAdvanced, setShowAdvanced] = useState(variant === 'settings');
  const [r2Input, setR2Input] = useState(() => getConfiguredLatexWasmBaseUrl());
  const [urlSaved, setUrlSaved] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [packNotice, setPackNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const isDemoMode = isDemoSessionActive();
  const [testRunning, setTestRunning] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    log?: string;
  } | null>(null);
  const [showTestLog, setShowTestLog] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);

  const refreshStats = async () => {
    const s = await getLatexOfflineStatus();
    setOfflineStats(s);
  };

  useEffect(() => {
    refreshStats();
  }, [downloadState.active, compileState.active]);

  const handleDownloadFullPack = async () => {
    if (isDemoMode) {
      setPackNotice({
        ok: true,
        text: 'Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.',
      });
      return;
    }
    if (packBusy || downloadState.active) return;
    setTestResult(null);
    setPackNotice(null);
    setPackBusy(true);
    try {
      if (offlineStats.fullPackReady) {
        const res = await verifyOfflineLatexPack();
        await refreshStats();
        if (res.ok) {
          setPackNotice({
            ok: true,
            text:
              res.repairedCount > 0
                ? `Verified & repaired ${res.repairedCount} file(s). All ${res.totalCount} offline LaTeX assets are ready.`
                : `Verified! All ${res.verifiedCount}/${res.totalCount} offline LaTeX engine files are cached & intact.`,
          });
        } else {
          setPackNotice({
            ok: false,
            text: res.error || 'Verification failed.',
          });
        }
      } else {
        const res = await precacheOfflineLatexPack();
        await refreshStats();
        if (res.ok) {
          setPackNotice({
            ok: true,
            text: 'Full offline LaTeX pack cached and ready!',
          });
        } else if (res.error && res.error !== 'OFFLINE_NO_WASM') {
          setPackNotice({ ok: false, text: res.error });
        }
      }
    } finally {
      setPackBusy(false);
    }
  };

  const handleClearCache = async () => {
    await clearAllOfflineWasmAssets();
    setTestResult(null);
    setPackNotice(null);
    await refreshStats();
  };

  const handleSaveUrl = async () => {
    await setCustomLatexWasmBaseUrl(r2Input);
    setR2Input(getConfiguredLatexWasmBaseUrl());
    setUrlSaved(true);
    setPackNotice({
      ok: true,
      text: 'CDN URL saved locally in your browser (preserved across sign-out).',
    });
    setTimeout(() => setUrlSaved(false), 1800);
    await refreshStats();
  };

  const handleTestCompile = async () => {
    if (isDemoMode) {
      setPackNotice({
        ok: true,
        text: 'Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.',
      });
      return;
    }
    if (testRunning) return;
    setTestRunning(true);
    setTestResult(null);
    const res = await compileLatexDocument(SMOKE_TEST_TEX, {
      engine: 'pdflatex',
      forceRecompile: true,
    });
    setTestRunning(false);
    await refreshStats();
    if (res.success) {
      setTestResult({
        ok: true,
        message: 'TeX compiler test succeeded cleanly.',
        log: res.log,
      });
    } else {
      setTestResult({
        ok: false,
        message: res.error || 'TeX compiler test failed.',
        log: res.log,
      });
      setShowTestLog(true);
    }
  };

  const handleCopyRules = async () => {
    if (await copyText(buildLatexAiRulesPrompt())) {
      setCopiedRules(true);
      setTimeout(() => setCopiedRules(false), 1800);
    }
  };

  const handleCopyLog = async () => {
    const text = testResult?.log || testResult?.message || compileState.message || '';
    if (text && (await copyText(text))) {
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 1800);
    }
  };

  const statusTone = offlineStats.fullPackReady
    ? isLight
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    : offlineStats.wasmReady
    ? isLight
      ? 'bg-blue-50 text-blue-700 border-blue-200'
      : 'bg-blue-500/15 text-blue-300 border-blue-500/30'
    : isLight
    ? 'bg-amber-50 text-amber-700 border-amber-200'
    : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  const containerClass =
    variant === 'settings'
      ? 'p-4 rounded-xl bg-blue-500/10 border border-blue-500/20 space-y-3 shadow-sm'
      : `px-3 sm:px-5 py-3 border-b space-y-3 shrink-0 ${
          isLight ? 'bg-slate-50/95 border-slate-200 text-slate-800' : 'bg-slate-900/95 border-slate-800 text-slate-200'
        }`;

  return (
    <div className={containerClass}>
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-bold ${statusTone}`}>
            {offlineStats.fullPackReady || offlineStats.wasmReady ? (
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            ) : (
              <CloudDownload className="w-3 h-3 shrink-0" />
            )}
            <span>
              {downloadState.active
                ? `Downloading ${downloadState.percent}%`
                : offlineStats.fullPackReady
                ? 'Offline Ready (Full Pack)'
                : offlineStats.wasmReady
                ? 'Basic TeX Cached'
                : 'First-Time Offline Setup'}
            </span>
          </span>

          <span className={`text-[10px] font-medium ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            {offlineStats.wasmAssetsCount} engine files • {offlineStats.cachedPdfsCount} cached PDFs
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!downloadState.active && (
            <button
              type="button"
              disabled={packBusy}
              onClick={handleDownloadFullPack}
              title={
                offlineStats.fullPackReady
                  ? 'Check integrity of locally cached TeX engine files and repair any missing chunks'
                  : 'Download the full offline LaTeX WebAssembly pack for PDF export'
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-[10px] sm:text-xs font-bold transition-colors cursor-pointer"
            >
              {packBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <CloudDownload className="w-3 h-3" />
              )}
              <span>
                {packBusy
                  ? offlineStats.fullPackReady
                    ? 'Verifying...'
                    : 'Downloading...'
                  : offlineStats.fullPackReady
                  ? 'Verify Pack'
                  : 'Download Full Pack'}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={testRunning || compileState.active}
            onClick={handleTestCompile}
            title="Run a quick TeX WebAssembly compilation check"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] sm:text-xs font-bold disabled:opacity-50 ${
              isLight
                ? 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
                : 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-200'
            }`}
          >
            {testRunning || compileState.active ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Play className="w-3 h-3" />
            )}
            <span>{compileState.active ? 'Compiling...' : 'Test Compiler'}</span>
          </button>

          {canCompileActiveNote && onCompileActiveNote && (
            <button
              type="button"
              onClick={onCompileActiveNote}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] sm:text-xs font-bold"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Compile Note</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyRules}
            title="Copy strict GrindBoard LaTeX rules to paste into ChatGPT / Claude / Cursor"
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] sm:text-xs font-bold transition-colors ${
              copiedRules
                ? isLight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                : isLight
                ? 'bg-indigo-50 border-indigo-200 hover:bg-indigo-100 text-indigo-700'
                : 'bg-indigo-500/15 border-indigo-500/30 hover:bg-indigo-500/25 text-indigo-300'
            }`}
          >
            {copiedRules ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copiedRules ? 'Copied Rules!' : 'Copy LaTeX Rules'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            title="CDN Source & Cache Options"
            className={`p-1.5 rounded-lg border text-[10px] font-bold ${
              showAdvanced
                ? isLight
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                : isLight
                ? 'bg-white border-slate-200 hover:bg-slate-100 text-slate-600'
                : 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>

          {variant === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close LaTeX Engine Panel"
              className={`p-1 rounded-lg ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-slate-800 text-slate-400'}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Visual Download Progress Card */}
      {downloadState.active && (
        <div
          className={`p-3 rounded-xl border space-y-2 ${
            isLight
              ? 'bg-gradient-to-br from-blue-50 via-white to-indigo-50 border-blue-200 text-slate-800'
              : 'bg-gradient-to-br from-slate-900 via-[#0f172a] to-indigo-950/40 border-blue-500/30 text-slate-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black">Downloading Offline LaTeX Engine (Resumable)</span>
            <span className={`text-xs font-black font-mono ${isLight ? 'text-blue-600' : 'text-blue-300'}`}>
              {downloadState.percent}%
            </span>
          </div>

          <div className={`w-full h-2 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-slate-800'}`}>
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-400 transition-all duration-200"
              style={{ width: `${Math.max(2, downloadState.percent)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] font-semibold">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-mono">
                <HardDrive className="w-3 h-3 text-blue-500" />
                {formatBytes(downloadState.loadedBytes)} / {formatBytes(downloadState.totalBytes)}
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                <Gauge className="w-3 h-3 text-emerald-500" />
                {formatSpeed(downloadState.speedBytesPerSec)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-amber-500" />
                {formatEta(downloadState.etaSeconds)}
              </span>
            </div>
            <span className={`text-[10px] font-mono truncate max-w-[240px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              {downloadState.currentFile} ({downloadState.completedFiles}/{downloadState.totalFiles})
            </span>
          </div>
        </div>
      )}

      {/* Live Compiling Progress / Test Result Banner */}
      {compileState.active && !downloadState.active && (
        <div
          className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs ${
            isLight ? 'bg-indigo-50 border-indigo-200 text-indigo-800' : 'bg-indigo-950/35 border-indigo-500/30 text-indigo-200'
          }`}
        >
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-bold truncate">{compileState.message || `Compiling with ${compileState.engine}...`}</div>
            <div className="text-[10px] opacity-75">Running WebAssembly TeX compiler in background worker</div>
          </div>
        </div>
      )}

      {downloadState.error && !downloadState.active && (
        <div
          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
            isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-950/30 border-red-500/30 text-red-300'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="break-words">{downloadState.error}</span>
          </span>
          <button type="button" onClick={handleDownloadFullPack} className="underline font-black text-[11px] shrink-0">
            Retry
          </button>
        </div>
      )}

      {packNotice && !downloadState.active && (
        <div
          className={`p-2 rounded-xl border flex items-center justify-between gap-2 text-xs ${
            packNotice.ok
              ? isLight
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
              : isLight
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-red-950/30 border-red-500/30 text-red-300'
          }`}
        >
          <span className="flex items-center gap-1.5 font-semibold min-w-0">
            {packNotice.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
            <span className="break-words">{packNotice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setPackNotice(null)}
            className="text-[10px] font-bold opacity-70 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {testResult && !compileState.active && (
        <div
          className={`p-2.5 rounded-xl border space-y-2 text-xs ${
            testResult.ok
              ? isLight
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
              : isLight
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-red-950/30 border-red-500/30 text-red-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5">
              {testResult.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
              <span>{testResult.message}</span>
            </span>
            <div className="flex items-center gap-1.5">
              {testResult.log && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowTestLog((s) => !s)}
                    className="inline-flex items-center gap-1 underline font-bold text-[10px]"
                  >
                    <Terminal className="w-3 h-3" />
                    <span>{showTestLog ? 'Hide Log' : 'Log'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyLog}
                    className="inline-flex items-center gap-1 underline font-bold text-[10px]"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedLog ? 'Copied!' : 'Copy'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {showTestLog && testResult.log && (
            <ScrollableWithArrows
              enableRightClickDrag
              className={`p-2.5 rounded-lg border text-[10px] font-mono max-h-40 overflow-auto whitespace-pre-wrap ${
                isLight ? 'bg-slate-950 text-slate-200 border-slate-300' : 'bg-black/60 text-slate-300 border-slate-800'
              }`}
            >
              {testResult.log}
            </ScrollableWithArrows>
          )}
        </div>
      )}

      {/* CDN & Clear Cache Settings */}
      {showAdvanced && (
        <div className="space-y-2 pt-1">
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
              onClick={handleSaveUrl}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shrink-0"
            >
              {urlSaved ? 'Saved!' : 'Save CDN URL'}
            </button>
            <button
              type="button"
              onClick={handleClearCache}
              title="Clear cached WASM engine & PDFs"
              className={`px-2.5 py-1.5 rounded-lg border font-bold text-xs shrink-0 inline-flex items-center gap-1 ${
                isLight ? 'bg-white border-red-200 text-red-600 hover:bg-red-50' : 'bg-slate-800 border-red-500/30 text-red-400 hover:bg-red-500/10'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear Cache
            </button>
          </div>
          <p className={`text-[10px] leading-snug ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
            Read Mode renders pure LaTeX notes &amp; TikZ/Forest diagrams offline; use <span className="font-semibold">Copy / Export → PDF</span> to compile and download full TeX PDFs.
          </p>
        </div>
      )}
    </div>
  );
}
