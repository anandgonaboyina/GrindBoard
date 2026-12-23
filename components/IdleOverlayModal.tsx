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
  onSqueeze: (customMins?: number) => void;
  onStartFocus: () => void;
  onStopTimerAlarm?: () => void;
  onContinueInterval?: () => void;
}

const CUSTOM_IDLE_SNOOZE_MINS_KEY = 'grindboard_idle_custom_snooze_mins';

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
  // Device-local custom snooze duration in minutes (NEVER synced to Cloud DB)
  const [snoozeMins, setSnoozeMins] = useState<string>(() => {
    const fallback = Math.max(1, Number(cooldownMins) || 5);
    if (typeof window === 'undefined') return String(fallback);
    try {
      const saved = localStorage.getItem(CUSTOM_IDLE_SNOOZE_MINS_KEY);
      const parsed = saved ? Math.round(Number(saved)) : NaN;
      return Number.isFinite(parsed) && parsed >= 1 && parsed <= 1440 ? String(parsed) : String(fallback);
    } catch {
      return String(fallback);
    }
  });

  const getClampedSnoozeMins = () => {
    const parsed = Math.round(Number(snoozeMins));
    if (Number.isFinite(parsed) && parsed >= 1) return Math.min(1440, parsed);
    return Math.max(1, Number(cooldownMins) || 5);
  };

  const triggerCustomSqueeze = () => {
    const mins = getClampedSnoozeMins();
    try {
      localStorage.setItem(CUSTOM_IDLE_SNOOZE_MINS_KEY, String(mins));
    } catch {}
    onSqueeze(mins);
  };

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
      triggerCustomSqueeze();
    }
  };

  const accentBorder = isStandaloneWindow
    ? isTimerComplete
      ? 'border-rose-400/50'
      : isInterval
        ? 'border-sky-400/50'
        : 'border-amber-400/45'
    : isTimerComplete
      ? 'border-rose-400/45 ring-1 ring-rose-400/20'
      : isInterval
        ? 'border-sky-400/45 ring-1 ring-sky-400/20'
        : 'border-amber-400/35 ring-1 ring-amber-400/15';

  const cardWidthClass = isStandaloneWindow
    ? 'w-full h-full justify-between p-4 sm:p-5 gap-3'
    : 'w-[88vw] max-w-[340px] sm:w-full sm:max-w-[480px] md:max-w-[740px] p-3.5 sm:p-6 md:p-8 gap-2.5 sm:gap-4 md:gap-5';

  const quoteTextSizeClass = isStandaloneWindow
    ? quote.text.length > 120
      ? 'text-base sm:text-lg font-extrabold leading-snug'
      : 'text-lg sm:text-[22px] font-extrabold leading-snug'
    : quote.text.length > 140
      ? 'text-sm sm:text-xl md:text-2xl font-extrabold leading-snug'
      : 'text-[15px] sm:text-2xl md:text-[30px] font-extrabold leading-snug';

  const card = (
    <div
      className={`relative rounded-2xl sm:rounded-3xl border bg-slate-950/96 text-white flex flex-col select-none overflow-hidden shadow-2xl ${accentBorder} ${cardWidthClass}`}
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
      <div className="relative flex flex-col items-center justify-center py-0.5 sm:py-1 text-center">
        <div
          className={`text-[9.5px] sm:text-[11px] font-bold uppercase tracking-[0.2em] sm:tracking-[0.22em] mb-0.5 sm:mb-1 ${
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
            isStandaloneWindow ? 'text-3xl sm:text-[36px]' : 'text-2xl sm:text-4xl md:text-[44px]'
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
        className={`relative rounded-xl sm:rounded-2xl bg-white/[0.04] border border-white/10 text-center shadow-inner ${
          isStandaloneWindow ? 'px-4 py-3' : 'px-3.5 py-2.5 sm:px-5 sm:py-4 md:px-8 md:py-6'
        }`}
      >
        <p className={`text-white/95 break-words ${quoteTextSizeClass}`}>
          &ldquo;{quote.text}&rdquo;
        </p>
        <p
          className={`font-bold mt-1.5 sm:mt-2 tracking-wide ${
            isStandaloneWindow ? 'text-xs' : 'text-[10.5px] sm:text-xs md:text-sm'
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
        <div className="relative grid grid-cols-2 gap-2 sm:gap-3 pt-0.5 sm:pt-1">
          <div className="flex items-stretch rounded-xl sm:rounded-2xl border border-amber-400/40 bg-amber-500/15 overflow-hidden shadow-lg">
            <input
              type="number"
              min={1}
              max={1440}
              step={1}
              value={snoozeMins}
              onChange={(e) => setSnoozeMins(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              title="Custom snooze minutes (this device only)"
              aria-label="Custom snooze minutes"
              className="w-10 sm:w-12 bg-black/25 px-1 sm:px-1.5 text-center text-[11px] sm:text-xs font-mono font-bold text-amber-100 outline-none focus:bg-black/40"
            />
            <span className="flex items-center bg-black/25 pr-1.5 text-[9.5px] sm:text-[10.5px] font-bold text-amber-300/80 border-r border-amber-400/30">
              m
            </span>
            <button
              type="button"
              onClick={triggerCustomSqueeze}
              title={`Snooze for ${getClampedSnoozeMins()} min on this device`}
              className="group flex-1 flex items-center justify-center gap-1 sm:gap-1.5 py-2.5 sm:py-3 px-2 sm:px-3 hover:bg-amber-500/25 active:scale-95 text-amber-200 font-bold text-xs sm:text-sm transition-all cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 group-hover:rotate-12 transition-transform shrink-0" />
              <span>Snooze</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onStartFocus}
            className="flex items-center justify-center gap-1.5 sm:gap-2 py-2.5 sm:py-3 px-3 sm:px-4 rounded-xl sm:rounded-2xl border border-emerald-400/50 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black text-xs sm:text-sm transition-all cursor-pointer shadow-[0_0_24px_rgba(16,185,129,0.35)] whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-slate-950 shrink-0" />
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
      className="fixed inset-0 z-[10070] flex items-center justify-center p-4 bg-transparent animate-in fade-in duration-150"
      onClick={handleCloseAction}
      role="dialog"
      aria-modal="true"
      aria-label={isPrompt && quotePrompt ? quotePrompt.headline : 'Idle Time and Quote Check'}
    >
      {card}
    </div>
  );
}
