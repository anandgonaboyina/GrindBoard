'use client';

import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useNoteStore } from '@/store/noteStore';
import {
  Menu, Sun, Moon, Plus, X, StickyNote, Trash2,
  Undo2, Redo2, Bold, Italic, Strikethrough, Code, Code2,
  Heading2, Quote, Link2, Minus, Table2, List, ListOrdered,
  ListChecks, Indent, Outdent, Sigma, Download, ChevronLeft,
  ChevronRight, Calendar, Upload, GripVertical, CheckCircle2,
  Copy, Edit3, Eye, Sparkles, ClipboardCopy, PanelLeftClose, PanelLeftOpen,
  Hand, PenLine, Maximize2, Minimize2, Cloud, CloudOff
} from 'lucide-react';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import ConfirmationModal from './ConfirmationModal';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import {
  copyText,
  normalizeEntryText,
  useKatex,
  FormattedNoteReader,
  VisualNoteEditor,
  EditorImperativeHandle,
  MATH_SNIPPETS,
  TABLE_SNIPPET,
  MathQuickPromptPopover,
} from '@/components/notes/LatexMarkdownEngine';
import { LatexEngineToolbarButton, LatexEngineDrawer } from '@/components/notes/LatexEngineControl';
import { CopyExportDropdown, NoteExportModal } from '@/components/notes/NoteExportModal';
import { useLatexDownloadState, formatBytes, formatSpeed, formatEta } from '@/lib/latexWasmEngine';
import { buildLatexAiRulesPrompt } from '@/lib/latexAiPrompts';
import {
  NOTES_RECT_STORAGE_KEY,
  useFloatingNotesWindow,
} from '@/lib/notesWindow';
import {
  FloatingNotesDockBubble,
  NotesSnapEdgePreview,
} from '@/components/notes/FloatingNotesDockBubble';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/* ============================================================================
 * Day-Separated Editor Block (With Undo/Redo Stack & Toolbar Imperative API)
 * ========================================================================== */

type DayEditorHandle = EditorImperativeHandle;

interface DayEditorBlockProps {
  isLight: boolean;
  date: string;
  isToday: boolean;
  isActive: boolean;
  initialContent: string;
  scrollMode?: boolean;
  copiedDateKey?: string | null;
  onCopyDate?: (date: string, text: string) => void;
  onExportDatePdf?: (date: string, text: string) => void;
  onChange: (val: string) => void;
  onSaveStatusChange?: (status: 'pending' | 'saved') => void;
  onFocusDate: (date: string) => void;
  onHistoryStateChange: () => void;
  registerHandle: (date: string, handle: DayEditorHandle | null) => void;
}

function DayEditorBlock({
  isLight,
  date,
  isToday,
  isActive,
  initialContent,
  scrollMode = false,
  copiedDateKey,
  onCopyDate,
  onExportDatePdf,
  onChange,
  onSaveStatusChange,
  onFocusDate,
  onHistoryStateChange,
  registerHandle
}: DayEditorBlockProps) {
  const normalizedInitial = React.useMemo(() => normalizeEntryText(initialContent), [initialContent]);
  const [content, setContent] = useState(normalizedInitial);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef(normalizedInitial);
  const onChangeRef = useRef(onChange);
  const onSaveStatusRef = useRef(onSaveStatusChange);
  const lastSavedRef = useRef(normalizedInitial);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stackRef = useRef<string[]>([normalizedInitial]);
  const idxRef = useRef(0);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onSaveStatusRef.current = onSaveStatusChange;
  }, [onSaveStatusChange]);

  // Sync incoming cloud updates when textarea is not actively focused
  useEffect(() => {
    if (normalizedInitial !== contentRef.current && document.activeElement !== textareaRef.current) {
      contentRef.current = normalizedInitial;
      lastSavedRef.current = normalizedInitial;
      setContent(normalizedInitial);
      stackRef.current = [normalizedInitial];
      idxRef.current = 0;
      onHistoryStateChange();
    }
  }, [normalizedInitial, onHistoryStateChange]);

  const scheduleCloudSave = (val: string) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    onSaveStatusRef.current?.('pending');
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      lastSavedRef.current = val;
      onChangeRef.current(val);
      onSaveStatusRef.current?.('saved');
    }, 1500);
  };

  const flushSave = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (contentRef.current !== lastSavedRef.current) {
      lastSavedRef.current = contentRef.current;
      onChangeRef.current(contentRef.current);
      onSaveStatusRef.current?.('saved');
    }
  };

  // Save cleanly on unmount
  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      onChangeRef.current(contentRef.current);
    };
  }, []);

  const commitHistory = (val: string) => {
    const s = stackRef.current;
    if (s[idxRef.current] === val) return;
    stackRef.current = [...s.slice(0, idxRef.current + 1), val].slice(-300);
    idxRef.current = stackRef.current.length - 1;
    onHistoryStateChange();
  };

  const flushTyping = () => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
      commitHistory(contentRef.current);
    }
  };

  const handleTextChange = (val: string) => {
    contentRef.current = val;
    setContent(val);
    scheduleCloudSave(val);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      typingTimerRef.current = null;
      commitHistory(val);
    }, 450);
  };

  const jumpTo = (idx: number) => {
    idxRef.current = idx;
    const val = stackRef.current[idx];
    contentRef.current = val;
    setContent(val);
    scheduleCloudSave(val);
    onHistoryStateChange();
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        const scroller = el.closest('[data-scroll-container="true"]') as HTMLElement | null;
        const savedTop = scroller ? scroller.scrollTop : null;
        el.focus({ preventScroll: true });
        el.setSelectionRange(val.length, val.length);
        if (scroller && savedTop !== null) scroller.scrollTop = savedTop;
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

  const edit = (fn: (v: string, s: number, e: number) => { text: string; start: number; end: number }) => {
    const el = textareaRef.current;
    if (!el) return;
    flushTyping();
    const r = fn(contentRef.current, el.selectionStart, el.selectionEnd);
    contentRef.current = r.text;
    setContent(r.text);
    commitHistory(r.text);
    scheduleCloudSave(r.text);
    requestAnimationFrame(() => {
      const scroller = el.closest('[data-scroll-container="true"]') as HTMLElement | null;
      const savedTop = scroller ? scroller.scrollTop : null;
      el.focus({ preventScroll: true });
      el.setSelectionRange(r.start, r.end);
      if (scroller && savedTop !== null) scroller.scrollTop = savedTop;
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
      const blockText = v.slice(ls, le);
      const probe = makePrefix(1);

      if (probe.includes('quote')) {
        const trimmed = blockText.trim();
        const m = trimmed.match(/^\\begin\{quote\}\n?([\s\S]*?)\n?\\end\{quote\}$/);
        if (m) {
          const inner = m[1];
          return { text: v.slice(0, ls) + inner + v.slice(le), start: ls, end: ls + inner.length };
        }
        const out = `\\begin{quote}\n${blockText || 'Highlighted quote'}\n\\end{quote}`;
        return { text: v.slice(0, ls) + out + v.slice(le), start: ls, end: ls + out.length };
      }

      if (probe.includes('itemize') || probe.includes('enumerate') || probe.includes('\\item')) {
        const env = probe.includes('enumerate') ? 'enumerate' : 'itemize';
        const isTask = probe.includes('\\square');
        const trimmed = blockText.trim();
        const envRe = new RegExp(`^\\\\begin\\{${env}\\}\\n?([\\s\\S]*?)\\n?\\\\end\\{${env}\\}$`);
        const wrappedMatch = trimmed.match(envRe);
        if (wrappedMatch) {
          const innerLines = wrappedMatch[1]
            .split('\n')
            .map(l => l.replace(/^\s*\\item\s+(?:\[\$\\square\$\]\s+|\[\$\\boxtimes\$\]\s+)?/, ''))
            .join('\n');
          return { text: v.slice(0, ls) + innerLines + v.slice(le), start: ls, end: ls + innerLines.length };
        }
        const rawLines = blockText.split('\n');
        const itemLines = rawLines.map(l => {
          const stripped = l.replace(stripRe, '').replace(/^\s*\\item\s+(?:\[\$\\square\$\]\s+|\[\$\\boxtimes\$\]\s+)?/, '').trim();
          return `  \\item ${isTask ? '[$\\square$] ' : ''}${stripped}`;
        });
        const out = `\\begin{${env}}\n${itemLines.join('\n')}\n\\end{${env}}`;
        return { text: v.slice(0, ls) + out + v.slice(le), start: ls, end: ls + out.length };
      }

      const lines = blockText.split('\n');
      const probeRe = new RegExp('^' + probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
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
    edit((v, s) => {
      const { ls, le } = lineBounds(v, s, s);
      const line = v.slice(ls, le);
      const secMatch = line.match(/^\\(sub){0,2}section\*?\{([\s\S]*)\}$/);
      let out: string;
      if (!secMatch) out = `\\section*{${line || 'Section Title'}}`;
      else if (line.startsWith('\\section')) out = `\\subsection*{${secMatch[2]}}`;
      else if (line.startsWith('\\subsection')) out = `\\subsubsection*{${secMatch[2]}}`;
      else out = secMatch[2];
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
      const out = `\\href{https://}{${sel}}`;
      const urlStart = s + 6;
      return { text: v.slice(0, s) + out + v.slice(e), start: urlStart, end: urlStart + 8 };
    });

  const insertCodeBlock = () =>
    edit((v, s, e) => {
      const sel = v.slice(s, e) || 'code';
      const pre = s > 0 && v[s - 1] !== '\n' ? '\n' : '';
      const openTag = '\\begin{lstlisting}\n';
      const block = `${pre}${openTag}${sel}\n\\end{lstlisting}\n`;
      const st = s + pre.length + openTag.length;
      return { text: v.slice(0, s) + block + v.slice(e), start: st, end: st + sel.length };
    });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (scrollMode) return;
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
      wrapSelection('\\textbf{', '}', 'bold');
      return;
    }
    if (mod && k === 'i') {
      e.preventDefault();
      wrapSelection('\\textit{', '}', 'italic');
      return;
    }
    if (mod && k === 'k') {
      e.preventDefault();
      insertLink();
      return;
    }
    if (mod && k === 's') {
      e.preventDefault();
      flushSave();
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
      const latexItemMatch = line.match(/^(\s*)\\item\s+(\[\$\\square\$\]\s+)?(.*)$/);
      if (latexItemMatch && s === le) {
        e.preventDefault();
        if (!latexItemMatch[3].trim()) {
          edit(val => ({ text: val.slice(0, ls) + latexItemMatch[1] + val.slice(le), start: ls + latexItemMatch[1].length, end: ls + latexItemMatch[1].length }));
        } else {
          const ins = `\n${latexItemMatch[1]}\\item ${latexItemMatch[2] || ''}`;
          edit(val => ({ text: val.slice(0, s) + ins + val.slice(s), start: s + ins.length, end: s + ins.length }));
        }
      }
    }
  };

  useIsoLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const scroller = el.closest('[data-scroll-container="true"]') as HTMLElement | null;
    const savedTop = scroller ? scroller.scrollTop : null;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, isToday ? 140 : 64)}px`;
    if (scroller && savedTop !== null && scroller.scrollTop !== savedTop) {
      scroller.scrollTop = savedTop;
    }
  }, [content, isToday]);

  useEffect(() => {
    registerHandle(date, {
      focus: () => textareaRef.current?.focus(),
      flushSave,
      getContent: () => contentRef.current,
      undo: handleUndo,
      redo: handleRedo,
      canUndo: () => idxRef.current > 0 || typingTimerRef.current !== null,
      canRedo: () => idxRef.current < stackRef.current.length - 1,
      wrapSelection,
      toggleLinePrefix,
      applyHeading,
      indentLines,
      insertSnippet,
      insertLink,
      insertCodeBlock
    });
    return () => registerHandle(date, null);
  });

  return (
    <div id={`note-date-${date.replace(/\s+/g, '-')}`} className="mb-5 md:mb-7 relative group">
      <div className="flex items-center justify-center gap-1.5 mb-2 md:mb-3">
        <span
          className={`text-[10px] md:text-xs font-black uppercase tracking-wider px-3.5 py-1 rounded-full border select-none ${
            isToday
              ? isLight
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
              : isLight
              ? 'bg-slate-200/70 text-slate-600 border-slate-300/70'
              : 'bg-white/5 text-slate-400 border-white/10'
          }`}
        >
          {date}
        </span>
        {onCopyDate && onExportDatePdf ? (
          <CopyExportDropdown
            compact
            title={`${date}`}
            getContent={() => contentRef.current}
            isLight={isLight}
            onOpenPdfExport={(txt) => onExportDatePdf(date, txt)}
          />
        ) : onCopyDate ? (
          <button
            type="button"
            onClick={() => onCopyDate(date, contentRef.current)}
            title={`Copy notes for ${date}`}
            className={`p-1 rounded-full border transition-all active:scale-90 ${
              copiedDateKey === date
                ? isLight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                  : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                : isLight
                ? 'bg-white/80 hover:bg-slate-100 border-slate-200 text-slate-400 hover:text-slate-700'
                : 'bg-slate-900/70 hover:bg-slate-800 border-slate-700/80 text-slate-400 hover:text-white'
            }`}
          >
            {copiedDateKey === date ? <CheckCircle2 className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          </button>
        ) : null}
      </div>

      <textarea
        ref={textareaRef}
        value={content}
        readOnly={scrollMode}
        onFocus={() => {
          onFocusDate(date);
          onHistoryStateChange();
        }}
        onBlur={flushSave}
        onChange={e => handleTextChange(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        placeholder={isToday ? 'Write pure LaTeX notes, formulas ($...$), tables, or TikZ diagrams... (Hold right-click & drag to scroll)' : `Pure LaTeX notes for ${date}...`}
        className={`block w-full resize-none overflow-hidden outline-none select-text text-xs sm:text-sm font-medium leading-relaxed p-3 sm:p-4 rounded-xl sm:rounded-2xl border transition-all ${
          scrollMode ? 'cursor-grab active:cursor-grabbing select-none' : ''
        } ${
          isActive
            ? isLight
              ? 'bg-white border-blue-400/70 text-slate-800 shadow-sm'
              : 'bg-slate-900/90 border-blue-500/40 text-slate-100 shadow-inner'
            : isLight
            ? 'bg-white/70 border-slate-200/80 text-slate-700 hover:bg-white'
            : 'bg-slate-900/40 border-slate-800/80 text-slate-300 hover:bg-slate-900/60'
        } ${isLight ? 'placeholder:text-slate-400' : 'placeholder:text-slate-600'}`}
      />
    </div>
  );
}

/* ============================================================================
 * Main Export & Calendar
 * ========================================================================== */

export default function NotesManager({ isStandaloneWindow = false }: { isStandaloneWindow?: boolean } = {}) {
  const { notesThemeOverride, setNotesThemeOverride, isNotesOpen, toggleNotes } = useDashboardStore();
  const { notes, setNotes, activeNoteId, addNote, updateNoteTitle, updateNoteEntry, deleteNote, toggleNotePinSync, setActiveNote, reorderNotes, fetchNotes } = useNoteStore();

  // Default to dark theme unless explicitly overridden
  const effectiveTheme = notesThemeOverride || 'dark';
  const isLight = effectiveTheme === 'light';
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (isStandaloneWindow || isNotesOpen) {
      fetchNotes();
    }
  }, [isStandaloneWindow, isNotesOpen, fetchNotes]);

  if (!mounted || (!isStandaloneWindow && !isNotesOpen)) return null;

  return (
    <NotepadModal
      isStandaloneWindow={isStandaloneWindow}
      isLight={isLight}
      setNotesThemeOverride={setNotesThemeOverride}
      toggleNotes={toggleNotes}
      notes={notes}
      activeNoteId={activeNoteId}
      addNote={addNote}
      updateNoteTitle={updateNoteTitle}
      updateNoteEntry={updateNoteEntry}
      deleteNote={deleteNote}
      setActiveNote={setActiveNote}
      setNotes={setNotes}
      reorderNotes={reorderNotes}
    />
  );
}

function NoteCalendar({ existingDates, onSelectDate, isLight }: { existingDates: string[]; onSelectDate: (dateStr: string) => void; isLight: boolean }) {
  const dateMap = new Map<string, string>();
  existingDates.forEach(dStr => {
    const d = new Date(dStr);
    if (!isNaN(d.getTime())) {
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dateMap.set(iso, dStr);
    }
  });

  const [currentMonth, setCurrentMonth] = useState(() => {
    if (existingDates.length > 0) {
      const d = new Date(existingDates[existingDates.length - 1]);
      if (!isNaN(d.getTime())) return new Date(d.getFullYear(), d.getMonth(), 1);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const nextMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  const prevMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));

  const daysInMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
  const firstDay = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();

  const blanks = Array.from({ length: firstDay });
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  return (
    <div className={`p-3 w-72 ${isLight ? 'bg-white border-slate-200' : 'bg-[#0f172a] border-slate-700 text-white'} rounded-xl shadow-2xl border z-50 animate-in fade-in zoom-in-95 duration-200`}>
      <div className="flex justify-between items-center mb-3">
        <button onClick={prevMonth} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-300'}`}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="font-semibold text-sm">{currentMonth.toLocaleString('default', { month: 'long', year: 'numeric' })}</span>
        <button onClick={nextMonth} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-300'}`}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs mb-2 font-medium">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => (
          <div key={d} className={`opacity-50 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {blanks.map((_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {days.map(day => {
          const iso = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const hasNote = dateMap.has(iso);
          return (
            <button
              key={day}
              disabled={!hasNote}
              onClick={() => hasNote && onSelectDate(dateMap.get(iso)!)}
              className={`p-1.5 rounded-full transition-colors w-8 h-8 flex items-center justify-center mx-auto
                ${hasNote ? (isLight ? 'bg-blue-100 text-blue-700 hover:bg-blue-200 font-bold shadow-sm' : 'bg-blue-600 text-white hover:bg-blue-500 font-bold shadow-md') : `opacity-40 cursor-default ${isLight ? 'text-slate-400' : 'text-slate-500'}`}`}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
 * Main Notepad Modal
 * ========================================================================== */

function NotepadModal({
  isStandaloneWindow = false,
  isLight,
  setNotesThemeOverride,
  toggleNotes,
  notes,
  activeNoteId,
  addNote,
  updateNoteTitle,
  updateNoteEntry,
  deleteNote,
  setActiveNote,
  setNotes,
  reorderNotes
}: any) {
  const katexReady = useKatex();
  const latexDownload = useLatexDownloadState();
  const modalCardRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [showDateDropdown, setShowDateDropdown] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const draggedIndexRef = useRef<number | null>(null);

  // Mobile Android-style slide-over drawer state
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(true);
  // Desktop collapsible chatbot-style sidebar state
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(true);
  const {
    isMobileModal,
    isFullscreen,
    setIsFullscreen,
    snapHint,
    snapMaximizeHint,
    dockState,
    setDockState,
    restoreFromDock,
    minimizeToDock,
    windowRect,
    startWindowInteraction,
    startBubbleInteraction,
    applyQuickSize,
    saveCurrentRect,
  } = useFloatingNotesWindow(NOTES_RECT_STORAGE_KEY, isStandaloneWindow);

  const [isNarrowModal, setIsNarrowModal] = useState(false);
  useEffect(() => {
    const el = modalCardRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? el.getBoundingClientRect().width;
      const narrow = w <= 680;
      setIsNarrowModal(narrow);
      if (narrow) {
        setIsDesktopSidebarOpen(false);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [dockState, isMobileModal]);

  // Write / Read / Visual Edit / Scroll Mode states
  const [view, setView] = useState<'write' | 'read'>('read');
  const [isVisualEdit, setIsVisualEdit] = useState(false);
  const [scrollMode, setScrollMode] = useState(false);
  const [showEditScrollHint, setShowEditScrollHint] = useState(false);
  const [mathPanel, setMathPanel] = useState(false);
  const [pendingWriteMath, setPendingWriteMath] = useState<{ l: string; t: string; title: string } | null>(null);
  const [showLatexPanel, setShowLatexPanel] = useState(false);
  const [exportTarget, setExportTarget] = useState<{ title: string; content: string } | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [copiedDateKey, setCopiedDateKey] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saved'>('idle');
  const [, forceToolbarUpdate] = useState(0);

  const editHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerEditScrollHint = () => {
    if (editHintTimerRef.current) clearTimeout(editHintTimerRef.current);
    setShowEditScrollHint(true);
    editHintTimerRef.current = setTimeout(() => {
      editHintTimerRef.current = null;
      setShowEditScrollHint(false);
    }, 4000);
  };
  const hideEditScrollHint = () => {
    if (editHintTimerRef.current) {
      clearTimeout(editHintTimerRef.current);
      editHintTimerRef.current = null;
    }
    setShowEditScrollHint(false);
  };
  useEffect(() => () => {
    if (editHintTimerRef.current) clearTimeout(editHintTimerRef.current);
  }, []);

  const todayStr = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const [activeDate, setActiveDate] = useState<string>(todayStr);
  const editorHandlesRef = useRef(new Map<string, DayEditorHandle>());
  const visualHandlesRef = useRef(new Map<string, DayEditorHandle>());

  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    hideCancel?: boolean;
    isDestructive?: boolean;
    onCancel?: () => void;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  const showAlertModal = (title: string, message: React.ReactNode, onConfirm?: () => void) => {
    setConfirmModal({
      isOpen: true,
      title,
      message,
      confirmText: 'Done',
      hideCancel: true,
      onConfirm: () => {
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
        if (onConfirm) onConfirm();
      }
    });
  };

  const activeNote = notes.find((n: any) => n.id === activeNoteId) || notes[0];

  const entries: Record<string, string> = { ...(activeNote?.entries || {}) };
  if (activeNote && !activeNote.entries && activeNote.content) {
    entries[todayStr] = activeNote.content;
  }

  const existingDates = Object.keys(entries).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  if (!existingDates.includes(todayStr)) {
    existingDates.push(todayStr);
  }

  // Default to Read mode if the note has content, otherwise Write mode when switching notes
  useEffect(() => {
    if (!activeNote) return;
    if (typeof window !== 'undefined' && activeNote.id) {
      localStorage.setItem('grindboard_last_active_note_id', activeNote.id);
    }
    const hasAnyContent = Object.values(entries).some(v => typeof v === 'string' && v.trim().length > 0);
    setView(hasAnyContent ? 'read' : 'write');
    setIsVisualEdit(false);
    setActiveDate(todayStr);
    setMathPanel(false);
    setPendingWriteMath(null);
    setSaveStatus('idle');
    hideEditScrollHint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNote?.id]);

  // Flush all pending day saves
  const flushAllEditors = () => {
    editorHandlesRef.current.forEach(handle => handle.flushSave());
    visualHandlesRef.current.forEach(handle => handle.flushSave());
  };

  useEffect(() => {
    draggedIndexRef.current = draggedIndex;
  }, [draggedIndex]);

  // Touch & pointer drag reordering for notes list
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent | TouchEvent) => {
      if (draggedIndexRef.current === null) return;
      const clientX = 'touches' in e ? e.touches[0]?.clientX : (e as PointerEvent).clientX;
      const clientY = 'touches' in e ? e.touches[0]?.clientY : (e as PointerEvent).clientY;
      if (clientX === undefined || clientY === undefined) return;

      const el = document.elementFromPoint(clientX, clientY);
      if (el) {
        const noteEl = el.closest('[data-note-index]');
        if (noteEl) {
          const targetIndex = parseInt(noteEl.getAttribute('data-note-index') || '', 10);
          if (!isNaN(targetIndex) && targetIndex !== draggedIndexRef.current) {
            reorderNotes(draggedIndexRef.current, targetIndex);
            draggedIndexRef.current = targetIndex;
            setDraggedIndex(targetIndex);
          }
        }
      }
    };

    const handlePointerUp = () => {
      if (draggedIndexRef.current !== null) {
        draggedIndexRef.current = null;
        setDraggedIndex(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('touchmove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('touchend', handlePointerUp);
    window.addEventListener('touchcancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('touchend', handlePointerUp);
      window.removeEventListener('touchcancel', handlePointerUp);
    };
  }, [reorderNotes]);

  const registerHandle = (date: string, handle: DayEditorHandle | null) => {
    if (handle) editorHandlesRef.current.set(date, handle);
    else editorHandlesRef.current.delete(date);
  };

  const registerVisualHandle = (date: string, handle: DayEditorHandle | null) => {
    if (handle) visualHandlesRef.current.set(date, handle);
    else visualHandlesRef.current.delete(date);
  };

  const getActiveHandle = (): DayEditorHandle | undefined => {
    if (view === 'read' && isVisualEdit) {
      return visualHandlesRef.current.get(activeDate) || visualHandlesRef.current.get(todayStr);
    }
    return editorHandlesRef.current.get(activeDate) || editorHandlesRef.current.get(todayStr);
  };

  const handleCopyDateContent = async (date: string, fallbackText: string) => {
    const activeH = (view === 'read' && isVisualEdit)
      ? visualHandlesRef.current.get(date)
      : editorHandlesRef.current.get(date);
    const contentToCopy = (activeH ? activeH.getContent() : fallbackText).trim();
    if (!contentToCopy) return;
    if (await copyText(contentToCopy)) {
      setCopiedDateKey(date);
      setTimeout(() => setCopiedDateKey(curr => (curr === date ? null : curr)), 1600);
    }
  };

  const scrollToToday = () => {
    setActiveDate(todayStr);
    const todayId = `note-date-${todayStr.replace(/\s+/g, '-')}`;
    const el = document.getElementById(todayId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const copyPrompt = async () => {
    const title = activeNote?.title || "Today's Study Notes";
    const ok = await copyText(buildLatexAiRulesPrompt(title));
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    }
  };

  const copyLatexRules = async () => {
    const ok = await copyText(buildLatexAiRulesPrompt());
    if (ok) {
      setCopiedRules(true);
      setTimeout(() => setCopiedRules(false), 2000);
    }
  };

  const copyWholeNote = async () => {
    const nonEmpty = existingDates
      .map(d => {
        const h = editorHandlesRef.current.get(d);
        const txt = h ? h.getContent() : normalizeEntryText(entries[d] || '');
        return txt.trim() ? { d, txt: txt.trim() } : null;
      })
      .filter((x): x is { d: string; txt: string } => Boolean(x));

    const fallbackAll =
      nonEmpty.length <= 1
        ? nonEmpty[0]?.txt || ''
        : nonEmpty.map(({ d, txt }) => `\\section*{${d}}\n\n${txt}`).join('\n\n\\hrule\n\n');

    const toCopy = fallbackAll;
    if (toCopy && (await copyText(toCopy))) {
      setCopiedNote(true);
      setTimeout(() => setCopiedNote(false), 1800);
    }
  };

  const downloadSingleNote = (note: any) => {
    flushAllEditors();
    const isWebView2 = typeof window !== 'undefined' && ((window as any).chrome?.webview !== undefined || navigator.userAgent.includes('wv') || navigator.userAgent.includes('Lively'));
    const safeTitle = (note.title || 'untitled').replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const fileName = `note-${safeTitle}-${new Date().toISOString().split('T')[0]}`;

    if (isWebView2) {
      setConfirmModal({
        isOpen: true,
        title: 'Download Note',
        message: (
          <div className="flex flex-col gap-3 text-sm text-white/80">
            <p>
              This note (<code className="text-orange-300 text-xs px-1 bg-black/30 rounded">{fileName}.json</code>) will be saved to your PC's <strong>Downloads</strong> folder.
            </p>
            <p className="text-[11px] text-blue-300 bg-blue-500/10 p-2 rounded mt-1 border border-blue-500/20">
              ℹ️ A new tab will briefly open to process the download securely.
            </p>
          </div>
        ),
        confirmText: 'Download',
        cancelText: 'Cancel',
        onCancel: () => setConfirmModal(prev => ({ ...prev, isOpen: false })),
        onConfirm: async () => {
          try {
            const res = await fetch('/api/download-echo', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${localStorage.getItem('dashboard_sync_token') || ''}`,
              },
              body: JSON.stringify({
                data: JSON.stringify(note, null, 2),
                name: fileName + '.json',
                type: 'Note'
              })
            });
            const result = await res.json();
            if (result.success && result.id) {
              window.open(window.location.origin + '/download.html?apiId=' + result.id + '&type=Note', '_blank');
            } else {
              showAlertModal('Error', 'Failed to prepare download.');
            }
          } catch {
            const encoded = encodeURIComponent(JSON.stringify(note, null, 2));
            const url = new URL(window.location.origin + '/download.html');
            url.searchParams.set('data', encoded);
            url.searchParams.set('name', fileName);
            url.searchParams.set('type', 'Note');
            window.open(url.toString(), '_blank');
          }
          setConfirmModal(prev => ({ ...prev, isOpen: false }));
        }
      });
    } else {
      const jsonString = JSON.stringify(note, null, 2);
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(jsonString);
      const a = document.createElement('a');
      a.href = dataStr;
      a.download = `${fileName}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleBackup = () => {
    flushAllEditors();
    setConfirmModal({
      isOpen: true,
      title: 'Notes Backup',
      message: (
        <div className="flex flex-col gap-3 text-sm text-white/80">
          <p>
            Your notes backup file (<code className="text-orange-300 text-xs px-1 bg-black/30 rounded">notes_backup.json</code>) will be saved to your PC's <strong>Downloads</strong> folder.
          </p>
          <p>
            To use this backup later or on another device, click the <strong>Restore</strong> button and select the downloaded file.
          </p>
          {typeof window !== 'undefined' && ((window as any).chrome?.webview !== undefined || navigator.userAgent.includes('wv') || navigator.userAgent.includes('Lively')) && (
            <p className="text-[11px] text-blue-300 bg-blue-500/10 p-2 rounded mt-1 border border-blue-500/20">
              ℹ️ In desktop wallpaper mode, your default browser will briefly open to process the download safely.
            </p>
          )}
        </div>
      ),
      confirmText: 'Download',
      cancelText: 'Cancel',
      onCancel: () => setConfirmModal(prev => ({ ...prev, isOpen: false })),
      onConfirm: () => {
        const isWebView2 = typeof window !== 'undefined' && ((window as any).chrome?.webview !== undefined || navigator.userAgent.includes('wv') || navigator.userAgent.includes('Lively'));

        if (isWebView2) {
          fetch('/api/download-echo', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${localStorage.getItem('dashboard_sync_token') || ''}`,
            },
            body: JSON.stringify({
              data: JSON.stringify(notes, null, 2),
              name: 'notes_backup.json',
              type: 'Notes Backup'
            })
          })
            .then(res => res.json())
            .then(result => {
              if (result.success && result.id) {
                window.open(window.location.origin + '/download.html?apiId=' + result.id + '&type=Notes+Backup', '_blank');
              } else {
                showAlertModal('Error', 'Failed to prepare download.');
              }
            })
            .catch(() => {
              const encoded = encodeURIComponent(JSON.stringify(notes, null, 2));
              const url = new URL(window.location.origin + '/download.html');
              url.searchParams.set('data', encoded);
              url.searchParams.set('name', 'notes_backup');
              url.searchParams.set('type', 'Notes Backup');
              window.open(url.toString(), '_blank');
            });
        } else {
          const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(notes, null, 2));
          const downloadAnchorNode = document.createElement('a');
          downloadAnchorNode.setAttribute('href', dataStr);
          downloadAnchorNode.setAttribute('download', 'notes_backup.json');
          document.body.appendChild(downloadAnchorNode);
          downloadAnchorNode.click();
          downloadAnchorNode.remove();
        }
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  };

  const handleRestore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const data = JSON.parse(event.target?.result as string);

        let importedNotes = [];
        if (Array.isArray(data)) {
          importedNotes = data;
        } else if (data && data.id && data.title) {
          importedNotes = [data];
        } else {
          showAlertModal('Restore Failed', 'Invalid notes backup file.');
          return;
        }

        const existingNotes = [...notes];

        importedNotes.forEach((impNote: any) => {
          const existing = existingNotes.find(n => n.title === impNote.title);
          if (existing) {
            const mergedEntries = { ...(existing.entries || {}) };
            if (impNote.entries) {
              Object.keys(impNote.entries).forEach(date => {
                if (mergedEntries[date]) {
                  mergedEntries[date] += `\n\n---\n\n${impNote.entries[date]}`;
                } else {
                  mergedEntries[date] = impNote.entries[date];
                }
              });
            } else if (impNote.content) {
              mergedEntries[todayStr] = (mergedEntries[todayStr] ? mergedEntries[todayStr] + '\n\n---\n\n' : '') + impNote.content;
            }
            existing.entries = mergedEntries;
          } else {
            existingNotes.push({ ...impNote, id: Date.now().toString() + Math.random().toString(36).substr(2, 9) });
          }
        });

        if (setNotes) {
          setNotes(existingNotes);
        }
        showAlertModal('Notes Restored', 'Notes backup imported and merged successfully!');
      } catch (err) {
        console.error(err);
        showAlertModal('Restore Failed', 'Failed to parse notes backup.');
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const activeHandle = getActiveHandle();
  const canUndo = activeHandle?.canUndo() ?? false;
  const canRedo = activeHandle?.canRedo() ?? false;

  const toolBtn = `p-1.5 rounded-full transition-colors disabled:opacity-30 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'}`;
  const divider = <div className={`w-[1px] h-4 mx-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />;
  const tb = (title: string, onClick: () => void, icon: React.ReactNode, extra = '') => (
    <button type="button" onMouseDown={e => e.preventDefault()} onClick={onClick} title={title} className={`${toolBtn} ${extra}`}>
      {icon}
    </button>
  );

  // Reusable Sidebar Content (shared between Desktop Sidebar & Mobile Slide-Over Drawer)
  const renderSidebarContent = (isMobileDrawer = false) => (
    <>
      <div className={`p-3 md:p-4 border-b ${isLight ? 'border-slate-200 bg-slate-100/80' : 'border-slate-800 bg-[#0f172a]'} flex justify-between items-center shrink-0`}>
        <h2 className={`text-sm md:text-base font-black uppercase tracking-wider ${isLight ? 'text-slate-800' : 'text-white'} flex items-center gap-2`}>
          <StickyNote className="text-yellow-400 w-4 h-4" /> Notes
        </h2>
        {isMobileDrawer ? (
          <button
            onClick={() => setIsMobileDrawerOpen(false)}
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
            title="Close Drawer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            onClick={() => setIsDesktopSidebarOpen(false)}
            className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:bg-slate-200 hover:text-slate-800' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
            title="Collapse Sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="relative flex-1 overflow-hidden flex flex-col">
        <ScrollableWithArrows className="p-2 flex flex-col gap-1 pb-20">
          {notes.map((note: any, index: number) => {
            const isDragging = draggedIndex === index;
            return (
              <div
                key={note.id}
                data-note-index={index}
                onClick={() => {
                  flushAllEditors();
                  setActiveNote(note.id);
                  setIsMobileDrawerOpen(false);
                }}
                className={`group flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-all min-w-0 ${
                  isDragging ? 'opacity-40 scale-[0.98]' : ''
                } ${
                  activeNoteId === note.id
                    ? isLight
                      ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                      : 'bg-blue-600/20 text-white border border-blue-500/30 shadow-md'
                    : isLight
                    ? 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                    : 'text-slate-400 hover:bg-white/5 hover:text-white'
                }`}
              >
                <div className="flex items-center gap-1.5 flex-1 min-w-0 pr-1">
                  <div
                    onPointerDown={e => {
                      e.stopPropagation();
                      setDraggedIndex(index);
                    }}
                    onTouchStart={() => {
                      setDraggedIndex(index);
                    }}
                    className="cursor-grab active:cursor-grabbing p-0.5 opacity-40 group-hover:opacity-100 transition-opacity touch-none shrink-0"
                    title="Drag to reorder"
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </div>

                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-bold truncate text-xs md:text-sm">{note.title || 'Untitled Note'}</span>
                    {(note.syncStatus === 'local_only' || note.syncStatus === 'oversized') && (
                      <span className="text-[9px] font-semibold text-amber-400 truncate">
                        {note.syncStatus === 'oversized' ? 'Too large · Upgrade to Sync' : 'Local only · Upgrade to Sync'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0 transition-all">
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      useNoteStore.getState().toggleNotePinSync(note.id);
                    }}
                    className={`p-1.5 rounded-lg transition-all ${
                      note.syncStatus === 'local_only' || note.syncStatus === 'oversized'
                        ? 'text-amber-400 hover:bg-amber-500/15'
                        : isLight
                        ? 'hover:bg-sky-100 hover:text-sky-600 text-slate-400 group-hover:text-sky-500'
                        : 'hover:bg-sky-500/20 hover:text-sky-300 text-slate-500 group-hover:text-sky-400'
                    }`}
                    title={note.isPinnedSync === false ? 'Pin to Cloud Sync Slot' : 'Pinned for Cloud Sync'}
                  >
                    {note.syncStatus === 'local_only' || note.syncStatus === 'oversized' ? (
                      <CloudOff className="w-3.5 h-3.5" />
                    ) : (
                      <Cloud className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      downloadSingleNote(note);
                    }}
                    className={`p-1.5 rounded-lg transition-all ${
                      isLight
                        ? 'hover:bg-blue-100 hover:text-blue-600 text-slate-400 group-hover:text-slate-600'
                        : 'hover:bg-blue-500/20 hover:text-blue-400 text-slate-500 group-hover:text-slate-300'
                    }`}
                    title="Download Note"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      setConfirmModal({
                        isOpen: true,
                        title: 'Delete Note',
                        message: `Are you sure you want to delete "${note.title || 'Untitled Note'}?`,
                        isDestructive: true,
                        onConfirm: () => deleteNote(note.id)
                      });
                    }}
                    className={`p-1.5 rounded-lg transition-all ${notes.length === 1 ? 'hidden' : ''} ${
                      isLight
                        ? 'hover:bg-red-100 hover:text-red-600 text-slate-400 group-hover:text-slate-600'
                        : 'hover:bg-red-500/20 hover:text-red-400 text-slate-500 group-hover:text-slate-300'
                    }`}
                    title="Delete Note"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </ScrollableWithArrows>
      </div>

      {/* Floating Sidebar Bottom Dock Pill */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30">
        <div
          className={`flex items-center gap-1 px-2 py-1.5 rounded-full shadow-xl backdrop-blur-md border transition-colors ${
            isLight ? 'bg-white/95 border-slate-200' : 'bg-slate-900/95 border-slate-700'
          }`}
        >
          <button
            onClick={handleBackup}
            className={`p-1.5 rounded-full transition-all hover:scale-105 active:scale-95 ${
              isLight ? 'text-slate-600 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
            title="Backup Notes"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => {
              ensureGlobalFilePickerListeners();
              markFilePickerOpen();
              fileInputRef.current?.click();
            }}
            className={`p-1.5 rounded-full transition-all hover:scale-105 active:scale-95 ${
              isLight ? 'text-slate-600 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
            title="Restore Notes"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>

          <div className={`w-px h-4 mx-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />

          <button
            onClick={() => {
              flushAllEditors();
              addNote();
              setView('write');
              setIsMobileDrawerOpen(false);
              setTimeout(() => {
                if (titleInputRef.current) {
                  titleInputRef.current.focus();
                  titleInputRef.current.select();
                }
              }, 60);
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-500/20 transition-all hover:scale-105 active:scale-95"
            title="New Note"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="text-[11px] font-bold tracking-wide">New</span>
          </button>
        </div>
      </div>
    </>
  );

  return (
    /* Transparent pointer-events-none outer wrapper on desktop/overlay; centered normal modal overlay on mobile */
    <div
      style={isStandaloneWindow ? undefined : { zIndex: 120 }}
      className={
        isStandaloneWindow
          ? 'w-screen h-screen bg-transparent overflow-hidden'
          : isMobileModal
            ? 'fixed inset-0 bg-transparent p-2 sm:p-4 flex items-center justify-center pointer-events-auto'
            : 'fixed inset-0 pointer-events-none'
      }
    >
      <style>{`
        .notes-scope { user-select: text; -webkit-user-select: text; }
        .notes-scope textarea, .notes-scope input[type="text"], .notes-scope [contenteditable="true"] { user-select: text !important; -webkit-user-select: text !important; }
        .notes-scope, .notes-scope * { scrollbar-width: none; -ms-overflow-style: none; }
        .notes-scope::-webkit-scrollbar, .notes-scope *::-webkit-scrollbar { display: none; width: 0; height: 0; }
        .notes-scope .katex-display { margin: 0.3em 0; }
        .notes-scope .katex { font-size: 1.08em; }
      `}</style>

      <input type="file" accept=".json" ref={fileInputRef} onChange={handleRestore} className="hidden" />

      <NotesSnapEdgePreview snapHint={snapHint} />

      {dockState && !isMobileModal ? (
        <FloatingNotesDockBubble
          dockState={dockState}
          title={activeNote?.title || 'Notes'}
          kind="notes"
          isLight={isLight}
          onBubblePointerDown={startBubbleInteraction}
          onExpand={restoreFromDock}
          onClose={() => {
            if (typeof window !== 'undefined' && activeNote?.id) {
              localStorage.setItem('grindboard_last_active_note_id', activeNote.id);
            }
            saveCurrentRect();
            setDockState(null);
            setIsMobileDrawerOpen(false);
            toggleNotes();
          }}
        />
      ) : (
      <div
        ref={modalCardRef}
        data-overlay-interactive="true"
        style={
          isStandaloneWindow || isMobileModal
            ? undefined
            : isFullscreen
              ? { left: 0, top: 0, width: '100vw', height: '100vh' }
              : {
                  left: windowRect.x,
                  top: windowRect.y,
                  width: windowRect.width,
                  height: windowRect.height,
                }
        }
        className={`pointer-events-auto ${
          isStandaloneWindow
            ? 'relative w-full h-full'
            : isMobileModal
              ? 'relative w-full max-w-2xl h-[90dvh]'
              : 'fixed'
        } flex flex-col ${isFullscreen && !isMobileModal ? 'rounded-none' : 'rounded-2xl'} border ${
          snapMaximizeHint
            ? 'border-sky-400 ring-2 ring-sky-400/60'
            : isLight ? 'bg-white border-slate-300/90' : 'bg-[#0f172a] border-slate-700/90'
        } ${isLight ? 'bg-white ring-1 ring-black/10' : 'bg-[#0f172a] ring-1 ring-white/10'} overflow-hidden`}
      >
        {/* Top Hover Handle Bar (drag to move / top-maximize / side-snap + hover window controls) */}
        {!isMobileModal && (
          <div
            onPointerDown={(e) => {
              if ((e.target as HTMLElement | null)?.closest('[data-no-drag="true"], button')) return;
              startWindowInteraction('drag', e);
            }}
            onDoubleClick={(e) => {
              if ((e.target as HTMLElement | null)?.closest('[data-no-drag="true"], button')) return;
              setIsFullscreen((f) => !f);
            }}
            title={
              isFullscreen
                ? 'Drag down to restore floating window (or double-click)'
                : 'Drag to move • Top edge: maximize • Side edge: snap half'
            }
            className={`relative w-full h-7 px-2 flex items-center justify-between gap-2 shrink-0 select-none touch-none border-b cursor-grab active:cursor-grabbing group ${
              snapMaximizeHint
                ? 'bg-sky-500/25 border-sky-400/60'
                : isLight
                  ? 'bg-slate-100/90 border-slate-200 hover:bg-slate-200/70'
                  : 'bg-slate-900/95 border-slate-800 hover:bg-slate-800/80'
            }`}
          >
            <div className="w-24 flex items-center gap-1 shrink-0" />
            <div className="flex items-center justify-center gap-2 pointer-events-none">
              <div
                className={`w-14 h-1.5 rounded-full transition-all group-hover:w-20 ${
                  snapMaximizeHint
                    ? 'bg-sky-400 w-24'
                    : isLight ? 'bg-slate-400/70 group-hover:bg-blue-500' : 'bg-slate-600 group-hover:bg-sky-400'
                }`}
              />
              {snapMaximizeHint && (
                <span className="text-[10px] font-black uppercase tracking-wider text-sky-400">
                  Release to Maximize
                </span>
              )}
            </div>
            <div
              data-no-drag="true"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="pointer-events-auto flex items-center justify-end gap-0.5 shrink-0 opacity-55 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
            >
              {!isStandaloneWindow && (
                <button
                  type="button"
                  data-no-drag="true"
                  onMouseDown={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    flushAllEditors();
                    minimizeToDock('right');
                  }}
                  title="Minimize Notes to Side Tab"
                  aria-label="Minimize Notes"
                  className={`p-1 rounded-md transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                data-no-drag="true"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); setIsFullscreen((f) => !f); }}
                title={isFullscreen ? 'Restore' : 'Maximize'}
                aria-label={isFullscreen ? 'Restore Notes' : 'Maximize Notes'}
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  isFullscreen
                    ? isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/25 text-blue-300'
                    : isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                data-no-drag="true"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  flushAllEditors();
                  if (typeof window !== 'undefined' && activeNote?.id) {
                    localStorage.setItem('grindboard_last_active_note_id', activeNote.id);
                  }
                  saveCurrentRect();
                  setIsMobileDrawerOpen(false);
                  toggleNotes();
                }}
                title="Close Notes"
                aria-label="Close Notes"
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  isLight ? 'hover:bg-rose-100 text-slate-600 hover:text-rose-600' : 'hover:bg-rose-500/25 text-slate-300 hover:text-rose-300'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex flex-col md:flex-row relative overflow-hidden">
        {/* Desktop Left Sidebar (Auto-collapses when narrow via ResizeObserver) */}
        <div
          className={`${isNarrowModal ? 'hidden' : 'hidden md:flex'} relative shrink-0 h-full overflow-hidden transition-all duration-200 ${
            isDesktopSidebarOpen
              ? `w-72 border-r ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#090e17] border-slate-800'}`
              : 'w-0 border-r-0'
          } flex-col`}
        >
          <div className="w-72 h-full flex flex-col">
            {renderSidebarContent(false)}
          </div>
        </div>

        {/* Overlay Drawer (Mobile & Narrow Desktop Modal Width) */}
        {isMobileDrawerOpen && (
          <div className={`${isNarrowModal ? 'flex' : 'md:hidden flex'} absolute inset-0 z-40`}>
            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
              onClick={() => setIsMobileDrawerOpen(false)}
            />
            <div
              className={`relative z-10 w-72 max-w-[82%] h-full flex flex-col border-r shadow-2xl animate-in slide-in-from-left duration-200 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#090e17] border-slate-800'
              }`}
            >
              {renderSidebarContent(true)}
            </div>
          </div>
        )}

        {/* Right / Main Pane: Header, Sub-Header, Day-by-Day Editor / Reader */}
        <div className={`flex-1 flex flex-col relative min-h-0 w-full ${isLight ? 'bg-white' : 'bg-[#0f172a]'}`}>
          {/* TOP HEADER (Draggable) */}
          {activeNote && (
            <div
              onPointerDown={(e) => startWindowInteraction('drag', e)}
              className={`px-3 sm:px-5 py-2 sm:py-2.5 border-b flex items-center justify-between gap-2 shrink-0 select-none ${
                isFullscreen ? '' : 'cursor-grab active:cursor-grabbing'
              } ${
                isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-[#0f172a]'
              }`}
            >
              <div className="flex items-center gap-2 flex-1 min-w-0">
                {/* Mobile / Narrow Modal Top 3 Horizontal Lines Button to Switch Notes */}
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(true)}
                  title="Switch Notes"
                  className={`${isNarrowModal ? 'inline-flex' : 'md:hidden inline-flex'} p-1.5 rounded-lg transition-colors shrink-0 ${
                    isLight
                      ? 'hover:bg-slate-100 text-slate-700'
                      : 'hover:bg-slate-800 text-slate-200'
                  }`}
                >
                  <Menu className="w-5 h-5" />
                </button>

                {/* Desktop Sidebar Expand/Collapse Toggle */}
                <button
                  type="button"
                  onClick={() => setIsDesktopSidebarOpen(o => !o)}
                  title={isDesktopSidebarOpen ? 'Collapse Notes Sidebar' : 'Expand Notes Sidebar'}
                  className={`${isNarrowModal ? 'hidden' : 'hidden md:inline-flex'} p-1.5 rounded-lg transition-colors shrink-0 ${
                    isLight
                      ? 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
                      : 'hover:bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {isDesktopSidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
                </button>

                <span
                  className={`hidden sm:inline-block shrink-0 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded ${
                    isLight ? 'bg-blue-50 text-blue-600' : 'bg-blue-500/15 text-blue-400'
                  }`}
                >
                  Notes
                </span>

                <input
                  ref={titleInputRef}
                  type="text"
                  value={activeNote.title || ''}
                  onChange={e => updateNoteTitle(activeNote.id, e.target.value)}
                  placeholder="Note Title"
                  className={`bg-transparent text-sm sm:text-lg font-bold outline-none w-full min-w-0 truncate ${
                    isLight ? 'text-slate-900 placeholder:text-slate-400' : 'text-white placeholder:text-slate-600'
                  }`}
                />
              </div>

              <div className="flex items-center gap-1 shrink-0 relative">
                {saveStatus !== 'idle' && (
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full mr-0.5 shrink-0 ${
                      saveStatus === 'pending'
                        ? isLight ? 'bg-amber-50 text-amber-600' : 'bg-amber-500/15 text-amber-300'
                        : isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {saveStatus === 'pending' ? 'Saving...' : 'Auto-saved'}
                  </span>
                )}
                <button
                  onClick={scrollToToday}
                  className={`px-2 py-1 rounded-lg transition-all flex items-center gap-1 text-[10px] sm:text-xs font-bold ${
                    isLight
                      ? 'bg-blue-50 text-blue-600 hover:bg-blue-100'
                      : 'bg-blue-500/15 text-blue-300 hover:bg-blue-500/25 border border-blue-500/30'
                  }`}
                  title="Jump to Today's Entry"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Today</span>
                </button>

                <div className="relative">
                  <button
                    onClick={() => setShowDateDropdown(!showDateDropdown)}
                    className={`p-1.5 rounded-lg transition-colors ${
                      isLight ? 'text-slate-500 hover:text-slate-800 hover:bg-slate-100' : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                    title="Jump to Date"
                  >
                    <Calendar className="w-4 h-4" />
                  </button>

                  {showDateDropdown && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowDateDropdown(false)} />
                      <div data-overlay-interactive="true" className="absolute right-0 top-full mt-2 z-50 origin-top-right">
                        <NoteCalendar
                          isLight={isLight}
                          existingDates={existingDates}
                          onSelectDate={date => {
                            setActiveDate(date);
                            const el = document.getElementById(`note-date-${date.replace(/\s+/g, '-')}`);
                            if (el) {
                              el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }
                            setShowDateDropdown(false);
                          }}
                        />
                      </div>
                    </>
                  )}
                </div>

                <button
                  onClick={() => setNotesThemeOverride(isLight ? 'dark' : 'light')}
                  title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
                  className={`p-1.5 rounded-lg transition-colors ${
                    isLight
                      ? 'hover:bg-slate-100 text-slate-600'
                      : 'hover:bg-slate-800 text-amber-400 hover:text-amber-300'
                  }`}
                >
                  {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </button>

                <div className={`hidden md:flex items-center rounded-lg border p-0.5 ${isLight ? 'border-slate-200 bg-slate-50' : 'border-slate-700/70 bg-slate-900'}`}>
                  {(['S', 'M', 'L'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => applyQuickSize(sz)}
                      title={sz === 'S' ? 'Compact (540×460)' : sz === 'M' ? 'Medium (840×600)' : 'Large (1080×740)'}
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded transition-colors cursor-pointer ${
                        isLight
                          ? 'text-slate-600 hover:bg-white hover:text-slate-900'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>

                {isMobileModal && (
                  <button
                    type="button"
                    data-no-drag="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      flushAllEditors();
                      if (typeof window !== 'undefined' && activeNote?.id) {
                        localStorage.setItem('grindboard_last_active_note_id', activeNote.id);
                      }
                      saveCurrentRect();
                      setIsMobileDrawerOpen(false);
                      toggleNotes();
                    }}
                    title="Close Notes"
                    className={`p-1.5 rounded-lg transition-colors ${
                      isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <X className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* SUB-HEADER: Write / Read Switcher + Visual Edit + Scroll Mode + Copy Note + AI Prompt */}
          {activeNote && (
            <div
              className={`px-3 sm:px-5 py-1.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0 ${
                isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-slate-900/80 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <div
                  className={`flex items-center p-0.5 rounded-lg border shadow-inner ${
                    isLight ? 'bg-slate-200/70 border-slate-200' : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <button
                    onClick={() => {
                      flushAllEditors();
                      setIsVisualEdit(false);
                      setView('write');
                      triggerEditScrollHint();
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] sm:text-xs font-bold transition-all ${
                      view === 'write'
                        ? isLight
                          ? 'bg-white shadow-sm text-blue-600'
                          : 'bg-slate-800 text-blue-400 shadow-sm'
                        : isLight
                        ? 'text-slate-500 hover:text-slate-700'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Edit3 className="w-3 h-3" /> Write
                  </button>
                  <button
                    onClick={() => {
                      flushAllEditors();
                      if (!isVisualEdit) hideEditScrollHint();
                      setView('read');
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] sm:text-xs font-bold transition-all ${
                      view === 'read'
                        ? isLight
                          ? 'bg-white shadow-sm text-emerald-600'
                          : 'bg-slate-800 text-emerald-400 shadow-sm'
                        : isLight
                        ? 'text-slate-500 hover:text-slate-700'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Eye className="w-3 h-3" /> Read
                  </button>
                </div>

                {view === 'read' && (
                  <button
                    onClick={() => {
                      if (isVisualEdit) {
                        flushAllEditors();
                        setIsVisualEdit(false);
                        hideEditScrollHint();
                      } else {
                        setIsVisualEdit(true);
                        triggerEditScrollHint();
                      }
                    }}
                    title={isVisualEdit ? 'Done editing formatted output' : 'Edit text, formatting & tables directly in Read mode'}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-bold border transition-all active:scale-95 ${
                      isVisualEdit
                        ? isLight ? 'bg-blue-600 border-blue-600 text-white shadow-sm' : 'bg-blue-600 border-blue-500 text-white shadow-sm'
                        : isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    <PenLine className="w-3 h-3" />
                    <span>{isVisualEdit ? 'Editing Output' : 'Edit Output'}</span>
                  </button>
                )}

                <LatexEngineToolbarButton
                  isOpen={showLatexPanel}
                  onToggle={() => setShowLatexPanel((s) => !s)}
                  isLight={isLight}
                />

                <button
                  onClick={() => setScrollMode(s => !s)}
                  title={scrollMode ? 'Scroll Mode ON (left-drag scrolls; right-click drag also works)' : 'Enable Drag Scroll Mode (or hold right-click & drag anytime)'}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-xs font-bold border transition-all active:scale-95 ${
                    scrollMode
                      ? isLight ? 'bg-amber-500 border-amber-500 text-white shadow-sm' : 'bg-amber-500/25 border-amber-400/50 text-amber-300 shadow-sm'
                      : isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  <Hand className="w-3 h-3" />
                  <span className="hidden sm:inline">{scrollMode ? 'Scroll ON' : 'Scroll'}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                <CopyExportDropdown
                  title={activeNote.title || 'notes'}
                  getContent={() => {
                    const nonEmpty = existingDates
                      .map(d => {
                        const h = (view === 'read' && isVisualEdit)
                          ? visualHandlesRef.current.get(d)
                          : editorHandlesRef.current.get(d);
                        const txt = h ? h.getContent() : normalizeEntryText(entries[d] || '');
                        return txt.trim() ? { d, txt: txt.trim() } : null;
                      })
                      .filter((x): x is { d: string; txt: string } => Boolean(x));
                    if (nonEmpty.length === 0) return '';
                    if (nonEmpty.length === 1) return nonEmpty[0].txt;
                    return nonEmpty.map(({ d, txt }) => `\\section*{${d}}\n\n${txt}`).join('\n\n\\hrule\n\n');
                  }}
                  isLight={isLight}
                  label="Copy / Export"
                  onOpenPdfExport={(txt, t) => setExportTarget({ title: t, content: txt })}
                />

                <button
                  onClick={copyLatexRules}
                  title="Copy strict GrindBoard LaTeX rules to paste into any AI chat or custom instructions"
                  className={`font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 shrink-0 ${
                    copiedRules
                      ? isLight
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                      : isLight
                      ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                      : 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200'
                  }`}
                >
                  {copiedRules ? (
                    <>
                      <CheckCircle2 className="w-3 h-3 shrink-0" /> Copied Rules
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 shrink-0" /> LaTeX Rules
                    </>
                  )}
                </button>

                <button
                  onClick={copyPrompt}
                  title="Copy AI prompt with strict LaTeX rules for this note"
                  className={`font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 shrink-0 ${
                    copiedPrompt
                      ? isLight
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                      : isLight
                      ? 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700'
                      : 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/30 text-indigo-300'
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  {copiedPrompt ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> AI Prompt
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {showLatexPanel && (
            <LatexEngineDrawer
              isLight={isLight}
              onClose={() => setShowLatexPanel(false)}
              canCompileActiveNote={view === 'write'}
              onCompileActiveNote={() => {
                flushAllEditors();
                setIsVisualEdit(false);
                setView('read');
                setShowLatexPanel(false);
              }}
            />
          )}

          {/* Persistent background download bar (remains visible across note switches & modal reopens) */}
          {latexDownload.active && !showLatexPanel && (
            <div className={`px-3 sm:px-5 py-1.5 border-b flex items-center justify-between gap-2 text-[10px] sm:text-[11px] font-semibold shrink-0 ${
              isLight ? 'bg-blue-50/90 border-blue-200 text-blue-800' : 'bg-blue-950/35 border-blue-500/30 text-blue-200'
            }`}>
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="font-black shrink-0">LaTeX Offline Pack {latexDownload.percent}%</span>
                <div className={`w-20 sm:w-32 h-1.5 rounded-full overflow-hidden shrink-0 ${isLight ? 'bg-blue-200' : 'bg-slate-800'}`}>
                  <div className="h-full bg-blue-500 transition-all duration-200" style={{ width: `${Math.max(2, latexDownload.percent)}%` }} />
                </div>
                <span className="font-mono truncate hidden sm:inline">
                  {formatBytes(latexDownload.loadedBytes)}/{formatBytes(latexDownload.totalBytes)}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono">
                <span>{formatSpeed(latexDownload.speedBytesPerSec)}</span>
                <span>•</span>
                <span>{formatEta(latexDownload.etaSeconds)}</span>
              </div>
            </div>
          )}

          {/* DAY-BY-DAY EDITOR / READER BODY */}
          {activeNote && (
            <div className={`notes-scope flex-1 flex flex-col relative min-h-0 overflow-hidden ${view === 'read' && !isLight ? 'bg-[#0b1120]' : ''}`}>
              {/* Top-middle Exit Full Screen button right below the header */}
              {isFullscreen && (
                <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-40">
                  <button
                    type="button"
                    onClick={() => setIsFullscreen(false)}
                    className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold shadow-lg backdrop-blur-md transition-all active:scale-95 ${
                      isLight
                        ? 'bg-white/95 border-slate-300 text-slate-700 hover:bg-slate-100'
                        : 'bg-slate-900/95 border-slate-700 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Full Screen</span>
                  </button>
                </div>
              )}
              {/* 4-second non-blocking subtext hint when Edit Mode is enabled */}
              {showEditScrollHint && (view === 'write' || isVisualEdit) && (
                <div className="pointer-events-none absolute top-2 left-3 sm:left-6 z-20 max-w-[calc(100%-1.5rem)] animate-in fade-in duration-150">
                  <div
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] sm:text-[11px] font-semibold shadow-md backdrop-blur-md ${
                      isLight
                        ? 'bg-amber-50/95 border-amber-200 text-amber-800'
                        : 'bg-slate-800/95 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <Hand className="w-3 h-3 shrink-0" />
                    <span>Tip: Hold right-click &amp; drag anytime to scroll without interrupting edits (or use Scroll).</span>
                  </div>
                </div>
              )}
              <ScrollableWithArrows
                persistKey={`note-scroll-${activeNote.id}`}
                enableRightClickDrag
                dragScrollMode={scrollMode}
                className="px-3.5 sm:px-6 pt-4 sm:pt-6 pb-28 sm:pb-32"
                downArrowOffset="bottom-16 md:bottom-24"
              >
                {view === 'write' ? (
                  existingDates.map(date => (
                    <DayEditorBlock
                      key={`${activeNote.id}-${date}`}
                      isLight={isLight}
                      date={date}
                      isToday={date === todayStr}
                      isActive={activeDate === date}
                      initialContent={entries[date] || ''}
                      scrollMode={scrollMode}
                      copiedDateKey={copiedDateKey}
                      onCopyDate={handleCopyDateContent}
                      onExportDatePdf={(d, txt) => setExportTarget({ title: `${activeNote.title || 'notes'} - ${d}`, content: txt })}
                      onChange={val => updateNoteEntry(activeNote.id, date, val)}
                      onSaveStatusChange={setSaveStatus}
                      onFocusDate={setActiveDate}
                      onHistoryStateChange={() => forceToolbarUpdate(n => n + 1)}
                      registerHandle={registerHandle}
                    />
                  ))
                ) : (
                  <div className="space-y-6 select-text">
                    {existingDates.map(date => {
                      const dayText = normalizeEntryText(entries[date] || '');
                      const isToday = date === todayStr;
                      return (
                        <div
                          key={`${activeNote.id}-read-${date}`}
                          id={`note-date-${date.replace(/\s+/g, '-')}`}
                          className={`pb-5 border-b last:border-b-0 ${isLight ? 'border-slate-200/80' : 'border-slate-800/80'}`}
                        >
                          <div className="flex items-center justify-center gap-1.5 mb-3">
                            <span
                              className={`text-[10px] md:text-xs font-black uppercase tracking-wider px-3.5 py-1 rounded-full border select-none ${
                                isToday
                                  ? isLight
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                                  : isLight
                                  ? 'bg-slate-100 text-slate-600 border-slate-200'
                                  : 'bg-white/5 text-slate-400 border-white/10'
                              }`}
                            >
                              {date}
                            </span>
                            <CopyExportDropdown
                              compact
                              title={`${activeNote.title || 'notes'}-${date}`}
                              content={dayText}
                              isLight={isLight}
                              onOpenPdfExport={(txt, t) => setExportTarget({ title: t, content: txt })}
                            />
                          </div>

                          {isVisualEdit ? (
                            <VisualNoteEditor
                              key={`${activeNote.id}-vedit-${date}`}
                              initialContent={dayText}
                              isLight={isLight}
                              katexReady={katexReady}
                              scrollMode={scrollMode}
                              minHeight={isToday ? 140 : 64}
                              placeholder={isToday ? 'Click here to edit directly in formatted view...' : `Edit notes for ${date}...`}
                              onChange={val => {
                                updateNoteEntry(activeNote.id, date, val);
                                setSaveStatus('saved');
                              }}
                              onFocus={() => {
                                setActiveDate(date);
                                forceToolbarUpdate(n => n + 1);
                              }}
                              onHistoryStateChange={() => forceToolbarUpdate(n => n + 1)}
                              registerHandle={h => registerVisualHandle(date, h)}
                            />
                          ) : dayText.trim() ? (
                            <div className={isLight ? 'text-slate-800' : 'text-slate-200'}>
                              <FormattedNoteReader
                                content={dayText}
                                isLight={isLight}
                                katexReady={katexReady}
                                noteTitle={`${activeNote.title || 'Notes'} - ${date}`}
                              />
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setActiveDate(date);
                                setView('write');
                                setTimeout(() => editorHandlesRef.current.get(date)?.focus(), 50);
                              }}
                              className={`w-full py-6 rounded-xl border border-dashed text-center italic text-xs sm:text-sm transition-colors ${
                                isLight
                                  ? 'border-slate-200 text-slate-400 hover:border-blue-300 hover:text-blue-600'
                                  : 'border-slate-800 text-slate-500 hover:border-blue-500/40 hover:text-blue-400'
                              }`}
                            >
                              No notes for {isToday ? 'today' : date} yet. Tap to write...
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </ScrollableWithArrows>

              {/* FLOATING BOTTOM TOOL PILL (Write Mode & Visual Edit Mode) */}
              {(view === 'write' || (view === 'read' && isVisualEdit)) && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 pointer-events-none w-[96%] flex flex-col items-center gap-1.5">
                  {pendingWriteMath && view === 'write' && (
                    <MathQuickPromptPopover
                      snippet={pendingWriteMath}
                      isLight={isLight}
                      katexReady={katexReady}
                      onCancel={() => setPendingWriteMath(null)}
                      onInsert={(expr, isDisplay) => {
                        const wrapped = isDisplay ? `\n$$\n${expr}\n$$\n` : `$${expr}$`;
                        getActiveHandle()?.insertSnippet(wrapped, isDisplay);
                        setPendingWriteMath(null);
                      }}
                    />
                  )}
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
                          onClick={() => {
                            if (view === 'write' && s.t.includes('‹')) {
                              setPendingWriteMath(s);
                            } else {
                              getActiveHandle()?.insertSnippet(s.t, s.t.startsWith('\n'));
                            }
                          }}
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
                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => getActiveHandle()?.undo()}
                      disabled={!canUndo}
                      title="Undo (Ctrl+Z)"
                      className={toolBtn}
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => getActiveHandle()?.redo()}
                      disabled={!canRedo}
                      title="Redo (Ctrl+Y)"
                      className={toolBtn}
                    >
                      <Redo2 className="w-3.5 h-3.5" />
                    </button>

                    {divider}

                    {tb('Bold (Ctrl+B)', () => getActiveHandle()?.wrapSelection('\\textbf{', '}', 'bold'), <Bold className="w-3.5 h-3.5" />)}
                    {tb('Italic (Ctrl+I)', () => getActiveHandle()?.wrapSelection('\\textit{', '}', 'italic'), <Italic className="w-3.5 h-3.5" />)}
                    {tb('Strikethrough', () => getActiveHandle()?.wrapSelection('\\sout{', '}', 'text'), <Strikethrough className="w-3.5 h-3.5" />)}
                    {tb('Inline code', () => getActiveHandle()?.wrapSelection('\\texttt{', '}', 'code'), <Code className="w-3.5 h-3.5" />)}
                    {tb('Heading (cycles section → subsection → plain)', () => getActiveHandle()?.applyHeading(), <Heading2 className="w-3.5 h-3.5" />)}

                    {divider}

                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => getActiveHandle()?.toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\begin{itemize}')}
                      title="Bullet list (itemize)"
                      className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${
                        isLight ? 'hover:bg-blue-50 text-blue-600' : 'hover:bg-blue-500/20 text-blue-400'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">List</span>
                    </button>
                    {tb(
                      'Numbered list (enumerate)',
                      () => getActiveHandle()?.toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\begin{enumerate}'),
                      <ListOrdered className="w-3.5 h-3.5" />
                    )}
                    {tb(
                      'Checklist (itemize)',
                      () => getActiveHandle()?.toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\item [$\\square$] '),
                      <ListChecks className="w-3.5 h-3.5" />
                    )}
                    {tb('Quote', () => getActiveHandle()?.toggleLinePrefix(/^\s*>\s?/, () => '\\begin{quote}'), <Quote className="w-3.5 h-3.5" />)}
                    {tb('Indent (Tab)', () => getActiveHandle()?.indentLines(1), <Indent className="w-3.5 h-3.5" />)}
                    {tb('Outdent (Shift+Tab)', () => getActiveHandle()?.indentLines(-1), <Outdent className="w-3.5 h-3.5" />)}

                    {divider}

                    {tb('Link (Ctrl+K)', () => getActiveHandle()?.insertLink(), <Link2 className="w-3.5 h-3.5" />)}
                    {tb('Table', () => getActiveHandle()?.insertSnippet(TABLE_SNIPPET, true), <Table2 className="w-3.5 h-3.5" />)}
                    {tb('Code block', () => getActiveHandle()?.insertCodeBlock(), <Code2 className="w-3.5 h-3.5" />)}
                    {tb('Divider', () => getActiveHandle()?.insertSnippet('\n\n\\hrule\n\n', true), <Minus className="w-3.5 h-3.5" />)}

                    {divider}

                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => setMathPanel(p => !p)}
                      title="Math & LaTeX snippets"
                      className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${
                        mathPanel
                          ? isLight
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-indigo-500/25 text-indigo-300'
                          : isLight
                          ? 'hover:bg-indigo-50 text-indigo-600'
                          : 'hover:bg-indigo-500/20 text-indigo-400'
                      }`}
                    >
                      <Sigma className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Math</span>
                    </button>

                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => setScrollMode(s => !s)}
                      title={scrollMode ? 'Exit Scroll Mode' : 'Toggle Drag Scroll Mode'}
                      className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${
                        scrollMode
                          ? isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/25 text-amber-300'
                          : isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-300'
                      }`}
                    >
                      <Hand className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        </div>

        {/* All 8 Resize Handles (4 edges + 4 corners — desktop / overlay only) */}
        {!isFullscreen && !isMobileModal && (
          <>
            {/* Top edge strip (thin 6px strip kept separate from hover-handle buttons) */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-n', e)}
              title="Drag top edge to resize height"
              className="block absolute top-0 left-5 right-5 h-1.5 cursor-ns-resize z-20 touch-none hover:bg-blue-400/35 transition-colors"
            />
            {/* Bottom edge */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-s', e)}
              title="Drag bottom edge to resize height"
              className="block absolute left-5 right-5 bottom-0 h-2 cursor-ns-resize z-20 touch-none hover:bg-blue-400/35 transition-colors"
            />
            {/* Left edge */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-w', e)}
              title="Drag left edge to resize width"
              className="block absolute top-5 bottom-5 left-0 w-2 cursor-ew-resize z-20 touch-none hover:bg-blue-400/35 transition-colors"
            />
            {/* Right edge */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-e', e)}
              title="Drag right edge to resize width"
              className="block absolute top-5 bottom-5 right-0 w-2 cursor-ew-resize z-20 touch-none hover:bg-blue-400/35 transition-colors"
            />
            {/* Top-Left corner */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-nw', e)}
              title="Drag corner to resize"
              className="block absolute top-0 left-0 w-4 h-4 cursor-nwse-resize z-30 touch-none"
            />
            {/* Top-Right corner */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-ne', e)}
              title="Drag corner to resize"
              className="block absolute top-0 right-0 w-4 h-4 cursor-nesw-resize z-30 touch-none"
            />
            {/* Bottom-Left corner */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-sw', e)}
              title="Drag corner to resize"
              className="block absolute bottom-0 left-0 w-4 h-4 cursor-nesw-resize z-30 touch-none"
            />
            {/* Bottom-Right corner */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => startWindowInteraction('resize-se', e)}
              title="Drag corner to resize Notes window"
              className="flex items-end justify-end p-1 absolute right-0 bottom-0 w-6 h-6 cursor-nwse-resize z-40 touch-none group"
            >
              <span className={`w-3 h-3 border-r-2 border-b-2 rounded-br-sm transition-colors ${isLight ? 'border-slate-400/80 group-hover:border-blue-500' : 'border-slate-500/80 group-hover:border-blue-400'}`} />
            </div>
          </>
        )}
      </div>
      )}

      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        onConfirm={confirmModal.onConfirm}
        onCancel={confirmModal.onCancel}
        title={confirmModal.title}
        message={confirmModal.message}
        isDestructive={confirmModal.isDestructive}
        confirmText={confirmModal.confirmText}
        cancelText={confirmModal.cancelText}
        hideCancel={confirmModal.hideCancel}
      />

      <NoteExportModal
        isOpen={Boolean(exportTarget)}
        onClose={() => setExportTarget(null)}
        title={exportTarget?.title || ''}
        content={exportTarget?.content || ''}
        isLight={isLight}
      />
    </div>
  );
}