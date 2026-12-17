'use client';

import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2, Copy, ClipboardCopy, Plus, Minus, Trash2, Sparkles, Loader2, Code2, X
} from 'lucide-react';
import { compileLatexDocument } from '@/lib/latexWasmEngine';
import { getLatexOfflineStatus } from '@/lib/latexCache';
import { buildLatexAiRepairPrompt } from '@/lib/latexAiPrompts';
import { isDemoSessionActive } from '@/lib/demoSession';

/* ============================================================================
 * Utilities & Legacy HTML Normalizer
 * ========================================================================== */

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function mk(src: string, flags = 'g'): RegExp {
  try {
    return new RegExp(src, flags);
  } catch {
    return new RegExp(src.replace(/\(\?<[!=][^()]*\)/g, ''), flags);
  }
}

export function safeHref(url: string): string {
  const u = url.trim();
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return '#';
  return u;
}

// Safely converts legacy contentEditable HTML notes to clean LaTeX while leaving raw LaTeX untouched
export function normalizeEntryText(raw: string): string {
  if (!raw) return '';
  const hasLegacyHtml = /<(?:br\s*\/?|\/(?:div|p|b|strong|i|em|u|li|ul|ol|h1|h2|h3|span|font))>/i.test(raw);
  if (!hasLegacyHtml) return raw;

  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/div>\s*<div[^>]*>/gi, '\n')
    .replace(/<div[^>]*>/gi, '\n')
    .replace(/<\/div>/gi, '')
    .replace(/<p[^>]*>/gi, '')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '\\section*{$1}\n')
    .replace(/<h2[^>]*>(.*?)<\/h2>/gi, '\\subsection*{$1}\n')
    .replace(/<h3[^>]*>(.*?)<\/h3>/gi, '\\subsubsection*{$1}\n')
    .replace(/<(?:b|strong)[^>]*>(.*?)<\/(?:b|strong)>/gi, '\\textbf{$1}')
    .replace(/<(?:i|em)[^>]*>(.*?)<\/(?:i|em)>/gi, '\\textit{$1}')
    .replace(/<u[^>]*>(.*?)<\/u>/gi, '\\underline{$1}')
    .replace(/<li[^>]*>(.*?)<\/li>/gi, '  \\item $1\n')
    .replace(/<ul[^>]*>/gi, '\\begin{itemize}\n')
    .replace(/<\/ul>/gi, '\\end{itemize}\n')
    .replace(/<ol[^>]*>/gi, '\\begin{enumerate}\n')
    .replace(/<\/ol>/gi, '\\end{enumerate}\n')
    .replace(/<\/?(?:span|font)[^>]*>/gi, '')
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, '\\href{$1}{$2}')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ============================================================================
 * Balanced Brace / Bracket Helpers (LaTeX)
 * ========================================================================== */

function extractBraceArg(str: string, startIndex: number): { value: string; nextIndex: number } | null {
  let idx = startIndex;
  while (idx < str.length && /\s/.test(str[idx])) idx++;
  if (str[idx] !== '{') return null;
  let depth = 0;
  const contentStart = idx + 1;
  for (let i = idx; i < str.length; i++) {
    if (str[i] === '\\' && (str[i + 1] === '{' || str[i + 1] === '}' || str[i + 1] === '\\')) {
      i++;
      continue;
    }
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) return { value: str.slice(contentStart, i), nextIndex: i + 1 };
    }
  }
  return null;
}

function skipBracketArg(str: string, startIndex: number): number {
  let idx = startIndex;
  while (idx < str.length && /\s/.test(str[idx])) idx++;
  if (str[idx] !== '[') return startIndex;
  let depth = 0;
  for (let i = idx; i < str.length; i++) {
    if (str[i] === '\\' && (str[i + 1] === '[' || str[i + 1] === ']')) {
      i++;
      continue;
    }
    if (str[i] === '[') depth++;
    else if (str[i] === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return startIndex;
}

function readBracketArg(str: string, startIndex: number): { value: string; nextIndex: number } | null {
  const end = skipBracketArg(str, startIndex);
  if (end === startIndex) return null;
  const open = str.indexOf('[', startIndex);
  return { value: str.slice(open + 1, end - 1), nextIndex: end };
}

function findMatchingEnvEnd(str: string, fromIndex: number, envName: string): { bodyEnd: number; afterEnd: number } | null {
  const escaped = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(`\\\\(begin|end)\\{${escaped}\\}`, 'g');
  tokenRe.lastIndex = fromIndex;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(str)) !== null) {
    if (match[1] === 'begin') depth++;
    else {
      depth--;
      if (depth === 0) return { bodyEnd: match.index, afterEnd: match.index + match[0].length };
    }
  }
  return null;
}

/* ============================================================================
 * KaTeX Loader (Real LaTeX Rendering)
 * ========================================================================== */

const KATEX_VERSION = '0.16.11';
const KATEX_SOURCES = [
  {
    css: `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`,
    js: `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.js`
  },
  {
    css: `https://cdnjs.cloudflare.com/ajax/libs/KaTeX/${KATEX_VERSION}/katex.min.css`,
    js: `https://cdnjs.cloudflare.com/ajax/libs/KaTeX/${KATEX_VERSION}/katex.min.js`
  }
];

export function useKatex(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if ((window as any).katex) {
      setReady(true);
      return;
    }
    let cancelled = false;

    const existing = document.getElementById('katex-script') as HTMLScriptElement | null;
    if (existing) {
      const onLoad = () => !cancelled && setReady(!!(window as any).katex);
      existing.addEventListener('load', onLoad);
      const poll = setInterval(() => {
        if ((window as any).katex && !cancelled) {
          setReady(true);
          clearInterval(poll);
        }
      }, 150);
      return () => {
        cancelled = true;
        existing.removeEventListener('load', onLoad);
        clearInterval(poll);
      };
    }

    const load = (i: number) => {
      if (i >= KATEX_SOURCES.length || cancelled) return;
      const src = KATEX_SOURCES[i];

      document.getElementById('katex-stylesheet')?.remove();
      const link = document.createElement('link');
      link.id = 'katex-stylesheet';
      link.rel = 'stylesheet';
      link.href = src.css;
      document.head.appendChild(link);

      const script = document.createElement('script');
      script.id = 'katex-script';
      script.src = src.js;
      script.async = true;
      script.onload = () => !cancelled && setReady(!!(window as any).katex);
      script.onerror = () => {
        script.remove();
        load(i + 1);
      };
      document.head.appendChild(script);
    };
    load(0);

    return () => {
      cancelled = true;
    };
  }, []);

  return ready;
}

const KATEX_MACROS: Record<string, string> = {
  '\\R': '\\mathbb{R}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\Q': '\\mathbb{Q}',
  '\\C': '\\mathbb{C}',
  '\\E': '\\mathbb{E}',
  '\\P': '\\mathbb{P}',
  '\\F': '\\mathbb{F}',
  '\\argmax': '\\operatorname*{arg\\,max}',
  '\\argmin': '\\operatorname*{arg\\,min}',
  '\\abs': '\\left|#1\\right|',
  '\\norm': '\\left\\|#1\\right\\|',
  '\\bm': '\\boldsymbol{#1}',
  '\\mathbbm': '\\mathbb{#1}',
  '\\nicefrac': '\\frac{#1}{#2}'
};

function normalizeMath(expr: string): string {
  let s = expr.trim();
  s = s
    .replace(/\\begin\{(subequations|empheq|dmath|dgroup)\*?\}(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, '')
    .replace(/\\end\{(subequations|empheq|dmath|dgroup)\*?\}/g, '')
    .replace(/\\begin\{(align|flalign|alignat|eqnarray)\*?\}(\{\d+\})?/g, '\\begin{aligned}')
    .replace(/\\end\{(align|flalign|alignat|eqnarray)\*?\}/g, '\\end{aligned}')
    .replace(/\\begin\{(gather|multline)\*?\}/g, '\\begin{gathered}')
    .replace(/\\end\{(gather|multline)\*?\}/g, '\\end{gathered}')
    .replace(/\\begin\{dcases\*?\}/g, '\\begin{cases}')
    .replace(/\\end\{dcases\*?\}/g, '\\end{cases}')
    .replace(/\\begin\{(equation|displaymath|math)\*?\}/g, '')
    .replace(/\\end\{(equation|displaymath|math)\*?\}/g, '')
    .replace(/\\(?:short)?intertext\{([^{}]*)\}/g, '\\\\ \\text{$1} \\\\')
    .replace(/\\(nonumber|notag)\b/g, '')
    .replace(/\\label\{[^{}]*\}/g, '')
    .trim();

  if (!/\\begin\{/.test(s) && (/(^|[^\\])&/.test(s) || /\\\\/.test(s))) {
    s = `\\begin{aligned}${s}\\end{aligned}`;
  }
  return s;
}

export function renderKatexString(expr: string, displayMode: boolean, extraMacros: Record<string, string> = {}): string | null {
  const clean = normalizeMath(expr);
  if (!clean) return null;
  const katex = typeof window !== 'undefined' ? (window as any).katex : null;
  if (!katex) return null;
  try {
    return katex.renderToString(clean, {
      throwOnError: false,
      errorColor: '#ef4444',
      displayMode,
      strict: 'ignore',
      output: 'html',
      macros: { ...KATEX_MACROS, ...extraMacros },
      trust: (ctx: { command?: string; protocol?: string }) =>
        (ctx.command === '\\href' || ctx.command === '\\url') && /^https?$/.test(ctx.protocol || '')
    }) as string;
  } catch {
    return null;
  }
}

/* ============================================================================
 * Bare-LaTeX Detection (Math written without $ delimiters)
 * ========================================================================== */

const BR = String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}`;
const SUBSUP = String.raw`(?:[_^](?:${BR}|\\[a-zA-Z]+|[A-Za-z0-9]))`;
const TEXT_ONLY_CMDS =
  'textbf|textit|emph|texttt|underline|ul|sout|st|hl|href|url|textsc|textsf|textrm|textsl|mbox|fbox|textcolor|colorbox|footnote|cite|ref|eqref|pageref|textsuperscript|textsubscript|' +
  'part|chapter|section|subsection|subsubsection|paragraph|subparagraph|item|begin|end|label|caption|newline|today|textbackslash|textasciitilde|textasciicircum|textquotedblleft|textquotedblright|textbullet|checkmark|ldots|dots|par|' +
  'noindent|maketitle|centering|vspace|hspace|smallskip|medskip|bigskip|hrule|hrulefill|newpage|clearpage|pagebreak|tableofcontents|includegraphics|title|author|date|usepackage|documentclass|newcommand|renewcommand|DeclareMathOperator|geometry|hypersetup|pagestyle|thispagestyle|definecolor|newtheorem|theoremstyle|setlength|linespread|numberwithin|hline|toprule|midrule|bottomrule|cmidrule|multirow|multicolumn|cline|' +
  'node|nodepart|draw|fill|path|coordinate|foreach|matrix|pgflinewidth|Stealth|tikzstyle|usetikzlibrary|LARGE|Large|large|small|normalsize|footnotesize|scriptsize|tiny|huge|Huge|ttfamily|bfseries|itshape|sffamily|rmfamily|mdseries|color|hfill|vfill';
const TOKEN_A = String.raw`(?<![\w\\/.:@#~%])(?:[A-Za-z]|\d+(?:\.\d+)?)(?:${SUBSUP})+`;
const TOKEN_B = String.raw`\\(?!(?:${TEXT_ONLY_CMDS})(?![a-zA-Z]))[a-zA-Z]+(?:${BR})*(?:${SUBSUP})*`;
const START = String.raw`(?:${TOKEN_A}|${TOKEN_B})`;
const NUM = String.raw`\d+(?:\.\d+)?`;
const OP = String.raw`[=+\-*/<>≤≥≠≈→]`;
const BARE_CHAIN = String.raw`${START}(?:\s*${OP}\s*(?:${START}|${NUM})|\s*${START})*`;
const BARE_RE = mk(`(${BARE_CHAIN})`, 'g');

const MATH_FUNCS = new Set(['sin', 'cos', 'tan', 'log', 'exp', 'max', 'min', 'lim', 'det', 'ln', 'sup', 'inf', 'mod', 'gcd', 'arg']);

function isBareMathLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 400) return false;
  if (/^(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|```|\||\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|item|begin|end|textbf|textit|emph|texttt|textcolor|colorbox|footnote|caption|label|title|author|date|href|url|node|draw|fill|path|coordinate|foreach|tikzstyle|usetikzlibrary|LARGE|Large|large|small|normalsize|footnotesize|scriptsize|tiny|huge|Huge))/.test(t)) return false;
  if (/\$|\\\(|\\\[|\*\*|`|https?:\/\//.test(t)) return false;
  if (!/\\[a-zA-Z]+|[A-Za-z0-9][_^]/.test(t)) return false;

  const prose = t
    .replace(/[.,;]+$/, '')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|mbox)\s*\{[^{}]*\}/g, ' ')
    .replace(/[_^]\{[^{}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ');
  const words = (prose.match(/[A-Za-z]{3,}/g) || []).filter(w => !MATH_FUNCS.has(w.toLowerCase()));
  return words.length === 0;
}

/* ============================================================================
 * Reader Components: Math, Code, Table Shell, Full LaTeX/Markdown Parser
 * ========================================================================== */

function MathRenderer({
  expr,
  displayMode = false,
  katexReady,
  isLight,
  macros = {},
  forEditable = false
}: {
  expr: string;
  displayMode?: boolean;
  katexReady: boolean;
  isLight: boolean;
  macros?: Record<string, string>;
  forEditable?: boolean;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);

  const html = React.useMemo(() => {
    if (!katexReady) return null;
    return renderKatexString(expr, displayMode, macros);
  }, [expr, displayMode, katexReady, macros]);

  const handleClick = async (e: React.MouseEvent) => {
    if (forEditable) return;
    const existingSel = window.getSelection();
    if (existingSel && !existingSel.isCollapsed && existingSel.toString().length > 0) {
      return;
    }
    e.stopPropagation();
    const node = ref.current;
    if (node) {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(node);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
    if (await copyText(expr.trim())) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  const inner =
    html !== null ? (
      <span ref={ref as React.RefObject<HTMLSpanElement>} aria-label={expr.trim()} dangerouslySetInnerHTML={{ __html: html }} />
    ) : (
      <code ref={ref as React.RefObject<HTMLElement>} className="font-mono text-[0.85em] opacity-80 whitespace-pre-wrap break-all">
        {expr.trim()}
      </code>
    );

  if (displayMode) {
    return (
      <div
        onClick={handleClick}
        data-latex={expr.trim()}
        data-display="true"
        contentEditable={forEditable ? false : undefined}
        title={forEditable ? 'Double-click or click to edit LaTeX formula' : 'Click to select & copy LaTeX'}
        className={`relative group my-2.5 px-3.5 py-2.5 rounded-xl overflow-x-auto border text-center cursor-pointer select-text transition-colors ${
          isLight
            ? 'bg-slate-50 hover:bg-indigo-50/60 border-slate-200 text-slate-900'
            : 'bg-slate-900/90 hover:bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {inner}
        {!forEditable && (
          <span
            data-ui-only="true"
            className={`absolute top-1 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md transition-opacity ${
              copied
                ? 'opacity-100 bg-emerald-500/20 text-emerald-500'
                : `opacity-0 group-hover:opacity-100 ${isLight ? 'bg-slate-200 text-slate-600' : 'bg-slate-800 text-slate-400'}`
            }`}
          >
            {copied ? 'Copied LaTeX' : 'Click to copy'}
          </span>
        )}
      </div>
    );
  }

  return (
    <span
      onClick={handleClick}
      data-latex={expr.trim()}
      data-display="false"
      contentEditable={forEditable ? false : undefined}
      title={forEditable ? 'Click to edit LaTeX formula' : copied ? 'Copied!' : 'Click to select & copy LaTeX'}
      className={`inline-block align-baseline px-0.5 rounded cursor-pointer select-text transition-colors ${
        copied
          ? 'bg-emerald-500/20'
          : isLight
          ? 'text-indigo-900 hover:bg-indigo-100'
          : 'text-indigo-200 hover:bg-indigo-500/20'
      }`}
    >
      {inner}
    </span>
  );
}

function CodeBlock({
  code,
  lang,
  isLight,
  forEditable = false
}: {
  code: string;
  lang: string;
  isLight: boolean;
  forEditable?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    if (await copyText(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  return (
    <div
      data-code-block="true"
      data-code={code}
      data-lang={lang}
      contentEditable={forEditable ? false : undefined}
      className={`my-2.5 rounded-xl border overflow-hidden ${
        isLight ? 'bg-slate-900 border-slate-300 text-slate-100' : 'bg-[#060a12] border-slate-800 text-slate-200'
      }`}
    >
      <div
        data-ui-only="true"
        className="flex items-center justify-between px-3 py-1.5 bg-white/5 border-b border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-400"
      >
        <span>{lang || 'code'}</span>
        {!forEditable && (
          <button onClick={handleCopy} className="flex items-center gap-1 text-slate-300 hover:text-white transition-colors">
            {copied ? (
              <>
                <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" /> Copy
              </>
            )}
          </button>
        )}
      </div>
      <pre className="p-3 text-xs font-mono overflow-x-auto leading-relaxed select-text">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function TableShell({
  children,
  isLight,
  caption,
  getCopy,
  forEditable = false
}: {
  children: React.ReactNode;
  isLight: boolean;
  caption?: React.ReactNode;
  getCopy: () => string;
  forEditable?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      data-table-shell="true"
      className={`relative group my-3 overflow-x-auto rounded-xl border ${isLight ? 'border-slate-200' : 'border-slate-800'}`}
    >
      {!forEditable && (
        <button
          data-ui-only="true"
          onClick={async () => {
            if (await copyText(getCopy())) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
          title="Copy table as LaTeX"
          className={`absolute top-1 right-1 z-10 flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-md transition-opacity ${
            copied
              ? 'opacity-100 bg-emerald-500/20 text-emerald-500'
              : `opacity-0 group-hover:opacity-100 ${isLight ? 'bg-slate-200 text-slate-600' : 'bg-slate-800 text-slate-300'}`
          }`}
        >
          <ClipboardCopy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy'}
        </button>
      )}
      {caption}
      <table className="w-full text-xs sm:text-sm border-collapse">{children}</table>
    </div>
  );
}

const PLACEHOLDER_RE = /\uE001(\d+)\uE002/;
const MATH_PROTECT_RE = mk(
  String.raw`\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|(?<!\\)\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$(?!\d)|\\\([\s\S]+?\\\)|` +
    '`[^`\\n]+`',
  'g'
);
const MD_TOKEN_RE = mk(
  String.raw`(\*\*\*(?!\s)[^*]+?\*\*\*|\*\*(?!\s)[^*\n]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|~~[^~\n]+?~~|!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>]+)`,
  'g'
);
const LATEX_TEXT_CMD_RE =
  /\\(textbf|textit|emph|texttt|underline|ul|sout|st|hl|textcolor|colorbox|fbox|boxed|href|url|textsc|textsf|textrm|textsl|mbox|footnote|cite|ref|eqref|pageref|textsuperscript|textsubscript)(?![a-zA-Z])/;

const MATH_ENV_SRC =
  '(?:align|equation|gather|multline|eqnarray|flalign|alignat|aligned|gathered|split|cases|dcases|rcases|array|[pbvBV]?matrix|smallmatrix|subequations|empheq|dmath|displaymath|math|CD)\\*?';
const THEOREM_ENVS = [
  'theorem', 'lemma', 'proposition', 'corollary', 'definition', 'example',
  'remark', 'proof', 'note', 'claim', 'axiom', 'conjecture', 'hypothesis',
  'fact', 'exercise', 'solution', 'answer', 'question', 'hint', 'summary',
  'warning', 'tip', 'important', 'notation', 'observation', 'tcolorbox',
  'callout', 'framed', 'mdframed', 'shaded'
];
const PREAMBLE_SKIP_CMDS = [
  'title', 'author', 'date', 'documentclass', 'usepackage', 'label',
  'geometry', 'hypersetup', 'pagestyle', 'thispagestyle', 'setlist',
  'lstset', 'tcbset', 'definecolor', 'newtheorem', 'theoremstyle',
  'setlength', 'linespread', 'numberwithin', 'graphicspath',
  'bibliographystyle', 'bibliography', 'newcommand', 'renewcommand',
  'providecommand', 'DeclareMathOperator'
];
function cleanTikzSource(block: string): string {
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

function TikzDiagramBlock({
  rawSource,
  envName,
  isLight,
  forEditable = false,
  docClassLine = '',
  docPreamble = '',
  noteTitle,
  fullNoteSource,
}: {
  rawSource: string;
  envName: string;
  isLight: boolean;
  forEditable?: boolean;
  docClassLine?: string;
  docPreamble?: string;
  noteTitle?: string;
  fullNoteSource?: string;
}) {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [compileLog, setCompileLog] = useState<string>('');
  const [showLog, setShowLog] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedAiFix, setCopiedAiFix] = useState(false);
  const [offlineAvailable, setOfflineAvailable] = useState<boolean | null>(null);

  const compileDiagram = React.useCallback(async (allowDownload = false) => {
    if (isDemoSessionActive()) {
      setErrorMsg('Instant preview in Demo Mode · Sign up free to run the full LaTeX compiler.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const cleaned = cleanTikzSource(rawSource.trim());
      const usesStandalone = /\{standalone\}/.test(docClassLine);
      const filteredPreamble = docPreamble
        ? docPreamble
            .replace(/\\usepackage(?:\[[^\]]*\])?\{(?:geometry|inputenc|fontenc|amsmath|amssymb|xcolor|tikz|forest)\}/g, '')
            .trim()
        : '';

      const doc = usesStandalone
        ? [
            docClassLine,
            docPreamble,
            '\\begin{document}',
            cleaned,
            '\\end{document}',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            '\\documentclass[11pt]{article}',
            '\\usepackage[margin=0.25in, paperwidth=28cm, paperheight=28cm]{geometry}',
            '\\usepackage[utf8]{inputenc}',
            '\\usepackage[T1]{fontenc}',
            '\\usepackage{amsmath, amssymb, xcolor, tikz}',
            ...(envName === 'forest' || /\\begin\{forest\}/.test(cleaned) ? ['\\usepackage{forest}'] : []),
            '\\usetikzlibrary{arrows.meta,positioning,shapes.multipart,shapes.geometric,calc,fit,trees,matrix,shadows}',
            '\\definecolor{primaryBlue}{HTML}{2563EB}',
            '\\definecolor{accentTeal}{HTML}{0D9488}',
            '\\definecolor{dangerRed}{HTML}{DC2626}',
            '\\definecolor{warnAmber}{HTML}{D97706}',
            '\\definecolor{bgLight}{HTML}{F8FAFC}',
            '\\definecolor{bgc}{HTML}{F8FAFC}',
            ...(filteredPreamble ? [filteredPreamble] : []),
            '\\pagestyle{empty}',
            '\\begin{document}',
            '\\noindent',
            cleaned,
            '\\end{document}',
          ].join('\n');

      const res = await compileLatexDocument(doc, {
        engine: 'pdflatex',
        offlineOnly: !allowDownload,
      });

      setCompileLog(res.log || '');
      if (!res.success || !res.pdf) {
        const logErr = (res.log || '').split('\n').find((l) => l.startsWith('! '));
        setErrorMsg(res.offlineBlocked ? 'offline-blocked' : (logErr || res.error || 'Could not compile diagram'));
        setLoading(false);
        return;
      }

      const pdfjsLib = await import('pdfjs-dist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/latex-worker/pdf.worker.min.mjs';
      const loadingTask = pdfjsLib.getDocument({ data: res.pdf.slice() });
      const pdfDoc = await loadingTask.promise;
      const page = await pdfDoc.getPage(1);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      // Auto-crop white margins around the drawn TikZ/Forest bounding box
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
      for (let y = 0; y < canvas.height; y += 2) {
        const rowOffset = y * canvas.width * 4;
        for (let x = 0; x < canvas.width; x += 2) {
          const i = rowOffset + x * 4;
          if (d[i + 3] > 10 && (d[i] < 248 || d[i + 1] < 248 || d[i + 2] < 248)) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      let finalUrl: string;
      if (maxX > minX && maxY > minY) {
        const pad = 20;
        const sx = Math.max(0, minX - pad);
        const sy = Math.max(0, minY - pad);
        const sw = Math.min(canvas.width - sx, maxX - minX + pad * 2);
        const sh = Math.min(canvas.height - sy, maxY - minY + pad * 2);
        const cropped = document.createElement('canvas');
        cropped.width = sw;
        cropped.height = sh;
        const cctx = cropped.getContext('2d');
        if (cctx) {
          cctx.fillStyle = '#ffffff';
          cctx.fillRect(0, 0, sw, sh);
          cctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
          finalUrl = cropped.toDataURL('image/png');
        } else {
          finalUrl = canvas.toDataURL('image/png');
        }
      } else {
        finalUrl = canvas.toDataURL('image/png');
      }

      setImgUrl(finalUrl);
      await (pdfDoc as { destroy?: () => Promise<void> }).destroy?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Diagram render failed');
    } finally {
      setLoading(false);
    }
  }, [rawSource, envName, docClassLine, docPreamble]);

  useEffect(() => {
    if (forEditable) return;
    let cancelled = false;
    getLatexOfflineStatus().then((st) => {
      if (cancelled) return;
      // Only auto-render inline diagrams if full TeX pack is already cached locally from Export -> PDF (never download on Read Mode)
      setOfflineAvailable(st.fullPackReady);
      if (st.fullPackReady) {
        void compileDiagram(false);
      }
    }).catch(() => {
      if (!cancelled) setOfflineAvailable(false);
    });
    return () => {
      cancelled = true;
    };
  }, [forEditable, compileDiagram]);

  return (
    <div
      data-raw-latex={rawSource}
      contentEditable={forEditable ? false : undefined}
      className={`my-2.5 rounded-xl border overflow-hidden ${
        isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-900/70 border-slate-700 text-slate-300'
      }`}
    >
      <div
        data-ui-only="true"
        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs ${
          isLight ? 'bg-white/70 border-slate-200' : 'bg-slate-950/50 border-slate-800'
        }`}
      >
        <span className="flex items-center gap-2 font-bold">
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/20 text-indigo-300'}`}>
            {envName}
          </span>
          <span>LaTeX Vector Diagram</span>
        </span>

        {!forEditable && (
          <div className="flex items-center gap-2">
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-500">
                <Loader2 className="w-3 h-3 animate-spin" /> Rendering diagram...
              </span>
            )}
            {!loading && !imgUrl && offlineAvailable === false && (
              <button
                type="button"
                onClick={() => void compileDiagram(true)}
                title="Download PDF/TeX compiler assets & render this diagram (usually done via Export -> PDF)"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold transition-colors"
              >
                <Sparkles className="w-3 h-3" /> Render Diagram
              </button>
            )}
          </div>
        )}
      </div>

      {imgUrl && !forEditable && (
        <div data-ui-only="true" className="p-3 bg-white flex justify-center overflow-x-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imgUrl} alt={`${envName} diagram`} className="max-w-full h-auto" />
        </div>
      )}

      {!forEditable && errorMsg && errorMsg !== 'offline-blocked' && !imgUrl && (
        <div data-ui-only="true" className={`px-3 py-2 text-[11px] space-y-2 ${isLight ? 'text-red-700 bg-red-50/80' : 'text-red-300 bg-red-950/30'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>Diagram error: {errorMsg}</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={async () => {
                  const prompt = buildLatexAiRepairPrompt({
                    title: noteTitle || 'Note Diagram',
                    source: fullNoteSource || rawSource,
                    log: compileLog || errorMsg || 'Diagram compilation failed.',
                  });
                  if (await copyText(prompt)) {
                    setCopiedAiFix(true);
                    setTimeout(() => setCopiedAiFix(false), 2000);
                  }
                }}
                title="Copy this failed note + error log as an AI repair prompt"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                  copiedAiFix ? 'bg-emerald-600 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                }`}
              >
                {copiedAiFix ? <CheckCircle2 className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                <span>{copiedAiFix ? 'Copied AI Fix!' : 'Copy AI Fix Prompt'}</span>
              </button>
              {compileLog && (
                <button
                  type="button"
                  onClick={() => setShowLog((s) => !s)}
                  className="px-2 py-0.5 rounded bg-black/15 hover:bg-black/25 text-[10px] font-bold"
                >
                  {showLog ? 'Hide Log' : 'Show Log'}
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  if (await copyText(compileLog || errorMsg)) {
                    setCopiedLog(true);
                    setTimeout(() => setCopiedLog(false), 1800);
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/15 hover:bg-black/25 text-[10px] font-bold"
              >
                {copiedLog ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedLog ? 'Copied!' : 'Copy Log'}</span>
              </button>
            </div>
          </div>
          {showLog && compileLog && (
            <pre className="p-2.5 rounded-lg bg-black/70 text-slate-200 text-[10px] font-mono max-h-44 overflow-auto whitespace-pre-wrap">
              {compileLog}
            </pre>
          )}
        </div>
      )}

      <details data-ui-only="true" className="px-3 py-2 text-xs">
        <summary className="cursor-pointer font-semibold opacity-75 hover:opacity-100 inline-flex items-center gap-1.5 select-none">
          <Code2 className="w-3.5 h-3.5" />
          <span>{imgUrl ? 'View diagram TeX source' : forEditable ? 'Diagram preserved in Visual Edit (inspect source)' : 'Inspect TeX source'}</span>
        </summary>
        <pre className={`mt-2 p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto ${isLight ? 'bg-slate-900 text-slate-100' : 'bg-black/50 text-slate-300'}`}>
          {rawSource}
        </pre>
      </details>
    </div>
  );
}

const BLOCK_LATEX_RE = new RegExp(
  `\\\\(maketitle|tableofcontents|newpage|clearpage|pagebreak|centering|noindent|smallskip|medskip|bigskip|hrulefill|hrule|part\\*?|chapter\\*?|section\\*?|subsection\\*?|subsubsection\\*?|paragraph\\*?|subparagraph\\*?|vspace\\*?|hspace\\*?|includegraphics|caption|${PREAMBLE_SKIP_CMDS.join('|')})(?![a-zA-Z])` +
    '|\\\\begin\\{(itemize|enumerate|description|table\\*?|longtable|figure\\*?|tabular\\*?|tabularx|tabulary|tblr|tikzpicture|forest|pgfpicture|[a-zA-Z]+box|' +
    MATH_ENV_SRC +
    '|' +
    THEOREM_ENVS.join('|') +
    '|abstract|center|flushleft|flushright|quote|quotation|verse|verbatim|lstlisting|minted|minipage|spacing)\\}',
  'g'
);

function unescapeLatexText(str: string): string {
  return str
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\\$/g, '$')
    .replace(/\\#/g, '#')
    .replace(/\\_/g, '\uE000')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\textbackslash(?:\{\})?/g, '\\')
    .replace(/\\textasciitilde(?:\{\})?/g, '~')
    .replace(/\\textasciicircum(?:\{\})?/g, '^')
    .replace(/\\textquotedblleft(?:\{\})?/g, '“')
    .replace(/\\textquotedblright(?:\{\})?/g, '”')
    .replace(/\\textbullet(?:\{\})?/g, '•')
    .replace(/\\checkmark(?:\{\})?/g, '✓')
    .replace(/\\(?:ldots|dots|textellipsis)(?:\{\})?/g, '…')
    .replace(/\\today(?:\{\})?/g, new Date().toLocaleDateString())
    .replace(/---/g, '—')
    .replace(/(^|[^-])--(?!-)/g, '$1–')
    .replace(/``/g, '“')
    .replace(/''/g, '”')
    .replace(/\\(?:qquad|quad)/g, '  ')
    .replace(/\\(?:Huge|huge|LARGE|Large|large|normalsize|small|footnotesize|scriptsize|tiny|hfill|vfill)(?![a-zA-Z])\s*/g, '')
    .replace(/\\([ ,;!])/g, ' ')
    .replace(/(^|[^~])~(?!~)/g, '$1 ');
}
const fin = (s: string) => s.replace(/\uE000/g, '_');

function splitTableCells(row: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inMath = false;
  const t = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && t[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '\\') {
      cur += ch + (t[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === '$') inMath = !inMath;
    if (ch === '|' && !inMath) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function safeColor(c: string): string {
  const t = c.trim();
  if (/^[a-zA-Z]{2,20}$/.test(t) || /^#[0-9a-fA-F]{3,8}$/.test(t)) return t;
  return 'inherit';
}

export function FormattedNoteReader({
  content,
  isLight,
  katexReady,
  forEditable = false,
  noteTitle,
}: {
  content: string;
  isLight: boolean;
  katexReady: boolean;
  forEditable?: boolean;
  noteTitle?: string;
}) {
  const inlineCode = `px-1.5 py-0.5 rounded font-mono text-xs ${
    isLight ? 'bg-slate-100 text-pink-600 border border-slate-200/80' : 'bg-slate-800 text-pink-400 border border-slate-700/80'
  }`;
  const linkCls = 'text-blue-500 underline hover:text-blue-400 font-semibold break-words';

  const preprocessDocument = (raw: string) => {
    const latexish = /\\(documentclass|begin\{document\}|usepackage|part\*?\{|chapter\*?\{|section\*?\{|subsection\*?\{|newcommand|DeclareMathOperator)/.test(raw);
    let text = latexish ? raw.replace(/(^|[^\\])%.*$/gm, '$1') : raw;

    const docMacros: Record<string, string> = {};
    const cmdDefRe = /\\(?:re|provide)?newcommand\*?\{\\([a-zA-Z]+)\}/g;
    let cm: RegExpExecArray | null;
    while ((cm = cmdDefRe.exec(text)) !== null) {
      const afterName = cm.index + cm[0].length;
      const optArg = readBracketArg(text, afterName);
      if (optArg) continue; // skip parameterized macros for simple KaTeX injection
      const bodyArg = extractBraceArg(text, afterName);
      if (bodyArg) {
        docMacros[`\\${cm[1]}`] = bodyArg.value;
      }
    }
    const opDefRe = /\\DeclareMathOperator\*?\{\\([a-zA-Z]+)\}/g;
    while ((cm = opDefRe.exec(text)) !== null) {
      const bodyArg = extractBraceArg(text, cm.index + cm[0].length);
      if (bodyArg) {
        docMacros[`\\${cm[1]}`] = `\\operatorname{${bodyArg.value}}`;
      }
    }

    const grab = (re: RegExp) => {
      const m = re.exec(text);
      if (!m) return '';
      const arg = extractBraceArg(text, m.index + m[0].length);
      return arg ? arg.value : '';
    };
    const docTitle = grab(/\\title(?![a-zA-Z])/);
    const docAuthor = grab(/\\author(?![a-zA-Z])/);
    const docDate = grab(/\\date(?![a-zA-Z])/);

    const docClassMatch = text.match(/\\documentclass(?:\[[^\]]*\])?\{[^}]+\}/);
    const docClassLine = docClassMatch ? docClassMatch[0] : '';

    const beginDocIdx = text.indexOf('\\begin{document}');
    let docPreamble = '';
    if (beginDocIdx !== -1) {
      docPreamble = text
        .slice(0, beginDocIdx)
        .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]+\}/g, '')
        .replace(/\\usepackage(?:\[[^\]]*\])?\{geometry\}/g, '')
        .replace(/\\geometry\{[^}]*\}/g, '')
        .trim();
      text = text.slice(beginDocIdx + '\\begin{document}'.length);
    }
    text = text.replace(/\\end\{document\}/g, '');
    return { body: text, docTitle, docAuthor, docDate, docMacros, docClassLine, docPreamble };
  };

  const renderStashed = (item: string, key: string, macros: Record<string, string>): React.ReactNode => {
    if (item.startsWith('`')) {
      return (
        <code key={key} className={inlineCode}>
          {fin(item.slice(1, -1))}
        </code>
      );
    }
    if (item.startsWith('$$')) return <MathRenderer displayMode expr={item.slice(2, -2)} isLight={isLight} katexReady={katexReady} macros={macros} forEditable={forEditable} key={key} />;
    if (item.startsWith('\\[')) return <MathRenderer displayMode expr={item.slice(2, -2)} isLight={isLight} katexReady={katexReady} macros={macros} forEditable={forEditable} key={key} />;
    if (item.startsWith('\\(')) return <MathRenderer displayMode={false} expr={item.slice(2, -2)} isLight={isLight} katexReady={katexReady} macros={macros} forEditable={forEditable} key={key} />;
    return <MathRenderer displayMode={false} expr={item.slice(1, -1)} isLight={isLight} katexReady={katexReady} macros={macros} forEditable={forEditable} key={key} />;
  };

  const renderBare = (text: string, kp: string, macros: Record<string, string>): React.ReactNode[] =>
    text.split(BARE_RE).map((s, i) => {
      if (!s) return null;
      if (i % 2 === 1) {
        return <MathRenderer displayMode={false} expr={s.replace(/\s+/g, ' ').trim()} isLight={isLight} katexReady={katexReady} macros={macros} forEditable={forEditable} key={`${kp}-bm-${i}`} />;
      }
      return fin(s);
    });

  const renderLeaf = (str: string, kp: string, st: string[], macros: Record<string, string>): React.ReactNode[] =>
    str.split(new RegExp(PLACEHOLDER_RE.source)).map((p, i) => {
      if (i % 2 === 1) return renderStashed(st[Number(p)] ?? '', `${kp}-st-${i}`, macros);
      if (!p) return null;
      return <React.Fragment key={`${kp}-lf-${i}`}>{renderBare(p, `${kp}-lf-${i}`, macros)}</React.Fragment>;
    });

  const renderMarkdownInline = (text: string, kp: string, st: string[], macros: Record<string, string>): React.ReactNode[] =>
    text.split(MD_TOKEN_RE).map((part, i) => {
      if (!part) return null;
      const key = `${kp}-${i}`;
      if (i % 2 === 0) return <React.Fragment key={key}>{renderLeaf(part, key, st, macros)}</React.Fragment>;

      if (part.startsWith('***'))
        return (
          <strong key={key} className="font-bold italic">
            {renderMarkdownInline(part.slice(3, -3), key, st, macros)}
          </strong>
        );
      if (part.startsWith('**'))
        return (
          <strong key={key} className={isLight ? 'font-bold text-slate-900' : 'font-bold text-white'}>
            {renderMarkdownInline(part.slice(2, -2), key, st, macros)}
          </strong>
        );
      if (part.startsWith('~~'))
        return (
          <del key={key} className="opacity-60">
            {renderMarkdownInline(part.slice(2, -2), key, st, macros)}
          </del>
        );
      if (part.startsWith('![')) {
        const m = part.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
        if (m)
          return (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={key} src={safeHref(m[2])} alt={m[1]} className="inline-block max-w-full rounded-lg my-1" />
          );
      }
      if (part.startsWith('[')) {
        const m = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (m)
          return (
            <a key={key} href={safeHref(m[2])} target="_blank" rel="noopener noreferrer" className={linkCls}>
              {renderMarkdownInline(m[1], key, st, macros)}
            </a>
          );
      }
      if (part.startsWith('http')) {
        const trimmed = part.replace(/[.,;:!?)\]]+$/, '');
        const tail = part.slice(trimmed.length);
        return (
          <React.Fragment key={key}>
            <a href={safeHref(trimmed)} target="_blank" rel="noopener noreferrer" className={`${linkCls} break-all`}>
              {trimmed}
            </a>
            {tail}
          </React.Fragment>
        );
      }
      if (part.startsWith('*'))
        return (
          <em key={key} className="italic">
            {renderMarkdownInline(part.slice(1, -1), key, st, macros)}
          </em>
        );
      return renderLeaf(part, key, st, macros);
    });

  const renderStyledText = (rawText: string, kp: string, st: string[], macros: Record<string, string>): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let remaining = rawText;
    let n = 0;

    while (remaining.length > 0) {
      const m = LATEX_TEXT_CMD_RE.exec(remaining);
      if (!m) {
        out.push(...renderMarkdownInline(unescapeLatexText(remaining), `${kp}-md-${n++}`, st, macros));
        break;
      }
      if (m.index > 0) {
        out.push(...renderMarkdownInline(unescapeLatexText(remaining.slice(0, m.index)), `${kp}-md-${n++}`, st, macros));
      }

      const cmd = m[1];
      const afterCmd = skipBracketArg(remaining, m.index + m[0].length);
      const firstArg = extractBraceArg(remaining, afterCmd);
      if (!firstArg) {
        out.push(m[0]);
        remaining = remaining.slice(afterCmd);
        continue;
      }

      const key = `${kp}-${cmd}-${n++}`;
      if (cmd === 'href' || cmd === 'textcolor' || cmd === 'colorbox') {
        const second = extractBraceArg(remaining, firstArg.nextIndex);
        if (second) {
          if (cmd === 'href') {
            out.push(
              <a key={key} href={safeHref(firstArg.value)} target="_blank" rel="noopener noreferrer" className={linkCls}>
                {renderStyledText(second.value, key, st, macros)}
              </a>
            );
          } else if (cmd === 'textcolor') {
            out.push(
              <span key={key} style={{ color: safeColor(firstArg.value) }}>
                {renderStyledText(second.value, key, st, macros)}
              </span>
            );
          } else {
            out.push(
              <span key={key} className="px-1 rounded" style={{ backgroundColor: safeColor(firstArg.value) }}>
                {renderStyledText(second.value, key, st, macros)}
              </span>
            );
          }
          remaining = remaining.slice(second.nextIndex);
          continue;
        }
      }

      if (cmd === 'url') {
        out.push(
          <a key={key} href={safeHref(firstArg.value)} target="_blank" rel="noopener noreferrer" className={`${linkCls} break-all`}>
            {firstArg.value.trim()}
          </a>
        );
      } else if (cmd === 'texttt') {
        out.push(
          <code key={key} className={inlineCode}>
            {fin(unescapeLatexText(firstArg.value))}
          </code>
        );
      } else if (cmd === 'footnote') {
        out.push(
          <span key={key} className={`text-[0.8em] italic opacity-75 px-1 rounded ${isLight ? 'bg-slate-100' : 'bg-slate-800/80'}`}>
            [{renderStyledText(firstArg.value, key, st, macros)}]
          </span>
        );
      } else if (cmd === 'cite') {
        out.push(
          <span key={key} className="text-[0.85em] font-mono opacity-75">
            [{firstArg.value.trim()}]
          </span>
        );
      } else if (cmd === 'ref' || cmd === 'eqref' || cmd === 'pageref') {
        out.push(
          <span key={key} className="text-[0.85em] font-semibold text-blue-400">
            {cmd === 'eqref' ? `(${firstArg.value.trim()})` : firstArg.value.trim()}
          </span>
        );
      } else {
        const inner = renderStyledText(firstArg.value, key, st, macros);
        if (cmd === 'textbf')
          out.push(
            <strong key={key} className={isLight ? 'font-bold text-slate-900' : 'font-bold text-white'}>
              {inner}
            </strong>
          );
        else if (cmd === 'textit' || cmd === 'emph' || cmd === 'textsl')
          out.push(
            <em key={key} className="italic">
              {inner}
            </em>
          );
        else if (cmd === 'underline' || cmd === 'ul')
          out.push(
            <u key={key} className="underline">
              {inner}
            </u>
          );
        else if (cmd === 'sout' || cmd === 'st')
          out.push(
            <del key={key} className="line-through opacity-65">
              {inner}
            </del>
          );
        else if (cmd === 'hl')
          out.push(
            <mark key={key} className={`px-1 rounded ${isLight ? 'bg-yellow-200 text-slate-900' : 'bg-yellow-500/30 text-yellow-200'}`}>
              {inner}
            </mark>
          );
        else if (cmd === 'fbox' || cmd === 'boxed')
          out.push(
            <span key={key} className={`px-1.5 py-0.5 rounded border ${isLight ? 'border-slate-300' : 'border-slate-600'}`}>
              {inner}
            </span>
          );
        else if (cmd === 'textsc')
          out.push(
            <span key={key} style={{ fontVariant: 'small-caps' }}>
              {inner}
            </span>
          );
        else if (cmd === 'textsuperscript') out.push(<sup key={key}>{inner}</sup>);
        else if (cmd === 'textsubscript') out.push(<sub key={key}>{inner}</sub>);
        else out.push(<React.Fragment key={key}>{inner}</React.Fragment>);
      }
      remaining = remaining.slice(firstArg.nextIndex);
    }
    return out;
  };

  const renderInline = (text: string, keyPrefix = 'inl', macros: Record<string, string> = {}): React.ReactNode[] => {
    const stash: string[] = [];
    const protectedText = text.replace(MATH_PROTECT_RE, m => {
      stash.push(m);
      return `\uE001${stash.length - 1}\uE002`;
    });
    return renderStyledText(protectedText, keyPrefix, stash, macros);
  };

  const renderLatexTable = (tabularBody: string, colSpec: string, caption: string | null, key: string, macros: Record<string, string>) => {
    const cleanSpec = colSpec.replace(/@\{[^}]*\}/g, '').replace(/\|/g, '').replace(/[pmbX]\{[^}]*\}/g, 'l').trim();
    const alignments = cleanSpec.split('').map(ch => (ch === 'c' ? 'text-center' : ch === 'r' ? 'text-right' : 'text-left'));

    const rawRows: string[] = [];
    let braceDepth = 0;
    let rowStart = 0;
    for (let idx = 0; idx < tabularBody.length; idx++) {
      const ch = tabularBody[idx];
      if (ch === '\\' && tabularBody[idx + 1] !== '\\') {
        idx++;
        continue;
      }
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (braceDepth === 0 && ch === '\\' && tabularBody[idx + 1] === '\\') {
        rawRows.push(tabularBody.slice(rowStart, idx));
        idx += 1;
        const after = skipBracketArg(tabularBody, idx + 1);
        if (after !== idx + 1) idx = after - 1;
        rowStart = idx + 1;
      }
    }
    const tail = tabularBody.slice(rowStart).trim();
    if (tail) rawRows.push(tail);

    const parsedRows = rawRows
      .map(r =>
        r
          .replace(/\\(toprule|midrule|bottomrule|hline|endhead|endfirsthead|endfoot|endlastfoot)\b/g, '')
          .replace(/\\(?:cline|cmidrule)(?:\([^)]*\))?\{[^}]*\}/g, '')
          .trim()
      )
      .filter(Boolean)
      .map(row => {
        const cells: string[] = [];
        let d = 0;
        let cStart = 0;
        for (let idx = 0; idx < row.length; idx++) {
          if (row[idx] === '\\') {
            idx++;
            continue;
          }
          if (row[idx] === '{') d++;
          else if (row[idx] === '}') d = Math.max(0, d - 1);
          else if (d === 0 && row[idx] === '&') {
            cells.push(row.slice(cStart, idx).trim());
            cStart = idx + 1;
          }
        }
        cells.push(row.slice(cStart).trim());
        return cells;
      });

    if (parsedRows.length === 0) return null;

    const activeRowSpans: Record<number, number> = {};
    const copyRows: string[][] = [];

    const tableRows = parsedRows.map((row, rIdx) => {
      const isHeader = rIdx === 0;
      const cellElements: React.ReactNode[] = [];
      const plain: string[] = [];
      let colCursor = 0;

      for (let cIdx = 0; cIdx < row.length; cIdx++) {
        while (activeRowSpans[colCursor] && activeRowSpans[colCursor] > 0) {
          activeRowSpans[colCursor] -= 1;
          colCursor++;
        }
        let cellRaw = row[cIdx];
        let rowSpan = 1;
        let colSpan = 1;
        let alignOverride: string | null = null;

        if (cellRaw.startsWith('\\multirow')) {
          const a1 = extractBraceArg(cellRaw, '\\multirow'.length);
          const a2 = a1 ? extractBraceArg(cellRaw, a1.nextIndex) : null;
          const a3 = a2 ? extractBraceArg(cellRaw, a2.nextIndex) : null;
          if (a1 && a2 && a3) {
            rowSpan = Math.max(1, parseInt(a1.value, 10) || 1);
            cellRaw = a3.value;
            if (rowSpan > 1) activeRowSpans[colCursor] = rowSpan - 1;
          }
        }
        if (cellRaw.startsWith('\\multicolumn')) {
          const a1 = extractBraceArg(cellRaw, '\\multicolumn'.length);
          const a2 = a1 ? extractBraceArg(cellRaw, a1.nextIndex) : null;
          const a3 = a2 ? extractBraceArg(cellRaw, a2.nextIndex) : null;
          if (a1 && a2 && a3) {
            colSpan = Math.max(1, parseInt(a1.value, 10) || 1);
            alignOverride = a2.value.includes('c') ? 'text-center' : a2.value.includes('r') ? 'text-right' : 'text-left';
            cellRaw = a3.value;
          }
        }

        plain.push(cellRaw);
        const alignClass = alignOverride || alignments[colCursor] || 'text-left';
        const Tag = isHeader ? 'th' : 'td';
        cellElements.push(
          <Tag
            key={`cell-${rIdx}-${cIdx}`}
            rowSpan={rowSpan > 1 ? rowSpan : undefined}
            colSpan={colSpan > 1 ? colSpan : undefined}
            className={`px-3 py-2 align-top ${alignClass} ${
              isHeader ? (isLight ? 'font-bold border-b border-slate-200' : 'font-bold border-b border-slate-800') : ''
            }`}
          >
            {renderInline(cellRaw, `${key}-r${rIdx}-c${cIdx}`, macros)}
          </Tag>
        );
        colCursor += colSpan;
      }
      copyRows.push(plain);

      Object.keys(activeRowSpans).forEach(k => {
        const col = Number(k);
        if (col >= colCursor && activeRowSpans[col] > 0) activeRowSpans[col] -= 1;
      });

      return (
        <tr
          key={`tr-${rIdx}`}
          className={
            isHeader
              ? isLight
                ? 'bg-slate-100 text-slate-900'
                : 'bg-slate-900 text-white'
              : isLight
              ? 'border-b border-slate-100 even:bg-slate-50/60'
              : 'border-b border-slate-800/60 even:bg-slate-900/30'
          }
        >
          {cellElements}
        </tr>
      );
    });

    const toLatexTable = () => {
      const colCount = Math.max(...copyRows.map(r => r.length), 1);
      const colSpecStr = `|${Array.from({ length: colCount }, () => 'l').join('|')}|`;
      const headerLine = copyRows[0].map(c => (/^\\textbf\{/.test(c) ? c : `\\textbf{${c}}`)).join(' & ') + ' \\\\';
      const bodyLines = copyRows.slice(1).map(r => `${r.join(' & ')} \\\\\n\\hline`);
      return ['\\begin{center}', `\\begin{tabular}{${colSpecStr}}`, '\\hline', headerLine, '\\hline', ...bodyLines, '\\end{tabular}', '\\end{center}'].join('\n');
    };

    return (
      <TableShell
        key={key}
        isLight={isLight}
        getCopy={toLatexTable}
        forEditable={forEditable}
        caption={
          caption ? (
            <div
              className={`px-3 py-1.5 text-xs font-bold border-b ${
                isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-900/60 border-slate-800 text-slate-300'
              }`}
            >
              {renderInline(caption, `${key}-cap`, macros)}
            </div>
          ) : undefined
        }
      >
        <thead>{tableRows[0]}</thead>
        <tbody>{tableRows.slice(1)}</tbody>
      </TableShell>
    );
  };

  const renderBlocks = (
    source: string,
    depth = 0,
    keyPrefix = 'blk',
    inheritedMacros: Record<string, string> = {},
    inheritedDocClass = '',
    inheritedPreamble = ''
  ): React.ReactNode[] => {
    const prep =
      depth === 0
        ? preprocessDocument(source)
        : {
            body: source,
            docTitle: '',
            docAuthor: '',
            docDate: '',
            docMacros: inheritedMacros,
            docClassLine: inheritedDocClass,
            docPreamble: inheritedPreamble,
          };
    const { body, docTitle, docAuthor, docDate, docMacros, docClassLine, docPreamble } = prep;
    const macros = depth === 0 ? docMacros : inheritedMacros;
    const activeDocClass = depth === 0 ? docClassLine : inheritedDocClass;
    const activePreamble = depth === 0 ? docPreamble : inheritedPreamble;

    const blocks: React.ReactNode[] = [];
    let blockIdx = 0;
    let sectionCounter = 0;
    let subsectionCounter = 0;

    const sepRe = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
    const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

    const pushDisplayMath = (expr: string) =>
      blocks.push(
        <MathRenderer
          displayMode
          expr={expr}
          isLight={isLight}
          katexReady={katexReady}
          macros={macros}
          forEditable={forEditable}
          key={`${keyPrefix}-dm-${blockIdx++}`}
        />
      );

    const renderLatexList = (
      listBody: string,
      kind: 'itemize' | 'enumerate' | 'description',
      listDepth: number,
      lp: string
    ): React.ReactNode => {
      const items: { label: string | null; text: string }[] = [];
      const tokenRe = /\\(begin|end)\{(itemize|enumerate|description)\}|\\item(?![a-zA-Z])(?:\s*\[([^\]]*)\])?/g;
      let nested = 0;
      let cur: { label: string | null; start: number } | null = null;
      let match: RegExpExecArray | null;
      while ((match = tokenRe.exec(listBody)) !== null) {
        if (match[1] === 'begin') nested++;
        else if (match[1] === 'end') nested = Math.max(0, nested - 1);
        else if (nested === 0) {
          if (cur) items.push({ label: cur.label, text: listBody.slice(cur.start, match.index) });
          cur = { label: match[3] ?? null, start: match.index + match[0].length };
        }
      }
      if (cur) items.push({ label: cur.label, text: listBody.slice(cur.start) });

      return (
        <div key={lp} data-latex-list={kind} className={`space-y-1.5 my-1.5 ${listDepth > 0 ? 'pl-4 mt-1.5' : 'pl-2'}`}>
          {items.map((it, idx) => (
            <div key={`${lp}-it-${idx}`} data-latex-list-item="true" className="flex items-start gap-2">
              {kind === 'description' ? null : (
                <span data-list-marker="true" className="text-blue-500 font-bold text-xs sm:text-sm mt-0.5 shrink-0">
                  {it.label ? renderInline(it.label, `${lp}-lb-${idx}`, macros) : kind === 'enumerate' ? `${idx + 1}.` : listDepth > 0 ? '◦' : '•'}
                </span>
              )}
              <div className="flex-1 min-w-0 space-y-1.5">
                {kind === 'description' && it.label && (
                  <strong className={isLight ? 'text-slate-900' : 'text-white'}>{renderInline(it.label, `${lp}-dl-${idx}`, macros)}</strong>
                )}
                {renderBlocks(it.text.trim(), listDepth + 1, `${lp}-it-${idx}`, macros)}
              </div>
            </div>
          ))}
        </div>
      );
    };

    const flushPlainChunk = (chunk: string) => {
      if (!chunk.trim()) return;
      const lines = chunk.split('\n');
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
          i++;
          continue;
        }

        if (trimmed.startsWith('```')) {
          const lang = trimmed.slice(3).trim().toLowerCase();
          const codeLines: string[] = [];
          i++;
          while (i < lines.length && !lines[i].trim().startsWith('```')) {
            codeLines.push(lines[i]);
            i++;
          }
          i++;
          const code = codeLines.join('\n');
          if (lang === 'math' || lang === 'katex') {
            pushDisplayMath(code);
          } else if (lang === 'latex' || lang === 'tex') {
            blocks.push(
              <div
                key={`${keyPrefix}-tex-${blockIdx++}`}
                className={`my-2.5 rounded-xl border px-3 py-2 ${isLight ? 'border-slate-200 bg-slate-50/50' : 'border-slate-800 bg-slate-900/40'}`}
              >
                {renderBlocks(code, 0, `${keyPrefix}-tex${blockIdx}`, macros)}
              </div>
            );
          } else {
            blocks.push(<CodeBlock code={code} isLight={isLight} forEditable={forEditable} key={`${keyPrefix}-code-${blockIdx++}`} lang={lang} />);
          }
          continue;
        }

        if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
          const open = trimmed.startsWith('\\[') ? '\\[' : '$$';
          const close = open === '\\[' ? '\\]' : '$$';
          const firstRest = trimmed.slice(open.length);
          const closeAt = firstRest.indexOf(close);
          if (closeAt !== -1) {
            pushDisplayMath(firstRest.slice(0, closeAt));
            const after = firstRest.slice(closeAt + close.length).trim();
            if (after) blocks.push(<div key={`${keyPrefix}-p-${blockIdx++}`} className="break-words">{renderInline(after, `${keyPrefix}-pa${blockIdx}`, macros)}</div>);
            i++;
            continue;
          }
          const mathLines: string[] = [firstRest];
          i++;
          while (i < lines.length && !lines[i].includes(close)) {
            mathLines.push(lines[i]);
            i++;
          }
          if (i < lines.length) mathLines.push(lines[i].slice(0, lines[i].indexOf(close)));
          pushDisplayMath(mathLines.join('\n'));
          i++;
          continue;
        }

        if (trimmed.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && sepRe.test(lines[i + 1].trim())) {
          const headers = splitTableCells(trimmed);
          const alignments = splitTableCells(lines[i + 1]).map(sep => {
            if (sep.startsWith(':') && sep.endsWith(':')) return 'text-center';
            if (sep.endsWith(':')) return 'text-right';
            return 'text-left';
          });
          const bodyRows: string[][] = [];
          i += 2;
          while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
            bodyRows.push(splitTableCells(lines[i]));
            i++;
          }
          const k = `${keyPrefix}-mdtbl-${blockIdx++}`;
          blocks.push(
            <TableShell
              key={k}
              isLight={isLight}
              forEditable={forEditable}
              getCopy={() =>
                [
                  `| ${headers.join(' | ')} |`,
                  `|${headers.map(() => '---').join('|')}|`,
                  ...bodyRows.map(r => `| ${headers.map((_, c) => r[c] ?? '').join(' | ')} |`)
                ].join('\n')
              }
            >
              <thead>
                <tr className={isLight ? 'bg-slate-100 text-slate-900' : 'bg-slate-900 text-white'}>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className={`px-3 py-2 font-bold border-b ${alignments[hIdx] || 'text-left'} ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
                      {renderInline(h, `${k}-th-${hIdx}`, macros)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className={isLight ? 'border-b border-slate-100 even:bg-slate-50/60' : 'border-b border-slate-800/60 even:bg-slate-900/30'}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className={`px-3 py-2 align-top ${alignments[cIdx] || 'text-left'}`}>
                        {renderInline(row[cIdx] || '', `${k}-td-${rIdx}-${cIdx}`, macros)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </TableShell>
          );
          continue;
        }

        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          blocks.push(<hr key={`${keyPrefix}-hr-${blockIdx++}`} className={`my-3 ${isLight ? 'border-slate-200' : 'border-slate-800'}`} />);
          i++;
          continue;
        }

        const hm = trimmed.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (hm) {
          const level = hm[1].length;
          const k = `${keyPrefix}-h${level}-${blockIdx++}`;
          const inner = renderInline(hm[2], k, macros);
          const cls =
            level === 1
              ? `text-lg sm:text-xl font-black pt-3 ${isLight ? 'text-slate-900' : 'text-white'}`
              : level === 2
              ? `text-base sm:text-lg font-extrabold pt-3 border-b pb-1 ${isLight ? 'text-slate-900 border-slate-200' : 'text-white border-slate-800'}`
              : level === 3
              ? `text-sm sm:text-base font-bold pt-2 ${isLight ? 'text-blue-700' : 'text-blue-400'}`
              : `text-xs sm:text-sm font-bold pt-1.5 uppercase tracking-wide ${isLight ? 'text-indigo-700' : 'text-indigo-400'}`;
          blocks.push(
            <div key={k} role="heading" aria-level={level} className={cls}>
              {inner}
            </div>
          );
          i++;
          continue;
        }

        if (trimmed.startsWith('>')) {
          const q: string[] = [];
          while (i < lines.length && lines[i].trim().startsWith('>')) {
            q.push(lines[i].replace(/^\s*>\s?/, ''));
            i++;
          }
          blocks.push(
            <blockquote
              key={`${keyPrefix}-bq-${blockIdx++}`}
              className={`pl-3 py-1 my-1.5 border-l-4 rounded-r-lg space-y-1.5 ${
                isLight ? 'border-blue-500 bg-blue-50/60 text-slate-700' : 'border-blue-500 bg-blue-500/10 text-slate-300'
              }`}
            >
              {renderBlocks(q.join('\n'), depth + 1, `${keyPrefix}-bqi${blockIdx}`, macros)}
            </blockquote>
          );
          continue;
        }

        const lm = line.match(listRe);
        if (lm && !/^(\*{3,}|-{3,})$/.test(trimmed)) {
          const items: { indent: number; marker: string; text: string }[] = [];
          while (i < lines.length) {
            const mm = lines[i].match(listRe);
            if (mm) {
              items.push({ indent: mm[1].replace(/\t/g, '  ').length, marker: mm[2], text: mm[3] });
              i++;
              continue;
            }
            if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
              items[items.length - 1].text += ' ' + lines[i].trim();
              i++;
              continue;
            }
            if (!lines[i].trim()) {
              let j = i + 1;
              while (j < lines.length && !lines[j].trim()) j++;
              if (j < lines.length && listRe.test(lines[j])) {
                i = j;
                continue;
              }
            }
            break;
          }
          const k = `${keyPrefix}-list-${blockIdx++}`;
          blocks.push(
            <div key={k} data-md-list="true" className="space-y-1">
              {items.map((it, idx) => {
                const level = Math.min(4, Math.floor(it.indent / 2));
                const ordered = /\d/.test(it.marker);
                const task = it.text.match(/^\[( |x|X)\]\s+(.*)$/);
                return (
                  <div
                    key={`${k}-${idx}`}
                    data-md-list-item="true"
                    data-indent={level}
                    data-ordered={ordered ? 'true' : 'false'}
                    data-task={task ? 'true' : undefined}
                    data-checked={task ? (task[1] !== ' ' ? 'true' : 'false') : undefined}
                    style={{ paddingLeft: `${level * 16 + 8}px` }}
                    className="flex items-start gap-2"
                  >
                    {task ? (
                      <span
                        data-list-marker="true"
                        className={`mt-1 w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center text-[9px] font-black ${
                          task[1] !== ' ' ? 'bg-blue-600 border-blue-600 text-white' : isLight ? 'border-slate-400' : 'border-slate-500'
                        }`}
                      >
                        {task[1] !== ' ' ? '✓' : ''}
                      </span>
                    ) : (
                      <span data-list-marker="true" className="text-blue-500 font-bold text-xs sm:text-sm mt-0.5 shrink-0">
                        {ordered ? it.marker : level > 0 ? '◦' : '•'}
                      </span>
                    )}
                    <span className={`flex-1 min-w-0 break-words ${task && task[1] !== ' ' ? 'opacity-60 line-through' : ''}`}>
                      {renderInline(task ? task[2] : it.text, `${k}-${idx}`, macros)}
                    </span>
                  </div>
                );
              })}
            </div>
          );
          continue;
        }

        const clean = line.replace(/\\\\\s*(\[[^\]]*\])?\s*$/, '').replace(/\\(newline|par)(?![a-zA-Z])/g, '').trimEnd();
        if (isBareMathLine(clean)) {
          pushDisplayMath(clean.trim().replace(/[.,;]+$/, ''));
        } else if (clean.trim()) {
          const lineSizeCls = /\\(?:Huge|huge|LARGE)\b/.test(clean)
            ? 'text-lg sm:text-xl font-bold'
            : /\\(?:Large|large)\b/.test(clean)
            ? 'text-base sm:text-lg font-bold'
            : /\\(?:small|footnotesize)\b/.test(clean)
            ? 'text-xs sm:text-sm opacity-80'
            : /\\(?:scriptsize|tiny)\b/.test(clean)
            ? 'text-[11px] opacity-75'
            : '';

          if (/\\hfill(?![a-zA-Z])/.test(clean)) {
            const parts = clean.split(/\\hfill(?![a-zA-Z])/);
            blocks.push(
              <div key={`${keyPrefix}-hfill-${blockIdx++}`} className={`flex flex-wrap items-baseline justify-between gap-2 break-words ${lineSizeCls}`}>
                {parts.map((part, pIdx) => {
                  const partSizeCls = pIdx > 0 && /\\normalsize(?![a-zA-Z])/.test(part)
                    ? 'text-xs sm:text-sm font-medium opacity-75'
                    : '';
                  return (
                    <span key={`${keyPrefix}-hf-${blockIdx}-${pIdx}`} className={partSizeCls}>
                      {renderInline(part.trim(), `${keyPrefix}-hf-${blockIdx}-${pIdx}`, macros)}
                    </span>
                  );
                })}
              </div>
            );
          } else {
            blocks.push(
              <div key={`${keyPrefix}-p-${blockIdx++}`} className={`break-words ${lineSizeCls}`}>
                {renderInline(clean.trim(), `${keyPrefix}-p-${blockIdx}`, macros)}
              </div>
            );
          }
        }
        i++;
      }
    };

    const protectedRanges: { s: number; e: number }[] = [];
    {
      const re = /```[\s\S]*?```|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(body)) !== null) protectedRanges.push({ s: m.index, e: m.index + m[0].length });
    }

    const skipArgs = (from: number, maxBraces = 2) => {
      let p = skipBracketArg(body, from);
      for (let b = 0; b < maxBraces; b++) {
        p = skipBracketArg(body, p);
        const arg = extractBraceArg(body, p);
        if (!arg) break;
        p = arg.nextIndex;
        if (b === 0 && !/^\s*[\[{]/.test(body.slice(p))) break;
      }
      return p;
    };

    let pos = 0;
    let searchPos = 0;

    while (pos < body.length) {
      BLOCK_LATEX_RE.lastIndex = searchPos;
      const match = BLOCK_LATEX_RE.exec(body);

      if (!match) {
        flushPlainChunk(body.slice(pos));
        break;
      }
      const inProtected = protectedRanges.find(r => match.index >= r.s && match.index < r.e);
      if (inProtected) {
        searchPos = inProtected.e;
        continue;
      }

      if (match.index > pos) flushPlainChunk(body.slice(pos, match.index));

      const cmd = match[1];
      const env = match[2];
      const afterToken = match.index + match[0].length;
      const advance = (to: number) => {
        pos = to;
        searchPos = to;
      };

      if (cmd) {
        if (cmd === 'maketitle') {
          if (docTitle) {
            blocks.push(
              <div key={`${keyPrefix}-title-${blockIdx++}`} className={`mb-4 pb-3 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
                <h1 className={`text-lg sm:text-2xl font-black tracking-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {renderInline(docTitle, `${keyPrefix}-doctitle`, macros)}
                </h1>
                {(docAuthor || docDate) && (
                  <p className={`text-xs mt-1 font-medium ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {[docAuthor, docDate].filter(Boolean).map((item, idx) => (
                      <React.Fragment key={idx}>
                        {idx > 0 && ' • '}
                        {renderInline(item, `${keyPrefix}-meta-${idx}`, macros)}
                      </React.Fragment>
                    ))}
                  </p>
                )}
              </div>
            );
          }
          advance(afterToken);
          continue;
        }
        if (cmd === 'newpage' || cmd === 'clearpage' || cmd === 'pagebreak' || cmd === 'hrule' || cmd === 'hrulefill') {
          blocks.push(<hr key={`${keyPrefix}-pg-${blockIdx++}`} className={`my-4 ${isLight ? 'border-slate-200' : 'border-slate-800'}`} />);
          advance(afterToken);
          continue;
        }
        if (['tableofcontents', 'centering', 'noindent', 'smallskip', 'medskip', 'bigskip'].includes(cmd)) {
          advance(afterToken);
          continue;
        }
        if (PREAMBLE_SKIP_CMDS.includes(cmd) || cmd.startsWith('vspace') || cmd.startsWith('hspace')) {
          advance(skipArgs(afterToken, 3));
          continue;
        }
        if (cmd === 'includegraphics') {
          const arg = extractBraceArg(body, skipBracketArg(body, afterToken));
          blocks.push(
            <div key={`${keyPrefix}-img-${blockIdx++}`} className="text-center text-xs italic opacity-60 my-2">
              [image: {arg?.value ?? ''}]
            </div>
          );
          advance(arg ? arg.nextIndex : afterToken);
          continue;
        }
        if (cmd === 'caption') {
          const arg = extractBraceArg(body, skipBracketArg(body, afterToken));
          if (arg) {
            blocks.push(
              <div key={`${keyPrefix}-cap-${blockIdx++}`} className="text-center text-xs font-semibold opacity-80 my-1">
                {renderInline(arg.value, `${keyPrefix}-cap${blockIdx}`, macros)}
              </div>
            );
            advance(arg.nextIndex);
            continue;
          }
        }
        if (/^(part|chapter|(sub)*section|(sub)?paragraph)/.test(cmd)) {
          const isStarred = cmd.endsWith('*');
          const base = cmd.replace('*', '');
          const arg = extractBraceArg(body, skipBracketArg(body, afterToken));
          if (arg) {
            if (base === 'part' || base === 'chapter') {
              blocks.push(
                <h1 key={`${keyPrefix}-chap-${blockIdx++}`} className={`text-lg sm:text-xl font-black pt-4 pb-1 border-b ${isLight ? 'text-slate-900 border-slate-200' : 'text-white border-slate-800'}`}>
                  {renderInline(arg.value, `${keyPrefix}-chap-${blockIdx}`, macros)}
                </h1>
              );
            } else if (base === 'section') {
              sectionCounter++;
              subsectionCounter = 0;
              blocks.push(
                <h2 key={`${keyPrefix}-sec-${blockIdx++}`} className={`text-base sm:text-lg font-black pt-4 pb-1 border-b ${isLight ? 'text-slate-900 border-slate-200' : 'text-white border-slate-800'}`}>
                  {isStarred ? '' : `${sectionCounter}. `}
                  {renderInline(arg.value, `${keyPrefix}-sec-${sectionCounter}`, macros)}
                </h2>
              );
            } else if (base === 'subsection') {
              subsectionCounter++;
              blocks.push(
                <h3 key={`${keyPrefix}-subsec-${blockIdx++}`} className={`text-sm sm:text-base font-extrabold pt-2.5 ${isLight ? 'text-blue-700' : 'text-blue-400'}`}>
                  {isStarred ? '' : `${sectionCounter}.${subsectionCounter} `}
                  {renderInline(arg.value, `${keyPrefix}-subsec-${subsectionCounter}`, macros)}
                </h3>
              );
            } else if (base === 'subsubsection') {
              blocks.push(
                <h4 key={`${keyPrefix}-subsub-${blockIdx++}`} className={`text-xs sm:text-sm font-bold pt-2 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                  {renderInline(arg.value, `${keyPrefix}-subsub`, macros)}
                </h4>
              );
            } else {
              blocks.push(
                <h5 key={`${keyPrefix}-para-${blockIdx++}`} className="text-xs sm:text-sm font-bold pt-1.5">
                  {renderInline(arg.value, `${keyPrefix}-para`, macros)}
                </h5>
              );
            }
            advance(arg.nextIndex);
            continue;
          }
        }
        advance(afterToken);
        continue;
      }

      if (env) {
        const envBounds = findMatchingEnvEnd(body, afterToken, env);
        if (!envBounds) {
          advance(afterToken);
          continue;
        }
        const innerRaw = body.slice(afterToken, envBounds.bodyEnd);
        const baseEnv = env.replace(/\*$/, '');
        const k = `${keyPrefix}-env-${blockIdx++}`;

        if (baseEnv === 'itemize' || baseEnv === 'enumerate' || baseEnv === 'description') {
          blocks.push(renderLatexList(innerRaw.slice(skipBracketArg(innerRaw, 0)), baseEnv, depth, k));
        } else if (baseEnv === 'table' || baseEnv === 'figure') {
          const tableContent = innerRaw.slice(skipBracketArg(innerRaw, 0));
          let caption: string | null = null;
          const capMatch = /\\caption(?![a-zA-Z])/.exec(tableContent);
          if (capMatch) {
            const capArg = extractBraceArg(tableContent, skipBracketArg(tableContent, capMatch.index + capMatch[0].length));
            if (capArg) caption = capArg.value;
          }
          const tabRe = /\\begin\{(tabular\*?|tabularx|tabulary|longtable|tblr)\}/;
          const tabMatch = tabRe.exec(tableContent);
          if (baseEnv === 'table' && tabMatch) {
            const tabEnvName = tabMatch[1];
            const afterTabTag = tabMatch.index + tabMatch[0].length;
            let cursor = skipBracketArg(tableContent, afterTabTag);
            if (tabEnvName.startsWith('tabular') && tabEnvName !== 'tabular') {
              // tabularx / tabular* / tabulary take {width} before {colSpec}
              const widthArg = extractBraceArg(tableContent, cursor);
              if (widthArg) cursor = skipBracketArg(tableContent, widthArg.nextIndex);
            }
            const colSpecArg = extractBraceArg(tableContent, cursor);
            const tabBounds = findMatchingEnvEnd(tableContent, afterTabTag, tabEnvName);
            if (colSpecArg && tabBounds) {
              blocks.push(renderLatexTable(tableContent.slice(colSpecArg.nextIndex, tabBounds.bodyEnd), colSpecArg.value, caption, k, macros));
            }
          } else {
            blocks.push(
              <div key={k} className="my-2 space-y-1.5">
                {renderBlocks(tableContent, depth + 1, k, macros)}
              </div>
            );
          }
        } else if (['tabular', 'tabularx', 'tabulary', 'longtable', 'tblr'].includes(baseEnv)) {
          let cursor = skipBracketArg(innerRaw, 0);
          if (['tabularx', 'tabulary'].includes(baseEnv) || env === 'tabular*') {
            const widthArg = extractBraceArg(innerRaw, cursor);
            if (widthArg) cursor = skipBracketArg(innerRaw, widthArg.nextIndex);
          }
          const colSpecArg = extractBraceArg(innerRaw, cursor);
          if (colSpecArg) blocks.push(renderLatexTable(innerRaw.slice(colSpecArg.nextIndex), colSpecArg.value, null, k, macros));
        } else if (baseEnv === 'verbatim' || baseEnv === 'lstlisting' || baseEnv === 'minted') {
          let codeBody = innerRaw;
          let codeLang = baseEnv;
          if (baseEnv === 'minted') {
            const langArg = extractBraceArg(innerRaw, skipBracketArg(innerRaw, 0));
            if (langArg) {
              codeLang = langArg.value;
              codeBody = innerRaw.slice(langArg.nextIndex);
            }
          } else {
            const optArg = readBracketArg(innerRaw, 0);
            if (optArg) {
              const lm = optArg.value.match(/language\s*=\s*([a-zA-Z0-9+#-]+)/i);
              if (lm) codeLang = lm[1];
              codeBody = innerRaw.slice(optArg.nextIndex);
            }
          }
          blocks.push(<CodeBlock key={k} code={codeBody.replace(/^\n/, '')} isLight={isLight} forEditable={forEditable} lang={codeLang} />);
        } else if (THEOREM_ENVS.includes(baseEnv) || /box$/i.test(baseEnv)) {
          const titleArg = readBracketArg(innerRaw, 0);
          let boxTitle = titleArg ? titleArg.value : '';
          if (baseEnv === 'tcolorbox' && boxTitle) {
            const tm = boxTitle.match(/title\s*=\s*(?:\{([^}]*)\}|([^,\]]+))/i);
            boxTitle = tm ? (tm[1] || tm[2] || '').trim() : '';
          }
          const rest = titleArg ? innerRaw.slice(titleArg.nextIndex) : innerRaw;
          const prettyEnv = baseEnv === 'tcolorbox' ? boxTitle || 'Note' : baseEnv.replace(/box$/i, ' Box').replace(/^([a-z])/, c => c.toUpperCase());
          const isDangerBox = /pitfall|warning|caution|error/i.test(baseEnv);
          const isTealBox = /complex|summary|theorem/i.test(baseEnv);
          const isNeutralBox = /proof|dryrun|trace/i.test(baseEnv);
          blocks.push(
            <div
              key={k}
              data-latex-env={baseEnv}
              data-latex-title={boxTitle || ''}
              className={`my-2.5 px-3.5 py-2.5 rounded-xl border-l-4 space-y-1.5 ${
                isNeutralBox
                  ? isLight ? 'border-slate-400 bg-slate-50' : 'border-slate-500 bg-slate-900/50'
                  : isDangerBox
                  ? isLight ? 'border-rose-500 bg-rose-50/70' : 'border-rose-500 bg-rose-500/10'
                  : isTealBox
                  ? isLight ? 'border-teal-500 bg-teal-50/70' : 'border-teal-500 bg-teal-500/10'
                  : isLight ? 'border-indigo-500 bg-indigo-50/60' : 'border-indigo-500 bg-indigo-500/10'
              }`}
            >
              <div
                data-ui-only="true"
                className={`text-xs font-black uppercase tracking-wide ${
                  isDangerBox
                    ? isLight ? 'text-rose-700' : 'text-rose-300'
                    : isTealBox
                    ? isLight ? 'text-teal-700' : 'text-teal-300'
                    : isLight ? 'text-indigo-700' : 'text-indigo-300'
                }`}
              >
                {prettyEnv}
                {baseEnv !== 'tcolorbox' && boxTitle ? ` — ${boxTitle}` : ''}
              </div>
              {renderBlocks(rest.trim(), depth + 1, k, macros)}
            </div>
          );
        } else if (['tikzpicture', 'forest', 'pgfpicture'].includes(baseEnv)) {
          blocks.push(
            <TikzDiagramBlock
              key={k}
              rawSource={`\\begin{${env}}${innerRaw}\\end{${env}}`}
              envName={baseEnv}
              isLight={isLight}
              forEditable={forEditable}
              docClassLine={activeDocClass}
              docPreamble={activePreamble}
              noteTitle={noteTitle}
              fullNoteSource={content}
            />
          );
        } else if (baseEnv === 'abstract' || baseEnv === 'quote' || baseEnv === 'quotation' || baseEnv === 'verse') {
          blocks.push(
            <div key={k} className={`my-2.5 px-4 py-2 rounded-xl italic space-y-1.5 ${isLight ? 'bg-slate-50 text-slate-700' : 'bg-slate-900/60 text-slate-300'}`}>
              {baseEnv === 'abstract' && <div className="not-italic text-xs font-black uppercase tracking-wide">Abstract</div>}
              {renderBlocks(innerRaw.trim(), depth + 1, k, macros)}
            </div>
          );
        } else if (['center', 'flushleft', 'flushright', 'minipage', 'spacing'].includes(baseEnv)) {
          const al = baseEnv === 'center' ? 'text-center' : baseEnv === 'flushright' ? 'text-right' : 'text-left';
          let rest = innerRaw;
          if (baseEnv === 'minipage' || baseEnv === 'spacing') {
            rest = innerRaw.slice(skipBracketArg(innerRaw, 0));
            const arg = extractBraceArg(rest, 0);
            if (arg) rest = rest.slice(arg.nextIndex);
          }
          blocks.push(
            <div key={k} className={`space-y-1.5 ${al}`}>
              {renderBlocks(rest.trim(), depth + 1, k, macros)}
            </div>
          );
        } else {
          pushDisplayMath(`\\begin{${env}}${innerRaw}\\end{${env}}`);
        }
        advance(envBounds.afterEnd);
        continue;
      }

      advance(afterToken);
    }

    return blocks;
  };

  return <div className="space-y-2 text-sm sm:text-base leading-relaxed select-text">{renderBlocks(content)}</div>;
}

/* ============================================================================
 * Compact Inline LaTeX / Markdown Preview (for Roadmap node cards)
 * ========================================================================== */

export function InlineLatexPreview({
  text,
  katexReady,
  isLight,
  className = ''
}: {
  text: string;
  katexReady: boolean;
  isLight: boolean;
  className?: string;
}) {
  const cleaned = React.useMemo(() => {
    let body = text;
    const docStart = body.search(/\\begin\{document\}/);
    if (docStart !== -1) {
      body = body.slice(docStart + '\\begin{document}'.length);
    }
    body = body.replace(/\\end\{document\}[\s\S]*$/m, '');

    return body
      .replace(/(^|\n)\s*%[^\n]*/g, ' ')
      .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\usepackage(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\begin\{(?:tikzpicture|forest|pgfpicture)\}[\s\S]*?\\end\{(?:tikzpicture|forest|pgfpicture)\}/g, '[Diagram] ')
      .replace(/\\(?:tableofcontents|maketitle|hrule|centering|raggedright|toprule|midrule|bottomrule|hfill)\b/g, ' ')
      .replace(/\\vspace\*?\{[^}]*\}/g, ' ')
      .replace(/\\begin\{(?:itemize|enumerate|description|center|quote|tcolorbox|lstlisting|tabularx|table|figure|intuitionbox|complexitybox|pitfallbox|dryrunbox)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, '')
      .replace(/\\end\{(?:itemize|enumerate|description|center|quote|tcolorbox|lstlisting|tabularx|table|figure|intuitionbox|complexitybox|pitfallbox|dryrunbox)\}/g, '')
      .replace(/\\item(?:\[([^\]]*)\])?\s*/g, (_, lbl) => (lbl ? `${lbl}: ` : '• '))
      .replace(/\\(?:part|chapter|(?:sub)*section|paragraph|caption|title)\*?\{([^{}]*)\}/g, '**$1** ')
      .replace(/\\(?:textbf|LARGE|Large|large)\{([^{}]*)\}/g, '**$1**')
      .replace(/\\(?:textit|emph|small)\{([^{}]*)\}/g, '*$1*')
      .replace(/\\texttt\{([^{}]*)\}/g, '`$1`')
      .replace(/\\underline\{([^{}]*)\}/g, '$1')
      .replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1')
      .replace(/#{1,6}\s+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);
  }, [text]);

  const stash: string[] = [];
  const protectedStr = cleaned.replace(MATH_PROTECT_RE, m => {
    stash.push(m);
    return `\uE001${stash.length - 1}\uE002`;
  });

  const renderInlineChunk = (s: string, keyPrefix: string): React.ReactNode[] =>
    s.split(MD_TOKEN_RE).map((part, i) => {
      if (!part) return null;
      const key = `${keyPrefix}-${i}`;
      if (i % 2 === 1) {
        if (part.startsWith('***')) return <strong key={key} className="font-bold italic">{part.slice(3, -3)}</strong>;
        if (part.startsWith('**')) return <strong key={key} className="font-bold">{part.slice(2, -2)}</strong>;
        if (part.startsWith('~~')) return <del key={key} className="opacity-60">{part.slice(2, -2)}</del>;
        if (part.startsWith('*')) return <em key={key} className="italic">{part.slice(1, -1)}</em>;
        const lm = part.match(/^\[([^\]]+)\]\([^)\s]+\)$/);
        if (lm) return <span key={key} className="underline">{lm[1]}</span>;
        return part;
      }
      return part.split(new RegExp(PLACEHOLDER_RE.source)).map((p, j) => {
        if (j % 2 === 1) {
          const item = stash[Number(p)] ?? '';
          if (item.startsWith('`')) {
            return <code key={`${key}-c-${j}`} className="font-mono px-1 rounded bg-black/15">{item.slice(1, -1)}</code>;
          }
          const expr =
            item.startsWith('$$') || item.startsWith('\\[') || item.startsWith('\\(')
              ? item.slice(2, -2)
              : item.slice(1, -1);
          const html = katexReady ? renderKatexString(expr, false) : null;
          if (html) {
            return <span key={`${key}-m-${j}`} dangerouslySetInnerHTML={{ __html: html }} />;
          }
          return <span key={`${key}-m-${j}`}>{expr}</span>;
        }
        if (!p) return null;
        return p.split(BARE_RE).map((seg, bIdx) => {
          if (!seg) return null;
          if (bIdx % 2 === 1) {
            const html = katexReady ? renderKatexString(seg, false) : null;
            if (html) return <span key={`${key}-bm-${j}-${bIdx}`} dangerouslySetInnerHTML={{ __html: html }} />;
          }
          return fin(unescapeLatexText(seg));
        });
      });
    });

  return <span className={className}>{renderInlineChunk(protectedStr, 'prev')}</span>;
}

/* ============================================================================
 * Visual WYSIWYG Editor (Direct Edit on Read Mode + Tables + Math Chips)
 * ========================================================================== */

export interface EditorImperativeHandle {
  focus: () => void;
  flushSave: () => void;
  getContent: () => string;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  wrapSelection: (before: string, after?: string, placeholder?: string) => void;
  toggleLinePrefix: (stripRe: RegExp, makePrefix: (n: number) => string) => void;
  applyHeading: () => void;
  indentLines: (dir: 1 | -1) => void;
  insertSnippet: (snippet: string, block?: boolean) => void;
  insertLink: () => void;
  insertCodeBlock: () => void;
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || '')
      .replace(/\u00A0/g, ' ')
      .replace(/(^|[^\\])&/g, '$1\\&');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  if (el.getAttribute('data-ui-only') === 'true') return '';

  const latexAttr = el.getAttribute('data-latex');
  if (latexAttr !== null) {
    const isDisplay = el.getAttribute('data-display') === 'true';
    return isDisplay ? `\n$$\n${latexAttr}\n$$\n` : `$${latexAttr}$`;
  }

  if (el.tagName === 'BR') return '\n';
  if (el.tagName === 'IMG') {
    const alt = el.getAttribute('alt') || '';
    const src = el.getAttribute('src') || '';
    return src ? `![${alt}](${src})` : '';
  }

  const childrenText = Array.from(el.childNodes).map(serializeInlineNode).join('');

  switch (el.tagName) {
    case 'STRONG':
    case 'B':
      return childrenText.trim() ? `\\textbf{${childrenText}}` : '';
    case 'EM':
    case 'I':
      return childrenText.trim() ? `\\textit{${childrenText}}` : '';
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return childrenText.trim() ? `\\sout{${childrenText}}` : '';
    case 'U':
      return childrenText.trim() ? `\\underline{${childrenText}}` : '';
    case 'CODE':
      return childrenText ? `\\texttt{${childrenText}}` : '';
    case 'SUP':
      return childrenText ? `\\textsuperscript{${childrenText}}` : '';
    case 'SUB':
      return childrenText ? `\\textsubscript{${childrenText}}` : '';
    case 'A': {
      const href = el.getAttribute('href') || '';
      return href ? `\\href{${href}}{${childrenText}}` : childrenText;
    }
    default:
      return childrenText;
  }
}

function serializeTableElement(tableEl: HTMLTableElement): string {
  const rows = Array.from(tableEl.querySelectorAll('tr'));
  if (rows.length === 0) return '';
  const matrix = rows.map(tr =>
    Array.from(tr.querySelectorAll('th, td')).map(cell =>
      Array.from(cell.childNodes)
        .map(serializeInlineNode)
        .join('')
        .replace(/\r?\n+/g, ' ')
        .trim()
    )
  );
  const colCount = Math.max(...matrix.map(r => r.length), 1);
  const padRow = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] ?? '');
  const colSpec = `|${Array.from({ length: colCount }, () => 'l').join('|')}|`;
  const header = padRow(matrix[0]).map(cell => (/^\\textbf\{[\s\S]*\}$/.test(cell) ? cell : `\\textbf{${cell}}`));
  const lines = [
    '\\begin{center}',
    `\\begin{tabular}{${colSpec}}`,
    '\\hline',
    `${header.join(' & ')} \\\\`,
    '\\hline',
    ...matrix.slice(1).map(r => `${padRow(r).join(' & ')} \\\\\n\\hline`),
    '\\end{tabular}',
    '\\end{center}',
  ];
  return lines.join('\n');
}

export function htmlToMarkdownLatex(root: HTMLElement): string {
  const out: string[] = [];

  const walkBlock = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\u00A0/g, ' ').trim();
      if (txt) out.push(txt);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.getAttribute('data-ui-only') === 'true') return;

    const rawLatexBlock = el.getAttribute('data-raw-latex');
    if (rawLatexBlock !== null) {
      out.push(rawLatexBlock);
      return;
    }

    const latexEnv = el.getAttribute('data-latex-env');
    if (latexEnv) {
      const envTitle = el.getAttribute('data-latex-title');
      const inner = htmlToMarkdownLatex(el);
      const bracket = envTitle ? `[${envTitle}]` : '';
      out.push(`\\begin{${latexEnv}}${bracket}\n${inner}\n\\end{${latexEnv}}`);
      return;
    }

    const latexAttr = el.getAttribute('data-latex');
    if (latexAttr !== null) {
      const isDisplay = el.getAttribute('data-display') === 'true';
      out.push(isDisplay ? `$$\n${latexAttr}\n$$` : `$${latexAttr}$`);
      return;
    }

    if (el.getAttribute('data-code-block') === 'true') {
      const code = el.getAttribute('data-code') ?? el.querySelector('code')?.textContent ?? '';
      out.push(`\\begin{lstlisting}\n${code}\n\\end{lstlisting}`);
      return;
    }

    if (el.tagName === 'PRE') {
      const code = el.textContent || '';
      out.push(`\\begin{lstlisting}\n${code}\n\\end{lstlisting}`);
      return;
    }

    if (el.getAttribute('data-table-shell') === 'true' || el.tagName === 'TABLE') {
      const tbl = el.tagName === 'TABLE' ? (el as HTMLTableElement) : el.querySelector('table');
      if (tbl) {
        const mdTbl = serializeTableElement(tbl);
        if (mdTbl) out.push(mdTbl);
      }
      return;
    }

    if (el.tagName === 'HR') {
      out.push('\\hrule');
      return;
    }

    const roleHeading = el.getAttribute('role') === 'heading';
    if (roleHeading || /^H[1-6]$/.test(el.tagName)) {
      const level = roleHeading
        ? Math.min(6, Math.max(1, parseInt(el.getAttribute('aria-level') || '2', 10) || 2))
        : parseInt(el.tagName[1], 10);
      const txt = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
      if (txt) {
        const cmd = level === 1 ? '\\section*' : level === 2 ? '\\subsection*' : '\\subsubsection*';
        out.push(`${cmd}{${txt}}`);
      }
      return;
    }

    if (el.tagName === 'BLOCKQUOTE') {
      const inner = htmlToMarkdownLatex(el);
      if (inner) {
        out.push(`\\begin{quote}\n${inner}\n\\end{quote}`);
      }
      return;
    }

    if (el.getAttribute('data-md-list') === 'true') {
      const items = Array.from(el.children).filter(c => (c as HTMLElement).getAttribute?.('data-md-list-item') === 'true') as HTMLElement[];
      const ordered = items.some(item => item.getAttribute('data-ordered') === 'true');
      const env = ordered ? 'enumerate' : 'itemize';
      const lines = items.map((item) => {
        const isTask = item.getAttribute('data-task') === 'true';
        const checked = item.getAttribute('data-checked') === 'true';
        const taskTag = isTask ? `[${checked ? '$\\boxtimes$' : '$\\square$'}] ` : '';
        const bodyClone = Array.from(item.childNodes)
          .filter(n => (n as HTMLElement).getAttribute?.('data-list-marker') !== 'true')
          .map(serializeInlineNode)
          .join('')
          .trim();
        return `  \\item ${taskTag}${bodyClone}`;
      });
      if (lines.length) out.push(`\\begin{${env}}\n${lines.join('\n')}\n\\end{${env}}`);
      return;
    }

    if (el.getAttribute('data-latex-list')) {
      const kind = el.getAttribute('data-latex-list');
      const env = kind === 'enumerate' ? 'enumerate' : 'itemize';
      const items = Array.from(el.children).filter(c => (c as HTMLElement).getAttribute?.('data-latex-list-item') === 'true') as HTMLElement[];
      const lines = items.map((item) => {
        const contentNodes = Array.from(item.childNodes).filter(n => (n as HTMLElement).getAttribute?.('data-list-marker') !== 'true');
        const bodyTxt = contentNodes
          .map(n => (n.nodeType === Node.ELEMENT_NODE ? htmlToMarkdownLatex(n as HTMLElement) : serializeInlineNode(n)))
          .join(' ')
          .replace(/\n+/g, ' ')
          .trim();
        return `  \\item ${bodyTxt}`;
      });
      if (lines.length) out.push(`\\begin{${env}}\n${lines.join('\n')}\n\\end{${env}}`);
      return;
    }

    if (el.tagName === 'UL' || el.tagName === 'OL') {
      const env = el.tagName === 'OL' ? 'enumerate' : 'itemize';
      const items = Array.from(el.children).filter(c => c.tagName === 'LI');
      const lines = items.map((li) => {
        return `  \\item ${Array.from(li.childNodes).map(serializeInlineNode).join('').trim()}`;
      });
      if (lines.length) out.push(`\\begin{${env}}\n${lines.join('\n')}\n\\end{${env}}`);
      return;
    }

    const hasBlockChildren = Array.from(el.children).some(c => {
      const ce = c as HTMLElement;
      return (
        ['DIV', 'P', 'TABLE', 'UL', 'OL', 'BLOCKQUOTE', 'HR', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(ce.tagName) ||
        ce.getAttribute('data-table-shell') === 'true' ||
        ce.getAttribute('data-code-block') === 'true' ||
        ce.getAttribute('data-md-list') === 'true' ||
        ce.getAttribute('data-latex-list') !== null ||
        ce.getAttribute('data-raw-latex') !== null ||
        ce.getAttribute('data-latex-env') !== null ||
        ce.getAttribute('data-display') === 'true'
      );
    });

    if (hasBlockChildren) {
      Array.from(el.childNodes).forEach(walkBlock);
    } else {
      const lineTxt = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
      if (lineTxt) out.push(lineTxt);
    }
  };

  Array.from(root.childNodes).forEach(walkBlock);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function VisualNoteEditor({
  initialContent,
  isLight,
  katexReady,
  placeholder = 'Click here to edit directly in formatted view...',
  onChange,
  onFocus,
  onBlur,
  onHistoryStateChange,
  registerHandle,
  scrollMode = false,
  minHeight = 140
}: {
  initialContent: string;
  isLight: boolean;
  katexReady: boolean;
  placeholder?: string;
  onChange: (val: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onHistoryStateChange?: () => void;
  registerHandle?: (handle: EditorImperativeHandle | null) => void;
  scrollMode?: boolean;
  minHeight?: number;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const seedRef = useRef<HTMLDivElement>(null);
  const hasEditedRef = useRef(false);
  const lastEmittedRef = useRef(initialContent);
  const onChangeRef = useRef(onChange);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [editingMath, setEditingMath] = useState<{
    el: HTMLElement;
    latex: string;
    origLatex: string;
    isDisplay: boolean;
    selStart?: number;
    selEnd?: number;
    removeOnCancel?: boolean;
  } | null>(null);
  const editingMathRef = useRef(editingMath);
  editingMathRef.current = editingMath;
  const editingMathOpenedAtRef = useRef<number>(0);
  const backdropPressedRef = useRef<boolean>(false);
  const mathInputRef = useRef<HTMLTextAreaElement>(null);
  const [activeTableEl, setActiveTableEl] = useState<HTMLTableElement | null>(null);

  const openEditingMath = (next: {
    el: HTMLElement;
    latex: string;
    origLatex: string;
    isDisplay: boolean;
    selStart?: number;
    selEnd?: number;
    removeOnCancel?: boolean;
  }) => {
    editingMathOpenedAtRef.current = Date.now();
    backdropPressedRef.current = false;
    setEditingMath(next);
  };

  const renderMathIntoEl = (el: HTMLElement, rawLatex: string, isDisplay: boolean) => {
    const clean = rawLatex.trim();
    if (!clean) return;
    el.setAttribute('data-latex', clean);
    const rendered = renderKatexString(clean, isDisplay);
    el.innerHTML = rendered || `<code class="font-mono text-xs">${clean.replace(/</g, '&lt;')}</code>`;
  };

  const tryAutoRenderInlineMathAtCaret = () => {
    if (!katexReady || !editorRef.current) return;
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const container = range.startContainer;
    if (container.nodeType !== Node.TEXT_NODE) return;
    const parentEl = container.parentElement;
    if (!parentEl || parentEl.closest('[data-latex], [data-code-block], code, pre')) return;

    const text = container.textContent || '';
    const offset = range.startOffset;
    const before = text.slice(0, offset);
    if (!before.endsWith('$')) return;

    let matchStart = -1;
    let expr = '';
    let isDisplay = false;

    const dispMatch = before.match(/\$\$([^$\n]+?)\$\$$/);
    if (dispMatch && dispMatch[1].trim()) {
      isDisplay = true;
      expr = dispMatch[1].trim();
      matchStart = before.length - dispMatch[0].length;
    } else {
      const inlineMatch = before.match(/(?:^|[^\\$])\$([^\s$][^$\n]*?)\$$/);
      if (inlineMatch && inlineMatch[1].trim()) {
        const prefixLen = inlineMatch[0].length - inlineMatch[1].length - 2;
        expr = inlineMatch[1].trim();
        // Avoid converting simple single dollar values like $50$ unless it contains math tokens or single variable
        if (!/^\d+(?:[.,]\d+)?$/.test(expr)) {
          matchStart = before.length - inlineMatch[0].length + prefixLen;
        }
      }
    }

    if (matchStart < 0 || !expr) return;
    const rendered = renderKatexString(expr, isDisplay);
    if (!rendered) return;

    const afterText = text.slice(offset);
    const prefixText = text.slice(0, matchStart);
    const frag = document.createDocumentFragment();
    if (prefixText) frag.appendChild(document.createTextNode(prefixText));

    const chip = document.createElement(isDisplay ? 'div' : 'span');
    chip.setAttribute('data-latex', expr);
    chip.setAttribute('data-display', isDisplay ? 'true' : 'false');
    chip.contentEditable = 'false';
    chip.className = isDisplay
      ? `my-2.5 px-3.5 py-2.5 rounded-xl border text-center cursor-pointer ${
          isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-slate-900/90 border-slate-800 text-slate-100'
        }`
      : `inline-block align-baseline px-1 rounded cursor-pointer ${
          isLight ? 'text-indigo-900 bg-indigo-50/70' : 'text-indigo-200 bg-indigo-500/15'
        }`;
    chip.innerHTML = rendered;
    frag.appendChild(chip);

    const trailingNode = document.createTextNode(afterText ? afterText : '\u00A0');
    frag.appendChild(trailingNode);

    const parent = container.parentNode;
    if (!parent) return;
    parent.replaceChild(frag, container);

    const nextRange = document.createRange();
    nextRange.setStart(trailingNode, afterText ? 0 : 1);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
  };

  useEffect(() => {
    if (!editingMath) return;
    const raf = requestAnimationFrame(() => {
      const inp = mathInputRef.current;
      if (!inp) return;
      inp.focus();
      const s = editingMath.selStart ?? 0;
      const e = editingMath.selEnd ?? inp.value.length;
      inp.setSelectionRange(s, e);
    });
    return () => cancelAnimationFrame(raf);
    // Re-select only when a new element/prompt opens, not on every typed char
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingMath?.el]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Seed formatted DOM when mounted or when KaTeX loads (before user edits)
  useLayoutEffect(() => {
    if (hasEditedRef.current || editingMathRef.current) return;
    if (!seedRef.current || !editorRef.current) return;
    const inner = seedRef.current.firstElementChild as HTMLElement | null;
    editorRef.current.innerHTML = inner ? inner.innerHTML : '';
    // Ensure any existing tables & math chips have proper editable/non-editable attributes
    editorRef.current.querySelectorAll('[data-latex]').forEach(node => {
      (node as HTMLElement).contentEditable = 'false';
    });
    editorRef.current.querySelectorAll('[data-code-block]').forEach(node => {
      (node as HTMLElement).contentEditable = 'false';
    });
    lastEmittedRef.current = initialContent;
  }, [katexReady, initialContent]);

  const emitChangeNow = () => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (!editorRef.current) return;
    const serialized = htmlToMarkdownLatex(editorRef.current);
    if (serialized !== lastEmittedRef.current) {
      lastEmittedRef.current = serialized;
      onChangeRef.current(serialized);
    }
  };

  const scheduleEmit = () => {
    hasEditedRef.current = true;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      emitChangeNow();
    }, 350);
  };

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (hasEditedRef.current && editorRef.current) {
        const serialized = htmlToMarkdownLatex(editorRef.current);
        onChangeRef.current(serialized);
      }
    };
  }, []);

  const execCmd = (cmd: string, val?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand(cmd, false, val);
    } catch {
      /* ignore */
    }
    scheduleEmit();
    onHistoryStateChange?.();
  };

  const insertHtmlAtSelection = (html: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand('insertHTML', false, html);
    } catch {
      if (editorRef.current) editorRef.current.insertAdjacentHTML('beforeend', html);
    }
    scheduleEmit();
    onHistoryStateChange?.();
  };

  const createMathNodeHtml = (latex: string, displayMode: boolean, pendingMark = false) => {
    const clean = latex.replace(/[‹›]/g, '').trim() || 'x';
    const rendered = renderKatexString(clean, displayMode);
    const safeAttr = clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const pendingAttr = pendingMark ? ' data-math-pending="1"' : '';
    const body = rendered || `<code class="font-mono text-xs">${clean.replace(/</g, '&lt;')}</code>`;
    if (displayMode) {
      return `<div data-latex="${safeAttr}" data-display="true"${pendingAttr} contenteditable="false" class="my-2.5 px-3.5 py-2.5 rounded-xl border text-center cursor-pointer ${
        isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-slate-900/90 border-slate-800 text-slate-100'
      }">${body}</div><p><br></p>`;
    }
    return `<span data-latex="${safeAttr}" data-display="false"${pendingAttr} contenteditable="false" class="inline-block align-baseline px-1 rounded cursor-pointer ${
      isLight ? 'text-indigo-900 bg-indigo-50/70' : 'text-indigo-200 bg-indigo-500/15'
    }">${body}</span>&nbsp;`;
  };

  const handleImperative: EditorImperativeHandle = {
    focus: () => editorRef.current?.focus(),
    flushSave: emitChangeNow,
    getContent: () => (editorRef.current ? htmlToMarkdownLatex(editorRef.current) : lastEmittedRef.current),
    undo: () => execCmd('undo'),
    redo: () => execCmd('redo'),
    canUndo: () => true,
    canRedo: () => true,
    wrapSelection: (before, _after, placeholderText = 'text') => {
      if (before === '**' || before === '\\textbf{') return execCmd('bold');
      if (before === '*' || before === '\\textit{') return execCmd('italic');
      if (before === '~~' || before === '\\sout{') return execCmd('strikeThrough');
      if (before === '`' || before === '\\texttt{') {
        const sel = window.getSelection()?.toString() || placeholderText;
        return insertHtmlAtSelection(
          `<code class="px-1.5 py-0.5 rounded font-mono text-xs ${isLight ? 'bg-slate-100 text-pink-600' : 'bg-slate-800 text-pink-400'}">${sel.replace(/</g, '&lt;')}</code>&nbsp;`
        );
      }
      execCmd('bold');
    },
    toggleLinePrefix: (stripRe, makePrefix) => {
      const sample = makePrefix(1);
      if (sample.startsWith('1.') || sample.includes('enumerate')) return execCmd('insertOrderedList');
      if (sample.startsWith('- [ ]') || sample.includes('\\square')) {
        return insertHtmlAtSelection(`<div data-md-list="true"><div data-md-list-item="true" data-task="true" data-checked="false" class="flex items-start gap-2"><span data-list-marker="true">☐</span><span>Task item</span></div></div>`);
      }
      if (sample.startsWith('>') || sample.includes('quote')) {
        const sel = window.getSelection();
        let node: Node | null = sel?.anchorNode || null;
        let existingQuote: HTMLElement | null = null;
        while (node && node !== editorRef.current) {
          if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === 'BLOCKQUOTE') {
            existingQuote = node as HTMLElement;
            break;
          }
          node = node.parentNode;
        }
        if (existingQuote) {
          return execCmd('formatBlock', 'p');
        }
        execCmd('formatBlock', 'blockquote');
        // Fallback if browser selection was collapsed on empty surface
        const anchorEl = window.getSelection()?.anchorNode;
        let cur: Node | null = anchorEl || null;
        let createdQuote = false;
        while (cur && cur !== editorRef.current) {
          if (cur.nodeType === Node.ELEMENT_NODE && (cur as HTMLElement).tagName === 'BLOCKQUOTE') {
            createdQuote = true;
            break;
          }
          cur = cur.parentNode;
        }
        if (!createdQuote && editorRef.current) {
          const selText = sel?.toString()?.trim() || 'Highlighted quote';
          insertHtmlAtSelection(`<blockquote>${selText.replace(/</g, '&lt;')}</blockquote><p><br></p>`);
        }
        return;
      }
      void stripRe;
      return execCmd('insertUnorderedList');
    },
    applyHeading: () => {
      const sel = window.getSelection();
      let node: Node | null = sel?.anchorNode || null;
      let currentBlock = '';
      while (node && node !== editorRef.current) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as HTMLElement;
          if (/^H[1-6]$/.test(el.tagName)) {
            currentBlock = el.tagName;
            break;
          }
          if (el.getAttribute('role') === 'heading') {
            currentBlock = `H${el.getAttribute('aria-level') || '2'}`;
            break;
          }
        }
        node = node.parentNode;
      }
      if (currentBlock === 'H2') execCmd('formatBlock', 'h3');
      else if (currentBlock === 'H3') execCmd('formatBlock', 'p');
      else execCmd('formatBlock', 'h2');
    },
    indentLines: (dir) => execCmd(dir === 1 ? 'indent' : 'outdent'),
    insertSnippet: (snippet, block = false) => {
      const trimmed = snippet.trim();
      if (trimmed.startsWith('|') || /\\begin\{(?:tabular|tabularx)\}/.test(trimmed)) {
        // Insert a real directly-editable HTML table!
        const tblHtml = `<div data-table-shell="true" class="my-3 overflow-x-auto rounded-xl border ${isLight ? 'border-slate-200' : 'border-slate-800'}"><table class="w-full text-xs sm:text-sm border-collapse"><thead><tr class="${isLight ? 'bg-slate-100 text-slate-900' : 'bg-slate-900 text-white'}"><th class="px-3 py-2 font-bold border-b text-left ${isLight ? 'border-slate-200' : 'border-slate-800'}">Header 1</th><th class="px-3 py-2 font-bold border-b text-left ${isLight ? 'border-slate-200' : 'border-slate-800'}">Header 2</th><th class="px-3 py-2 font-bold border-b text-left ${isLight ? 'border-slate-200' : 'border-slate-800'}">Header 3</th></tr></thead><tbody><tr class="${isLight ? 'border-b border-slate-100' : 'border-b border-slate-800/60'}"><td class="px-3 py-2 align-top text-left">Cell 1</td><td class="px-3 py-2 align-top text-left">Cell 2</td><td class="px-3 py-2 align-top text-left">Cell 3</td></tr></tbody></table></div><p><br></p>`;
        return insertHtmlAtSelection(tblHtml);
      }
      if (trimmed === '---' || trimmed === '\\hrule') {
        return insertHtmlAtSelection(`<hr class="my-3 ${isLight ? 'border-slate-200' : 'border-slate-800'}" /><p><br></p>`);
      }
      const isDisplay = trimmed.startsWith('$$') || block;
      const rawInner = trimmed.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '').trim();
      const hasVar = rawInner.includes('‹') && rawInner.includes('›');
      const aIdx = rawInner.indexOf('‹');
      const bIdx = rawInner.indexOf('›');
      const innerLatex = rawInner.replace(/[‹›]/g, '').trim() || 'x';
      insertHtmlAtSelection(createMathNodeHtml(innerLatex, isDisplay, hasVar));
      if (hasVar) {
        const inserted = editorRef.current?.querySelector('[data-math-pending="1"]') as HTMLElement | null;
        if (inserted) {
          inserted.removeAttribute('data-math-pending');
          openEditingMath({
            el: inserted,
            latex: innerLatex,
            origLatex: innerLatex,
            isDisplay,
            selStart: aIdx !== -1 ? aIdx : 0,
            selEnd: bIdx !== -1 ? Math.max(0, bIdx - 1) : innerLatex.length,
            removeOnCancel: true,
          });
        }
      }
    },
    insertLink: () => {
      const sel = window.getSelection()?.toString() || 'link';
      const url = typeof window !== 'undefined' ? window.prompt('Enter URL:', 'https://') : null;
      if (!url) return;
      insertHtmlAtSelection(`<a href="${safeHref(url)}" target="_blank" rel="noopener noreferrer" class="text-blue-500 underline font-semibold">${sel.replace(/</g, '&lt;')}</a>`);
    },
    insertCodeBlock: () => {
      const sel = window.getSelection()?.toString() || 'code';
      const safe = sel.replace(/</g, '&lt;').replace(/"/g, '&quot;');
      insertHtmlAtSelection(
        `<div data-code-block="true" data-code="${safe}" data-lang="" contenteditable="false" class="my-2.5 rounded-xl border overflow-hidden ${
          isLight ? 'bg-slate-900 border-slate-300 text-slate-100' : 'bg-[#060a12] border-slate-800 text-slate-200'
        }"><pre class="p-3 text-xs font-mono overflow-x-auto leading-relaxed"><code>${safe}</code></pre></div><p><br></p>`
      );
    }
  };

  useEffect(() => {
    registerHandle?.(handleImperative);
    return () => registerHandle?.(null);
  });

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scrollMode) return;
    const target = e.target as HTMLElement;

    // Toggle task checkboxes in visual edit mode
    const taskItem = target.closest('[data-md-list-item="true"][data-task="true"]') as HTMLElement | null;
    if (taskItem && target.closest('[data-list-marker="true"]')) {
      const next = taskItem.getAttribute('data-checked') !== 'true';
      taskItem.setAttribute('data-checked', next ? 'true' : 'false');
      const marker = taskItem.querySelector('[data-list-marker="true"]');
      if (marker) marker.textContent = next ? '✓' : '';
      scheduleEmit();
      return;
    }

    // Edit LaTeX math formula chip on click
    const mathEl = target.closest('[data-latex]') as HTMLElement | null;
    if (mathEl) {
      e.stopPropagation();
      const existingLatex = mathEl.getAttribute('data-latex') || '';
      openEditingMath({
        el: mathEl,
        latex: existingLatex,
        origLatex: existingLatex,
        isDisplay: mathEl.getAttribute('data-display') === 'true'
      });
      return;
    }

    // Track active table for row/column quick toolbar
    const tbl = target.closest('table') as HTMLTableElement | null;
    setActiveTableEl(tbl);
  };

  const cancelMathEdit = () => {
    if (!editingMath) return;
    if (editingMath.removeOnCancel) {
      editingMath.el.remove();
      scheduleEmit();
    } else if (editingMath.origLatex.trim()) {
      renderMathIntoEl(editingMath.el, editingMath.origLatex, editingMath.isDisplay);
      scheduleEmit();
    }
    setEditingMath(null);
  };

  const applyMathEdit = () => {
    if (!editingMath) return;
    const clean = editingMath.latex.trim();
    if (!clean) {
      editingMath.el.remove();
    } else {
      renderMathIntoEl(editingMath.el, clean, editingMath.isDisplay);
    }
    setEditingMath(null);
    hasEditedRef.current = true;
    emitChangeNow();
  };

  const mutateTable = (action: 'addRow' | 'delRow' | 'addCol' | 'delCol') => {
    if (!activeTableEl) return;
    const tbody = activeTableEl.querySelector('tbody') || activeTableEl;
    const theadRow = activeTableEl.querySelector('thead tr');
    const allRows = Array.from(activeTableEl.querySelectorAll('tr'));
    const colCount = allRows[0] ? allRows[0].children.length : 1;

    if (action === 'addRow') {
      const tr = document.createElement('tr');
      tr.className = isLight ? 'border-b border-slate-100 even:bg-slate-50/60' : 'border-b border-slate-800/60 even:bg-slate-900/30';
      for (let i = 0; i < colCount; i++) {
        const td = document.createElement('td');
        td.className = 'px-3 py-2 align-top text-left';
        td.textContent = '';
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    } else if (action === 'delRow') {
      const bodyRows = Array.from(tbody.querySelectorAll('tr'));
      if (bodyRows.length > 0) bodyRows[bodyRows.length - 1].remove();
    } else if (action === 'addCol') {
      allRows.forEach((tr, rIdx) => {
        const isHead = (theadRow && tr === theadRow) || (rIdx === 0 && !theadRow);
        const cell = document.createElement(isHead ? 'th' : 'td');
        cell.className = isHead
          ? `px-3 py-2 font-bold border-b text-left ${isLight ? 'border-slate-200' : 'border-slate-800'}`
          : 'px-3 py-2 align-top text-left';
        cell.textContent = isHead ? `Col ${colCount + 1}` : '';
        tr.appendChild(cell);
      });
    } else if (action === 'delCol' && colCount > 1) {
      allRows.forEach(tr => {
        if (tr.lastElementChild) tr.lastElementChild.remove();
      });
    }
    hasEditedRef.current = true;
    emitChangeNow();
  };

  return (
    <div className="relative">
      {/* Hidden React-rendered seed to initialize identical formatted DOM */}
      <div ref={seedRef} className="hidden" aria-hidden="true">
        <FormattedNoteReader content={initialContent} isLight={isLight} katexReady={katexReady} forEditable />
      </div>

      {/* Contextual Table Controls when cursor is inside a rendered table (overlay so body never jumps) */}
      {activeTableEl && !scrollMode && (
        <div
          className={`absolute top-1 left-2 z-20 inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-xl border text-[10px] font-bold shadow-md backdrop-blur-md ${
            isLight ? 'bg-white/95 border-slate-200 text-slate-700' : 'bg-slate-900/95 border-slate-700 text-slate-200'
          }`}
        >
          <span className="uppercase tracking-wider opacity-60 px-1">Table:</span>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => mutateTable('addRow')} className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 flex items-center gap-0.5">
            <Plus className="w-3 h-3" /> Row
          </button>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => mutateTable('delRow')} className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 hover:bg-red-500/25 flex items-center gap-0.5">
            <Minus className="w-3 h-3" /> Row
          </button>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => mutateTable('addCol')} className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 flex items-center gap-0.5">
            <Plus className="w-3 h-3" /> Col
          </button>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => mutateTable('delCol')} className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 hover:bg-red-500/25 flex items-center gap-0.5">
            <Minus className="w-3 h-3" /> Col
          </button>
        </div>
      )}

      {/* Direct WYSIWYG Editable Formatted Surface */}
      <div
        ref={editorRef}
        contentEditable={!scrollMode}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        style={{ minHeight: `${minHeight}px` }}
        onInput={() => {
          tryAutoRenderInlineMathAtCaret();
          scheduleEmit();
          onHistoryStateChange?.();
        }}
        onFocus={onFocus}
        onBlur={() => {
          if (!editingMathRef.current) {
            emitChangeNow();
          }
          onBlur?.();
        }}
        onClick={handleEditorClick}
        onKeyDown={e => {
          if (scrollMode) return;
          const mod = e.ctrlKey || e.metaKey;
          const k = e.key.toLowerCase();
          if (mod && k === 's') {
            e.preventDefault();
            emitChangeNow();
          }
          // Tab inside table cells moves to next cell
          if (e.key === 'Tab') {
            const sel = window.getSelection();
            const cell = (sel?.anchorNode as HTMLElement | null)?.parentElement?.closest('td, th');
            const tbl = cell?.closest('table');
            if (cell && tbl) {
              e.preventDefault();
              const cells = Array.from(tbl.querySelectorAll('th, td'));
              const idx = cells.indexOf(cell);
              const nextCell = cells[e.shiftKey ? idx - 1 : idx + 1] as HTMLElement | undefined;
              if (nextCell) {
                const range = document.createRange();
                range.selectNodeContents(nextCell);
                range.collapse(false);
                sel?.removeAllRanges();
                sel?.addRange(range);
              }
            }
          }
        }}
        className={`visual-editor-surface ${isLight ? 'visual-editor-light' : ''} space-y-2 text-sm sm:text-base leading-relaxed outline-none rounded-xl p-2 sm:p-3 border transition-colors ${
          scrollMode ? 'cursor-grab active:cursor-grabbing select-none' : 'cursor-text select-text'
        } ${
          isLight
            ? 'border-blue-300/70 bg-white text-slate-800 focus:border-blue-500'
            : 'border-blue-500/30 bg-slate-900/40 text-slate-200 focus:border-blue-400'
        }`}
      />

      {/* Overlay LaTeX Formula Editor Modal when user clicks a math formula (prevents scrolling to bottom of note) */}
      {editingMath && typeof document !== 'undefined' && createPortal(
        <div
          data-overlay-interactive="true"
          data-portal-modal="true"
          data-no-drag="true"
          onPointerDown={(e) => {
            e.stopPropagation();
            backdropPressedRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (
              backdropPressedRef.current &&
              e.target === e.currentTarget &&
              Date.now() - editingMathOpenedAtRef.current > 200
            ) {
              cancelMathEdit();
            }
            backdropPressedRef.current = false;
          }}
          className="fixed inset-0 z-[10120] flex items-center justify-center p-4 bg-transparent animate-in fade-in duration-150 pointer-events-auto"
        >
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md p-4 rounded-2xl border flex flex-col gap-3 ${
              isLight ? 'bg-white border-indigo-200 ring-1 ring-indigo-200/60 text-slate-800' : 'bg-slate-900 border-indigo-500/40 ring-1 ring-white/10 text-slate-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-indigo-400">
                Edit LaTeX Formula
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    editingMath.el.remove();
                    setEditingMath(null);
                    hasEditedRef.current = true;
                    emitChangeNow();
                  }}
                  className="text-red-400 hover:text-red-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove
                </button>
                <button
                  type="button"
                  onClick={cancelMathEdit}
                  className={`p-1 rounded-lg transition-colors cursor-pointer ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`}
                  aria-label="Close formula editor"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Instant Live Rendered Formula Appearance */}
            <div
              className={`min-h-[56px] px-3.5 py-3 rounded-xl border flex items-center justify-center text-center overflow-x-auto select-text ${
                isLight ? 'bg-indigo-50/50 border-indigo-200/80 text-slate-900' : 'bg-slate-950/85 border-indigo-500/30 text-slate-100'
              }`}
            >
              {editingMath.latex.trim() ? (
                <div
                  className="text-base sm:text-lg"
                  dangerouslySetInnerHTML={{
                    __html:
                      (katexReady && renderKatexString(editingMath.latex.trim(), editingMath.isDisplay)) ||
                      `<code class="text-xs font-mono opacity-80">${editingMath.latex.trim().replace(/</g, '&lt;')}</code>`,
                  }}
                />
              ) : (
                <span className="text-xs opacity-50 italic">Live formula preview</span>
              )}
            </div>

            <textarea
              ref={mathInputRef}
              rows={editingMath.latex.includes('\n') ? 4 : 2}
              value={editingMath.latex}
              onChange={e => {
                const nextLatex = e.target.value;
                setEditingMath((prev) => (prev ? { ...prev, latex: nextLatex } : null));
                if (nextLatex.trim()) {
                  renderMathIntoEl(editingMath.el, nextLatex, editingMath.isDisplay);
                }
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  applyMathEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelMathEdit();
                }
              }}
              placeholder="Enter LaTeX variables or equation..."
              className={`w-full px-3 py-2 rounded-xl border font-mono text-xs outline-none resize-y select-text ${
                isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-slate-950 border-slate-700 text-slate-100'
              }`}
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] opacity-60">Enter to apply • Esc to cancel</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={cancelMathEdit}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-300'}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applyMathEdit}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                >
                  Apply Formula
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/* ============================================================================
 * Write-Mode Snippets
 * ========================================================================== */

export const MATH_SNIPPETS: { l: string; t: string; title: string }[] = [
  { l: '$x$', t: '$‹x›$', title: 'Inline math' },
  { l: '$$', t: '\n$$\n‹E = mc^2›\n$$\n', title: 'Display math block' },
  { l: 'a⁄b', t: '\\frac{‹a›}{b}', title: 'Fraction' },
  { l: '√', t: '\\sqrt{‹x›}', title: 'Square root' },
  { l: 'xₙ', t: '_{‹n›}', title: 'Subscript' },
  { l: 'xⁿ', t: '^{‹n›}', title: 'Superscript' },
  { l: '∑', t: '\\sum_{i=1}^{n} ‹x_i›', title: 'Summation' },
  { l: '∫', t: '\\int_{a}^{b} ‹f(x)›\\,dx', title: 'Integral' },
  { l: 'lim', t: '\\lim_{x \\to ‹0›} f(x)', title: 'Limit' },
  { l: 'text', t: '\\text{‹ms›}', title: 'Text in math' },
  { l: 'x̄', t: '\\bar{‹x›}', title: 'Bar' },
  { l: 'x̂', t: '\\hat{‹x›}', title: 'Hat' },
  { l: 'v⃗', t: '\\vec{‹v›}', title: 'Vector' },
  { l: 'align', t: '\n$$\n\\begin{aligned}\n‹a &= b + c› \\\\\n  d &= e\n\\end{aligned}\n$$\n', title: 'Aligned equations' },
  { l: 'cases', t: '\n$$\nf(x) = \\begin{cases}\n‹x^2› & x \\ge 0 \\\\\n-x & x < 0\n\\end{cases}\n$$\n', title: 'Piecewise' },
  { l: '[ ]', t: '\n$$\n\\begin{bmatrix}\n‹a› & b \\\\\nc & d\n\\end{bmatrix}\n$$\n', title: 'Matrix' },
  { l: 'α', t: '\\alpha', title: 'alpha' },
  { l: 'β', t: '\\beta', title: 'beta' },
  { l: 'θ', t: '\\theta', title: 'theta' },
  { l: 'λ', t: '\\lambda', title: 'lambda' },
  { l: 'μ', t: '\\mu', title: 'mu' },
  { l: 'σ', t: '\\sigma', title: 'sigma' },
  { l: 'π', t: '\\pi', title: 'pi' },
  { l: 'Δ', t: '\\Delta', title: 'Delta' },
  { l: 'ω', t: '\\omega', title: 'omega' },
  { l: '≤', t: '\\leq', title: 'Less or equal' },
  { l: '≥', t: '\\geq', title: 'Greater or equal' },
  { l: '≠', t: '\\neq', title: 'Not equal' },
  { l: '≈', t: '\\approx', title: 'Approx' },
  { l: '×', t: '\\times', title: 'Times' },
  { l: '·', t: '\\cdot', title: 'Dot' },
  { l: '→', t: '\\rightarrow', title: 'Arrow' },
  { l: '∞', t: '\\infty', title: 'Infinity' },
  { l: '±', t: '\\pm', title: 'Plus-minus' }
];

export const TABLE_SNIPPET =
  '\n\\begin{center}\n\\begin{tabular}{|l|l|l|}\n\\hline\n\\textbf{Header 1} & \\textbf{Header 2} & \\textbf{Header 3} \\\\\n\\hline\n‹Cell 1› & Cell 2 & Cell 3 \\\\\n\\hline\n\\end{tabular}\n\\end{center}\n';

export function MathQuickPromptPopover({
  snippet,
  isLight,
  katexReady,
  onInsert,
  onCancel,
}: {
  snippet: { l: string; t: string; title: string };
  isLight: boolean;
  katexReady: boolean;
  onInsert: (expr: string, isDisplay: boolean) => void;
  onCancel: () => void;
}) {
  const trimmed = snippet.t.trim();
  const isDisplay = trimmed.startsWith('$$');
  const rawInner = trimmed.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '').trim();
  const aIdx = rawInner.indexOf('‹');
  const bIdx = rawInner.indexOf('›');
  const initialExpr = rawInner.replace(/[‹›]/g, '');

  const [expr, setExpr] = useState(initialExpr);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setExpr(initialExpr);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      if (aIdx !== -1 && bIdx !== -1) {
        el.setSelectionRange(aIdx, Math.max(aIdx, bIdx - 1));
      } else {
        el.select();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snippet.t, snippet.title]);

  const submit = () => {
    const clean = expr.trim();
    if (!clean) {
      onCancel();
      return;
    }
    onInsert(clean, isDisplay);
  };

  return (
    <div
      className={`pointer-events-auto w-full max-w-md p-2.5 rounded-2xl border shadow-2xl backdrop-blur-xl space-y-2 ${
        isLight ? 'bg-white/95 border-indigo-200 text-slate-800' : 'bg-slate-900/95 border-indigo-500/40 text-slate-100'
      }`}
    >
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-indigo-400">
        <span>Insert {snippet.title}</span>
        <span className="font-normal normal-case opacity-70">Enter to insert • Shift+Enter newline</span>
      </div>
      <textarea
        ref={inputRef}
        rows={expr.includes('\n') ? 4 : 2}
        value={expr}
        onChange={e => setExpr(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        placeholder="Enter formula variables..."
        className={`w-full px-2.5 py-1.5 rounded-lg border font-mono text-xs outline-none resize-y ${
          isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-slate-950 border-slate-700 text-slate-100'
        }`}
      />
      {katexReady && expr.trim() && (
        <div
          className={`px-3 py-1.5 rounded-lg border text-center overflow-x-auto ${
            isLight ? 'bg-slate-50 border-slate-200 text-slate-900' : 'bg-slate-950/70 border-slate-800 text-slate-100'
          }`}
          dangerouslySetInnerHTML={{
            __html:
              renderKatexString(expr.trim(), isDisplay) ||
              `<span class="text-[11px] font-mono opacity-60">Preview unavailable</span>`,
          }}
        />
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
            isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-300'
          }`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={submit}
          className="px-3 py-1 rounded-lg text-[11px] font-bold bg-indigo-600 hover:bg-indigo-500 text-white"
        >
          Insert Math
        </button>
      </div>
    </div>
  );
}
