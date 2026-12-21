"use client";

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  X, CheckCircle2, Copy, Edit3, Eye, Sparkles, Undo2, Redo2, List, ListOrdered,
  Bold, Italic, Strikethrough, Code, Code2, Heading2, Quote, Link2, Minus, Table2,
  ListChecks, Indent, Outdent, Sigma, Sun, Moon, ClipboardCopy, Hand, PenLine,
  PanelLeftClose, PanelLeftOpen, Menu, ChevronDown, ChevronRight, FileText, Layers,
  Maximize2, Minimize2, Pin, PinOff
} from 'lucide-react';
import { RoadmapItem, useDashboardStore } from '@/store/dashboardStore';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import {
  copyText,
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
import { ROADMAP_NOTES_RECT_STORAGE_KEY, useFloatingNotesWindow } from '@/lib/notesWindow';
import {
  FloatingNotesDockBubble,
  NotesSnapEdgePreview,
} from '@/components/notes/FloatingNotesDockBubble';

interface RoadmapNotesModalProps {
  note: RoadmapItem;
  roadmapNodes?: RoadmapItem[];
  roadmapName?: string;
  onSelectNote?: (node: RoadmapItem) => void;
  isLight?: boolean;
  onClose: () => void;
  onSave: (updatedNote: RoadmapItem) => void;
  onAutoSave?: (updatedNote: RoadmapItem) => void;
}

const THEME_STORAGE_KEY = 'roadmap_notes_theme';
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const findNodeInTreeById = (nodes: RoadmapItem[] | undefined, targetId: string): RoadmapItem | null => {
  if (!nodes) return null;
  for (const n of nodes) {
    if (n.id === targetId) return n;
    if (n.subItems) {
      const found = findNodeInTreeById(n.subItems, targetId);
      if (found) return found;
    }
  }
  return null;
};

const findOwningMainNodeId = (nodes: RoadmapItem[] | undefined, targetId: string): string => {
  if (!nodes || nodes.length === 0) return 'all';
  for (const main of nodes) {
    if (main.id === targetId || (main.subItems && findNodeInTreeById(main.subItems, targetId))) {
      return main.id;
    }
  }
  return nodes[0].id;
};

const countSubtreeNotes = (node: RoadmapItem): number => {
  let count = node.description?.trim() ? 1 : 0;
  if (node.subItems) {
    for (const child of node.subItems) count += countSubtreeNotes(child);
  }
  return count;
};

const findAncestorPathIds = (nodes: RoadmapItem[] | undefined, targetId: string, path: string[] = []): string[] | null => {
  if (!nodes) return null;
  for (const n of nodes) {
    const nextPath = [...path, n.id];
    if (n.id === targetId) return nextPath;
    if (n.subItems) {
      const found = findAncestorPathIds(n.subItems, targetId, nextPath);
      if (found) return found;
    }
  }
  return null;
};

// Default-collapse every parent node except ancestors leading to the active note (so only its branch & siblings expand)
const computeDefaultCollapsedIds = (roots: RoadmapItem[], activeId: string): Set<string> => {
  const collapsed = new Set<string>();
  const pathIds = new Set(findAncestorPathIds(roots, activeId) || []);
  const walk = (items: RoadmapItem[]) => {
    for (const it of items) {
      if (it.subItems && it.subItems.length > 0) {
        if (!pathIds.has(it.id)) {
          collapsed.add(it.id);
        }
        walk(it.subItems);
      }
    }
  };
  walk(roots);
  return collapsed;
};

export default function RoadmapNotesModal({
  note,
  roadmapNodes = [],
  roadmapName,
  onSelectNote,
  onClose,
  onSave,
  onAutoSave,
}: RoadmapNotesModalProps) {
  const liveNote = findNodeInTreeById(roadmapNodes, note.id) || note;
  const initialText = liveNote.description || '';
  const [content, setContent] = useState(initialText);
  const [view, setView] = useState<'write' | 'read'>(initialText.trim() ? 'read' : 'write');
  const [isVisualEdit, setIsVisualEdit] = useState(false);
  const [scrollMode, setScrollMode] = useState(false);
  const [showEditScrollHint, setShowEditScrollHint] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);
  const [copiedNote, setCopiedNote] = useState(false);
  const [mathPanel, setMathPanel] = useState(false);
  const [pendingWriteMath, setPendingWriteMath] = useState<{ l: string; t: string; title: string } | null>(null);
  const [showLatexPanel, setShowLatexPanel] = useState(false);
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
  } = useFloatingNotesWindow(ROADMAP_NOTES_RECT_STORAGE_KEY, false);
  const roadmapCardRef = useRef<HTMLDivElement>(null);
  const [isTauriRuntime, setIsTauriRuntime] = useState(false);
  const [isNarrowModal, setIsNarrowModal] = useState(false);
  const [isPinned, setIsPinned] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try { return localStorage.getItem('grindboard_roadmap_notes_pinned') === '1'; } catch { return false; }
  });
  useEffect(() => {
    setIsTauriRuntime(isTauriDesktop());
  }, []);
  useEffect(() => {
    const el = roadmapCardRef.current;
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
  const widgetZIndices = useDashboardStore((s) => s.widgetZIndices);
  const roadmapNotesZIndex = isPinned ? 9995 : Math.max(80, Number(widgetZIndices?.roadmapNotes || 125));
  const bringRoadmapNotesToFront = () => {
    if (isPinned) return;
    const st = useDashboardStore.getState();
    const cur = st.widgetZIndices || {};
    const maxZ = Math.max(125, ...Object.values(cur).map((v) => Number(v) || 0));
    if ((cur.roadmapNotes || 0) < maxZ) {
      useDashboardStore.setState({ widgetZIndices: { ...cur, roadmapNotes: maxZ + 1 } });
    }
  };
  const togglePinToTop = () => {
    const next = !isPinned;
    setIsPinned(next);
    try { localStorage.setItem('grindboard_roadmap_notes_pinned', next ? '1' : '0'); } catch {}
    if (isTauriDesktop()) {
      void tauriInvoke<boolean>('set_window_pinned', { pinned: next }).then((actual) => {
        if (typeof actual === 'boolean') setIsPinned(actual);
      });
    }
  };
  useEffect(() => {
    if (isTauriDesktop()) {
      void tauriInvoke<boolean>('set_window_pinned', { pinned: isPinned }).then((actual) => {
        if (typeof actual === 'boolean') setIsPinned(actual);
      });
    }
  }, []);
  const [exportTarget, setExportTarget] = useState<{ title: string; content: string } | null>(null);
  const [noteTheme, setNoteTheme] = useState<'dark' | 'light'>('dark');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saved'>('idle');

  // Collapsible tree sidebar & Main-Node switcher state
  const hasSidebarTree = roadmapNodes.length > 0 && Boolean(onSelectNote);
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [selectedMainNodeId, setSelectedMainNodeId] = useState<string>(() => findOwningMainNodeId(roadmapNodes, note.id));
  const [isMainNodeMenuOpen, setIsMainNodeMenuOpen] = useState(false);
  const [collapsedSidebarIds, setCollapsedSidebarIds] = useState<Set<string>>(() => {
    const ownerId = findOwningMainNodeId(roadmapNodes, note.id);
    const ownerObj = ownerId !== 'all' ? roadmapNodes.find(m => m.id === ownerId) : null;
    const roots = ownerObj ? [ownerObj] : roadmapNodes;
    return computeDefaultCollapsedIds(roots, note.id);
  });

  const katexReady = useKatex();
  const latexDownload = useLatexDownloadState();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const visualHandleRef = useRef<EditorImperativeHandle | null>(null);
  const contentRef = useRef(initialText);
  const lastSavedTextRef = useRef(initialText);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteRef = useRef(liveNote);
  const onAutoSaveRef = useRef(onAutoSave);
  noteRef.current = liveNote;
  onAutoSaveRef.current = onAutoSave;
  const stackRef = useRef<string[]>([initialText]);
  const idxRef = useRef(0);
  const [, force] = useState(0);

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

  // Sync editor state whenever switching to a different roadmap node
  useEffect(() => {
    const nextNode = findNodeInTreeById(roadmapNodes, note.id) || note;
    const nextText = nextNode.description || '';
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    contentRef.current = nextText;
    lastSavedTextRef.current = nextText;
    setContent(nextText);
    stackRef.current = [nextText];
    idxRef.current = 0;
    setView(nextText.trim() ? 'read' : 'write');
    setIsVisualEdit(false);
    setMathPanel(false);
    setSaveStatus('idle');
    hideEditScrollHint();
    if (roadmapNodes.length > 0) {
      const nextMainId = findOwningMainNodeId(roadmapNodes, note.id);
      setSelectedMainNodeId(nextMainId);
      // Ensure ancestors of newly selected node are expanded without expanding unrelated branches
      const pathIds = findAncestorPathIds(roadmapNodes, note.id) || [];
      if (pathIds.length > 0) {
        setCollapsedSidebarIds(prev => {
          const next = new Set(prev);
          pathIds.forEach(id => next.delete(id));
          return next;
        });
      }
    }
    setIsMainNodeMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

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
    if (editHintTimerRef.current) clearTimeout(editHintTimerRef.current);
  }, []);

  const flushAutoSave = () => {
    if (view === 'read' && isVisualEdit && visualHandleRef.current) {
      visualHandleRef.current.flushSave();
    }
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

  const handleVisualChange = (val: string) => {
    contentRef.current = val;
    setContent(val);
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
        const scroller = el.closest('[data-scroll-container="true"]') as HTMLElement | null;
        const savedTop = scroller ? scroller.scrollTop : null;
        el.focus({ preventScroll: true });
        el.setSelectionRange(val.length, val.length);
        if (scroller && savedTop !== null) scroller.scrollTop = savedTop;
      }
    });
  };
  const handleUndo = () => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.undo();
      return;
    }
    flushTyping();
    if (idxRef.current > 0) jumpTo(idxRef.current - 1);
  };
  const handleRedo = () => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.redo();
      return;
    }
    flushTyping();
    if (idxRef.current < stackRef.current.length - 1) jumpTo(idxRef.current + 1);
  };
  const canUndo = (view === 'read' && isVisualEdit) ? true : idxRef.current > 0 || typingTimerRef.current !== null;
  const canRedo = (view === 'read' && isVisualEdit) ? true : idxRef.current < stackRef.current.length - 1;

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

  const wrapSelection = (before: string, after = before, placeholder = 'text') => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.wrapSelection(before, after, placeholder);
      return;
    }
    edit((v, s, e) => {
      const sel = v.slice(s, e) || placeholder;
      const already = v.slice(s - before.length, s) === before && v.slice(e, e + after.length) === after && s !== e;
      if (already) {
        return { text: v.slice(0, s - before.length) + sel + v.slice(e + after.length), start: s - before.length, end: s - before.length + sel.length };
      }
      return { text: v.slice(0, s) + before + sel + after + v.slice(e), start: s + before.length, end: s + before.length + sel.length };
    });
  };

  const toggleLinePrefix = (stripRe: RegExp, makePrefix: (n: number) => string) => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.toggleLinePrefix(stripRe, makePrefix);
      return;
    }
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
  };

  const applyHeading = () => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.applyHeading();
      return;
    }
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
  };

  const indentLines = (dir: 1 | -1) => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.indentLines(dir);
      return;
    }
    edit((v, s, e) => {
      const { ls, le } = lineBounds(v, s, e);
      const out = v
        .slice(ls, le)
        .split('\n')
        .map(l => (dir === 1 ? '  ' + l : l.replace(/^( {1,2}|\t)/, '')))
        .join('\n');
      return { text: v.slice(0, ls) + out + v.slice(le), start: ls, end: ls + out.length };
    });
  };

  const insertSnippet = (snippet: string, block = false) => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.insertSnippet(snippet, block);
      return;
    }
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
  };

  const insertLink = () => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.insertLink();
      return;
    }
    edit((v, s, e) => {
      const sel = v.slice(s, e) || 'link text';
      const out = `\\href{https://}{${sel}}`;
      const urlStart = s + 6;
      return { text: v.slice(0, s) + out + v.slice(e), start: urlStart, end: urlStart + 8 };
    });
  };

  const insertCodeBlock = () => {
    if (view === 'read' && isVisualEdit) {
      visualHandleRef.current?.insertCodeBlock();
      return;
    }
    edit((v, s, e) => {
      const sel = v.slice(s, e) || 'code';
      const pre = s > 0 && v[s - 1] !== '\n' ? '\n' : '';
      const openTag = '\\begin{lstlisting}\n';
      const block = `${pre}${openTag}${sel}\n\\end{lstlisting}\n`;
      const st = s + pre.length + openTag.length;
      return { text: v.slice(0, s) + block + v.slice(e), start: st, end: st + sel.length };
    });
  };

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
      const latexItemMatch = line.match(/^(\s*)\\item\s+(\[\$\\square\$\]\s+)?(.*)$/);
      if (latexItemMatch && s === le) {
        e.preventDefault();
        if (!latexItemMatch[3].trim()) {
          edit((val) => ({ text: val.slice(0, ls) + latexItemMatch[1] + val.slice(le), start: ls + latexItemMatch[1].length, end: ls + latexItemMatch[1].length }));
        } else {
          const ins = `\n${latexItemMatch[1]}\\item ${latexItemMatch[2] || ''}`;
          edit((val) => ({ text: val.slice(0, s) + ins + val.slice(s), start: s + ins.length, end: s + ins.length }));
        }
      }
    }
  };

  /* ---------- textarea auto-grow (so ScrollableWithArrows is the ONLY scroller) ---------- */
  useIsoLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || view !== 'write') return;
    const scroller = el.closest('[data-scroll-container="true"]') as HTMLElement | null;
    const savedTop = scroller ? scroller.scrollTop : null;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    if (scroller && savedTop !== null && scroller.scrollTop !== savedTop) {
      scroller.scrollTop = savedTop;
    }
  }, [content, view]);

  const copyPrompt = async () => {
    const ok = await copyText(buildLatexAiRulesPrompt(note.title));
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
    if (await copyText(content)) {
      setCopiedNote(true);
      setTimeout(() => setCopiedNote(false), 1800);
    }
  };

  const toggleSidebarExpand = (nodeId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedSidebarIds(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const handleSelectSidebarNode = (targetNode: RoadmapItem, closeMobile: boolean) => {
    if (targetNode.id !== note.id && onSelectNote) {
      flushAutoSave();
      onSelectNote(targetNode);
    }
    if (closeMobile) setIsMobileDrawerOpen(false);
  };

  const activeMainNodeObj =
    selectedMainNodeId !== 'all'
      ? roadmapNodes.find(m => m.id === selectedMainNodeId) || null
      : null;

  const sidebarTreeRoots = activeMainNodeObj ? [activeMainNodeObj] : roadmapNodes;

  const renderSidebarTreeItems = (items: RoadmapItem[], depth: number, isMobile: boolean): React.ReactNode =>
    items.map(item => {
      const hasChildren = Boolean(item.subItems && item.subItems.length > 0);
      const isCollapsed = collapsedSidebarIds.has(item.id);
      const isActive = item.id === note.id;
      const hasNotes = Boolean(item.description && item.description.trim().length > 0);

      return (
        <div key={item.id} className={depth > 0 ? 'relative' : 'mb-1'}>
          <div
            onClick={() => handleSelectSidebarNode(item, isMobile)}
            title={item.title}
            className={`group relative flex items-center gap-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition-all border ${
              isActive
                ? isLight
                  ? 'bg-blue-50 border-blue-200 text-blue-700 shadow-xs'
                  : 'bg-blue-500/15 border-blue-500/40 text-blue-300 shadow-xs'
                : depth === 0
                ? isLight
                  ? 'bg-white/90 border-slate-200/80 text-slate-800 hover:border-blue-200 hover:bg-blue-50/40'
                  : 'bg-slate-900/80 border-slate-800 text-slate-100 hover:border-slate-700 hover:bg-slate-800/70'
                : isLight
                ? 'border-transparent text-slate-600 hover:bg-slate-100/90 hover:text-slate-900'
                : 'border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-white'
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={e => toggleSidebarExpand(item.id, e)}
                title={isCollapsed ? 'Expand sub-nodes' : 'Collapse sub-nodes'}
                className={`p-0.5 rounded shrink-0 transition-colors ${
                  isLight ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-700' : 'text-slate-500 hover:bg-slate-700 hover:text-slate-200'
                }`}
              >
                {isCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            ) : (
              <span className="w-4 shrink-0 flex items-center justify-center">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    item.status === 'completed'
                      ? 'bg-emerald-500'
                      : item.status === 'in-progress'
                      ? 'bg-amber-400'
                      : isLight
                      ? 'bg-slate-300'
                      : 'bg-slate-600'
                  }`}
                />
              </span>
            )}

            {hasChildren && (
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  item.status === 'completed'
                    ? 'bg-emerald-500'
                    : item.status === 'in-progress'
                    ? 'bg-amber-400'
                    : isLight
                    ? 'bg-slate-300'
                    : 'bg-slate-600'
                }`}
              />
            )}

            <span
              className={`flex-1 min-w-0 truncate ${
                depth === 0 ? 'text-[11px] font-black' : depth === 1 ? 'text-[11px] font-bold' : 'text-[10.5px] font-medium'
              }`}
            >
              {item.title}
            </span>

            {hasNotes && (
              <FileText
                className={`w-3 h-3 shrink-0 ${
                  isActive
                    ? 'opacity-90'
                    : isLight
                    ? 'text-blue-500/70'
                    : 'text-blue-400/70'
                }`}
              />
            )}
          </div>

          {hasChildren && !isCollapsed && (
            <div
              className={`ml-2.5 pl-2 mt-0.5 space-y-0.5 border-l-2 ${
                isLight ? 'border-slate-200' : 'border-slate-800'
              }`}
            >
              {renderSidebarTreeItems(item.subItems!, depth + 1, isMobile)}
            </div>
          )}
        </div>
      );
    });

  const renderSidebarContent = (isMobile: boolean) => {
    const activeMainIdx = activeMainNodeObj
      ? roadmapNodes.findIndex(m => m.id === activeMainNodeObj.id)
      : -1;

    return (
      <div className="flex flex-col h-full">
        {/* Sidebar Header */}
        <div
          className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
            isLight ? 'border-slate-200 bg-white/80' : 'border-slate-800 bg-[#0c1220]'
          }`}
        >
          <div className="min-w-0">
            <span className={`block text-[9px] font-black uppercase tracking-widest ${isLight ? 'text-blue-600' : 'text-blue-400'}`}>
              Roadmap Notes
            </span>
            <h3 className={`text-xs font-black truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>
              {roadmapName || 'Topics'}
            </h3>
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={() => setIsMobileDrawerOpen(false)}
              className={`p-1 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:bg-slate-200' : 'text-slate-400 hover:bg-slate-800'}`}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Main Node Switcher Dropdown Menu */}
        <div className={`p-2.5 border-b relative shrink-0 ${isLight ? 'border-slate-200 bg-slate-50/70' : 'border-slate-800 bg-[#090e17]'}`}>
          <label className={`block text-[9px] font-black uppercase tracking-wider mb-1 ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>
            Main Topic Switcher
          </label>
          <button
            type="button"
            onClick={() => setIsMainNodeMenuOpen(o => !o)}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left text-xs font-bold transition-all ${
              isLight
                ? 'bg-white border-slate-200 text-slate-800 hover:border-blue-300 shadow-xs'
                : 'bg-slate-900 border-slate-700 text-slate-100 hover:border-blue-500/50'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Layers className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`} />
              <span className="truncate">
                {activeMainNodeObj
                  ? `${activeMainIdx + 1}. ${activeMainNodeObj.title}`
                  : `All Main Topics (${roadmapNodes.length})`}
              </span>
            </span>
            <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isMainNodeMenuOpen ? 'rotate-180' : ''}`} />
          </button>

          {isMainNodeMenuOpen && (
            <div
              className={`absolute left-2.5 right-2.5 top-[calc(100%-4px)] z-30 mt-1 rounded-xl border shadow-2xl overflow-hidden max-h-64 flex flex-col ${
                isLight ? 'bg-white border-slate-200' : 'bg-slate-900 border-slate-700'
              }`}
            >
              <div className="w-full flex-1 min-h-0 flex flex-col overflow-hidden">
                <ScrollableWithArrows enableRightClickDrag>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMainNodeId('all');
                      setCollapsedSidebarIds(computeDefaultCollapsedIds(roadmapNodes, note.id));
                      setIsMainNodeMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-bold border-b transition-colors ${
                      selectedMainNodeId === 'all'
                        ? isLight ? 'bg-indigo-50 text-indigo-700 border-slate-100' : 'bg-indigo-500/20 text-indigo-300 border-slate-800'
                        : isLight ? 'text-slate-700 hover:bg-slate-50 border-slate-100' : 'text-slate-300 hover:bg-slate-800 border-slate-800'
                    }`}
                  >
                    <span className="truncate">All Main Topics</span>
                    <span className="text-[9px] opacity-60">{roadmapNodes.length}</span>
                  </button>
                  {roadmapNodes.map((main, idx) => {
                    const isSel = selectedMainNodeId === main.id;
                    const notesInMain = countSubtreeNotes(main);
                    return (
                      <button
                        key={main.id}
                        type="button"
                        onClick={() => {
                          setSelectedMainNodeId(main.id);
                          setCollapsedSidebarIds(computeDefaultCollapsedIds([main], note.id));
                          setIsMainNodeMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-bold transition-colors ${
                          isSel
                            ? isLight ? 'bg-blue-50 text-blue-700' : 'bg-blue-500/20 text-blue-300'
                            : isLight ? 'text-slate-700 hover:bg-slate-50' : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[9px] font-black w-4 text-center shrink-0 opacity-60">{idx + 1}.</span>
                          <span className="truncate">{main.title}</span>
                        </span>
                        {notesInMain > 0 && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded-full shrink-0 ${isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300'}`}>
                            {notesInMain}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </ScrollableWithArrows>
              </div>
            </div>
          )}
        </div>

        {/* Hierarchical Node Tree List with Custom Scroll Arrows */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <ScrollableWithArrows enableRightClickDrag className="p-2.5 space-y-1">
            {sidebarTreeRoots.length > 0 ? (
              renderSidebarTreeItems(sidebarTreeRoots, 0, isMobile)
            ) : (
              <div className="text-[11px] opacity-50 text-center py-6 italic">No topics found</div>
            )}
          </ScrollableWithArrows>
        </div>
      </div>
    );
  };

  const showFloatingPill = view === 'write' || (view === 'read' && isVisualEdit);
  const toolBtn = `p-1.5 rounded-full transition-colors disabled:opacity-30 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'}`;
  const divider = <div className={`w-[1px] h-4 mx-0.5 ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />;
  const tb = (title: string, onClick: () => void, icon: React.ReactNode, extra = '') => (
    <button type="button" onMouseDown={e => e.preventDefault()} onClick={onClick} title={title} className={`${toolBtn} ${extra}`}>
      {icon}
    </button>
  );

  return (
    <div
      style={{ zIndex: roadmapNotesZIndex }}
      onPointerDownCapture={bringRoadmapNotesToFront}
      className={
        isMobileModal
          ? 'fixed inset-0 bg-transparent p-2 sm:p-4 flex items-center justify-center pointer-events-auto animate-in fade-in duration-200'
          : 'fixed inset-0 pointer-events-none animate-in fade-in zoom-in-95 duration-200'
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

      <NotesSnapEdgePreview snapHint={snapHint} />

      {dockState && !isMobileModal ? (
        <FloatingNotesDockBubble
          dockState={dockState}
          title={liveNote.title || 'Roadmap Notes'}
          kind="roadmap"
          isLight={isLight}
          onBubblePointerDown={startBubbleInteraction}
          onExpand={restoreFromDock}
          onClose={() => {
            if (autoSaveTimerRef.current) {
              clearTimeout(autoSaveTimerRef.current);
              autoSaveTimerRef.current = null;
            }
            saveCurrentRect();
            setDockState(null);
            onClose();
          }}
        />
      ) : (
      <div
        ref={roadmapCardRef}
        data-overlay-interactive="true"
        style={
          isMobileModal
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
          isMobileModal ? 'relative w-full max-w-2xl h-[90dvh]' : 'fixed'
        } flex flex-col ${isFullscreen && !isMobileModal ? 'rounded-none' : 'rounded-2xl'} border ${
          snapMaximizeHint
            ? 'border-sky-400 ring-2 ring-sky-400/60'
            : isLight ? 'border-slate-300/90' : 'border-slate-700/90'
        } ${isLight ? 'bg-white ring-1 ring-black/10' : 'bg-[#0f172a] ring-1 ring-white/10'} overflow-hidden`}
      >
        {/* Top Hover Handle Bar (drag to move / top-maximize / side-snap + hover window controls) */}
        {!isMobileModal && (
          <div
            onPointerDown={(e) => startWindowInteraction('drag', e)}
            onDoubleClick={() => setIsFullscreen((f) => !f)}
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
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center justify-end gap-0.5 shrink-0 opacity-55 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
            >
              {isTauriRuntime && (
                <button
                  type="button"
                  data-no-drag="true"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={togglePinToTop}
                  title={isPinned ? 'Unpin from Top' : 'Pin to Top'}
                  aria-label={isPinned ? 'Unpin Roadmap Notes from top' : 'Pin Roadmap Notes to top'}
                  className={`p-1 rounded-md transition-colors cursor-pointer ${
                    isPinned
                      ? isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/25 text-amber-300'
                      : isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                </button>
              )}
              <button
                type="button"
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  flushAutoSave();
                  minimizeToDock('right');
                }}
                title="Minimize Notes to Side Tab"
                aria-label="Minimize Roadmap Notes"
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-no-drag="true"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setIsFullscreen((f) => !f)}
                title={isFullscreen ? 'Restore' : 'Maximize'}
                aria-label={isFullscreen ? 'Restore Roadmap Notes' : 'Maximize Roadmap Notes'}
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
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  flushAutoSave();
                  saveCurrentRect();
                  onClose();
                }}
                title="Close Notes"
                aria-label="Close Roadmap Notes"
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
        {/* Desktop Collapsible Tree Sidebar (Auto-collapses when narrow via ResizeObserver) */}
        {hasSidebarTree && (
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
        )}

        {/* Overlay Tree Drawer (Mobile & Narrow Desktop Width) */}
        {hasSidebarTree && isMobileDrawerOpen && (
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

        {/* Main Right Pane */}
        <div className="flex-1 flex flex-col relative min-h-0 min-w-0 w-full">
        {/* HEADER */}
        <div className={`px-3 sm:px-5 py-2 sm:py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-[#0f172a]'}`}>
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {hasSidebarTree && (
              <>
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(true)}
                  title="Switch Node Notes"
                  className={`${isNarrowModal ? 'inline-flex' : 'md:hidden inline-flex'} p-1.5 rounded-lg transition-colors shrink-0 ${
                    isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-slate-800 text-slate-200'
                  }`}
                >
                  <Menu className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsDesktopSidebarOpen(o => !o)}
                  title={isDesktopSidebarOpen ? 'Collapse Node Tree Sidebar' : 'Expand Node Tree Sidebar'}
                  className={`${isNarrowModal ? 'hidden' : 'hidden md:inline-flex'} p-1.5 rounded-lg transition-colors shrink-0 ${
                    isLight ? 'hover:bg-slate-100 text-slate-600 hover:text-slate-900' : 'hover:bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {isDesktopSidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
                </button>
              </>
            )}
            <span className={`shrink-0 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded ${isLight ? 'bg-blue-50 text-blue-600' : 'bg-blue-500/15 text-blue-400'}`}>
              Notes
            </span>
            <h2 className={`font-bold text-xs sm:text-base truncate ${isLight ? 'text-slate-800' : 'text-white'}`}>{liveNote.title}</h2>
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
                  flushAutoSave();
                  saveCurrentRect();
                  onClose();
                }}
                className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-800 text-slate-400 hover:text-white'}`}
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}
          </div>
        </div>

        {/* SUB-HEADER */}
        <div className={`px-3 sm:px-5 py-1.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0 ${isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-slate-900/80 border-slate-800'}`}>
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className={`flex items-center p-0.5 rounded-lg border shadow-inner ${isLight ? 'bg-slate-200/70 border-slate-200' : 'bg-slate-950 border-slate-800'}`}>
              <button
                onClick={() => {
                  if (isVisualEdit) {
                    visualHandleRef.current?.flushSave();
                    setIsVisualEdit(false);
                  }
                  setView('write');
                  triggerEditScrollHint();
                }}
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
                  if (!isVisualEdit) hideEditScrollHint();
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

            {view === 'read' && (
              <button
                onClick={() => {
                  if (isVisualEdit) {
                    visualHandleRef.current?.flushSave();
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
              title={liveNote.title}
              getContent={() => contentRef.current}
              isLight={isLight}
              label="Copy / Export"
              onOpenPdfExport={(txt, t) => setExportTarget({ title: t, content: txt })}
            />
            <button
              onClick={copyLatexRules}
              title="Copy strict GrindBoard LaTeX rules to paste into any AI chat or custom instructions"
              className={`font-bold flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] sm:text-[11px] border transition-all active:scale-95 ${
                copiedRules
                  ? isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700' : 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {copiedRules ? <><CheckCircle2 className="w-3 h-3 shrink-0" /> Copied Rules</> : <><Copy className="w-3 h-3 shrink-0" /> LaTeX Rules</>}
            </button>
            <button
              onClick={copyPrompt}
              title="Copy AI prompt with strict LaTeX rules for this node"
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

        {showLatexPanel && (
          <LatexEngineDrawer
            isLight={isLight}
            onClose={() => setShowLatexPanel(false)}
            canCompileActiveNote={view === 'write'}
            onCompileActiveNote={() => {
              flushTyping();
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

        {/* EDITOR / READER BODY */}
        <div className={`notes-scope relative flex-1 min-h-0 overflow-hidden flex flex-col ${view === 'read' && !isLight ? 'bg-[#0b1120]' : ''}`}>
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
            <div className="pointer-events-none absolute top-2 left-3 sm:left-5 z-20 max-w-[calc(100%-1.5rem)] animate-in fade-in duration-150">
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
          {view === 'write' ? (
            <ScrollableWithArrows enableRightClickDrag dragScrollMode={scrollMode}>
              <textarea
                ref={textareaRef}
                value={content}
                readOnly={scrollMode}
                onChange={e => handleTextChange(e.target.value)}
                onKeyDown={handleKeyDown}
                spellCheck={false}
                placeholder="Write pure LaTeX notes, formulas ($...$), tables, or TikZ diagrams... (Hold right-click & drag to scroll)"
                className={`block w-full min-h-[60vh] p-3.5 sm:p-5 pb-32 resize-none overflow-hidden outline-none bg-transparent text-xs sm:text-sm font-medium leading-relaxed ${
                  scrollMode ? 'cursor-grab active:cursor-grabbing select-none' : ''
                } ${
                  isLight ? 'text-slate-700 placeholder:text-slate-400' : 'text-slate-200 placeholder:text-slate-600'
                }`}
              />
            </ScrollableWithArrows>
          ) : isVisualEdit ? (
            <ScrollableWithArrows enableRightClickDrag dragScrollMode={scrollMode}>
              <div className="w-full p-3.5 sm:p-6 pb-32">
                <VisualNoteEditor
                  initialContent={content}
                  isLight={isLight}
                  katexReady={katexReady}
                  scrollMode={scrollMode}
                  onChange={handleVisualChange}
                  registerHandle={(h) => { visualHandleRef.current = h; }}
                />
              </div>
            </ScrollableWithArrows>
          ) : (
            <ScrollableWithArrows enableRightClickDrag dragScrollMode={scrollMode}>
              <div className={`w-full p-4 sm:p-6 ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                {!content.trim() ? (
                  <div className="flex min-h-[40vh] items-center justify-center opacity-40 italic text-xs sm:text-sm">
                    No notes to read yet. Switch to Write or click Edit Output to add notes.
                  </div>
                ) : (
                  <FormattedNoteReader content={content} isLight={isLight} katexReady={katexReady} noteTitle={liveNote.title} />
                )}
              </div>
            </ScrollableWithArrows>
          )}

          {/* FLOATING TOOL PILL (Write Mode & Visual Edit Mode) */}
          {showFloatingPill && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 pointer-events-none w-[96%] flex flex-col items-center gap-1.5">
              {pendingWriteMath && view === 'write' && (
                <MathQuickPromptPopover
                  snippet={pendingWriteMath}
                  isLight={isLight}
                  katexReady={katexReady}
                  onCancel={() => setPendingWriteMath(null)}
                  onInsert={(expr, isDisplay) => {
                    const wrapped = isDisplay ? `\n$$\n${expr}\n$$\n` : `$${expr}$`;
                    insertSnippet(wrapped, isDisplay);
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
                          insertSnippet(s.t, s.t.startsWith('\n'));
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
                <button type="button" onMouseDown={e => e.preventDefault()} onClick={handleUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" className={toolBtn}>
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button type="button" onMouseDown={e => e.preventDefault()} onClick={handleRedo} disabled={!canRedo} title="Redo (Ctrl+Y)" className={toolBtn}>
                  <Redo2 className="w-3.5 h-3.5" />
                </button>

                {divider}

                {tb('Bold (Ctrl+B)', () => wrapSelection('\\textbf{', '}', 'bold'), <Bold className="w-3.5 h-3.5" />)}
                {tb('Italic (Ctrl+I)', () => wrapSelection('\\textit{', '}', 'italic'), <Italic className="w-3.5 h-3.5" />)}
                {tb('Strikethrough', () => wrapSelection('\\sout{', '}', 'text'), <Strikethrough className="w-3.5 h-3.5" />)}
                {tb('Inline code', () => wrapSelection('\\texttt{', '}', 'code'), <Code className="w-3.5 h-3.5" />)}
                {tb('Heading (cycles section → subsection → plain)', applyHeading, <Heading2 className="w-3.5 h-3.5" />)}

                {divider}

                <button
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\begin{itemize}')}
                  title="Bullet list (itemize)"
                  className={`flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold transition-colors ${isLight ? 'hover:bg-blue-50 text-blue-600' : 'hover:bg-blue-500/20 text-blue-400'}`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">List</span>
                </button>
                {tb('Numbered list (enumerate)', () => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\begin{enumerate}'), <ListOrdered className="w-3.5 h-3.5" />)}
                {tb('Checklist (itemize)', () => toggleLinePrefix(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, () => '\\item [$\\square$] '), <ListChecks className="w-3.5 h-3.5" />)}
                {tb('Quote', () => toggleLinePrefix(/^\s*>\s?/, () => '\\begin{quote}'), <Quote className="w-3.5 h-3.5" />)}
                {tb('Indent (Tab)', () => indentLines(1), <Indent className="w-3.5 h-3.5" />)}
                {tb('Outdent (Shift+Tab)', () => indentLines(-1), <Outdent className="w-3.5 h-3.5" />)}

                {divider}

                {tb('Link (Ctrl+K)', insertLink, <Link2 className="w-3.5 h-3.5" />)}
                {tb('Table', () => insertSnippet(TABLE_SNIPPET, true), <Table2 className="w-3.5 h-3.5" />)}
                {tb('Code block', insertCodeBlock, <Code2 className="w-3.5 h-3.5" />)}
                {tb('Divider', () => insertSnippet('\n\n\\hrule\n\n', true), <Minus className="w-3.5 h-3.5" />)}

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

        {/* FOOTER */}
        <div className={`px-3 sm:px-5 py-2.5 border-t flex justify-end gap-2 shrink-0 ${isLight ? 'border-slate-200 bg-slate-50/70' : 'border-slate-800 bg-slate-900/70'}`}>
          <button
            onClick={() => {
              if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
              saveCurrentRect();
              onClose();
            }}
            className={`px-4 py-1.5 sm:py-2 rounded-xl text-xs font-bold transition-colors ${isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            Cancel
          </button>
          <button
            onClick={() => {
              if (view === 'read' && isVisualEdit) visualHandleRef.current?.flushSave();
              if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
              lastSavedTextRef.current = contentRef.current;
              saveCurrentRect();
              onSave({ ...liveNote, description: contentRef.current });
            }}
            className="px-5 py-1.5 sm:py-2 bg-blue-600 text-white text-xs font-black rounded-xl hover:bg-blue-500 transition-colors shadow-lg shadow-blue-500/20 active:scale-95 flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Save Notes
          </button>
        </div>
        </div>
        </div>

        {/* Interactive Resize Handles (Right, Bottom, Bottom-Right Corner — desktop / overlay only) */}
        {!isFullscreen && !isMobileModal && (
          <>
            <div
              onPointerDown={(e) => startWindowInteraction('resize-r', e)}
              title="Drag to resize width"
              className="block absolute top-10 bottom-5 right-0 w-2.5 cursor-ew-resize z-30 touch-none hover:bg-blue-400/35 transition-colors"
            />
            <div
              onPointerDown={(e) => startWindowInteraction('resize-b', e)}
              title="Drag to resize height"
              className="block absolute left-4 right-5 bottom-0 h-2.5 cursor-ns-resize z-30 touch-none hover:bg-blue-400/35 transition-colors"
            />
            <div
              onPointerDown={(e) => startWindowInteraction('resize-br', e)}
              title="Drag corner to resize Roadmap Notes"
              className="flex items-end justify-end p-1 absolute right-0 bottom-0 w-6 h-6 cursor-nwse-resize z-40 touch-none group"
            >
              <span className={`w-3 h-3 border-r-2 border-b-2 rounded-br-sm transition-colors ${isLight ? 'border-slate-400/80 group-hover:border-blue-500' : 'border-slate-500/80 group-hover:border-blue-400'}`} />
            </div>
          </>
        )}
      </div>
      )}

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
