"use client";

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  X, CheckCircle2, Copy, Edit3, Eye, Sparkles, Undo2, Redo2, List, ListOrdered,
  Bold, Italic, Strikethrough, Code, Code2, Heading2, Quote, Link2, Minus, Table2,
  ListChecks, Indent, Outdent, Sigma, Sun, Moon, ClipboardCopy
} from 'lucide-react';
import { RoadmapItem } from '@/store/dashboardStore';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';

interface RoadmapNotesModalProps {
  note: RoadmapItem;
  isLight?: boolean;
  onClose: () => void;
  onSave: (updatedNote: RoadmapItem) => void;
  onAutoSave?: (updatedNote: RoadmapItem) => void;
}

const THEME_STORAGE_KEY = 'roadmap_notes_theme';

/* ============================================================================
 * Utilities
 * ========================================================================== */

async function copyText(text: string): Promise<boolean> {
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

// Build a regex; if lookbehind is unsupported (old Safari) retry without lookbehinds.
function mk(src: string, flags = 'g'): RegExp {
  try {
    return new RegExp(src, flags);
  } catch {
    return new RegExp(src.replace(/\(\?<[!=][^()]*\)/g, ''), flags);
  }
}

function safeHref(url: string): string {
  const u = url.trim();
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return '#';
  return u;
}

/* ============================================================================
 * Balanced brace / bracket helpers (LaTeX)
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
 * KaTeX loader (jsDelivr first, cdnjs fallback) – real LaTeX rendering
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

function useKatex(): boolean {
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
      return () => {
        cancelled = true;
        existing.removeEventListener('load', onLoad);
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
  '\\argmax': '\\operatorname*{arg\\,max}',
  '\\argmin': '\\operatorname*{arg\\,min}',
  '\\abs': '\\left|#1\\right|',
  '\\norm': '\\left\\|#1\\right\\|'
};

// Normalise LaTeX that KaTeX doesn't know about into equivalents it does.
function normalizeMath(expr: string): string {
  let s = expr.trim();
  s = s
    .replace(/\\begin\{(align|flalign|alignat|eqnarray)\*?\}(\{\d+\})?/g, '\\begin{aligned}')
    .replace(/\\end\{(align|flalign|alignat|eqnarray)\*?\}/g, '\\end{aligned}')
    .replace(/\\begin\{(gather|multline)\*?\}/g, '\\begin{gathered}')
    .replace(/\\end\{(gather|multline)\*?\}/g, '\\end{gathered}')
    .replace(/\\begin\{(equation|displaymath|math)\*?\}/g, '')
    .replace(/\\end\{(equation|displaymath|math)\*?\}/g, '')
    .replace(/\\(nonumber|notag)\b/g, '')
    .replace(/\\label\{[^{}]*\}/g, '')
    .trim();

  // Loose alignment (&) or line breaks (\\) outside any environment -> wrap in aligned
  if (!/\\begin\{/.test(s) && (/(^|[^\\])&/.test(s) || /\\\\/.test(s))) {
    s = `\\begin{aligned}${s}\\end{aligned}`;
  }
  return s;
}

/* ============================================================================
 * Bare-LaTeX detection (math written WITHOUT $ delimiters)
 * ========================================================================== */

const BR = String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}`;
const SUBSUP = String.raw`(?:[_^](?:${BR}|\\[a-zA-Z]+|[A-Za-z0-9]))`;
const TEXT_ONLY_CMDS =
  'textbf|textit|emph|texttt|underline|href|url|textsc|textsf|textrm|textsl|mbox|textsuperscript|textsubscript|' +
  'section|subsection|subsubsection|paragraph|item|begin|end|label|caption|newline|today|textbackslash|par|' +
  'noindent|maketitle|centering|vspace|hspace|newpage|clearpage|tableofcontents|includegraphics|cite|ref|' +
  'footnote|title|author|date|usepackage|documentclass|hline|toprule|midrule|bottomrule|multirow|multicolumn|cline';
const TOKEN_A = String.raw`(?<![\w\\/.:@#~%])(?:[A-Za-z]|\d+(?:\.\d+)?)(?:${SUBSUP})+`;
const TOKEN_B = String.raw`\\(?!(?:${TEXT_ONLY_CMDS})(?![a-zA-Z]))[a-zA-Z]+(?:${BR})*(?:${SUBSUP})*`;
const START = String.raw`(?:${TOKEN_A}|${TOKEN_B})`;
const NUM = String.raw`\d+(?:\.\d+)?`;
const OP = String.raw`[=+\-*/<>≤≥≠≈→]`;
const BARE_CHAIN = String.raw`${START}(?:\s*${OP}\s*(?:${START}|${NUM})|\s*${START})*`;
const BARE_RE = mk(`(${BARE_CHAIN})`, 'g');

const MATH_FUNCS = new Set(['sin', 'cos', 'tan', 'log', 'exp', 'max', 'min', 'lim', 'det', 'ln', 'sup', 'inf', 'mod', 'gcd', 'arg']);

// Is this whole line a formula that just forgot its delimiters?
function isBareMathLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 400) return false;
  if (/^(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|```|\||\\(section|subsection|subsubsection|paragraph|item|begin|end|textbf|textit|emph|texttt|caption|label|title|author|date|href|url))/.test(t)) return false;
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
 * Components: Math, Code, Table shell
 * ========================================================================== */

function MathRenderer({
  expr,
  displayMode = false,
  katexReady,
  isLight
}: {
  expr: string;
  displayMode?: boolean;
  katexReady: boolean;
  isLight: boolean;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);

  const html = React.useMemo(() => {
    const clean = normalizeMath(expr);
    if (!clean) return null;
    const katex = typeof window !== 'undefined' ? (window as any).katex : null;
    if (!katexReady || !katex) return null;
    try {
      return katex.renderToString(clean, {
        throwOnError: false,
        errorColor: '#ef4444',
        displayMode,
        strict: 'ignore',
        output: 'html',
        macros: { ...KATEX_MACROS },
        trust: (ctx: { command?: string; protocol?: string }) =>
          (ctx.command === '\\href' || ctx.command === '\\url') && /^https?$/.test(ctx.protocol || '')
      }) as string;
    } catch {
      return null;
    }
  }, [expr, displayMode, katexReady]);

  const handleClick = async (e: React.MouseEvent) => {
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
        title="Click to select & copy LaTeX"
        className={`relative group my-2.5 px-3.5 py-2.5 rounded-xl overflow-x-auto border text-center cursor-pointer select-text transition-colors ${
          isLight
            ? 'bg-slate-50 hover:bg-indigo-50/60 border-slate-200 text-slate-900'
            : 'bg-slate-900/90 hover:bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {inner}
        <span
          className={`absolute top-1 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md transition-opacity ${
            copied
              ? 'opacity-100 bg-emerald-500/20 text-emerald-500'
              : `opacity-0 group-hover:opacity-100 ${isLight ? 'bg-slate-200 text-slate-600' : 'bg-slate-800 text-slate-400'}`
          }`}
        >
          {copied ? 'Copied LaTeX' : 'Click to copy'}
        </span>
      </div>
    );
  }

  return (
    <span
      onClick={handleClick}
      title={copied ? 'Copied!' : 'Click to select & copy LaTeX'}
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

function CodeBlock({ code, lang, isLight }: { code: string; lang: string; isLight: boolean }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    if (await copyText(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  return (
    <div
      className={`my-2.5 rounded-xl border overflow-hidden ${
        isLight ? 'bg-slate-900 border-slate-300 text-slate-100' : 'bg-[#060a12] border-slate-800 text-slate-200'
      }`}
    >
      <div className="flex items-center justify-between px-3 py-1.5 bg-white/5 border-b border-white/10 text-[10px] font-mono uppercase tracking-wider text-slate-400">
        <span>{lang || 'code'}</span>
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
  getCopy
}: {
  children: React.ReactNode;
  isLight: boolean;
  caption?: React.ReactNode;
  getCopy: () => string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`relative group my-3 overflow-x-auto rounded-xl border ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
      <button
        onClick={async () => {
          if (await copyText(getCopy())) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }
        }}
        title="Copy table as Markdown"
        className={`absolute top-1 right-1 z-10 flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-md transition-opacity ${
          copied
            ? 'opacity-100 bg-emerald-500/20 text-emerald-500'
            : `opacity-0 group-hover:opacity-100 ${isLight ? 'bg-slate-200 text-slate-600' : 'bg-slate-800 text-slate-300'}`
        }`}
      >
        <ClipboardCopy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy'}
      </button>
      {caption}
      <table className="w-full text-xs sm:text-sm border-collapse">{children}</table>
    </div>
  );
}

/* ============================================================================
 * Reader
 * ========================================================================== */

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
const LATEX_TEXT_CMD_RE = /\\(textbf|textit|emph|texttt|underline|href|url|textsc|textsf|textrm|textsl|mbox|textsuperscript|textsubscript)(?![a-zA-Z])/;

const MATH_ENV_SRC =
  '(?:align|equation|gather|multline|eqnarray|flalign|alignat|aligned|gathered|split|cases|array|[pbvBV]?matrix|displaymath|math)\\*?';
const THEOREM_ENVS = ['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'example', 'remark', 'proof', 'note', 'claim'];
const BLOCK_LATEX_RE = new RegExp(
  '\\\\(maketitle|tableofcontents|newpage|clearpage|centering|noindent|section\\*?|subsection\\*?|subsubsection\\*?|paragraph\\*?|label|vspace\\*?|hspace\\*?|includegraphics|caption|title|author|date|documentclass|usepackage)(?![a-zA-Z])' +
    '|\\\\begin\\{(itemize|enumerate|description|table\\*?|figure\\*?|tabular|' +
    MATH_ENV_SRC +
    '|' +
    THEOREM_ENVS.join('|') +
    '|abstract|center|flushleft|flushright|quote|quotation|verbatim|lstlisting|minipage)\\}',
  'g'
);

function unescapeLatexText(str: string): string {
  return str
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\\$/g, '$')
    .replace(/\\#/g, '#')
    .replace(/\\_/g, '\uE000') // literal underscore, protected from math detection
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\textbackslash(?:\{\})?/g, '\\')
    .replace(/\\today(?:\{\})?/g, new Date().toLocaleDateString())
    .replace(/---/g, '—')
    .replace(/(^|[^-])--(?!-)/g, '$1–')
    .replace(/``/g, '“')
    .replace(/''/g, '”')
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

function FormattedNoteReader({ content, isLight, katexReady }: { content: string; isLight: boolean; katexReady: boolean }) {
  const inlineCode = `px-1.5 py-0.5 rounded font-mono text-xs ${
    isLight ? 'bg-slate-100 text-pink-600 border border-slate-200/80' : 'bg-slate-800 text-pink-400 border border-slate-700/80'
  }`;
  const linkCls = 'text-blue-500 underline hover:text-blue-400 font-semibold break-words';

  const math = (expr: string, display: boolean, key: string) => (
    <MathRenderer key={key} expr={expr} displayMode={display} isLight={isLight} katexReady={katexReady} />
  );

  /* ---------------- inline pipeline ----------------
   * renderInline: protect math/code -> LaTeX text commands -> Markdown tokens -> leaf
   * leaf: restore protected spans + auto-detect bare LaTeX
   */
  const renderStashed = (item: string, key: string): React.ReactNode => {
    if (item.startsWith('`')) {
      return (
        <code key={key} className={inlineCode}>
          {fin(item.slice(1, -1))}
        </code>
      );
    }
    if (item.startsWith('$$')) return math(item.slice(2, -2), true, key);
    if (item.startsWith('\\[')) return math(item.slice(2, -2), true, key);
    if (item.startsWith('\\(')) return math(item.slice(2, -2), false, key);
    return math(item.slice(1, -1), false, key);
  };

  const renderBare = (text: string, kp: string): React.ReactNode[] =>
    text.split(BARE_RE).map((s, i) => {
      if (!s) return null;
      if (i % 2 === 1) return math(s.replace(/\s+/g, ' ').trim(), false, `${kp}-bm-${i}`);
      return fin(s);
    });

  const renderLeaf = (str: string, kp: string, st: string[]): React.ReactNode[] =>
    str.split(new RegExp(PLACEHOLDER_RE.source)).map((p, i) => {
      if (i % 2 === 1) return renderStashed(st[Number(p)] ?? '', `${kp}-st-${i}`);
      if (!p) return null;
      return <React.Fragment key={`${kp}-lf-${i}`}>{renderBare(p, `${kp}-lf-${i}`)}</React.Fragment>;
    });

  const renderMarkdownInline = (text: string, kp: string, st: string[]): React.ReactNode[] =>
    text.split(MD_TOKEN_RE).map((part, i) => {
      if (!part) return null;
      const key = `${kp}-${i}`;
      if (i % 2 === 0) return <React.Fragment key={key}>{renderLeaf(part, key, st)}</React.Fragment>;

      if (part.startsWith('***'))
        return (
          <strong key={key} className="font-bold italic">
            {renderMarkdownInline(part.slice(3, -3), key, st)}
          </strong>
        );
      if (part.startsWith('**'))
        return (
          <strong key={key} className={isLight ? 'font-bold text-slate-900' : 'font-bold text-white'}>
            {renderMarkdownInline(part.slice(2, -2), key, st)}
          </strong>
        );
      if (part.startsWith('~~'))
        return (
          <del key={key} className="opacity-60">
            {renderMarkdownInline(part.slice(2, -2), key, st)}
          </del>
        );
      if (part.startsWith('!['))
        {
          const m = part.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
          if (m)
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={key} src={safeHref(m[2])} alt={m[1]} className="inline-block max-w-full rounded-lg my-1" />
            );
        }
      if (part.startsWith('['))
        {
          const m = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
          if (m)
            return (
              <a key={key} href={safeHref(m[2])} target="_blank" rel="noopener noreferrer" className={linkCls}>
                {renderMarkdownInline(m[1], key, st)}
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
            {renderMarkdownInline(part.slice(1, -1), key, st)}
          </em>
        );
      return renderLeaf(part, key, st);
    });

  const renderStyledText = (rawText: string, kp: string, st: string[]): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let remaining = rawText;
    let n = 0;

    while (remaining.length > 0) {
      const m = LATEX_TEXT_CMD_RE.exec(remaining);
      if (!m) {
        out.push(...renderMarkdownInline(unescapeLatexText(remaining), `${kp}-md-${n++}`, st));
        break;
      }
      if (m.index > 0) {
        out.push(...renderMarkdownInline(unescapeLatexText(remaining.slice(0, m.index)), `${kp}-md-${n++}`, st));
      }

      const cmd = m[1];
      const afterCmd = m.index + m[0].length;
      const firstArg = extractBraceArg(remaining, afterCmd);
      if (!firstArg) {
        out.push(m[0]);
        remaining = remaining.slice(afterCmd);
        continue;
      }

      const key = `${kp}-${cmd}-${n++}`;
      if (cmd === 'href') {
        const second = extractBraceArg(remaining, firstArg.nextIndex);
        if (second) {
          out.push(
            <a key={key} href={safeHref(firstArg.value)} target="_blank" rel="noopener noreferrer" className={linkCls}>
              {renderStyledText(second.value, key, st)}
            </a>
          );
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
      } else {
        const inner = renderStyledText(firstArg.value, key, st);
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
        else if (cmd === 'underline')
          out.push(
            <u key={key} className="underline">
              {inner}
            </u>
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

  const renderInline = (text: string, keyPrefix = 'inl'): React.ReactNode[] => {
    const stash: string[] = [];
    const protectedText = text.replace(MATH_PROTECT_RE, m => {
      stash.push(m);
      return `\uE001${stash.length - 1}\uE002`;
    });
    return renderStyledText(protectedText, keyPrefix, stash);
  };

  /* ---------------- tables ---------------- */

  const renderLatexTable = (tabularBody: string, colSpec: string, caption: string | null, key: string) => {
    const cleanSpec = colSpec.replace(/@\{[^}]*\}/g, '').replace(/\|/g, '').replace(/[pmb]\{[^}]*\}/g, 'l').trim();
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
      .map(r => r.replace(/\\(toprule|midrule|bottomrule|hline)\b/g, '').replace(/\\cline\{[^}]*\}/g, '').trim())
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
            {renderInline(cellRaw, `${key}-r${rIdx}-c${cIdx}`)}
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

    const toMarkdown = () =>
      copyRows
        .map((r, i) => {
          const line = `| ${r.join(' | ')} |`;
          return i === 0 ? `${line}\n|${r.map(() => '---').join('|')}|` : line;
        })
        .join('\n');

    return (
      <TableShell
        key={key}
        isLight={isLight}
        getCopy={toMarkdown}
        caption={
          caption ? (
            <div
              className={`px-3 py-1.5 text-xs font-bold border-b ${
                isLight ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-slate-900/60 border-slate-800 text-slate-300'
              }`}
            >
              {renderInline(caption, `${key}-cap`)}
            </div>
          ) : undefined
        }
      >
        <thead>{tableRows[0]}</thead>
        <tbody>{tableRows.slice(1)}</tbody>
      </TableShell>
    );
  };

  /* ---------------- LaTeX lists ---------------- */

  const renderLatexList = (listBody: string, kind: 'itemize' | 'enumerate' | 'description', depth: number, keyPrefix: string): React.ReactNode => {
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
    if (cur) items.push({ label: (cur as { label: string | null; start: number }).label, text: listBody.slice((cur as { start: number }).start) });

    return (
      <div key={keyPrefix} className={`space-y-1.5 my-1.5 ${depth > 0 ? 'pl-4 mt-1.5' : 'pl-2'}`}>
        {items.map((it, idx) => (
          <div key={`${keyPrefix}-it-${idx}`} className="flex items-start gap-2">
            {kind === 'description' ? null : (
              <span className="text-blue-500 font-bold text-xs sm:text-sm mt-0.5 shrink-0">
                {it.label ? renderInline(it.label, `${keyPrefix}-lb-${idx}`) : kind === 'enumerate' ? `${idx + 1}.` : depth > 0 ? '◦' : '•'}
              </span>
            )}
            <div className="flex-1 min-w-0 space-y-1.5">
              {kind === 'description' && it.label && (
                <strong className={isLight ? 'text-slate-900' : 'text-white'}>{renderInline(it.label, `${keyPrefix}-dl-${idx}`)}</strong>
              )}
              {renderBlocks(it.text.trim(), depth + 1, `${keyPrefix}-it-${idx}`)}
            </div>
          </div>
        ))}
      </div>
    );
  };

  /* ---------------- document preprocessing ---------------- */

  const preprocessDocument = (raw: string) => {
    const latexish = /\\(documentclass|begin\{document\}|usepackage|section\*?\{|subsection\*?\{)/.test(raw);
    let text = latexish ? raw.replace(/(^|[^\\])%.*$/gm, '$1') : raw;

    let docTitle = '';
    let docAuthor = '';
    let docDate = '';
    const grab = (re: RegExp) => {
      const m = re.exec(text);
      if (!m) return '';
      const arg = extractBraceArg(text, m.index + m[0].length);
      return arg ? arg.value : '';
    };
    docTitle = grab(/\\title(?![a-zA-Z])/);
    docAuthor = grab(/\\author(?![a-zA-Z])/);
    docDate = grab(/\\date(?![a-zA-Z])/);

    const beginDocIdx = text.indexOf('\\begin{document}');
    if (beginDocIdx !== -1) text = text.slice(beginDocIdx + '\\begin{document}'.length);
    text = text.replace(/\\end\{document\}/g, '');
    return { body: text, docTitle, docAuthor, docDate };
  };

  /* ---------------- block renderer ---------------- */

  const renderBlocks = (source: string, depth = 0, keyPrefix = 'blk'): React.ReactNode[] => {
    const { body, docTitle, docAuthor, docDate } =
      depth === 0 ? preprocessDocument(source) : { body: source, docTitle: '', docAuthor: '', docDate: '' };

    const blocks: React.ReactNode[] = [];
    let blockIdx = 0;
    let sectionCounter = 0;
    let subsectionCounter = 0;

    const sepRe = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
    const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

    const pushDisplayMath = (expr: string) =>
      blocks.push(<MathRenderer key={`${keyPrefix}-dm-${blockIdx++}`} expr={expr} displayMode isLight={isLight} katexReady={katexReady} />);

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

        // Fenced code block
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
                {renderBlocks(code, 0, `${keyPrefix}-tex${blockIdx}`)}
              </div>
            );
          } else {
            blocks.push(<CodeBlock key={`${keyPrefix}-code-${blockIdx++}`} code={code} isLight={isLight} lang={lang} />);
          }
          continue;
        }

        // Display math: $$ ... $$  or  \[ ... \]
        if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
          const open = trimmed.startsWith('\\[') ? '\\[' : '$$';
          const close = open === '\\[' ? '\\]' : '$$';
          const firstRest = trimmed.slice(open.length);
          const closeAt = firstRest.indexOf(close);
          if (closeAt !== -1) {
            pushDisplayMath(firstRest.slice(0, closeAt));
            const after = firstRest.slice(closeAt + close.length).trim();
            if (after) blocks.push(<div key={`${keyPrefix}-p-${blockIdx++}`} className="break-words">{renderInline(after, `${keyPrefix}-pa${blockIdx}`)}</div>);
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

        // Markdown table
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
              getCopy={() =>
                [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`, ...bodyRows.map(r => `| ${headers.map((_, c) => r[c] ?? '').join(' | ')} |`)].join('\n')
              }
            >
              <thead>
                <tr className={isLight ? 'bg-slate-100 text-slate-900' : 'bg-slate-900 text-white'}>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx} className={`px-3 py-2 font-bold border-b ${alignments[hIdx] || 'text-left'} ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
                      {renderInline(h, `${k}-th-${hIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className={isLight ? 'border-b border-slate-100 even:bg-slate-50/60' : 'border-b border-slate-800/60 even:bg-slate-900/30'}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className={`px-3 py-2 align-top ${alignments[cIdx] || 'text-left'}`}>
                        {renderInline(row[cIdx] || '', `${k}-td-${rIdx}-${cIdx}`)}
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

        // Headings
        const hm = trimmed.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (hm) {
          const level = hm[1].length;
          const k = `${keyPrefix}-h${level}-${blockIdx++}`;
          const inner = renderInline(hm[2], k);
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

        // Blockquote (multi-line, supports nested blocks)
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
              {renderBlocks(q.join('\n'), depth + 1, `${keyPrefix}-bqi${blockIdx}`)}
            </blockquote>
          );
          continue;
        }

        // Markdown lists (nested, ordered, task lists)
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
            // continuation line
            if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
              items[items.length - 1].text += ' ' + lines[i].trim();
              i++;
              continue;
            }
            // blank line between items of a loose list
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
            <div key={k} className="space-y-1">
              {items.map((it, idx) => {
                const level = Math.min(4, Math.floor(it.indent / 2));
                const ordered = /\d/.test(it.marker);
                const task = it.text.match(/^\[( |x|X)\]\s+(.*)$/);
                return (
                  <div key={`${k}-${idx}`} style={{ paddingLeft: `${level * 16 + 8}px` }} className="flex items-start gap-2">
                    {task ? (
                      <span className={`mt-1 w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center text-[9px] font-black ${
                        task[1] !== ' ' ? 'bg-blue-600 border-blue-600 text-white' : isLight ? 'border-slate-400' : 'border-slate-500'
                      }`}>
                        {task[1] !== ' ' ? '✓' : ''}
                      </span>
                    ) : (
                      <span className="text-blue-500 font-bold text-xs sm:text-sm mt-0.5 shrink-0">
                        {ordered ? it.marker : level > 0 ? '◦' : '•'}
                      </span>
                    )}
                    <span className={`flex-1 min-w-0 break-words ${task && task[1] !== ' ' ? 'opacity-60 line-through' : ''}`}>
                      {renderInline(task ? task[2] : it.text, `${k}-${idx}`)}
                    </span>
                  </div>
                );
              })}
            </div>
          );
          continue;
        }

        // Paragraph line: bare LaTeX line -> display math, otherwise rich text
        const clean = line.replace(/\\\\\s*(\[[^\]]*\])?\s*$/, '').replace(/\\(newline|par)(?![a-zA-Z])/g, '').trimEnd();
        if (isBareMathLine(clean)) {
          pushDisplayMath(clean.trim().replace(/[.,;]+$/, ''));
        } else if (clean.trim()) {
          blocks.push(
            <div key={`${keyPrefix}-p-${blockIdx++}`} className="break-words">
              {renderInline(clean.trim(), `${keyPrefix}-p-${blockIdx}`)}
            </div>
          );
        }
        i++;
      }
    };

    // Ranges where LaTeX block commands must NOT be interpreted (code fences / display math)
    const protectedRanges: { s: number; e: number }[] = [];
    {
      const re = /```[\s\S]*?```|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(body)) !== null) protectedRanges.push({ s: m.index, e: m.index + m[0].length });
    }

    const skipArgs = (from: number) => {
      let p = skipBracketArg(body, from);
      const arg = extractBraceArg(body, p);
      return arg ? arg.nextIndex : p;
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
                  {renderInline(docTitle, `${keyPrefix}-doctitle`)}
                </h1>
                {(docAuthor || docDate) && (
                  <p className={`text-xs mt-1 font-medium ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                    {[docAuthor, docDate].filter(Boolean).map((item, idx) => (
                      <React.Fragment key={idx}>
                        {idx > 0 && ' • '}
                        {renderInline(item, `${keyPrefix}-meta-${idx}`)}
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
        if (cmd === 'newpage' || cmd === 'clearpage') {
          blocks.push(<hr key={`${keyPrefix}-pg-${blockIdx++}`} className={`my-4 ${isLight ? 'border-slate-200' : 'border-slate-800'}`} />);
          advance(afterToken);
          continue;
        }
        if (['tableofcontents', 'centering', 'noindent'].includes(cmd)) {
          advance(afterToken);
          continue;
        }
        if (['title', 'author', 'date', 'documentclass', 'usepackage', 'label'].includes(cmd) || cmd.startsWith('vspace') || cmd.startsWith('hspace')) {
          advance(skipArgs(afterToken));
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
                {renderInline(arg.value, `${keyPrefix}-cap${blockIdx}`)}
              </div>
            );
            advance(arg.nextIndex);
            continue;
          }
        }
        if (/^(sub)*section|^paragraph/.test(cmd)) {
          const isStarred = cmd.endsWith('*');
          const base = cmd.replace('*', '');
          const arg = extractBraceArg(body, skipBracketArg(body, afterToken));
          if (arg) {
            if (base === 'section') {
              sectionCounter++;
              subsectionCounter = 0;
              blocks.push(
                <h2 key={`${keyPrefix}-sec-${blockIdx++}`} className={`text-base sm:text-lg font-black pt-4 pb-1 border-b ${isLight ? 'text-slate-900 border-slate-200' : 'text-white border-slate-800'}`}>
                  {isStarred ? '' : `${sectionCounter}. `}
                  {renderInline(arg.value, `${keyPrefix}-sec-${sectionCounter}`)}
                </h2>
              );
            } else if (base === 'subsection') {
              subsectionCounter++;
              blocks.push(
                <h3 key={`${keyPrefix}-subsec-${blockIdx++}`} className={`text-sm sm:text-base font-extrabold pt-2.5 ${isLight ? 'text-blue-700' : 'text-blue-400'}`}>
                  {isStarred ? '' : `${sectionCounter}.${subsectionCounter} `}
                  {renderInline(arg.value, `${keyPrefix}-subsec-${subsectionCounter}`)}
                </h3>
              );
            } else if (base === 'subsubsection') {
              blocks.push(
                <h4 key={`${keyPrefix}-subsub-${blockIdx++}`} className={`text-xs sm:text-sm font-bold pt-2 ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                  {renderInline(arg.value, `${keyPrefix}-subsub`)}
                </h4>
              );
            } else {
              blocks.push(
                <h5 key={`${keyPrefix}-para-${blockIdx++}`} className="text-xs sm:text-sm font-bold pt-1.5">
                  {renderInline(arg.value, `${keyPrefix}-para`)}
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
          const tabStart = tableContent.indexOf('\\begin{tabular}');
          if (baseEnv === 'table' && tabStart !== -1) {
            const afterTabTag = tabStart + '\\begin{tabular}'.length;
            const colSpecArg = extractBraceArg(tableContent, skipBracketArg(tableContent, afterTabTag));
            const tabBounds = findMatchingEnvEnd(tableContent, afterTabTag, 'tabular');
            if (colSpecArg && tabBounds) {
              blocks.push(renderLatexTable(tableContent.slice(colSpecArg.nextIndex, tabBounds.bodyEnd), colSpecArg.value, caption, k));
            }
          } else {
            blocks.push(
              <div key={k} className="my-2 space-y-1.5">
                {renderBlocks(tableContent, depth + 1, k)}
              </div>
            );
          }
        } else if (baseEnv === 'tabular') {
          const colSpecArg = extractBraceArg(innerRaw, skipBracketArg(innerRaw, 0));
          if (colSpecArg) blocks.push(renderLatexTable(innerRaw.slice(colSpecArg.nextIndex), colSpecArg.value, null, k));
        } else if (baseEnv === 'verbatim' || baseEnv === 'lstlisting') {
          blocks.push(<CodeBlock key={k} code={innerRaw.replace(/^\s*\[[^\]]*\]/, '').replace(/^\n/, '')} isLight={isLight} lang={baseEnv} />);
        } else if (THEOREM_ENVS.includes(baseEnv)) {
          const titleArg = readBracketArg(innerRaw, 0);
          const rest = titleArg ? innerRaw.slice(titleArg.nextIndex) : innerRaw;
          blocks.push(
            <div
              key={k}
              className={`my-2.5 px-3.5 py-2.5 rounded-xl border-l-4 space-y-1.5 ${
                baseEnv === 'proof'
                  ? isLight ? 'border-slate-400 bg-slate-50' : 'border-slate-500 bg-slate-900/50'
                  : isLight ? 'border-indigo-500 bg-indigo-50/60' : 'border-indigo-500 bg-indigo-500/10'
              }`}
            >
              <div className={`text-xs font-black uppercase tracking-wide ${isLight ? 'text-indigo-700' : 'text-indigo-300'}`}>
                {baseEnv}
                {titleArg ? ` (${titleArg.value})` : ''}
              </div>
              {renderBlocks(rest.trim(), depth + 1, k)}
            </div>
          );
        } else if (baseEnv === 'abstract' || baseEnv === 'quote' || baseEnv === 'quotation') {
          blocks.push(
            <div key={k} className={`my-2.5 px-4 py-2 rounded-xl italic space-y-1.5 ${isLight ? 'bg-slate-50 text-slate-700' : 'bg-slate-900/60 text-slate-300'}`}>
              {baseEnv === 'abstract' && <div className="not-italic text-xs font-black uppercase tracking-wide">Abstract</div>}
              {renderBlocks(innerRaw.trim(), depth + 1, k)}
            </div>
          );
        } else if (['center', 'flushleft', 'flushright', 'minipage'].includes(baseEnv)) {
          const al = baseEnv === 'center' ? 'text-center' : baseEnv === 'flushright' ? 'text-right' : 'text-left';
          blocks.push(
            <div key={k} className={`space-y-1.5 ${al}`}>
              {renderBlocks(innerRaw.trim(), depth + 1, k)}
            </div>
          );
        } else {
          // math environments (align, equation, gather, cases, matrices, ...)
          pushDisplayMath(`\\begin{${env}}${innerRaw}\\end{${env}}`);
        }
        advance(envBounds.afterEnd);
        continue;
      }

      advance(afterToken);
    }

    return blocks;
  };

  return <div className="space-y-2 text-sm sm:text-base leading-relaxed pb-28 select-text">{renderBlocks(content)}</div>;
}

/* ============================================================================
 * Write-mode snippets (‹ › marks the part that gets selected after insert)
 * ========================================================================== */

const MATH_SNIPPETS: { l: string; t: string; title: string }[] = [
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

const TABLE_SNIPPET = '\n| Header 1 | Header 2 | Header 3 |\n|---|---|---|\n| ‹cell› |  |  |\n|  |  |  |\n';

/* ============================================================================
 * Modal
 * ========================================================================== */

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export default function RoadmapNotesModal({ note, onClose, onSave, onAutoSave }: RoadmapNotesModalProps) {
  const initialText = note.description || '';
  const [content, setContent] = useState(initialText);
  const [view, setView] = useState<'write' | 'read'>(initialText.trim() ? 'read' : 'write');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [mathPanel, setMathPanel] = useState(false);
  const [noteTheme, setNoteTheme] = useState<'dark' | 'light'>('dark');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saved'>('idle');
  const katexReady = useKatex();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef(initialText);
  const lastSavedTextRef = useRef(initialText);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteRef = useRef(note);
  const onAutoSaveRef = useRef(onAutoSave);
  noteRef.current = note;
  onAutoSaveRef.current = onAutoSave;
  const stackRef = useRef<string[]>([initialText]);
  const idxRef = useRef(0);
  const [, force] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    setNoteTheme(saved === 'light' ? 'light' : 'dark');
  }, []);

  const toggleNoteTheme = () => {
    const next = noteTheme === 'dark' ? 'light' : 'dark';
    setNoteTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };
  const isLight = noteTheme === 'light';

  /* ---------- history ---------- */
  const commit = (val: string) => {
    const s = stackRef.current;
    if (s[idxRef.current] === val) return;
    stackRef.current = [...s.slice(0, idxRef.current + 1), val].slice(-300);
    idxRef.current = stackRef.current.length - 1;
    force(n => n + 1);
  };
  const flushTyping = () => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
      commit(contentRef.current);
    }
  };
  useEffect(() => () => {
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
  }, []);

  const flushAutoSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (contentRef.current !== lastSavedTextRef.current) {
      lastSavedTextRef.current = contentRef.current;
      if (onAutoSaveRef.current) {
        onAutoSaveRef.current({ ...noteRef.current, description: contentRef.current });
      }
      setSaveStatus('saved');
    }
  };

  const scheduleAutoSave = (val: string) => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    if (val === lastSavedTextRef.current) {
      setSaveStatus('idle');
      return;
    }
    setSaveStatus('pending');
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (contentRef.current !== lastSavedTextRef.current) {
        lastSavedTextRef.current = contentRef.current;
        if (onAutoSaveRef.current) {
          onAutoSaveRef.current({ ...noteRef.current, description: contentRef.current });
        }
        setSaveStatus('saved');
      }
    }, 5000);
  };

  const handleTextChange = (val: string) => {
    contentRef.current = val;
    setContent(val);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      typingTimerRef.current = null;
      commit(val);
    }, 450);
    scheduleAutoSave(val);
  };

  const jumpTo = (idx: number) => {
    idxRef.current = idx;
    const val = stackRef.current[idx];
    contentRef.current = val;
    setContent(val);
    scheduleAutoSave(val);
    force(n => n + 1);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(val.length, val.length);
      }
    });
  };
  const handleUndo = () => {
    flushTyping();
    if (idxRef.current > 0) jumpTo(idxRef.current - 1);
  };
  const handleRedo = () => {
    flushTyping();
    if (idxRef.current < stackRef.current.length - 1) jumpTo(idxRef.current + 1);
  };
  const canUndo = idxRef.current > 0 || typingTimerRef.current !== null;
  const canRedo = idxRef.current < stackRef.current.length - 1;

  /* ---------- editing helpers ---------- */
  const edit = (fn: (v: string, s: number, e: number) => { text: string; start: number; end: number }) => {
    const el = textareaRef.current;
    if (!el) return;
    flushTyping();
    const r = fn(contentRef.current, el.selectionStart, el.selectionEnd);
    contentRef.current = r.text;
    setContent(r.text);
    commit(r.text);
    scheduleAutoSave(r.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.start, r.end);
    });
  };

  const lineBounds = (v: string, s: number, e: number) => {
    const ls = v.lastIndexOf('\n', s - 1) + 1;
    const re = v.indexOf('\n', e);
    return { ls, le: re === -1 ? v.length : re };
  };

  const wrapSelection = (before: string, after = before, placeholder = 'text') =>
    edit((v, s, e) => {
      const sel = v.slice(s, e) || placeholder;
      const already = v.slice(s - before.length, s) === before && v.slice(e, e + after.length) === after && s !== e;
      if (already) {
        return { text: v.slice(0, s - before.length) + sel + v.slice(e + after.length), start: s - before.length, end: s - before.length + sel.length };
      }
      return { text: v.slice(0, s) + before + sel + after + v.slice(e), start: s + before.length, end: s + before.length + sel.length };
    });

  const toggleLinePrefix = (stripRe: RegExp, makePrefix: (n: number) => string) =>
    edit((v, s, e) => {
      const { ls, le } = lineBounds(v, s, e);
      const lines = v.slice(ls, le).split('\n');
      const probe = makePrefix(1);
      const probeRe = probe.startsWith('1.') ? /^\d+\.\s+/ : new RegExp('^' + probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const allHave = lines.every(l => !l.trim() || probeRe.test(l));
      let n = 1;
      const out = lines
        .map(l => {
          const stripped = l.replace(stripRe, '');
          if (allHave) return stripped;
          if (!stripped.trim() && lines.length > 1) return l;
          return makePrefix(n++) + stripped;
        })
        .join('\n');
      return { text: v.slice(0, ls) + out + v.slice(le), start: ls, end: ls + out.length };
    });

  const applyHeading = () =>
    edit((v, s, e) => {
      const { ls, le } = lineBounds(v, s, s);
      const line = v.slice(ls, le);
      const m = line.match(/^(#{1,6})\s+/);
      let out: string;
      if (!m) out = `## ${line}`;
      else if (m[1].length < 3) out = `${m[1]}# ${line.slice(m[0].length)}`;
      else out = line.slice(m[0].length);
      return { text: v.slice(0, ls) + out + v.slice(le), start: ls + out.length, end: ls + out.length };
    });

  const indentLines = (dir: 1 | -1) =>
    edit((v, s, e) => {
      const { ls, le } = lineBounds(v, s, e);
      const out = v
        .slice(ls, le)
        .split('\n')
        .map(l => (dir === 1 ? '  ' + l : l.replace(/^( {1,2}|\t)/, '')))
        .join('\n');
      return { text: v.slice(0, ls) + out + v.slice(le), start: ls, end: ls + out.length };
    });

  const insertSnippet = (snippet: string, block = false) =>
    edit((v, s, e) => {
      const selected = v.slice(s, e);
      let t = snippet;
      if (selected) t = t.replace(/‹[^›]*›/, `‹${selected}›`);
      const a = t.indexOf('‹');
      const b = t.indexOf('›');
      const plain = t.replace(/[‹›]/g, '');
      let prefix = '';
      if (block && s > 0 && v[s - 1] !== '\n' && !plain.startsWith('\n')) prefix = '\n';
      const text = v.slice(0, s) + prefix + plain + v.slice(e);
      if (a !== -1 && b !== -1) return { text, start: s + prefix.length + a, end: s + prefix.length + b - 1 };
      const caret = s + prefix.length + plain.length;
      return { text, start: caret, end: caret };
    });

  const insertLink = () =>
    edit((v, s, e) => {
      const sel = v.slice(s, e) || 'link text';
      const out = `[${sel}](https://)`;
      const urlStart = s + sel.length + 3;
      return { text: v.slice(0, s) + out + v.slice(e), start: urlStart, end: urlStart + 8 };
    });

  const insertCodeBlock = () =>
    edit((v, s, e) => {
      const sel = v.slice(s, e) || 'code';
      const pre = s > 0 && v[s - 1] !== '\n' ? '\n' : '';
      const block = `${pre}\`\`\`\n${sel}\n\`\`\`\n`;
      const st = s + pre.length + 4;
      return { text: v.slice(0, s) + block + v.slice(e), start: st, end: st + sel.length };
    });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    if (mod && k === 'z') {
      e.preventDefault();
      e.shiftKey ? handleRedo() : handleUndo();
      return;
    }
    if (mod && k === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (mod && k === 'b') {
      e.preventDefault();
      wrapSelection('**');
      return;
    }
    if (mod && k === 'i') {
      e.preventDefault();
      wrapSelection('*');
      return;
    }
    if (mod && k === 'k') {
      e.preventDefault();
      insertLink();
      return;
    }
    if (mod && k === 's') {
      e.preventDefault();
      if (onAutoSaveRef.current) flushAutoSave();
      else {
        if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
        lastSavedTextRef.current = contentRef.current;
        onSave({ ...note, description: contentRef.current });
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      if (el.selectionStart !== el.selectionEnd || e.shiftKey) indentLines(e.shiftKey ? -1 : 1);
      else edit((v, s) => ({ text: v.slice(0, s) + '  ' + v.slice(s), start: s + 2, end: s + 2 }));
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const el = e.currentTarget;
      if (el.selectionStart !== el.selectionEnd) return;
      const v = contentRef.current;
      const s = el.selectionStart;
      const { ls, le } = lineBounds(v, s, s);
      const line = v.slice(ls, le);
      const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.*)$/);
      if (m && s === le) {
        e.preventDefault();
        if (!m[4].trim()) {
          edit((val) => ({ text: val.slice(0, ls) + m[1] + val.slice(le), start: ls + m[1].length, end: ls + m[1].length }));
        } else {
          const next = /\d/.test(m[2]) ? `${parseInt(m[2], 10) + 1}.` : m[2];
          const task = m[3] ? '[ ] ' : '';
          const ins = `\n${m[1]}${next} ${task}`;
          edit((val) => ({ text: val.slice(0, s) + ins + val.slice(s), start: s + ins.length, end: s + ins.length }));
        }
      }
    }
  };

  /* ---------- textarea auto-grow (so ScrollableWithArrows is the ONLY scroller) ---------- */
  useIsoLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || view !== 'write') return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [content, view]);

  const copyPrompt = async () => {
    const ok = await copyText(
      `Provide clean, structured study notes for "${note.title}" using Markdown headings (##, ###), bullet points, tables where helpful, bold key terms, and LaTeX ($...$ for inline and $$...$$ for display formulas, e.g. $d_{nodal} = d_{proc} + d_{queue}$) for all formulas and symbols.`
    );
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    }
  };

  const copyWholeNote = async () => {
    if (await copyText(content)) {
      setCopiedNote(true);
      setTimeout(() => setCopiedNote(false), 1800);
    }
  };

  const toolBtn = `p-1.5 rounded-full transition-colors disabled:opacity-30 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'}`;
  const divider = <div className={`w-[1px] h-4 mx-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />;
  const tb = (title: string, onClick: () => void, icon: React.ReactNode, extra = '') => (
    <button type="button" onMouseDown={e => e.preventDefault()} onClick={onClick} title={title} className={`${toolBtn} ${extra}`}>
      {icon}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center p-0 sm:p-4 pointer-events-none animate-in fade-in zoom-in-95 duration-200">
      {/* Hide every native scrollbar inside the body so only ScrollableWithArrows' custom scroll shows */}
      <style>{`
        .notes-scope, .notes-scope * { scrollbar-width: none; -ms-overflow-style: none; }
        .notes-scope::-webkit-scrollbar, .notes-scope *::-webkit-scrollbar { display: none; width: 0; height: 0; }
        .notes-scope .katex-display { margin: 0.3em 0; }
        .notes-scope .katex { font-size: 1.08em; }
      `}</style>

      <div className={`pointer-events-auto w-full h-full sm:h-[90vh] max-w-7xl sm:rounded-2xl flex flex-col shadow-2xl overflow-hidden ${isLight ? 'bg-white' : 'bg-[#0f172a] sm:border sm:border-slate-700'}`}>
        {/* HEADER */}
        <div className={`px-3 sm:px-5 py-2 sm:py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-[#0f172a]'}`}>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className={`shrink-0 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded ${isLight ? 'bg-blue-50 text-blue-600' : 'bg-blue-500/15 text-blue-400'}`}>
              Notes
            </span>
            <h2 className={`font-bold text-xs sm:text-base truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>{note.title}</h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {saveStatus !== 'idle' && (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full mr-1 ${
                  saveStatus === 'pending'
                    ? isLight ? 'bg-amber-50 text-amber-600' : 'bg-amber-500/15 text-amber-300'
                    : isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {saveStatus === 'pending' ? 'Saving...' : 'Auto-saved'}
              </span>
            )}
            <button
              onClick={toggleNoteTheme}
              title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-amber-400 hover:text-amber-300'}`}
            >
              {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                flushAutoSave();
                onClose();
              }}
              className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`}
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
        </div>

        {/* SUB-HEADER */}
        <div className={`px-3 sm:px-5 py-1.5 border-b flex items-center justify-between gap-2 shrink-0 ${isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-slate-900/80 border-slate-800'}`}>
          <div className={`flex items-center p-0.5 rounded-lg border shadow-inner ${isLight ? 'bg-slate-200/70 border-slate-200' : 'bg-slate-950 border-slate-800'}`}>
            <button
              onClick={() => setView('write')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] sm:text-xs font-bold transition-all ${
                view === 'write'
                  ? isLight ? 'bg-white shadow-sm text-blue-600' : 'bg-slate-800 text-blue-400 shadow-sm'
                  : isLight ? 'text-slate-500 hover:text-slate-700' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Edit3 className="w-3 h-3" /> Write
            </button>
            <button
              onClick={() => {
                flushTyping();
                setView('read');
              }}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] sm:text-xs font-bold transition-all ${
                view === 'read'
                  ? isLight ? 'bg-white shadow-sm text-emerald-600' : 'bg-slate-800 text-emerald-400 shadow-sm'
                  : isLight ? 'text-slate-500 hover:text-slate-700' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Eye className="w-3 h-3" /> Read
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={copyWholeNote}
              title="Copy the whole note (raw Markdown / LaTeX source)"
              className={`font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 ${
                copiedNote
                  ? isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-800/60 hover:bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {copiedNote ? <CheckCircle2 className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
              <span className="hidden sm:inline">{copiedNote ? 'Copied' : 'Copy note'}</span>
            </button>
            <button
              onClick={copyPrompt}
              title="Copy AI prompt to generate formatted Markdown/LaTeX notes"
              className={`font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 ${
                copiedPrompt
                  ? isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : isLight ? 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700' : 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/30 text-indigo-300'
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              {copiedPrompt ? <><CheckCircle2 className="w-3 h-3" /> Copied</> : <><Copy className="w-3 h-3" /> AI Prompt</>}
            </button>
          </div>
        </div>

        {/* EDITOR / READER BODY */}
        <div className={`notes-scope relative flex-1 min-h-0 overflow-hidden flex flex-col ${view === 'read' && !isLight ? 'bg-[#0b1120]' : ''}`}>
          {view === 'write' ? (
            <>
              <ScrollableWithArrows>
                <textarea
                  ref={textareaRef}
                  value={content}
                  onChange={e => handleTextChange(e.target.value)}
                  onKeyDown={handleKeyDown}
                  spellCheck={false}
                  placeholder="Write notes, paste full LaTeX documents or AI Markdown/LaTeX responses..."
                  className={`block w-full min-h-[60vh] p-3.5 sm:p-5 pb-32 resize-none overflow-hidden outline-none bg-transparent text-xs sm:text-sm font-medium leading-relaxed ${
                    isLight ? 'text-slate-700 placeholder:text-slate-400' : 'text-slate-200 placeholder:text-slate-600'
                  }`}
                />
              </ScrollableWithArrows>

              {/* FLOATING TOOL PILL */}
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 pointer-events-none w-[96%] flex flex-col items-center gap-1.5">
                {mathPanel && (
                  <div
                    className={`pointer-events-auto flex flex-wrap items-center justify-center gap-1 px-2 py-2 rounded-2xl border shadow-xl backdrop-blur-xl max-w-full ${
                      isLight ? 'bg-white/95 border-slate-200 text-slate-700' : 'bg-slate-900/95 border-slate-700 text-slate-200'
                    }`}
                  >
                    {MATH_SNIPPETS.map(s => (
                      <button
                        key={s.title}
                        type="button"
                        title={s.title}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => insertSnippet(s.t, s.t.startsWith('\n'))}
                        className={`min-w-[1.9rem] px-2 py-1 rounded-lg text-[11px] font-bold font-mono transition-colors ${
                          isLight ? 'hover:bg-indigo-50 text-indigo-700' : 'hover:bg-indigo-500/20 text-indigo-300'
                        }`}
                      >
                        {s.l}
                      </button>
                    ))}
                  </div>
                )}

                <div
                  className={`pointer-events-auto flex flex-wrap items-center justify-center gap-0.5 sm:gap-1 px-2 py-1 rounded-3xl border shadow-xl backdrop-blur-xl max-w-full ${
                    isLight ? 'bg-white/95 border-slate-200 text-slate-700' : 'bg-slate-900/95 border-slate-700 text-slate-200'
                  }`}
                >
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={handleUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" className={toolBtn}>
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={handleRedo} disabled={!canRedo} title="Redo (Ctrl+Y)" className={toolBtn}>
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>

                  {divider}

                  {tb('Bold (Ctrl+B)', () => wrapSelection('**'), <Bold className="w-3.5 h-3.5" />)}
                  {tb('Italic (Ctrl+I)', () => wrapSelection('*'), <Italic className="w-3.5 h-3.5" />)}
                  {tb('Strikethrough', () => wrapSelection('~~'), <Strikethrough className="w-3.5 h-3.5" />)}
                  {tb('Inline code', () => wrapSelection('`', '`', 'code'), <Code className="w-3.5 h-3.5" />)}
                  {tb('Heading (cycles ## → ### → none)', applyHeading, <Heading2 className="w-3.5 h-3.5" />)}

                  {divider}

                  <button
                    type="button"
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '- ')}
                    title="Bullet list"
                    className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${isLight ? 'hover:bg-blue-50 text-blue-600' : 'hover:bg-blue-500/20 text-blue-400'}`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">List</span>
                  </button>
                  {tb('Numbered list', () => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, n => `${n}. `), <ListOrdered className="w-3.5 h-3.5" />)}
                  {tb('Task list', () => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '- [ ] '), <ListChecks className="w-3.5 h-3.5" />)}
                  {tb('Quote', () => toggleLinePrefix(/^\s*>\s?/, () => '> '), <Quote className="w-3.5 h-3.5" />)}
                  {tb('Indent (Tab)', () => indentLines(1), <Indent className="w-3.5 h-3.5" />)}
                  {tb('Outdent (Shift+Tab)', () => indentLines(-1), <Outdent className="w-3.5 h-3.5" />)}

                  {divider}

                  {tb('Link (Ctrl+K)', insertLink, <Link2 className="w-3.5 h-3.5" />)}
                  {tb('Table', () => insertSnippet(TABLE_SNIPPET, true), <Table2 className="w-3.5 h-3.5" />)}
                  {tb('Code block', insertCodeBlock, <Code2 className="w-3.5 h-3.5" />)}
                  {tb('Divider', () => insertSnippet('\n\n---\n\n', true), <Minus className="w-3.5 h-3.5" />)}

                  {divider}

                  <button
                    type="button"
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => setMathPanel(p => !p)}
                    title="Math & LaTeX snippets"
                    className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${
                      mathPanel
                        ? isLight ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-500/25 text-indigo-300'
                        : isLight ? 'hover:bg-indigo-50 text-indigo-600' : 'hover:bg-indigo-500/20 text-indigo-400'
                    }`}
                  >
                    <Sigma className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Math</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <ScrollableWithArrows>
              <div className={`w-full p-4 sm:p-6 ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                {content.trim() ? (
                  <FormattedNoteReader content={content} isLight={isLight} katexReady={katexReady} />
                ) : (
                  <div className="flex min-h-[40vh] items-center justify-center opacity-40 italic text-xs sm:text-sm">
                    No notes to read yet. Switch to Write to add notes.
                  </div>
                )}
              </div>
            </ScrollableWithArrows>
          )}
        </div>

        {/* FOOTER */}
        <div className={`px-3 sm:px-5 py-2.5 border-t flex justify-end gap-2 shrink-0 ${isLight ? 'border-slate-200 bg-slate-50/70' : 'border-slate-800 bg-slate-900/70'}`}>
          <button
            onClick={() => {
              if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
              onClose();
            }}
            className={`px-4 py-1.5 sm:py-2 rounded-xl text-xs font-bold transition-colors ${isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            Cancel
          </button>
          <button
            onClick={() => {
              if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
              lastSavedTextRef.current = contentRef.current;
              onSave({ ...note, description: contentRef.current });
            }}
            className="px-5 py-1.5 sm:py-2 bg-blue-600 text-white text-xs font-black rounded-xl hover:bg-blue-500 transition-colors shadow-lg shadow-blue-500/20 active:scale-95 flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Save Notes
          </button>
        </div>
      </div>
    </div>
  );
}