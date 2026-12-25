'use client';

import React, { useEffect, useState } from 'react';
import { BellRing, Check, Clock, Minus, Play, Plus, Sparkles, VolumeX, X } from 'lucide-react';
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

  const quickSnoozeOptions = [5, 15, 30];

  const triggerSnooze = (mins: number) => {
    const safeMins = Math.min(1440, Math.max(1, Math.round(mins)));
    setSnoozeMins(String(safeMins));
    try {
      localStorage.setItem(CUSTOM_IDLE_SNOOZE_MINS_KEY, String(safeMins));
    } catch {}
    onSqueeze(safeMins);
  };

  const triggerCustomSqueeze = () => {
    triggerSnooze(getClampedSnoozeMins());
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
    ? 'w-full h-full justify-between p-3.5 gap-2'
    : 'w-[88vw] max-w-[340px] sm:w-full sm:max-w-[400px] md:max-w-[420px] p-3.5 sm:p-4 gap-2 sm:gap-2.5';

  const quoteTextSizeClass = isStandaloneWindow
    ? quote.text.length > 120
      ? 'text-[13.5px] sm:text-sm font-bold leading-snug'
      : 'text-[15px] sm:text-[16px] font-bold leading-snug'
    : quote.text.length > 140
      ? 'text-[13px] sm:text-sm font-bold leading-snug'
      : 'text-sm sm:text-base font-bold leading-snug';

  const card = (
    <div
      className={`relative text-white flex flex-col select-none overflow-hidden border ${
        isStandaloneWindow
          ? 'rounded-[24px] bg-[#020617] shadow-none'
          : 'rounded-2xl sm:rounded-3xl bg-slate-950/96 shadow-2xl'
      } ${accentBorder} ${cardWidthClass}`}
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
      <div className="relative flex items-center justify-between gap-2">
        <div
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-black uppercase tracking-[0.16em] ${
            isTimerComplete
              ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
              : isInterval
                ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
          }`}
        >
          {isTimerComplete || isInterval ? (
            <BellRing className="w-3 h-3 animate-pulse" />
          ) : (
            <Clock className="w-3 h-3 animate-pulse" />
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
          className="p-1 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Big Status / Elapsed Time Span */}
      <div className="relative flex flex-col items-center justify-center text-center">
        <div
          className={`text-[9.5px] font-bold uppercase tracking-[0.18em] mb-0.5 ${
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
          className={`leading-tight font-black font-mono tracking-tight text-white tabular-nums ${
            isStandaloneWindow ? 'text-2xl sm:text-[28px]' : 'text-xl sm:text-2xl md:text-[28px]'
          } drop-shadow-[0_2px_12px_rgba(245,158,11,0.22)]`}
        >
          {isPrompt && quotePrompt
            ? isTimerComplete
              ? `${quotePrompt.headline} · ${formattedElapsed}`
              : quotePrompt.headline
            : `IDLE · ${formattedElapsed}`}
        </div>
        {isTimerComplete && quotePrompt?.soundMuted && (
          <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-[10px] font-bold text-amber-200 tracking-wide">
            <VolumeX className="w-3 h-3 text-amber-300" />
            <span>Sound is turned off</span>
          </div>
        )}
      </div>

      {/* Compact Motivational Quote Card */}
      <div
        className={`relative rounded-xl bg-white/[0.04] border border-white/10 text-center shadow-inner ${
          isStandaloneWindow ? 'px-3.5 py-2.5' : 'px-3.5 py-2.5 sm:px-4 sm:py-3'
        }`}
      >
        <p className={`text-white/95 break-words ${quoteTextSizeClass}`}>
          &ldquo;{quote.text}&rdquo;
        </p>
        <p
          className={`font-bold mt-1 tracking-wide ${
            isStandaloneWindow ? 'text-[11px]' : 'text-[10.5px] sm:text-[11.5px]'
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
        <div className="relative pt-0.5">
          <button
            type="button"
            onClick={onStopTimerAlarm}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-rose-400/50 bg-rose-500 hover:bg-rose-400 active:scale-[0.98] text-white font-black text-sm transition-all cursor-pointer shadow-[0_0_20px_rgba(244,63,94,0.4)]"
          >
            <VolumeX className="w-4 h-4" />
            <span>Stop</span>
          </button>
        </div>
      ) : isInterval ? (
        <div className="relative pt-0.5">
          <button
            type="button"
            onClick={onContinueInterval}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-sky-400/50 bg-sky-500 hover:bg-sky-400 active:scale-[0.98] text-slate-950 font-black text-sm transition-all cursor-pointer shadow-[0_0_20px_rgba(56,189,248,0.35)]"
          >
            <Check className="w-4 h-4 stroke-[2.75]" />
            <span>Continue</span>
          </button>
        </div>
      ) : (
        <div className="relative flex flex-col gap-1.5 pt-0.5">
          {/* Row 1: 3 centered quick snooze presets */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-center gap-1.5 text-[9px] font-black uppercase tracking-[0.18em] text-amber-300/70">
              <span>Quick Snooze</span>
              <span className="text-white/25">•</span>
              <span className="font-semibold normal-case tracking-normal text-white/40">This device only</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {quickSnoozeOptions.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => triggerSnooze(mins)}
                  title={`Snooze for ${mins} minutes on this device`}
                  className="flex items-center justify-center gap-1 py-1.5 rounded-lg border border-white/12 bg-white/[0.05] hover:bg-amber-500/20 hover:border-amber-400/45 active:scale-[0.97] text-amber-100 font-bold text-xs transition-all cursor-pointer whitespace-nowrap"
                >
                  <Clock className="w-3 h-3 text-amber-300/80 shrink-0" />
                  <span>{mins} min</span>
                </button>
              ))}
            </div>
          </div>

          {/* Row 2: Centered custom stepper snooze pill */}
          <div className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/30 bg-white/[0.04] px-2 py-1">
            <button
              type="button"
              onClick={() => setSnoozeMins(String(Math.max(1, getClampedSnoozeMins() - 5)))}
              title="Decrease by 5 minutes"
              aria-label="Decrease snooze minutes"
              className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Minus className="w-3 h-3" />
            </button>

            <div className="flex items-center justify-center gap-1 rounded-lg bg-black/40 border border-white/10 focus-within:border-amber-400/70 px-2 py-0.5 transition-colors">
              <input
                type="number"
                min={1}
                max={1440}
                step={1}
                value={snoozeMins}
                onChange={(e) => setSnoozeMins(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerCustomSqueeze();
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                placeholder="10"
                title="Custom snooze minutes (1–1440, this device only)"
                aria-label="Custom snooze minutes"
                className="w-11 bg-transparent text-center text-xs font-mono font-bold text-amber-100 placeholder:text-white/30 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="text-[10.5px] font-bold text-white/50 select-none">min</span>
            </div>

            <button
              type="button"
              onClick={() => setSnoozeMins(String(Math.min(1440, getClampedSnoozeMins() + 5)))}
              title="Increase by 5 minutes"
              aria-label="Increase snooze minutes"
              className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Plus className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={triggerCustomSqueeze}
              title={`Snooze for ${getClampedSnoozeMins()} min on this device`}
              className="group ml-auto flex items-center justify-center gap-1 py-1 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 active:scale-[0.97] text-amber-200 font-bold text-xs transition-all cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3 text-amber-300 group-hover:rotate-12 transition-transform shrink-0" />
              <span>Snooze</span>
            </button>
          </div>

          {/* Row 3: Full-width primary Start Focus */}
          <button
            type="button"
            onClick={onStartFocus}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-4 rounded-xl border border-emerald-400/50 bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-slate-950 font-black text-xs sm:text-sm transition-all cursor-pointer shadow-[0_0_18px_rgba(16,185,129,0.32)]"
          >
            <Play className="w-3.5 h-3.5 fill-slate-950 shrink-0" />
            <span>Start Focus</span>
          </button>
        </div>
      )}
    </div>
  );

  if (isStandaloneWindow) {
    return (
      <div className="w-screen h-screen bg-transparent overflow-hidden">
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
