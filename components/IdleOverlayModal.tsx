'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Play, Sparkles, X } from 'lucide-react';
import { formatIdleDuration, type IdleStateSnapshot } from '@/lib/idleState';

interface IdleOverlayModalProps {
  idleState: IdleStateSnapshot;
  cooldownMins: number;
  isStandaloneWindow?: boolean;
  onSqueeze: () => void;
  onStartFocus: () => void;
}

export default function IdleOverlayModal({
  idleState,
  cooldownMins,
  isStandaloneWindow = false,
  onSqueeze,
  onStartFocus,
}: IdleOverlayModalProps) {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const elapsedMs = Math.max(
    0,
    now - (idleState.awayFromFocusStartedAt || idleState.lastActiveAt || now),
  );
  const formattedIdle = formatIdleDuration(elapsedMs);
  const quote = idleState.quote || {
    text: 'The secret of getting ahead is getting started.',
    author: 'Mark Twain',
  };

  const card = (
    <div
      className="relative w-full max-w-[490px] rounded-3xl border border-amber-400/35 bg-slate-950/92 backdrop-blur-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85),0_0_40px_rgba(245,158,11,0.18)] text-white p-6 flex flex-col gap-4 select-none overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Subtle top accent glow */}
      <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-72 h-32 rounded-full bg-amber-500/20 blur-3xl" />

      {/* Header row */}
      <div className="relative flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[11px] font-black uppercase tracking-[0.18em]">
          <Clock className="w-3.5 h-3.5 animate-pulse" />
          <span>Idle Time Check</span>
        </div>

        <button
          type="button"
          onClick={onSqueeze}
          title={`Snooze for ${cooldownMins} min`}
          aria-label="Squeeze and snooze overlay"
          className="p-1.5 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Big Live Idle Span */}
      <div className="relative flex flex-col items-center justify-center py-2 text-center">
        <div className="text-[11px] font-bold uppercase tracking-[0.22em] text-amber-300/75 mb-1">
          Time Spent Idle
        </div>
        <div className="text-4xl sm:text-[42px] leading-none font-black font-mono tracking-tight text-white tabular-nums drop-shadow-[0_2px_16px_rgba(245,158,11,0.28)]">
          IDLE &middot; {formattedIdle}
        </div>
      </div>

      {/* Quote card */}
      <div className="relative rounded-2xl bg-white/[0.04] border border-white/10 px-4 py-3.5 text-center shadow-inner">
        <p className="text-sm sm:text-[15px] font-semibold text-white/95 leading-relaxed">
          &ldquo;{quote.text}&rdquo;
        </p>
        <p className="text-[11px] font-bold text-amber-300/80 mt-1.5 tracking-wide">
          &mdash; {quote.author || 'Unknown'}
        </p>
      </div>

      {/* Action Controls */}
      <div className="relative grid grid-cols-2 gap-3 pt-1">
        <button
          type="button"
          onClick={onSqueeze}
          className="group flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 text-amber-200 font-bold text-sm transition-all cursor-pointer shadow-lg"
        >
          <Sparkles className="w-4 h-4 text-amber-300 group-hover:rotate-12 transition-transform" />
          <span>Squeeze ({cooldownMins}m)</span>
        </button>

        <button
          type="button"
          onClick={onStartFocus}
          className="flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-emerald-400/50 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black text-sm transition-all cursor-pointer shadow-[0_0_24px_rgba(16,185,129,0.35)]"
        >
          <Play className="w-4 h-4 fill-slate-950" />
          <span>Start Focus</span>
        </button>
      </div>
    </div>
  );

  if (isStandaloneWindow) {
    return (
      <div className="w-screen h-screen flex items-center justify-center p-3 bg-transparent">
        {card}
      </div>
    );
  }

  return (
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10070] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onSqueeze}
      role="dialog"
      aria-modal="true"
      aria-label="Idle Time and Quote Check"
    >
      {card}
    </div>
  );
}
