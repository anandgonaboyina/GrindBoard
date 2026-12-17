'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Copy,
  CheckCircle2,
  Download,
  FileCode2,
  ChevronDown,
  ClipboardCopy,
} from 'lucide-react';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import { copyText } from './LatexMarkdownEngine';
import { TrueLatexDocumentViewer } from './TrueLatexDocumentViewer';

export function downloadRawNoteFile(title: string, content: string): void {
  const ext = 'tex';
  const safeName =
    (title || 'notes')
      .replace(/[^a-z0-9-_]+/gi, '-')
      .replace(/^-|-$/g, '') || 'notes';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function NoteExportModal({
  isOpen,
  onClose,
  title,
  content,
  isLight = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  content: string;
  isLight?: boolean;
}) {
  const [copiedRaw, setCopiedRaw] = useState(false);

  if (!isOpen) return null;

  const handleCopyRaw = async () => {
    if (await copyText(content)) {
      setCopiedRaw(true);
      setTimeout(() => setCopiedRaw(false), 1800);
    }
  };

  const modalContent = (
    <div
      data-portal-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[99995] pointer-events-auto flex items-center justify-center p-2 sm:p-4 bg-transparent animate-in fade-in duration-150"
    >
      <div
        data-overlay-interactive="true"
        className={`relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border overflow-hidden ${
          isLight ? 'bg-white border-slate-200 ring-1 ring-black/10 text-slate-800' : 'bg-[#0f172a] border-slate-700 ring-1 ring-white/10 text-slate-100'
        }`}
      >
        {/* Header */}
        <div
          className={`px-4 sm:px-5 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/90 border-slate-800'
          }`}
        >
          <div className="min-w-0">
            <span className={`text-[10px] font-black uppercase tracking-wider ${isLight ? 'text-blue-600' : 'text-blue-400'}`}>
              Export Note
            </span>
            <h3 className="text-sm sm:text-base font-bold truncate">{title || 'Untitled Note'}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors ${
              isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Raw Export Strip */}
        <div
          className={`px-4 sm:px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            isLight ? 'bg-white border-slate-200' : 'bg-[#0b1120] border-slate-800'
          }`}
        >
          <div className="text-xs font-semibold opacity-80">
            Raw Source (.tex LaTeX)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyRaw}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                copiedRaw
                  ? isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : isLight
                  ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              {copiedRaw ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedRaw ? 'Copied!' : 'Copy Raw LaTeX'}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadRawNoteFile(title, content)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Download .tex</span>
            </button>
          </div>
        </div>

        {/* PDF Compilation & Download Body (ONLY runs when user opens PDF export!) */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <ScrollableWithArrows enableRightClickDrag className="p-4 sm:p-5">
            <TrueLatexDocumentViewer
              content={content}
              title={title}
              isLight={isLight}
            />
          </ScrollableWithArrows>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}

export function CopyExportDropdown({
  title,
  content,
  getContent,
  isLight = false,
  compact = false,
  label = 'Copy / Export',
  buttonClassName = '',
  onEmpty,
  onOpenPdfExport,
}: {
  title: string;
  content?: string;
  getContent?: () => string;
  isLight?: boolean;
  compact?: boolean;
  label?: string;
  buttonClassName?: string;
  onEmpty?: () => void;
  onOpenPdfExport: (resolvedContent: string, resolvedTitle: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      if (!btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      const menuW = 192;
      const left = Math.min(Math.max(8, rect.right - menuW), window.innerWidth - menuW - 8);
      const top = Math.min(rect.bottom + 6, window.innerHeight - 130);
      setMenuPos({ top, left });
    };
    updatePos();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', updatePos);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  const resolveText = () => (getContent ? getContent() : content || '').trim();

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const txt = resolveText();
    if (!txt) {
      setOpen(false);
      onEmpty?.();
      return;
    }
    if (await copyText(txt)) {
      setCopied(true);
      setOpen(false);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadRaw = (e: React.MouseEvent) => {
    e.stopPropagation();
    const txt = resolveText();
    if (!txt) {
      setOpen(false);
      onEmpty?.();
      return;
    }
    downloadRawNoteFile(title, txt);
    setOpen(false);
  };

  const handlePdf = (e: React.MouseEvent) => {
    e.stopPropagation();
    const txt = resolveText();
    if (!txt) {
      setOpen(false);
      onEmpty?.();
      return;
    }
    setOpen(false);
    onOpenPdfExport(txt, title);
  };

  const extLabel = '.tex';

  return (
    <div ref={wrapRef} className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        title={compact ? `Copy or Export "${title}" (Raw ${extLabel} / PDF)` : 'Copy raw text, download raw file, or export PDF'}
        className={
          buttonClassName ||
          (compact
            ? `p-1.5 rounded-lg transition-colors inline-flex items-center gap-0.5 ${
                copied
                  ? isLight
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-emerald-500/20 text-emerald-400'
                  : isLight
                  ? 'hover:bg-slate-100 text-slate-500 hover:text-slate-800'
                  : 'hover:bg-white/10 text-slate-400 hover:text-white'
              }`
            : `font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 ${
                copied
                  ? isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : isLight
                  ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                  : 'bg-slate-800/60 hover:bg-slate-800 border-slate-700 text-slate-300'
              }`)
        }
      >
        {copied ? (
          <CheckCircle2 className={compact ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
        ) : compact ? (
          <Copy className="w-3.5 h-3.5" />
        ) : (
          <ClipboardCopy className="w-3 h-3" />
        )}
        {!compact && <span className="hidden sm:inline">{copied ? 'Copied' : label}</span>}
        {!compact && <ChevronDown className="w-3 h-3 opacity-70" />}
      </button>

      {open && menuPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          style={{ top: `${menuPos.top}px`, left: `${menuPos.left}px` }}
          onClick={(e) => e.stopPropagation()}
          className={`fixed z-[9999] w-48 rounded-xl border shadow-2xl py-1 text-[11px] font-bold animate-in fade-in zoom-in-95 duration-100 ${
            isLight ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-900 border-slate-700 text-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={handleCopy}
            className={`w-full px-3 py-1.5 text-left flex items-center gap-2 transition-colors ${
              isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
            }`}
          >
            <Copy className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span>Copy Raw Text</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadRaw}
            className={`w-full px-3 py-1.5 text-left flex items-center gap-2 transition-colors ${
              isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>Download Raw ({extLabel})</span>
          </button>
          <button
            type="button"
            onClick={handlePdf}
            className={`w-full px-3 py-1.5 text-left flex items-center gap-2 transition-colors ${
              isLight ? 'hover:bg-emerald-50 text-emerald-700' : 'hover:bg-emerald-500/15 text-emerald-300'
            }`}
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Export as PDF</span>
          </button>
        </div>,
        document.body
      )}
    </div>
  );
}
