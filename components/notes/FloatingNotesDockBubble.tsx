'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, GitBranch, StickyNote, X } from 'lucide-react';
import type { NotesDockState, NotesSnapHint } from '@/lib/notesWindow';

export function NotesSnapEdgePreview({ snapHint }: { snapHint: NotesSnapHint }) {
  if (snapHint !== 'dock-left' && snapHint !== 'dock-right') return null;
  const isLeft = snapHint === 'dock-left';

  return (
    <div
      className={`fixed top-1/2 -translate-y-1/2 z-[10010] pointer-events-none flex items-center gap-1.5 px-3 py-5 rounded-3xl border-2 border-sky-400/85 bg-sky-500/20 text-sky-100 backdrop-blur-xl shadow-[0_0_32px_rgba(56,189,248,0.45)] animate-in fade-in duration-150 ${
        isLeft ? 'left-2.5' : 'right-2.5'
      }`}
    >
      {!isLeft && <ChevronLeft className="w-4 h-4 text-sky-300 animate-pulse" />}
      <span className="text-[11px] font-black uppercase tracking-wider [writing-mode:vertical-rl] rotate-180">
        {isLeft ? 'Dock Left Bubble' : 'Dock Right Bubble'}
      </span>
      {isLeft && <ChevronRight className="w-4 h-4 text-sky-300 animate-pulse" />}
    </div>
  );
}

export function FloatingNotesDockBubble({
  dockState,
  title,
  kind = 'notes',
  isLight = false,
  onBubblePointerDown,
  onExpand,
  onClose,
}: {
  dockState: NotesDockState;
  title: string;
  kind?: 'notes' | 'roadmap';
  isLight?: boolean;
  onBubblePointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onExpand: () => void;
  onClose: () => void;
}) {
  const isLeft = dockState.side === 'left';
  const Icon = kind === 'roadmap' ? GitBranch : StickyNote;

  return (
    <div
      data-overlay-interactive="true"
      data-no-drag="true"
      onPointerDown={onBubblePointerDown}
      style={{ top: dockState.y }}
      title="Click or drag inward to open • Drag up/down to move along edge"
      className={`fixed z-[9999] pointer-events-auto flex items-center gap-1.5 py-2 shadow-[0_12px_34px_rgba(0,0,0,0.5)] backdrop-blur-xl border cursor-grab active:cursor-grabbing select-none touch-none transition-shadow group ${
        isLeft
          ? 'left-1.5 pl-2.5 pr-1.5 rounded-r-full rounded-l-2xl flex-row'
          : 'right-1.5 pr-2.5 pl-1.5 rounded-l-full rounded-r-2xl flex-row-reverse'
      } ${
        isLight
          ? 'bg-white/95 border-slate-300 text-slate-800 hover:border-sky-400'
          : 'bg-slate-900/95 border-sky-400/50 text-slate-100 hover:border-sky-300 shadow-[0_0_24px_rgba(56,189,248,0.28)]'
      }`}
    >
      <div
        className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
          kind === 'roadmap'
            ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-400/40'
            : 'bg-amber-500/20 text-amber-400 border border-amber-400/40'
        }`}
      >
        <Icon className="w-3.5 h-3.5" />
      </div>

      <span className="flex items-center gap-1 max-w-[130px] text-left">
        <span className="text-[11px] font-bold truncate">{title || 'Notes'}</span>
        {isLeft ? (
          <ChevronRight className="w-3.5 h-3.5 text-sky-400 shrink-0 group-hover:translate-x-0.5 transition-transform" />
        ) : (
          <ChevronLeft className="w-3.5 h-3.5 text-sky-400 shrink-0 group-hover:-translate-x-0.5 transition-transform" />
        )}
      </span>

      <button
        type="button"
        data-no-drag="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        title="Close"
        aria-label="Close docked notes"
        className={`p-1 rounded-full opacity-70 hover:opacity-100 transition-all cursor-pointer shrink-0 ${
          isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/15 text-slate-300 hover:text-white'
        }`}
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
