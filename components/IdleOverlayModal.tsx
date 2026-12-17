'use client';

import React, { useEffect, useState } from 'react';
import { BellRing, Check, Clock, Play, Sparkles, VolumeX, X } from 'lucide-react';
import {
  formatIdleDuration,
  type IdleStateSnapshot,
  type QuotePromptSnapshot,
} from '@/lib/idleState';

interface IdleOverlayModalProps {
  idleState: IdleStateSnapshot;
  quotePrompt?: QuotePromptSnapshot | null;
  cooldownMins: number;
  isStandaloneWindow?: boolean;
  onSqueeze: () => void;
  onStartFocus: () => void;
  onStopTimerAlarm?: () => void;
  onContinueInterval?: () => void;
}

export default function IdleOverlayModal({
  idleState,
  quotePrompt = null,
  cooldownMins,
  isStandaloneWindow = false,
  onSqueeze,
  onStartFocus,
  onStopTimerAlarm,
  onContinueInterval,
}: IdleOverlayModalProps) {
  const [now, setNow] = useState<number>(0);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const isTimerComplete = quotePrompt?.kind === 'timer_complete';
  const isInterval = quotePrompt?.kind === 'interval';
  const isPrompt = Boolean(quotePrompt);

  const elapsedMs =
    now === 0
      ? 0
      : Math.max(
          0,
          now -
            (isPrompt && quotePrompt
              ? quotePrompt.startedAt
              : idleState.awayFromFocusStartedAt || idleState.lastActiveAt || now),
        );
  const formattedElapsed = formatIdleDuration(elapsedMs);
  const quote = (isPrompt && quotePrompt ? quotePrompt.quote : idleState.quote) || {
    text: 'The secret of getting ahead is getting started.',
    author: 'Mark Twain',
  };

  const handleCloseAction = () => {
    if (isTimerComplete) {
      onStopTimerAlarm?.();
    } else if (isInterval) {
      onContinueInterval?.();
    } else {
      onSqueeze();
    }
  };

  const accentBorder = isStandaloneWindow
    ? isTimerComplete
      ? 'border-rose-400/50'
      : isInterval
        ? 'border-sky-400/50'
        : 'border-amber-400/45'
    : isTimerComplete
      ? 'border-rose-400/45 shadow-[0_24px_80px_rgba(0,0,0,0.88),0_0_46px_rgba(244,63,94,0.25)]'
      : isInterval
        ? 'border-sky-400/45 shadow-[0_24px_80px_rgba(0,0,0,0.88),0_0_46px_rgba(56,189,248,0.22)]'
        : 'border-amber-400/35 shadow-[0_24px_80px_rgba(0,0,0,0.85),0_0_40px_rgba(245,158,11,0.18)]';

  const cardWidthClass = isStandaloneWindow
    ? 'w-full h-full justify-between p-5 gap-3'
    : 'w-full max-w-[500px] md:max-w-[780px] p-5 sm:p-7 md:p-8 gap-4 md:gap-5';

  const quoteTextSizeClass = isStandaloneWindow
    ? quote.text.length > 120
      ? 'text-base sm:text-lg font-extrabold leading-snug'
      : 'text-lg sm:text-[22px] font-extrabold leading-snug'
    : quote.text.length > 140
      ? 'text-lg sm:text-xl md:text-2xl font-extrabold leading-snug'
      : 'text-xl sm:text-2xl md:text-[30px] font-extrabold leading-snug';

  const card = (
    <div
      className={`relative rounded-3xl border bg-slate-950/94 backdrop-blur-2xl text-white flex flex-col select-none overflow-hidden ${accentBorder} ${cardWidthClass}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Subtle top accent glow */}
      <div
        className={`pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-80 h-32 rounded-full blur-3xl ${
          isTimerComplete
            ? 'bg-rose-500/25'
            : isInterval
              ? 'bg-sky-500/20'
              : 'bg-amber-500/20'
        }`}
      />

      {/* Header row */}
      <div className="relative flex items-center justify-between gap-3">
        <div
          className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-black uppercase tracking-[0.18em] ${
            isTimerComplete
              ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
              : isInterval
                ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
          }`}
        >
          {isTimerComplete || isInterval ? (
            <BellRing className="w-3.5 h-3.5 animate-pulse" />
          ) : (
            <Clock className="w-3.5 h-3.5 animate-pulse" />
          )}
          <span>
            {isTimerComplete
              ? 'Timer Finished'
              : isInterval
                ? 'Interval Check'
                : 'Idle Time Check'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCloseAction}
          title={
            isTimerComplete
              ? 'Stop alarm'
              : isInterval
                ? 'Continue session'
                : `Snooze for ${cooldownMins} min`
          }
          aria-label="Dismiss motivational overlay"
          className="p-1.5 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Big Status / Elapsed Time Span */}
      <div className="relative flex flex-col items-center justify-center py-1 text-center">
        <div
          className={`text-[11px] font-bold uppercase tracking-[0.22em] mb-1 ${
            isTimerComplete
              ? 'text-rose-300/80'
              : isInterval
                ? 'text-sky-300/80'
                : 'text-amber-300/75'
          }`}
        >
          {isPrompt && quotePrompt ? quotePrompt.subtitle : 'Time Spent Idle'}
        </div>
        <div
          className={`leading-none font-black font-mono tracking-tight text-white tabular-nums ${
            isStandaloneWindow ? 'text-3xl sm:text-[36px]' : 'text-3xl sm:text-4xl md:text-[44px]'
          } drop-shadow-[0_2px_16px_rgba(245,158,11,0.28)]`}
        >
          {isPrompt && quotePrompt
            ? isTimerComplete
              ? `${quotePrompt.headline} · ${formattedElapsed}`
              : quotePrompt.headline
            : `IDLE · ${formattedElapsed}`}
        </div>
      </div>

      {/* Big Motivational Quote Card */}
      <div
        className={`relative rounded-2xl bg-white/[0.04] border border-white/10 text-center shadow-inner ${
          isStandaloneWindow ? 'px-4 py-3' : 'px-5 py-4 md:px-8 md:py-6'
        }`}
      >
        <p className={`text-white/95 break-words ${quoteTextSizeClass}`}>
          &ldquo;{quote.text}&rdquo;
        </p>
        <p
          className={`font-bold mt-2 tracking-wide ${
            isStandaloneWindow ? 'text-xs' : 'text-xs md:text-sm'
          } ${
            isTimerComplete
              ? 'text-rose-300/85'
              : isInterval
                ? 'text-sky-300/85'
                : 'text-amber-300/85'
          }`}
        >
          &mdash; {quote.author || 'Unknown'}
        </p>
      </div>

      {/* Bottom Action Controls */}
      {isTimerComplete ? (
        <div className="relative pt-1">
          <button
            type="button"
            onClick={onStopTimerAlarm}
            className="w-full flex items-center justify-center gap-2.5 py-3.5 px-5 rounded-2xl border border-rose-400/50 bg-rose-500 hover:bg-rose-400 active:scale-[0.98] text-white font-black text-sm md:text-base transition-all cursor-pointer shadow-[0_0_26px_rgba(244,63,94,0.45)]"
          >
            <VolumeX className="w-5 h-5" />
            <span>Stop</span>
          </button>
        </div>
      ) : isInterval ? (
        <div className="relative pt-1">
          <button
            type="button"
            onClick={onContinueInterval}
            className="w-full flex items-center justify-center gap-2.5 py-3.5 px-5 rounded-2xl border border-sky-400/50 bg-sky-500 hover:bg-sky-400 active:scale-[0.98] text-slate-950 font-black text-sm md:text-base transition-all cursor-pointer shadow-[0_0_26px_rgba(56,189,248,0.4)]"
          >
            <Check className="w-5 h-5 stroke-[2.75]" />
            <span>Continue</span>
          </button>
        </div>
      ) : (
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
      )}
    </div>
  );

  if (isStandaloneWindow) {
    return (
      <div className="w-screen h-screen flex items-center justify-center bg-transparent overflow-hidden">
        {card}
      </div>
    );
  }

  return (
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10070] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={handleCloseAction}
      role="dialog"
      aria-modal="true"
      aria-label={isPrompt && quotePrompt ? quotePrompt.headline : 'Idle Time and Quote Check'}
    >
      {card}
    </div>
  );
}
