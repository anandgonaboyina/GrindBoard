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
  Copy,
  Sparkles,
} from 'lucide-react';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import { copyText, InlineLatexPreview, useKatex } from './LatexMarkdownEngine';
import { buildLatexAiRepairPrompt } from '@/lib/latexAiPrompts';
import { isDemoSessionActive } from '@/lib/demoSession';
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

function cleanTikzOrForestBlock(block: string): string {
  return block
    .replace(/font=([^\]$,\n]*)\$([^$\n]+)\$/g, 'font=$1$2')
    .replace(/(column\s+sep|row\s+sep|minimum\s+\w+|x|y|s\s+sep|l\s+sep)=\s*(-?)\$([^$\n]+)\$/g, '$1=$2$3')
    .replace(/\$\$\s*(\\(?:matrix|foreach|node|draw|path|fill|coordinate)\b[\s\S]*?)\s*\$\$/g, '$1')
    .replace(/\$(\\(?:node|draw|path|fill|coordinate|foreach|matrix|pgflinewidth|ttfamily|bfseries|scriptsize|small))\$/g, '$1')
    .replace(/\$(\\i)\$/g, '$1')
    .replace(/\\nodeparttwo\b/g, '\\nodepart{two}')
    .replace(/\u2219/g, '$\\bullet$')
    .replace(/\s\u2013\s/g, ' -- ')
    .replace(/\u2013/g, '--')
    .replace(/\u2014/g, '---');
}

function extractTexErrorSummary(log: string): string | null {
  if (!log) return null;
  const lines = log.split('\n');
  const idx = lines.findIndex((l) => l.startsWith('! '));
  if (idx === -1) return null;
  const slice: string[] = [lines[idx]];
  for (let i = idx + 1; i < Math.min(lines.length, idx + 8); i++) {
    const line = lines[i];
    if (/^(Here is how much|No pages of output|==)/.test(line)) break;
    if (line.trim()) slice.push(line);
  }
  return slice.join(' • ');
}

function escapeUnescapedAmpersandsInArg(arg: string): string {
  return arg.replace(/(^|[^\\])&/g, '$1\\&');
}

function escapeAmpersandsInTextCommands(input: string): string {
  const textCmdRe = /\\(?:textbf|textit|emph|texttt|underline|sout|st|section\*?|subsection\*?|subsubsection\*?|paragraph\*?)\s*\{/g;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = textCmdRe.exec(input)) !== null) {
    const braceStart = match.index + match[0].length - 1;
    let depth = 0;
    let braceEnd = -1;
    for (let i = braceStart; i < input.length; i++) {
      if (input[i] === '\\' && (input[i + 1] === '{' || input[i + 1] === '}' || input[i + 1] === '\\')) {
        i++;
        continue;
      }
      if (input[i] === '{') depth++;
      else if (input[i] === '}') {
        depth--;
        if (depth === 0) {
          braceEnd = i;
          break;
        }
      }
    }
    if (braceEnd === -1) continue;
    out += input.slice(last, braceStart + 1);
    out += escapeUnescapedAmpersandsInArg(input.slice(braceStart + 1, braceEnd));
    out += '}';
    last = braceEnd + 1;
    textCmdRe.lastIndex = last;
  }
  out += input.slice(last);
  return out;
}

function normalizePureLatexBody(source: string): string {
  let text = source;

  // Unwrap accidental $$ \begin{equation*}...\end{equation*} $$
  text = text.replace(
    /\$\$\s*(\\begin\{(?:equation|align|gather|multline|flalign|alignat)\*?\}[\s\S]*?\\end\{(?:equation|align|gather|multline|flalign|alignat)\*?\})\s*\$\$/g,
    '$1'
  );

  // Clean accidental KaTeX math wrappers around layout/tikz commands
  text = text.replace(
    /\\begin\{(tikzpicture|forest|pgfpicture)\}([\s\S]*?)\\end\{\1\}/g,
    (full) => cleanTikzOrForestBlock(full)
  );

  // Protect code, math, tabular, and diagram environments before escaping prose ampersands
  const protectedBlocks: string[] = [];
  const stash = (val: string) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(val);
    return `@@LATEXPROT${idx}@@`;
  };

  text = text.replace(
    /\\begin\{(lstlisting|verbatim|tikzpicture|forest|pgfpicture|align\*?|aligned|equation\*?|gather\*?|gathered|multline\*?|eqnarray\*?|flalign\*?|alignat\*?|cases|dcases|matrix|pmatrix|bmatrix|vmatrix|array)\}([\s\S]*?)\\end\{\1\}/g,
    (full) => stash(full)
  );
  text = text.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(^|[^\\])\$(?:\\.|[^$\n\\])+\$/g, (full, pfx = '') => {
    if (pfx && full.startsWith(pfx)) {
      return `${pfx}${stash(full.slice(pfx.length))}`;
    }
    return stash(full);
  });

  // Escape & inside inline text formatting commands everywhere (even inside tabular headers like \textbf{Space & Key Note})
  text = escapeAmpersandsInTextCommands(text);

  // Protect tabular environments so column & separators stay intact, then escape bare prose & outside tables
  text = text.replace(
    /\\begin\{(tabular\*?|tabularx|tabulary|longtable|tblr)\}([\s\S]*?)\\end\{\1\}/g,
    (full) => stash(escapeAmpersandsInTextCommands(full))
  );
  text = text.replace(/(^|[^\\])&/g, '$1\\&');

  // Restore protected blocks in reverse order
  for (let i = protectedBlocks.length - 1; i >= 0; i--) {
    text = text.replace(`@@LATEXPROT${i}@@`, () => protectedBlocks[i]);
  }

  return text
    .replace(/\u2014/g, '---')
    .replace(/\u2013/g, '--')
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

function ensureCompleteLatexDocument(source: string, engine: LatexEngineType = 'pdflatex'): string {
  const trimmed = source.trim();
  if (/\\documentclass\b/.test(trimmed) && /\\begin\{document\}/.test(trimmed)) {
    return trimmed;
  }

  const hasDocEnv = /\\begin\{document\}/.test(trimmed);
  const normalized = hasDocEnv ? trimmed : normalizePureLatexBody(trimmed);
  const body = hasDocEnv ? normalized : `\\begin{document}\n${normalized}\n\\end{document}`;

  const usesTikz = /\\begin\{(?:tikzpicture|pgfpicture)\}|\\tikz\b|\\usetikzlibrary\b/.test(body);
  const usesForest = /\\begin\{forest\}/.test(body);
  const usesListings = /\\begin\{lstlisting\}|\\lstdefinestyle\b/.test(body);
  const usesUlem = /\\(?:sout|st)\b/.test(body);
  const usesHyperref = /\\(?:href|url)\b/.test(body);
  const customBoxNames = new Set<string>();
  const boxMatches = body.matchAll(/\\begin\{([a-zA-Z]+box)\}/g);
  for (const m of boxMatches) {
    if (m[1] !== 'tcolorbox' && !new RegExp(`\\\\(?:newtcolorbox|newenvironment)\\{${m[1]}\\}`).test(body)) {
      customBoxNames.add(m[1]);
    }
  }
  const usesBoxes = customBoxNames.size > 0 || /\\begin\{tcolorbox\}|\\newtcolorbox\b/.test(body);

  const preamble = [
    '\\documentclass[11pt, a4paper]{article}',
    '\\usepackage[margin=0.7in]{geometry}',
    ...(engine === 'pdflatex' ? ['\\usepackage[utf8]{inputenc}', '\\usepackage[T1]{fontenc}'] : []),
    '\\usepackage{amsmath, amssymb, booktabs, tabularx, xcolor, enumitem}',
  ];

  if (usesUlem) {
    preamble.push('\\usepackage[normalem]{ulem}');
  }
  if (usesHyperref) {
    preamble.push('\\usepackage[hidelinks]{hyperref}');
  }
  if (usesListings) {
    preamble.push('\\usepackage{listings}');
    preamble.push(
      '\\lstset{basicstyle=\\ttfamily\\footnotesize,breaklines=true,frame=single,columns=fullflexible,keepspaces=true}'
    );
  }
  if (usesTikz || usesForest) {
    preamble.push('\\usepackage{tikz}');
    preamble.push(
      '\\usetikzlibrary{arrows.meta,positioning,shapes.multipart,shapes.geometric,calc,fit,trees,matrix,shadows}'
    );
  }
  if (usesForest) {
    preamble.push('\\usepackage{forest}');
  }
  if (usesBoxes) {
    preamble.push('\\usepackage{tcolorbox}');
    preamble.push('\\tcbuselibrary{breakable,skins}');
  }

  // Fallback theme color definitions commonly used in AI-generated TikZ/tcolorbox notes
  if (usesTikz || usesForest || usesBoxes) {
    preamble.push(
      '\\definecolor{primaryBlue}{HTML}{2563EB}',
      '\\definecolor{accentTeal}{HTML}{0D9488}',
      '\\definecolor{dangerRed}{HTML}{DC2626}',
      '\\definecolor{warnAmber}{HTML}{D97706}',
      '\\definecolor{bgLight}{HTML}{F8FAFC}',
      '\\definecolor{bgc}{HTML}{F8FAFC}'
    );
  }

  customBoxNames.forEach((name) => {
    const palette =
      /pitfall|warn|danger/i.test(name)
        ? 'colback=red!4!white,colframe=dangerRed'
        : /complex/i.test(name)
        ? 'colback=teal!4!white,colframe=accentTeal'
        : /dryrun|trace|example/i.test(name)
        ? 'colback=black!3!white,colframe=gray!70!black'
        : 'colback=blue!4!white,colframe=primaryBlue';
    preamble.push(
      `\\newenvironment{${name}}[1][]{%`,
      `  \\if\\relax\\detokenize{#1}\\relax`,
      `    \\begin{tcolorbox}[${palette},boxrule=0.8pt,arc=3pt,breakable]`,
      `  \\else`,
      `    \\begin{tcolorbox}[${palette},boxrule=0.8pt,arc=3pt,breakable,fonttitle=\\bfseries\\small,title={#1}]`,
      `  \\fi`,
      `}{\\end{tcolorbox}}`
    );
  });

  preamble.push(body);
  return preamble.join('\n');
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
}: {
  content: string;
  title?: string;
  isLight: boolean;
}) {
  const defaultEngine: LatexEngineType = /\\usepackage\{(?:fontspec|unicode-math)\}/.test(content)
    ? 'xelatex'
    : 'pdflatex';

  const downloadState = useLatexDownloadState();
  const [engine, setEngine] = useState<LatexEngineType>(defaultEngine);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [compileLog, setCompileLog] = useState('');
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedAiFix, setCopiedAiFix] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineBlocked, setOfflineBlocked] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [status, setStatus] = useState<LatexCompileStatus>({
    phase: 'done',
    message: 'Idle',
  });
  const [zoom, setZoom] = useState(1);
  const [showLog, setShowLog] = useState(false);
  const [showR2Config, setShowR2Config] = useState(false);
  const [r2Input, setR2Input] = useState(() => getConfiguredLatexWasmBaseUrl());
  const [offlineStats, setOfflineStats] = useState<{
    wasmReady: boolean;
    fullPackReady: boolean;
    wasmAssetsCount: number;
    cachedPdfsCount: number;
  }>({ wasmReady: false, fullPackReady: false, wasmAssetsCount: 0, cachedPdfsCount: 0 });
  const isDemoMode = isDemoSessionActive();
  const katexReady = useKatex();
  const [demoRecompilePing, setDemoRecompilePing] = useState(false);

  const compileReqIdRef = useRef(0);

  const refreshOfflineStats = async () => {
    if (isDemoMode) return;
    const s = await getLatexOfflineStatus();
    setOfflineStats(s);
  };

  useEffect(() => {
    if (isDemoMode) return;
    refreshOfflineStats();
  }, [downloadState.active, isDemoMode]);

  const runCompile = async (forceRecompile = false) => {
    if (isDemoMode) {
      setDemoRecompilePing(true);
      setTimeout(() => setDemoRecompilePing(false), 2600);
      return;
    }
    const reqId = ++compileReqIdRef.current;
    const doc = ensureCompleteLatexDocument(content, engine);
    setErrorMsg(null);
    setOfflineBlocked(false);
    setStatus({ phase: 'checking-cache', message: 'Preparing LaTeX document...' });

    const res = await compileLatexDocument(doc, {
      engine,
      forceRecompile,
      onStatus: (nextStatus) => {
        if (compileReqIdRef.current === reqId) {
          setStatus(nextStatus);
        }
      },
    });

    if (compileReqIdRef.current !== reqId) return;

    setCompileLog(res.log || '');
    if (res.success && res.pdf) {
      setPdfBytes(res.pdf);
      setFromCache(Boolean(res.fromCache));
      setErrorMsg(null);
      setStatus({ phase: 'done', message: 'Compiled cleanly', percent: 100 });
      refreshOfflineStats();
    } else {
      if (res.pdf) setPdfBytes(res.pdf);
      setOfflineBlocked(Boolean(res.offlineBlocked));
      const detail = extractTexErrorSummary(res.log || '');
      setErrorMsg(detail || res.error || 'Compilation failed');
      setShowLog(true);
      setStatus({ phase: 'error', message: res.error || 'Compilation failed' });
    }
  };

  useEffect(() => {
    if (isDemoMode) return;
    if (!content.trim()) return;
    runCompile(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, engine, isDemoMode]);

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

  const handleCopyLog = async () => {
    const logText = compileLog || errorMsg || 'No compiler log output yet.';
    if (await copyText(logText)) {
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 1800);
    }
  };

  const handleCopyAiFix = async () => {
    const prompt = buildLatexAiRepairPrompt({
      title,
      source: content,
      log: compileLog || errorMsg || 'TeX compilation failed.',
    });
    if (await copyText(prompt)) {
      setCopiedAiFix(true);
      setTimeout(() => setCopiedAiFix(false), 2000);
    }
  };

  const handleCacheOfflinePack = async () => {
    setErrorMsg(null);
    const res = await precacheOfflineLatexPack();
    await refreshOfflineStats();
    if (res.ok) {
      runCompile(false);
    } else if (res.error) {
      setStatus({ phase: 'error', message: res.error });
      if (res.error !== 'OFFLINE_NO_WASM') setErrorMsg(res.error);
      else setOfflineBlocked(true);
    }
  };

  const handleSaveR2Url = async () => {
    await setCustomLatexWasmBaseUrl(r2Input);
    setR2Input(getConfiguredLatexWasmBaseUrl());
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

  if (isDemoMode) {
    return (
      <div className="w-full space-y-3">
        <div
          className={`px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
            demoRecompilePing
              ? isLight
                ? 'bg-sky-100 border-sky-400 text-sky-900'
                : 'bg-sky-500/20 border-sky-400/60 text-sky-100'
              : isLight
                ? 'bg-sky-50 border-sky-200 text-sky-800'
                : 'bg-sky-950/35 border-sky-500/30 text-sky-200'
          } transition-colors`}
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.</span>
          </span>
          <button
            type="button"
            onClick={() => runCompile(true)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
              isLight
                ? 'bg-white border-sky-200 hover:bg-sky-100 text-sky-700'
                : 'bg-slate-900 border-slate-700 hover:bg-slate-800 text-sky-300'
            }`}
          >
            <RefreshCw className="w-3 h-3" />
            <span>Recompile</span>
          </button>
        </div>

        <div
          className={`rounded-2xl border p-4 sm:p-6 shadow-sm ${
            isLight
              ? 'bg-white border-slate-200 text-slate-800'
              : 'bg-slate-950/85 border-slate-800 text-slate-100'
          }`}
        >
          <InlineLatexPreview
            text={content}
            katexReady={Boolean(katexReady)}
            isLight={isLight}
          />
        </div>
      </div>
    );
  }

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
            title="Select LaTeX PDF Compiler Engine"
            className={`px-2 py-1 rounded-lg text-[10px] sm:text-xs font-bold border outline-none ${
              isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800 border-slate-700 text-slate-200'
            }`}
          >
            <option value="pdflatex">pdfLaTeX (Recommended — Best for Diagrams &amp; Math)</option>
            <option value="xelatex">XeLaTeX (Unicode &amp; Custom Fonts)</option>
          </select>

          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold ${
              offlineStats.fullPackReady
                ? isLight
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : offlineStats.wasmReady
                ? isLight
                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                  : 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                : isLight
                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {offlineStats.fullPackReady || offlineStats.wasmReady ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : (
              <CloudDownload className="w-3 h-3" />
            )}
            <span>
              {offlineStats.fullPackReady
                ? 'Offline Ready (Full)'
                : offlineStats.wasmReady
                ? 'Basic TeX Ready'
                : downloadState.active
                ? 'Downloading...'
                : 'First-Time Setup'}
            </span>
          </span>

          {!offlineStats.fullPackReady && !downloadState.active && (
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
            onClick={handleCopyLog}
            title="Copy TeX compiler log"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold transition-colors ${
              copiedLog
                ? isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                : isLight ? 'bg-white border-slate-200 hover:bg-slate-100 text-slate-600' : 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-300'
            }`}
          >
            {copiedLog ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span className="hidden sm:inline">{copiedLog ? 'Copied Log' : 'Copy Log'}</span>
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
            First-time download retries dropped chunks automatically and resumes per chunk if interrupted without restarting.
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
        </div>
      )}

      {/* Error / Offline Fallback Banner */}
      {(errorMsg || downloadState.error) && (
        <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
          offlineBlocked
            ? isLight ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
            : isLight ? 'bg-red-50 border-red-200 text-red-700' : 'bg-red-950/30 border-red-500/30 text-red-300'
        }`}>
          <div className="flex items-center justify-between gap-2 font-bold flex-wrap">
            <span className="flex items-center gap-1.5 min-w-0">
              {offlineBlocked ? <WifiOff className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
              <span className="break-words">{errorMsg || downloadState.error}</span>
            </span>
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              {!offlineBlocked && (
                <button
                  type="button"
                  onClick={handleCopyAiFix}
                  title="Copy this failed note + error log as an AI repair prompt to get fixed pure LaTeX"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                    copiedAiFix
                      ? 'bg-emerald-600 text-white'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm'
                  }`}
                >
                  {copiedAiFix ? <CheckCircle2 className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                  <span>{copiedAiFix ? 'Copied AI Fix!' : 'Copy AI Fix Prompt'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyLog}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-black/15 hover:bg-black/25 text-[10px] font-bold"
              >
                {copiedLog ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedLog ? 'Copied!' : 'Copy Log'}</span>
              </button>
              <button
                type="button"
                onClick={() => runCompile(false)}
                className="underline font-black text-[11px] px-1"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TeX Log Output with Copy Button & ScrollableWithArrows */}
      {showLog && (
        <div
          className={`rounded-xl border overflow-hidden flex flex-col ${
            isLight ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-black/70 border-slate-800 text-slate-300'
          }`}
        >
          <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-black/30">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Terminal className="w-3 h-3" /> TeX Compiler Log
            </span>
            <button
              type="button"
              onClick={handleCopyLog}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold transition-colors"
            >
              {copiedLog ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copiedLog ? 'Copied!' : 'Copy Log'}</span>
            </button>
          </div>
          <div className="h-56 flex flex-col overflow-hidden">
            <ScrollableWithArrows enableRightClickDrag className="p-3">
              <pre className="text-[10px] font-mono whitespace-pre-wrap break-words leading-relaxed">
                {compileLog || errorMsg || 'No compiler log output yet.'}
              </pre>
            </ScrollableWithArrows>
          </div>
        </div>
      )}

      {/* Compiled True LaTeX PDF Pages */}
      {pdfBytes ? (
        <div className="space-y-2">
          {fromCache && !isBusy && (
            <div className="text-[10px] font-bold opacity-60 text-right">
              Served from offline IndexedDB PDF cache
            </div>
          )}
          <PdfCanvasViewer pdfBytes={pdfBytes} zoom={zoom} isLight={isLight} />
        </div>
      ) : null}
    </div>
  );
}
