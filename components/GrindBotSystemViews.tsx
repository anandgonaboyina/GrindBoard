'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check, Plus, Play, Clock, Flame, Trash2, Edit3, Pause, PlayCircle,
  SkipForward, CalendarDays, Trophy, Save, X, Lock, Unlock,
  Timer, Calendar, Settings2, Palette, ArrowRight, CheckCircle2, Target, Upload,
} from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import type {
  GrindTarget,
  GrindTargetCadence,
  GrindCompanionSkin,
  GrindBotAutoOpenMode,
} from '@/store/dashboardStore/types';
import {
  formatCadenceLabel,
  formatDurationHrsMin,
  getLiveTargetUnsavedMins,
  getLocalDateStr,
  getTargetRemainingToday,
  getTargetSpentToday,
  getTargetStreak,
  isTargetCompletedOn,
  isTargetScheduledForDate,
  addDaysToDateKey,
  type ActiveQuestTimerSnapshot,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import {
  AVAILABLE_GRINDBOT_CHARACTERS,
  PENDING_QUOTA_CHARACTERS,
  getCompanionMeta,
} from '@/lib/grindBotCharacters';
import { useBillingStore } from '@/store/billingStore';
import { isDemoSessionActive } from '@/lib/demoSession';
import { ensureGlobalFilePickerListeners, isFilePickerActive, markFilePickerOpen } from '@/lib/filePickerGuard';
import { isTauriDesktop, readCompanionOverlayLayout, saveCompanionOverlayLayout, tauriInvoke } from '@/lib/desktopOverlay';
import { triggerInstantSave } from '@/store/dashboardStore/sync';

/* ───────────────────────── constants & design tokens ───────────────────────── */

const WEEKDAY_BUTTONS = [
  { day: 1, label: 'Monday', short: 'M', medium: 'Mon' },
  { day: 2, label: 'Tuesday', short: 'T', medium: 'Tue' },
  { day: 3, label: 'Wednesday', short: 'W', medium: 'Wed' },
  { day: 4, label: 'Thursday', short: 'T', medium: 'Thu' },
  { day: 5, label: 'Friday', short: 'F', medium: 'Fri' },
  { day: 6, label: 'Saturday', short: 'S', medium: 'Sat' },
  { day: 0, label: 'Sunday', short: 'S', medium: 'Sun' },
];

const CATEGORIES = ['Study', 'Revision', 'DSA', 'Work', 'Habit'];

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/90 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950';

const MODAL_SHELL =
  'pointer-events-auto relative flex flex-col rounded-2xl sm:rounded-3xl border border-slate-800 ring-1 ring-white/10 bg-[#060b16]/98 overflow-hidden';

const BTN_GHOST = `min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${FOCUS_RING}`;

const BTN_PRIMARY = `min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${FOCUS_RING}`;

const ICON_BTN = `min-w-[36px] min-h-[36px] p-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors ${FOCUS_RING}`;

const INPUT_BASE = `bg-slate-950 border border-slate-800 focus:border-sky-400 rounded-xl text-slate-100 placeholder:text-slate-500 outline-none transition-colors ${FOCUS_RING}`;

/* ───────────────────────── helpers ───────────────────────── */

function sanitizeDigits(val: string, maxLen = 3): string {
  return val.replace(/[^0-9]/g, '').slice(0, maxLen);
}

function parseHrsMinInputs(hrsStr: string, minsStr: string, fallbackMins = 25): number {
  const h = parseInt(hrsStr || '0', 10) || 0;
  const m = parseInt(minsStr || '0', 10) || 0;
  const total = h * 60 + m;
  return total > 0 ? Math.min(720, total) : fallbackMins;
}

function formatDeadlineInfo(
  nextDueDate: string | null | undefined,
  todayKey: string
): { label: string; isOverdue: boolean; isToday: boolean } {
  if (!nextDueDate || nextDueDate === todayKey) {
    return { label: 'Due Today', isOverdue: false, isToday: true };
  }
  if (nextDueDate < todayKey) {
    return { label: `Overdue (${nextDueDate})`, isOverdue: true, isToday: false };
  }
  const todayMs = new Date(`${todayKey}T00:00:00`).getTime();
  const dueMs = new Date(`${nextDueDate}T00:00:00`).getTime();
  const diffDays = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return { label: 'Due Tomorrow', isOverdue: false, isToday: false };
  if (diffDays > 1 && diffDays <= 7) return { label: `Due in ${diffDays}d`, isOverdue: false, isToday: false };
  return { label: `Due ${nextDueDate}`, isOverdue: false, isToday: false };
}

function useNow(intervalMs: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function formatCountdownShort(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

interface DeadlineView {
  label: string;
  countdown: string;
  isOverdue: boolean;
  isToday: boolean;
  hasDate: boolean;
}

function getDeadlineView(
  nextDueDate: string | null | undefined,
  todayKey: string,
  now: number | null
): DeadlineView {
  const info = formatDeadlineInfo(nextDueDate, todayKey);
  let countdown = '';
  if (nextDueDate && now !== null) {
    const endMs = new Date(`${nextDueDate}T23:59:59`).getTime();
    countdown = formatCountdownShort(Math.abs(endMs - now));
  }
  return {
    label: info.isOverdue ? 'Overdue' : info.label,
    countdown,
    isOverdue: info.isOverdue,
    isToday: info.isToday,
    hasDate: !!nextDueDate,
  };
}

/* ───────────────────────── shared UI atoms ───────────────────────── */

function DeadlineChip({ view }: { view: DeadlineView }) {
  const text = view.isOverdue
    ? `Overdue${view.countdown ? ` · ${view.countdown}` : ''}`
    : view.countdown
      ? `${view.label} · ${view.countdown}`
      : view.label;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
        view.isOverdue
          ? 'bg-rose-500/12 border-rose-400/30 text-rose-200'
          : 'bg-amber-500/10 border-amber-400/25 text-amber-200/95'
      }`}
    >
      <Calendar className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

/* ───────────────────────── header-ready day countdown ───────────────────────── */

export interface HeaderDayCountdownProps {
  openCount?: number;
  focusLeftMins?: number;
  todayMins?: number;
  dailyGoalMins?: number;
  variant?: 'card' | 'strip';
  className?: string;
}

/** Sleek live day-left telemetry strip designed for the modal header or top of Today view. */
export function HeaderDayCountdown({
  openCount,
  focusLeftMins,
  todayMins,
  dailyGoalMins,
  variant = 'card',
  className = '',
}: HeaderDayCountdownProps) {
  const now = useNow(1000);

  let hh = '--';
  let mm = '--';
  let ss = '--';
  let pctGone = 0;
  let urgent = false;

  if (now !== null) {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    const diffSec = Math.max(0, Math.floor((end - now) / 1000));
    hh = String(Math.floor(diffSec / 3600)).padStart(2, '0');
    mm = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
    ss = String(diffSec % 60).padStart(2, '0');
    pctGone = Math.min(100, Math.max(0, ((now - start) / 86400000) * 100));
    urgent = diffSec < 2 * 3600;
  }

  const pctLeft = Math.max(0, 100 - Math.round(pctGone));
  const hasFocusGoal = typeof todayMins === 'number' && typeof dailyGoalMins === 'number' && dailyGoalMins > 0;
  const focusPct = hasFocusGoal ? Math.min(100, Math.round((todayMins / dailyGoalMins) * 100)) : 0;

  if (variant === 'strip') {
    return (
      <div
        role="timer"
        aria-label={`${hh} hours ${mm} minutes left today`}
        className={`border-b border-slate-800/80 bg-slate-900/35 px-4 sm:px-6 py-2.5 shrink-0 ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {/* Time left today */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  urgent ? 'bg-rose-400 animate-pulse' : 'bg-sky-400'
                }`}
                aria-hidden="true"
              />
              <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                Time left today
              </span>
            </div>
            <span
              className={`font-mono font-bold tabular-nums text-sm sm:text-base tracking-tight ${
                urgent ? 'text-rose-300' : 'text-white'
              }`}
            >
              {hh}:{mm}:{ss}
            </span>
            <div className="hidden sm:flex items-center gap-2">
              <div
                role="progressbar"
                aria-label="Share of today remaining"
                aria-valuenow={pctLeft}
                aria-valuemin={0}
                aria-valuemax={100}
                className="w-20 h-1 rounded-full bg-slate-800 overflow-hidden"
              >
                <div
                  className={`h-full rounded-full transition-all duration-1000 ${
                    urgent ? 'bg-rose-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${pctLeft}%` }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {pctLeft}%
              </span>
            </div>
          </div>

          {/* Focus progress + queue count + cumulative quest time left */}
          <div className="flex items-center flex-wrap gap-2.5 sm:gap-3 text-xs shrink-0">
            {hasFocusGoal && (
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400 hidden sm:inline">Focus</span>
                <span className="font-mono font-semibold tabular-nums text-slate-100">
                  {formatDurationHrsMin(todayMins)}
                  <span className="text-slate-500 font-normal"> / {formatDurationHrsMin(dailyGoalMins)}</span>
                </span>
                <span className="text-[11px] font-mono font-semibold tabular-nums text-emerald-400">
                  {focusPct}%
                </span>
              </div>
            )}

            {typeof openCount === 'number' && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-800/80 border border-slate-700/70 text-[11px] font-mono tabular-nums">
                <span className="text-slate-300 font-semibold">{openCount} open</span>
                {typeof focusLeftMins === 'number' && openCount > 0 && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className={focusLeftMins > 0 ? 'text-sky-300 font-bold' : 'text-emerald-400 font-bold'}>
                      {focusLeftMins > 0 ? `${formatDurationHrsMin(focusLeftMins)} left` : 'Target met'}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="timer"
      aria-label={`${hh} hours ${mm} minutes left today`}
      className={`rounded-2xl border border-slate-800 bg-slate-900/65 px-4 py-2.5 shrink-0 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Timer className={`w-4 h-4 shrink-0 ${urgent ? 'text-rose-400' : 'text-sky-400'}`} aria-hidden="true" />
          <span className="text-[11px] font-medium text-slate-400">Time left today</span>
          <span
            className={`font-mono font-bold tabular-nums text-sm sm:text-base tracking-tight ${
              urgent ? 'text-rose-300' : 'text-white'
            }`}
          >
            {hh}:{mm}:{ss}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {typeof openCount === 'number' && (
            <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-400">
              {openCount} open{focusLeftMins && focusLeftMins > 0 ? ` · ${formatDurationHrsMin(focusLeftMins)}` : ''}
            </span>
          )}
          <div
            role="progressbar"
            aria-label="Share of today remaining"
            aria-valuenow={pctLeft}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-16 sm:w-20 h-1 rounded-full bg-slate-800 overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all duration-1000 ${urgent ? 'bg-rose-400' : 'bg-sky-400'}`}
              style={{ width: `${pctLeft}%` }}
            />
          </div>
          <span className={`text-[11px] font-mono font-semibold tabular-nums ${urgent ? 'text-rose-300' : 'text-slate-400'}`}>
            {pctLeft}%
          </span>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── quick add form & overlay modal ───────────────────────── */

interface QuickAddFormProps {
  defaultWeekdays?: number[];
  onAdded?: () => void;
  onClose?: () => void;
  formIdOverride?: string;
  hideInternalHeader?: boolean;
  hideInternalSubmit?: boolean;
  onTitleChange?: (hasTitle: boolean) => void;
}

export function QuickAddTargetForm({
  defaultWeekdays,
  onAdded,
  onClose,
  formIdOverride,
  hideInternalHeader = false,
  hideInternalSubmit = false,
  onTitleChange,
}: QuickAddFormProps) {
  const addGrindTarget = useDashboardStore((s) => s.addGrindTarget);
  const generatedId = useId();
  const formId = formIdOverride || generatedId;
  const titleInputId = `${formId}-title`;

  const [title, setTitle] = useState('');
  const [cadence, setCadence] = useState<GrindTargetCadence>(defaultWeekdays ? 'weekdays' : 'daily');
  const [weekdays, setWeekdays] = useState<number[]>(defaultWeekdays || [new Date().getDay()]);
  const [intervalDaysStr, setIntervalDaysStr] = useState<string>('3');
  const [category, setCategory] = useState<string>('Study');
  const [hrsStr, setHrsStr] = useState<string>('0');
  const [minsStr, setMinsStr] = useState<string>('25');
  const [dueDate, setDueDate] = useState<string>('');
  const [priority, setPriority] = useState<'high' | 'normal'>('normal');

  useEffect(() => {
    onTitleChange?.(title.trim().length > 0);
  }, [title, onTitleChange]);

  const toggleWeekday = (d: number) => {
    setWeekdays((prev) =>
      prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    const intervalNum = Math.max(1, parseInt(intervalDaysStr || '3', 10) || 3);
    const totalMins = parseHrsMinInputs(hrsStr, minsStr, 25);

    addGrindTarget({
      title: trimmed,
      cadence,
      weekdays: cadence === 'weekdays' ? weekdays : undefined,
      intervalDays: cadence === 'interval' ? intervalNum : undefined,
      spacedStepIndex: cadence === 'spaced' ? 0 : undefined,
      nextDueDate: dueDate || undefined,
      category,
      priority,
      durationMins: totalMins,
      paused: false,
    });
    setTitle('');
    setDueDate('');
    if (onAdded) onAdded();
  };

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      aria-label="Create new quest"
      className={
        hideInternalHeader
          ? 'flex flex-col gap-4'
          : 'rounded-2xl border border-slate-800 bg-slate-900/65 p-4 flex flex-col gap-4 shrink-0'
      }
    >
      {!hideInternalHeader && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-white flex items-center gap-2">
            <Plus className="w-4 h-4 text-sky-400" aria-hidden="true" />
            New quest
          </span>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close add quest form" className={ICON_BTN}>
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div>
        <label
          htmlFor={titleInputId}
          className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5"
        >
          Quest objective
        </label>
        <textarea
          id={titleInputId}
          rows={2}
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="What will you ship today? (e.g. Solve 3 Graph problems)"
          className={`w-full px-3.5 py-2.5 text-sm resize-none leading-snug ${INPUT_BASE}`}
        />
      </div>

      <div>
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
          Repeat cadence
        </span>
        <div
          role="radiogroup"
          aria-label="Quest cadence"
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
        >
          {(
            [
              { id: 'daily', label: 'Daily' },
              { id: 'weekdays', label: 'Weekdays' },
              { id: 'interval', label: 'Every N days' },
              { id: 'spaced', label: 'Spaced' },
            ] as const
          ).map((opt) => {
            const selected = cadence === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setCadence(opt.id)}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl font-semibold text-xs border transition-colors cursor-pointer ${FOCUS_RING} ${
                  selected
                    ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {cadence === 'weekdays' && (
        <div role="group" aria-label="Select active weekdays" className="grid grid-cols-7 gap-1.5">
          {WEEKDAY_BUTTONS.map((w) => {
            const active = weekdays.includes(w.day);
            return (
              <button
                key={w.day}
                type="button"
                aria-label={w.label}
                aria-pressed={active}
                onClick={() => toggleWeekday(w.day)}
                className={`min-h-[38px] rounded-xl font-bold border text-xs cursor-pointer transition-colors ${FOCUS_RING} ${
                  active
                    ? 'bg-sky-400 text-slate-950 border-sky-300'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700'
                }`}
              >
                {w.medium}
              </button>
            );
          })}
        </div>
      )}

      {cadence === 'interval' && (
        <div className="flex items-center gap-2.5 min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-800 bg-slate-900/60 text-xs">
          <label htmlFor={`${formId}-interval`} className="text-slate-300 font-medium">
            Repeat every
          </label>
          <input
            id={`${formId}-interval`}
            type="text"
            inputMode="numeric"
            value={intervalDaysStr}
            onChange={(e) => setIntervalDaysStr(sanitizeDigits(e.target.value, 2))}
            className={`w-12 py-1 text-center text-sky-200 font-bold ${INPUT_BASE}`}
            placeholder="3"
          />
          <span className="text-slate-300 font-medium">days</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div
          role="group"
          aria-label="Target focus duration"
          className="flex items-center justify-between gap-2 min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-900/60"
        >
          <span className="text-xs text-slate-300 font-medium flex items-center gap-1.5 shrink-0">
            <Clock className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            Focus time
          </span>
          <div className="flex items-center gap-1">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Target hours"
              value={hrsStr}
              onChange={(e) => setHrsStr(sanitizeDigits(e.target.value, 2))}
              className={`w-9 py-1 text-center text-white font-mono font-bold ${INPUT_BASE}`}
              placeholder="0"
            />
            <span className="text-slate-500">h</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Target minutes"
              value={minsStr}
              onChange={(e) => setMinsStr(sanitizeDigits(e.target.value, 3))}
              className={`w-10 py-1 text-center text-white font-mono font-bold ${INPUT_BASE}`}
              placeholder="25"
            />
            <span className="text-slate-500">m</span>
          </div>
        </div>

        <label
          htmlFor={`${formId}-deadline`}
          className="flex items-center justify-between gap-2 min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-900/60 cursor-pointer"
        >
          <span className="text-xs text-slate-300 font-medium flex items-center gap-1.5 shrink-0">
            <Calendar className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            Deadline
          </span>
          <input
            id={`${formId}-deadline`}
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className={`bg-transparent text-xs text-white font-semibold outline-none min-w-0 text-right [color-scheme:dark] ${FOCUS_RING}`}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <select
          aria-label="Quest category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className={`min-h-[42px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${INPUT_BASE}`}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c} className="bg-slate-900 text-white">
              {c}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-pressed={priority === 'high'}
          onClick={() => setPriority((p) => (p === 'high' ? 'normal' : 'high'))}
          className={`min-h-[42px] px-3 py-1.5 rounded-xl font-semibold text-xs border cursor-pointer transition-colors ${FOCUS_RING} ${
            priority === 'high'
              ? 'bg-amber-500/15 border-amber-400/55 text-amber-200'
              : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
          }`}
        >
          {priority === 'high' ? '★ High priority' : '☆ Normal priority'}
        </button>
      </div>

      {!hideInternalSubmit && (
        <button
          type="submit"
          disabled={!title.trim()}
          className={`w-full min-h-[42px] ${BTN_PRIMARY} disabled:opacity-40 disabled:cursor-not-allowed`}
        >
          <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
          <span>Save quest</span>
        </button>
      )}
    </form>
  );
}

export function AddQuestModal({
  isOpen,
  defaultWeekdays,
  onClose,
}: {
  isOpen: boolean;
  defaultWeekdays?: number[];
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [canSubmit, setCanSubmit] = useState(false);
  const formId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10060] pointer-events-none bg-transparent flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Add new quest"
    >
      <div
        data-overlay-interactive="true"
        className={`${MODAL_SHELL} w-full max-w-lg max-h-[90dvh]`}
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <Plus className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-bold text-white leading-tight">New quest</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close add quest modal" className={ICON_BTN}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-4 sm:px-5 py-4">
          <QuickAddTargetForm
            key={defaultWeekdays ? defaultWeekdays.join(',') : 'default'}
            formIdOverride={formId}
            defaultWeekdays={defaultWeekdays}
            hideInternalHeader
            hideInternalSubmit
            onTitleChange={setCanSubmit}
            onAdded={onClose}
            onClose={onClose}
          />
        </div>

        <div className="flex items-center justify-end gap-2 px-4 sm:px-5 py-3.5 border-t border-slate-800/80 bg-slate-950 shrink-0">
          <button type="button" onClick={onClose} className={BTN_GHOST}>
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={!canSubmit}
            className={`${BTN_PRIMARY} px-5 disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
            <span>Save quest</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function CompletedQuestsModal({
  isOpen,
  onClose,
  todayKey,
  completedToday,
  onUndo,
}: {
  isOpen: boolean;
  onClose: () => void;
  todayKey: string;
  completedToday: GrindTarget[];
  onUndo: (id: string, dateKey: string) => void;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10060] pointer-events-none bg-transparent flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Completed quests today"
    >
      <div
        data-overlay-interactive="true"
        className={`${MODAL_SHELL} w-full max-w-lg max-h-[85dvh]`}
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-bold text-white leading-tight">
              Completed today
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {completedToday.length}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close completed quests" className={ICON_BTN}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar p-4 sm:p-5">
          {completedToday.length === 0 ? (
            <p className="text-center py-8 text-xs text-slate-400">No quests completed yet today.</p>
          ) : (
            <ul className="rounded-2xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/70">
              {completedToday.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      aria-label={`Undo completion for "${item.title}"`}
                      onClick={() => onUndo(item.id, todayKey)}
                      className={`w-6 h-6 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${FOCUS_RING}`}
                      title="Reopen quest"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                    </button>
                    <span className="text-slate-300 line-through truncate">{item.title}</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {formatDurationHrsMin(item.durationMins || 25)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end px-4 sm:px-5 py-3 border-t border-slate-800/80 bg-slate-950 shrink-0">
          <button type="button" onClick={onClose} className={`${BTN_PRIMARY} px-5`}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ───────────────────────── today: main view ───────────────────────── */

interface TodaySystemViewProps {
  todayKey: string;
  pendingToday: GrindTarget[];
  completedToday: GrindTarget[];
  spotlightId: string | null;
  onSelectSpotlight: (id: string) => void;
  onStartFocus: (target: GrindTarget) => void;
  activeTimerSnapshot?: ActiveQuestTimerSnapshot | null;
  nowMs?: number;
  /** Set true once HeaderDayCountdown is mounted in the parent modal header. */
  hideCountdown?: boolean;
}

export function TodaySystemView({
  todayKey,
  pendingToday,
  completedToday,
  spotlightId,
  onSelectSpotlight,
  onStartFocus,
  activeTimerSnapshot = null,
  nowMs,
  hideCountdown = false,
}: TodaySystemViewProps) {
  const { toggleGrindTargetToday, snoozeGrindTargetToDate } = useDashboardStore();
  const now = useNow(30000);
  const liveNowMs = nowMs ?? now ?? Date.now();
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [completedModalOpen, setCompletedModalOpen] = useState(false);

  const spotlight = pendingToday.find((t) => t.id === spotlightId) || pendingToday[0] || null;
  const sideQueue = spotlight ? pendingToday.filter((t) => t.id !== spotlight.id) : [];

  const getLiveExtra = (id: string) =>
    getLiveTargetUnsavedMins(id, activeTimerSnapshot, liveNowMs);

  const focusLeftMins = useMemo(
    () =>
      pendingToday.reduce(
        (sum, t) => sum + getTargetRemainingToday(t, todayKey, getLiveTargetUnsavedMins(t.id, activeTimerSnapshot, liveNowMs)),
        0
      ),
    [pendingToday, todayKey, activeTimerSnapshot, liveNowMs]
  );

  const sideQueueLeftMins = useMemo(
    () =>
      sideQueue.reduce(
        (sum, t) => sum + getTargetRemainingToday(t, todayKey, getLiveTargetUnsavedMins(t.id, activeTimerSnapshot, liveNowMs)),
        0
      ),
    [sideQueue, todayKey, activeTimerSnapshot, liveNowMs]
  );

  const spotlightLiveExtra = spotlight ? getLiveExtra(spotlight.id) : 0;
  const spotlightBase = spotlight ? Math.max(1, Number(spotlight.durationMins) || 25) : 25;
  const spotlightSpent = spotlight ? getTargetSpentToday(spotlight, todayKey, spotlightLiveExtra) : 0;
  const spotlightRemaining = spotlight ? getTargetRemainingToday(spotlight, todayKey, spotlightLiveExtra) : 0;
  const spotlightPct = Math.min(100, Math.round((spotlightSpent / spotlightBase) * 100));
  const spotlightDeadline = spotlight ? getDeadlineView(spotlight.nextDueDate, todayKey, now) : null;
  const spotlightStreak = spotlight ? getTargetStreak(spotlight, todayKey) : 0;
  const spotlightIndex = spotlight
    ? Math.max(1, pendingToday.findIndex((t) => t.id === spotlight.id) + 1)
    : 1;

  return (
    <div className="flex-1 min-h-0 h-full overflow-y-auto overscroll-contain md:overflow-hidden custom-scrollbar flex flex-col gap-4 sm:gap-5">
      {!hideCountdown && (
        <HeaderDayCountdown openCount={pendingToday.length} focusLeftMins={focusLeftMins} />
      )}

      {spotlight && spotlightDeadline ? (
        <div className="flex flex-col gap-4 sm:gap-5 md:grid md:grid-cols-12 md:grid-rows-[minmax(0,1fr)] md:flex-1 md:min-h-0 md:overflow-hidden">
          {/* ── Active quest Hero card (7 cols, airy hierarchy, zero internal scroll) ── */}
          <section
            aria-label="Active priority quest"
            className="md:col-span-7 flex flex-col justify-between gap-6 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 lg:p-7 shrink-0 md:shrink md:h-full"
          >
            <div className="flex flex-col gap-5">
              {/* Quiet eyebrow row: signal state + counter */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center flex-wrap gap-2.5 min-w-0 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider text-sky-400">
                    <span className="w-2 h-2 rounded-full bg-sky-400" aria-hidden="true" />
                    Active quest
                  </span>
                  {spotlight.priority === 'high' && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 font-semibold text-[11px] text-amber-300">
                      ★ High
                    </span>
                  )}
                  {spotlightStreak > 0 && (
                    <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-slate-300 tabular-nums">
                      <Flame className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                      {spotlightStreak}d
                    </span>
                  )}
                </div>

                <span className="text-xs font-mono font-semibold text-slate-400 bg-slate-950/60 border border-slate-800 px-2 py-0.5 rounded-lg shrink-0 tabular-nums">
                  {spotlightIndex} / {pendingToday.length}
                </span>
              </div>

              {/* Hero title */}
              <h3 className="text-xl sm:text-2xl lg:text-[26px] font-bold tracking-tight text-white break-words leading-snug line-clamp-3">
                {spotlight.title}
              </h3>

              {/* Clear 3-stat progress breakdown */}
              <div className="flex flex-col gap-3 rounded-xl border border-slate-800/80 bg-slate-950/50 p-4">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Remaining
                    </p>
                    <p
                      className={`mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums ${
                        spotlightRemaining === 0 ? 'text-emerald-400' : 'text-white'
                      }`}
                    >
                      {spotlightRemaining > 0 ? formatDurationHrsMin(spotlightRemaining) : '0m'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Logged
                    </p>
                    <p className="mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums text-sky-300">
                      {formatDurationHrsMin(spotlightSpent)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Target
                    </p>
                    <p className="mt-0.5 text-base sm:text-lg font-mono font-bold tabular-nums text-slate-300">
                      {formatDurationHrsMin(spotlightBase)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <div
                    role="progressbar"
                    aria-label="Quest focus progress today"
                    aria-valuenow={spotlightPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        spotlightPct >= 100 ? 'bg-emerald-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${Math.max(spotlightPct, spotlightSpent > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                  <span className="text-xs font-mono font-bold text-sky-300 tabular-nums shrink-0 w-9 text-right">
                    {spotlightPct}%
                  </span>
                </div>

                {(spotlightDeadline.hasDate || spotlightDeadline.isOverdue) && (
                  <div className="flex items-center gap-2 text-xs pt-1 border-t border-slate-800/70">
                    <Calendar
                      className={`w-3.5 h-3.5 shrink-0 ${
                        spotlightDeadline.isOverdue ? 'text-rose-400' : 'text-amber-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span className={spotlightDeadline.isOverdue ? 'text-rose-300 font-medium' : 'text-slate-300'}>
                      {spotlightDeadline.label}
                    </span>
                    {spotlightDeadline.countdown && (
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          spotlightDeadline.isOverdue ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        · {spotlightDeadline.countdown}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Decisive action bar */}
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 pt-4 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => toggleGrindTargetToday(spotlight.id, todayKey)}
                className={`col-span-2 sm:flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${FOCUS_RING}`}
              >
                <Check className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
                <span>Complete</span>
              </button>
              <button
                type="button"
                onClick={() => onStartFocus(spotlight)}
                className={`min-h-[42px] sm:flex-1 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${FOCUS_RING}`}
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Focus {formatDurationHrsMin(spotlightRemaining > 0 ? spotlightRemaining : spotlightBase)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => snoozeGrindTargetToDate(spotlight.id, addDaysToDateKey(todayKey, 1))}
                className={`min-h-[42px] px-3.5 ${BTN_GHOST}`}
                title="Move to tomorrow"
              >
                <SkipForward className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Tomorrow</span>
              </button>
            </div>
          </section>

          {/* ── Up next queue (5 cols, scannable hairline rows, smooth inner scroll) ── */}
          <section
            aria-label="Up next"
            className="md:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/45 flex flex-col md:min-h-0 md:h-full md:overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-800/80 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200 truncate">
                  Up next
                </h3>
                <span className="text-[11px] font-mono font-semibold text-slate-400 bg-slate-800/80 px-1.5 py-0.5 rounded-md tabular-nums">
                  {sideQueue.length}
                </span>
                {sideQueueLeftMins > 0 && (
                  <span className="text-[11px] font-mono font-semibold text-sky-300 tabular-nums whitespace-nowrap">
                    · {formatDurationHrsMin(sideQueueLeftMins)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {completedToday.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCompletedModalOpen(true)}
                    title="View completed quests today"
                    className={`min-h-[32px] px-2.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-emerald-400 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${FOCUS_RING}`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{completedToday.length}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className={`min-h-[32px] px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors ${FOCUS_RING}`}
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="md:flex-1 md:min-h-0 md:overflow-y-auto overscroll-contain custom-scrollbar">
              {sideQueue.length === 0 ? (
                <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center px-4 py-8">
                  <CheckCircle2 className="w-5 h-5 text-slate-600 mb-2" aria-hidden="true" />
                  <p className="text-xs text-slate-400">Final quest for today.</p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {sideQueue.map((item) => {
                    const liveExtra = getLiveExtra(item.id);
                    const spent = getTargetSpentToday(item, todayKey, liveExtra);
                    const rem = getTargetRemainingToday(item, todayKey, liveExtra);
                    const dl = getDeadlineView(item.nextDueDate, todayKey, now);
                    return (
                      <li key={item.id}>
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={`Make "${item.title}" the active quest`}
                          onClick={() => onSelectSpotlight(item.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectSpotlight(item.id);
                            }
                          }}
                          className={`group flex items-center gap-3 px-4 py-3.5 hover:bg-slate-800/45 cursor-pointer transition-colors ${FOCUS_RING}`}
                        >
                          <button
                            type="button"
                            aria-label={`Mark "${item.title}" as completed`}
                            title="Mark done"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGrindTargetToday(item.id, todayKey);
                            }}
                            className={`w-6 h-6 rounded-lg border border-slate-700 bg-slate-950 hover:bg-emerald-500/20 hover:border-emerald-400 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${FOCUS_RING}`}
                          >
                            <Check
                              className="w-3.5 h-3.5 text-transparent group-hover:text-emerald-300 transition-colors"
                              aria-hidden="true"
                            />
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-[13px] font-medium text-slate-100 group-hover:text-white leading-snug break-words line-clamp-2">
                              {item.priority === 'high' && (
                                <span className="text-amber-400 mr-1">★</span>
                              )}
                              {item.title}
                            </p>
                            <div className="flex items-center flex-wrap gap-2 mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                              <span className={rem === 0 ? 'text-emerald-400 font-semibold' : 'text-sky-300 font-semibold'}>
                                {rem > 0 ? `${formatDurationHrsMin(rem)} left` : 'Met'}
                              </span>
                              {spent > 0 && (
                                <span className="text-slate-500">
                                  ({formatDurationHrsMin(spent)} done)
                                </span>
                              )}
                              {item.nextDueDate && (
                                <DeadlineChip view={dl} />
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            aria-label={`Start focus timer for "${item.title}"`}
                            title="Start focus timer"
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartFocus(item);
                            }}
                            className={`w-8 h-8 rounded-lg bg-sky-400/10 hover:bg-sky-400 text-sky-300 hover:text-slate-950 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${FOCUS_RING}`}
                          >
                            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      ) : (
        <section
          aria-label="All quests completed"
          className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-10 text-center flex flex-col items-center justify-center gap-3 md:flex-1 shrink-0"
        >
          <Trophy className="w-7 h-7 text-emerald-400" aria-hidden="true" />
          <h3 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            {completedToday.length > 0
              ? `All ${completedToday.length} quests for today are done.`
              : 'No quests scheduled for today.'}
          </h3>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
            {completedToday.length > 0 && (
              <button type="button" onClick={() => setCompletedModalOpen(true)} className={BTN_GHOST}>
                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <span>Completed ({completedToday.length})</span>
              </button>
            )}
            <button type="button" onClick={() => setAddModalOpen(true)} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
              <span>Add quest</span>
            </button>
          </div>
        </section>
      )}

      <AddQuestModal isOpen={addModalOpen} onClose={() => setAddModalOpen(false)} />
      <CompletedQuestsModal
        isOpen={completedModalOpen}
        onClose={() => setCompletedModalOpen(false)}
        todayKey={todayKey}
        completedToday={completedToday}
        onUndo={toggleGrindTargetToday}
      />
    </div>
  );
}

/* ───────────────────────── weekly planner ───────────────────────── */

export function WeeklyPlannerView({ todayKey }: { todayKey: string }) {
  const { grindTargets } = useDashboardStore();
  const now = useNow(60000);
  const todayWd = new Date().getDay();
  const [selectedDay, setSelectedDay] = useState<number>(todayWd);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const active = (grindTargets || []).filter((t) => !t.paused);
  const dailyTargets = active.filter((t) => t.cadence === 'daily');
  const repeatingTargets = active.filter((t) => t.cadence === 'interval' || t.cadence === 'spaced');
  const itemsFor = (day: number) =>
    active.filter((t) => t.cadence === 'weekdays' && (t.weekdays || []).includes(day));

  const selectedMeta = WEEKDAY_BUTTONS.find((w) => w.day === selectedDay) || WEEKDAY_BUTTONS[0];
  const selectedItems = itemsFor(selectedDay);
  const repeatingCount = dailyTargets.length + repeatingTargets.length;

  return (
    <div className="flex flex-col gap-3.5 flex-1 min-h-0 h-full overflow-hidden">
      {/* Unboxed header strip */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm sm:text-base font-bold text-white truncate">Week plan</h2>
          <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
            {repeatingCount} repeating · {selectedItems.length} on {selectedMeta.medium}
          </span>
        </div>
        <button type="button" onClick={() => setAddModalOpen(true)} className={`${BTN_PRIMARY} shrink-0`}>
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
          <span>Add to {selectedMeta.medium}</span>
        </button>
      </div>

      {/* Repeating quests strip (only when present, no nested card box) */}
      {repeatingCount > 0 && (
        <div
          aria-label="Repeating quests"
          className="flex items-center gap-1.5 flex-wrap max-h-16 overflow-y-auto overscroll-contain custom-scrollbar shrink-0"
        >
          <span className="text-[11px] font-medium text-slate-500 mr-1">Repeating:</span>
          {dailyTargets.map((t) => (
            <span
              key={t.id}
              className="text-[11px] px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 font-medium"
            >
              {t.title} · Daily
            </span>
          ))}
          {repeatingTargets.map((t) => (
            <span
              key={t.id}
              className="text-[11px] px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 font-medium"
            >
              {t.title} · {formatCadenceLabel(t)}
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-col md:grid md:grid-cols-12 gap-3.5 flex-1 min-h-0 overflow-hidden">
        <div
          role="tablist"
          aria-label="Select weekday"
          className="grid grid-cols-7 gap-1 md:col-span-4 lg:col-span-3 md:flex md:flex-col md:gap-1.5 shrink-0"
        >
          {WEEKDAY_BUTTONS.map((w) => {
            const isSelected = w.day === selectedDay;
            const isToday = w.day === todayWd;
            const count = itemsFor(w.day).length;
            return (
              <button
                key={w.day}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={`${w.label}, ${count} quests`}
                onClick={() => setSelectedDay(w.day)}
                className={`min-h-[44px] md:min-h-[40px] md:px-3 py-1 rounded-xl border cursor-pointer transition-colors flex flex-col md:flex-row items-center justify-center md:justify-between gap-0.5 ${FOCUS_RING} ${
                  isSelected
                    ? 'bg-sky-400 text-slate-950 border-sky-300 font-bold'
                    : isToday
                      ? 'bg-slate-900 text-sky-300 border-sky-400/35 font-semibold'
                      : 'bg-slate-900/50 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700 font-medium'
                }`}
              >
                <span className="text-xs flex items-center gap-1.5">
                  <span className="md:hidden">{w.medium}</span>
                  <span className="hidden md:inline">{w.label}</span>
                  {isToday && (
                    <span
                      className={`hidden md:inline text-[10px] px-1.5 py-0.5 rounded font-bold ${
                        isSelected ? 'bg-slate-950/20 text-slate-950' : 'bg-sky-400/15 text-sky-300'
                      }`}
                    >
                      Today
                    </span>
                  )}
                </span>
                <span
                  className={`font-mono text-[11px] font-bold tabular-nums ${
                    isSelected ? 'text-slate-950/80' : count > 0 ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <section
          aria-label={`${selectedMeta.label} quests`}
          className="md:col-span-8 lg:col-span-9 rounded-2xl border border-slate-800 bg-slate-900/45 flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800/80 shrink-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span>{selectedMeta.label}</span>
              {selectedDay === todayWd && (
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                  Today
                </span>
              )}
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">{selectedItems.length} scheduled</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar">
            {selectedItems.length === 0 ? (
              <div className="h-full min-h-[140px] flex items-center justify-center p-8 text-center">
                <p className="text-xs text-slate-400">
                  No weekday quests on {selectedMeta.label}.
                  {repeatingCount > 0 ? ' Repeating quests still run.' : ''}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-800/70">
                {selectedItems.map((t) => {
                  const doneToday = selectedDay === todayWd && isTargetCompletedOn(t, todayKey);
                  const dl = getDeadlineView(t.nextDueDate, todayKey, now);
                  return (
                    <li
                      key={`${selectedDay}-${t.id}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {doneToday && (
                          <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        )}
                        <span
                          className={`text-xs sm:text-sm font-medium break-words leading-snug ${
                            doneToday ? 'text-slate-400 line-through' : 'text-slate-100'
                          }`}
                        >
                          {t.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs font-mono tabular-nums text-slate-400">
                        <span>{formatDurationHrsMin(t.durationMins || 25)}</span>
                        {t.nextDueDate && <DeadlineChip view={dl} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      <AddQuestModal
        isOpen={addModalOpen}
        defaultWeekdays={[selectedDay]}
        onClose={() => setAddModalOpen(false)}
      />
    </div>
  );
}

/* ───────────────────────── manage view ───────────────────────── */

export interface ManageAndStyleViewProps {
  todayKey?: string;
  onStartFocus?: (target: GrindTarget) => void;
  activeTimerSnapshot?: ActiveQuestTimerSnapshot | null;
  nowMs?: number;
}

export function ManageAndStyleView({
  todayKey,
  onStartFocus,
  activeTimerSnapshot = null,
  nowMs,
}: ManageAndStyleViewProps) {
  const {
    grindTargets,
    updateGrindTarget,
    deleteGrindTarget,
  } = useDashboardStore();

  const resolvedTodayKey = todayKey || getLocalDateStr();
  const liveNowMs = nowMs ?? Date.now();

  const [questFilter, setQuestFilter] = useState<'open' | 'all' | 'paused'>('open');
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCadence, setEditCadence] = useState<GrindTargetCadence>('daily');
  const [editWeekdays, setEditWeekdays] = useState<number[]>([1, 3, 5]);
  const [editIntervalStr, setEditIntervalStr] = useState<string>('3');
  const [editHrsStr, setEditHrsStr] = useState<string>('0');
  const [editMinsStr, setEditMinsStr] = useState<string>('25');
  const [editDueDate, setEditDueDate] = useState<string>('');

  const { openTodayCount, pausedCount, totalRemainingTodayMins, displayedTargets } = useMemo(() => {
    const all = grindTargets || [];
    let openCount = 0;
    let pCount = 0;
    let remainingSum = 0;

    const scored = all.map((t) => {
      const scheduled = !t.paused && isTargetScheduledForDate(t, resolvedTodayKey);
      const done = isTargetCompletedOn(t, resolvedTodayKey);
      const liveExtra = getLiveTargetUnsavedMins(t.id, activeTimerSnapshot, liveNowMs);
      const rem = scheduled && !done ? getTargetRemainingToday(t, resolvedTodayKey, liveExtra) : 0;
      if (t.paused) pCount += 1;
      if (scheduled && !done) {
        openCount += 1;
        remainingSum += rem;
      }
      const rank = t.paused ? 3 : scheduled && !done ? 0 : !done ? 1 : 2;
      return { t, scheduled, done, rem, rank };
    });

    const filtered = (
      questFilter === 'open'
        ? scored.filter((item) => item.scheduled && !item.done)
        : questFilter === 'paused'
          ? scored.filter((item) => Boolean(item.t.paused))
          : scored
    )
      .slice()
      .sort((a, b) => a.rank - b.rank || b.rem - a.rem);

    return {
      openTodayCount: openCount,
      pausedCount: pCount,
      totalRemainingTodayMins: remainingSum,
      displayedTargets: filtered.map((item) => item.t),
    };
  }, [grindTargets, questFilter, resolvedTodayKey, activeTimerSnapshot, liveNowMs]);

  const startEdit = (t: GrindTarget) => {
    const base = Math.max(1, t.durationMins || 25);
    setEditingId(t.id);
    setEditTitle(t.title);
    setEditCadence(t.cadence);
    setEditWeekdays(t.weekdays || [1, 3, 5]);
    setEditIntervalStr(String(t.intervalDays || 3));
    setEditHrsStr(String(Math.floor(base / 60)));
    setEditMinsStr(String(base % 60));
    setEditDueDate(t.nextDueDate || '');
  };

  const saveEdit = (id: string) => {
    if (!editTitle.trim()) return;
    const totalMins = parseHrsMinInputs(editHrsStr, editMinsStr, 25);
    const intervalNum = Math.max(1, parseInt(editIntervalStr || '3', 10) || 3);
    updateGrindTarget(id, {
      title: editTitle.trim(),
      cadence: editCadence,
      weekdays: editCadence === 'weekdays' ? editWeekdays : undefined,
      intervalDays: editCadence === 'interval' ? intervalNum : undefined,
      durationMins: totalMins,
      nextDueDate: editDueDate || undefined,
    });
    setEditingId(null);
  };

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 h-full overflow-hidden">
      {/* Clean summary & filter toolbar (no duplicate companion settings) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div
            role="tablist"
            aria-label="Filter quest list"
            className="inline-flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800"
          >
            {(
              [
                { id: 'open', label: `Open (${openTodayCount})` },
                { id: 'all', label: `All (${(grindTargets || []).length})` },
                ...(pausedCount > 0 ? [{ id: 'paused' as const, label: `Paused (${pausedCount})` }] : []),
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={questFilter === tab.id}
                onClick={() => setQuestFilter(tab.id)}
                className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                  questFilter === tab.id
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/10 border border-sky-400/25 text-xs font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
            <span className={totalRemainingTodayMins > 0 ? 'text-sky-200 font-bold' : 'text-emerald-400 font-bold'}>
              {totalRemainingTodayMins > 0 ? `${formatDurationHrsMin(totalRemainingTodayMins)} left today` : 'All caught up'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className={`${BTN_PRIMARY} self-start sm:self-auto`}
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
          <span>New quest</span>
        </button>
      </div>

      {/* Scrollable quest catalog */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar rounded-2xl border border-slate-800 bg-slate-900/45">
        <section aria-label="Quests" className="divide-y divide-slate-800/70">
          {displayedTargets.length === 0 ? (
            <div className="p-10 text-center flex flex-col items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-slate-600" aria-hidden="true" />
              <p className="text-xs sm:text-sm text-slate-400">
                {questFilter === 'open' && (grindTargets || []).length > 0
                  ? 'All quests scheduled for today are done.'
                  : questFilter === 'paused'
                    ? 'No paused quests.'
                    : 'No quests yet. Add your first quest to get started.'}
              </p>
              {questFilter !== 'all' && (grindTargets || []).length > 0 && (
                <button type="button" onClick={() => setQuestFilter('all')} className={BTN_GHOST}>
                  View all ({(grindTargets || []).length})
                </button>
              )}
            </div>
          ) : (
            displayedTargets.map((t) => {
              const isScheduledToday = !t.paused && isTargetScheduledForDate(t, resolvedTodayKey);
              const isDoneToday = isTargetCompletedOn(t, resolvedTodayKey);
              const liveExtra = getLiveTargetUnsavedMins(t.id, activeTimerSnapshot, liveNowMs);
              const spentMins = getTargetSpentToday(t, resolvedTodayKey, liveExtra);
              const targetMins = Math.max(1, t.durationMins || 25);
              const remainingMins = isScheduledToday ? getTargetRemainingToday(t, resolvedTodayKey, liveExtra) : 0;
              const progressPct = isScheduledToday
                ? Math.min(100, Math.round((spentMins / targetMins) * 100))
                : 0;

              return (
                <div
                  key={t.id}
                  className={`p-3.5 sm:px-4 sm:py-3.5 flex flex-col gap-2.5 transition-colors ${
                    t.paused ? 'opacity-60' : 'hover:bg-slate-800/35'
                  }`}
                >
                  {editingId === t.id ? (
                    <div className="flex flex-col gap-3">
                      <textarea
                        rows={2}
                        aria-label="Edit quest title"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            saveEdit(t.id);
                          }
                        }}
                        className={`w-full px-3 py-2 text-sm resize-none leading-snug ${INPUT_BASE}`}
                      />

                      <div
                        role="radiogroup"
                        aria-label="Edit quest cadence"
                        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                      >
                        {(['daily', 'weekdays', 'interval', 'spaced'] as const).map((c) => {
                          const selected = editCadence === c;
                          return (
                            <button
                              key={c}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => setEditCadence(c)}
                              className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold capitalize cursor-pointer transition-colors ${FOCUS_RING} ${
                                selected
                                  ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                              }`}
                            >
                              {c}
                            </button>
                          );
                        })}
                      </div>

                      {editCadence === 'weekdays' && (
                        <div
                          role="group"
                          aria-label="Edit active weekdays"
                          className="grid grid-cols-7 gap-1"
                        >
                          {WEEKDAY_BUTTONS.map((w) => {
                            const active = editWeekdays.includes(w.day);
                            return (
                              <button
                                key={w.day}
                                type="button"
                                aria-label={w.label}
                                aria-pressed={active}
                                onClick={() =>
                                  setEditWeekdays((prev) =>
                                    prev.includes(w.day)
                                      ? prev.length > 1
                                        ? prev.filter((x) => x !== w.day)
                                        : prev
                                      : [...prev, w.day]
                                  )
                                }
                                className={`min-h-[36px] rounded-xl border text-xs font-bold cursor-pointer ${FOCUS_RING} ${
                                  active
                                    ? 'bg-sky-400 text-slate-950 border-sky-300'
                                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                                }`}
                              >
                                {w.medium}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {editCadence === 'interval' && (
                          <div className="flex items-center gap-1.5 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-800 bg-slate-950">
                            <span className="text-slate-400">Every</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label="Edit repeat interval in days"
                              value={editIntervalStr}
                              onChange={(e) => setEditIntervalStr(sanitizeDigits(e.target.value, 2))}
                              className={`w-10 py-0.5 text-center font-bold ${INPUT_BASE}`}
                            />
                            <span className="text-slate-400">days</span>
                          </div>
                        )}

                        <div
                          role="group"
                          aria-label="Edit target duration"
                          className="flex items-center gap-1.5 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-800 bg-slate-950"
                        >
                          <Clock className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="Edit target hours"
                            value={editHrsStr}
                            onChange={(e) => setEditHrsStr(sanitizeDigits(e.target.value, 2))}
                            className={`w-8 py-0.5 text-center font-mono font-bold ${INPUT_BASE}`}
                          />
                          <span className="text-slate-400">h</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="Edit target minutes"
                            value={editMinsStr}
                            onChange={(e) => setEditMinsStr(sanitizeDigits(e.target.value, 3))}
                            className={`w-9 py-0.5 text-center font-mono font-bold ${INPUT_BASE}`}
                          />
                          <span className="text-slate-400">m</span>
                        </div>

                        <label className="flex items-center gap-1.5 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-800 bg-slate-950 cursor-pointer">
                          <Calendar className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                          <input
                            type="date"
                            aria-label="Edit deadline date"
                            value={editDueDate}
                            onChange={(e) => setEditDueDate(e.target.value)}
                            className={`bg-transparent text-xs text-white font-semibold outline-none [color-scheme:dark] ${FOCUS_RING}`}
                          />
                        </label>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                        <button type="button" onClick={() => setEditingId(null)} className={BTN_GHOST}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(t.id)}
                          className={`min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <Save className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span
                            className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                              t.paused
                                ? 'bg-amber-400'
                                : isDoneToday
                                  ? 'bg-emerald-400'
                                  : isScheduledToday
                                    ? 'bg-sky-400'
                                    : 'bg-slate-600'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white break-words leading-snug">
                              {t.priority === 'high' && (
                                <span className="text-amber-400 mr-1.5">★</span>
                              )}
                              {t.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-xs text-slate-400">
                              {t.paused ? (
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 font-semibold text-[11px]">
                                  Paused
                                </span>
                              ) : isDoneToday ? (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-semibold text-[11px]">
                                  Completed
                                </span>
                              ) : isScheduledToday ? (
                                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 font-mono font-semibold tabular-nums text-[11px]">
                                  {remainingMins > 0 ? `${formatDurationHrsMin(remainingMins)} left` : 'Target met'}
                                </span>
                              ) : null}
                              <span className="px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 text-[11px]">
                                {formatCadenceLabel(t)}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] text-slate-400">
                                {formatDurationHrsMin(targetMins)} target
                              </span>
                              {t.nextDueDate && (
                                <span className="font-mono tabular-nums text-[11px] text-amber-300/90">
                                  Due {t.nextDueDate}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 pl-5 sm:pl-0">
                          {onStartFocus && isScheduledToday && !isDoneToday && (
                            <button
                              type="button"
                              aria-label={`Start focus timer for "${t.title}"`}
                              onClick={() => onStartFocus(t)}
                              className={`min-h-[36px] px-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors ${FOCUS_RING}`}
                              title="Start focus timer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                              <span>Focus</span>
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={t.paused ? `Resume "${t.title}"` : `Pause "${t.title}"`}
                            onClick={() => updateGrindTarget(t.id, { paused: !t.paused })}
                            className={ICON_BTN}
                            title={t.paused ? 'Resume' : 'Pause'}
                          >
                            {t.paused ? (
                              <PlayCircle className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Pause className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            aria-label={`Edit "${t.title}"`}
                            onClick={() => startEdit(t)}
                            className={ICON_BTN}
                            title="Edit"
                          >
                            <Edit3 className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete "${t.title}"`}
                            onClick={() => deleteGrindTarget(t.id)}
                            className={`${ICON_BTN} hover:!bg-rose-500/20 hover:!border-rose-500/40 hover:!text-rose-300`}
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isScheduledToday && (spentMins > 0 || !isDoneToday) && (
                        <div className="flex items-center gap-2.5 pl-5">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isDoneToday || progressPct >= 100 ? 'bg-emerald-400' : 'bg-sky-400'
                              }`}
                              style={{ width: `${Math.max(progressPct, spentMins > 0 ? 4 : 0)}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {formatDurationHrsMin(spentMins)} / {formatDurationHrsMin(targetMins)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </section>
      </div>

      <AddQuestModal isOpen={addModalOpen} onClose={() => setAddModalOpen(false)} />
    </div>
  );
}

/* ───────────────────────── companion picker modal ───────────────────────── */

export function CompanionPickerModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { grindBotSkin, setGrindBotSkin } = useDashboardStore();
  const [mounted, setMounted] = useState(false);
  const [seriesFilter, setSeriesFilter] = useState<string>('All');
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    ensureGlobalFilePickerListeners();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDownOutside = (e: PointerEvent) => {
      if (isFilePickerActive()) return;
      const target = e.target as HTMLElement | null;
      if (!target || cardRef.current?.contains(target)) return;
      onClose();
    };
    const onOverlayOutside = () => {
      if (isFilePickerActive()) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('grindboard-overlay-outside-click', onOverlayOutside);
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('grindboard-overlay-outside-click', onOverlayOutside);
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
    };
  }, [isOpen, onClose]);

  const seriesOptions = useMemo(() => {
    const unique = Array.from(new Set(AVAILABLE_GRINDBOT_CHARACTERS.map((c) => c.series)));
    return ['All', ...unique];
  }, []);

  const filteredChars = useMemo(() => {
    if (seriesFilter === 'All') return AVAILABLE_GRINDBOT_CHARACTERS;
    return AVAILABLE_GRINDBOT_CHARACTERS.filter((c) => c.series === seriesFilter);
  }, [seriesFilter]);

  const activeHero = getCompanionMeta(grindBotSkin);
  const billingPlans = useBillingStore((s) => s.plans);
  const userEntitlement = useBillingStore((s) => s.userEntitlement);
  const effectivePlan = userEntitlement.effectivePlan;
  const customCompanionUrl = userEntitlement.customCompanionUrl || null;
  const setEntitlement = useBillingStore((s) => s.setEntitlement);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const allowCustomCompanion =
    !isDemoMode &&
    !isDemoSessionActive() &&
    Boolean((billingPlans.find((p) => p.planId === effectivePlan) || billingPlans[0])?.allowCustomCompanion);
  const [customUploading, setCustomUploading] = useState(false);
  const [customUploadError, setCustomUploadError] = useState<string | null>(null);
  const customPngInputRef = useRef<HTMLInputElement>(null);

  const handleCustomCompanionUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCustomUploadError(null);
    if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) {
      setCustomUploadError('Only transparent .png files are supported.');
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setCustomUploadError('Max size is 2 MB.');
      e.target.value = '';
      return;
    }
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token')
        : null;
    if (!token) return;

    setCustomUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/companion/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json();
      if (res.ok && data.url) {
        setEntitlement({ customCompanionUrl: data.url, customCompanionPublicId: data.publicId || null });
        setGrindBotSkin('custom');
      } else {
        setCustomUploadError(data.error || 'Upload failed.');
      }
    } catch {
      setCustomUploadError('Upload failed.');
    } finally {
      setCustomUploading(false);
      e.target.value = '';
    }
  };

  const handleDeleteCustomCompanion = async () => {
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token')
        : null;
    if (!token) return;
    setCustomUploading(true);
    try {
      await fetch('/api/companion/upload', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setEntitlement({ customCompanionUrl: null, customCompanionPublicId: null });
      if (grindBotSkin === 'custom') setGrindBotSkin('orb');
    } finally {
      setCustomUploading(false);
    }
  };

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10060] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="Choose Companion Hero"
    >
      <div
        ref={cardRef}
        data-overlay-interactive="true"
        className={`${MODAL_SHELL} w-full max-w-4xl h-[90dvh] sm:h-[85dvh] max-h-[760px]`}
      >
        <div className="flex items-center justify-between gap-3 shrink-0 px-4 sm:px-6 py-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3 min-w-0">
            <GrindBotAvatar skin={activeHero.id} mood="focused" size={40} showEmote={false} />
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">Choose companion</h3>
              <p className="text-xs text-slate-400 truncate">
                {activeHero.name} · {activeHero.series}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close hero picker"
            className={`${ICON_BTN} shrink-0`}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-4 sm:px-6 pt-3 pb-2 shrink-0">
          <div
            role="tablist"
            aria-label="Filter companion heroes by series"
            className="flex items-center gap-1.5 flex-wrap"
          >
            {seriesOptions.map((series) => {
              const active = seriesFilter === series;
              return (
                <button
                  key={series}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSeriesFilter(series)}
                  className={`min-h-[32px] px-3 py-1 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                    active
                      ? 'bg-sky-400 border-sky-300 text-slate-950 font-bold'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                  }`}
                >
                  {series}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-4 sm:px-6 py-2">
          <div
            role="radiogroup"
            aria-label="Companion characters"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 pb-4"
          >
            {/* Custom Transparent PNG Companion Card (Pro Perk) */}
            <input
              ref={customPngInputRef}
              type="file"
              accept="image/png"
              className="hidden"
              onChange={handleCustomCompanionUpload}
            />
            <div
              onClick={() => {
                if (!allowCustomCompanion) {
                  onClose();
                  openUpgradeModal('pro');
                  return;
                }
                if (customCompanionUrl) {
                  setGrindBotSkin('custom');
                } else {
                  markFilePickerOpen();
                  customPngInputRef.current?.click();
                }
              }}
              style={
                grindBotSkin === 'custom' && customCompanionUrl
                  ? { borderColor: '#38bdf8', boxShadow: '0 0 20px rgba(56, 189, 248, 0.35)' }
                  : undefined
              }
              className={`relative flex flex-col items-center justify-between gap-1.5 p-3 rounded-2xl border transition-all cursor-pointer ${FOCUS_RING} ${
                grindBotSkin === 'custom' && customCompanionUrl
                  ? 'bg-slate-900 text-white'
                  : allowCustomCompanion
                    ? 'bg-slate-900/60 border-dashed border-sky-500/40 text-slate-200 hover:border-sky-400'
                    : 'bg-slate-950/60 border-slate-800/90 text-slate-400 hover:border-sky-500/40'
              }`}
            >
              {!allowCustomCompanion ? (
                <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-300 text-[9px] font-bold tracking-wider">
                  Pro Perk
                </span>
              ) : grindBotSkin === 'custom' && customCompanionUrl ? (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-5 h-5 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center"
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
              ) : null}

              {customCompanionUrl ? (
                <GrindBotAvatar skin="custom" customImageUrl={customCompanionUrl} mood="focused" size={60} showEmote={false} />
              ) : (
                <div className="w-[60px] h-[60px] rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-center text-sky-400">
                  <Upload className="w-6 h-6" />
                </div>
              )}

              <span className="text-xs font-semibold text-center leading-tight mt-0.5">
                Custom PNG
              </span>

              {allowCustomCompanion ? (
                <div className="flex items-center gap-1 mt-0.5">
                  <button
                    type="button"
                    disabled={customUploading}
                    onClick={(e) => {
                      e.stopPropagation();
                      customPngInputRef.current?.click();
                    }}
                    className="px-2 py-0.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[10px] font-semibold text-sky-300 cursor-pointer"
                  >
                    {customUploading ? '...' : customCompanionUrl ? 'Replace' : 'Upload PNG'}
                  </button>
                  {customCompanionUrl && (
                    <button
                      type="button"
                      disabled={customUploading}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteCustomCompanion();
                      }}
                      className="px-1.5 py-0.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[10px] font-semibold text-rose-300 cursor-pointer"
                      title="Remove custom PNG"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[11px] text-slate-400">Upload your own PNG</span>
              )}
              {customUploadError && (
                <span className="text-[10px] text-rose-400 text-center leading-tight">{customUploadError}</span>
              )}
            </div>

            {filteredChars.map((s) => {
              const active = grindBotSkin === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setGrindBotSkin(s.id as GrindCompanionSkin)}
                  style={
                    active
                      ? { borderColor: s.accentHex, boxShadow: `0 0 20px ${s.glowRgba}` }
                      : undefined
                  }
                  className={`relative flex flex-col items-center gap-1.5 p-3 rounded-2xl border transition-all cursor-pointer ${FOCUS_RING} ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-900/50 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800/70 hover:border-slate-700'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-5 h-5 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center"
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                  <GrindBotAvatar skin={s.id} mood="focused" size={60} showEmote={false} />
                  <span className="text-xs font-semibold text-center leading-tight mt-0.5">
                    {s.name}
                  </span>
                  <span className="text-[11px] text-slate-400">{s.tag}</span>
                </button>
              );
            })}
          </div>
          {PENDING_QUOTA_CHARACTERS.length > 0 && (
            <p className="text-xs text-slate-500 leading-relaxed pt-3 border-t border-slate-800/80">
              Queued: {PENDING_QUOTA_CHARACTERS.map((c) => c.name).join(', ')}.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-t border-slate-800/80 bg-slate-950 shrink-0">
          <span className="text-xs text-slate-400 truncate">
            Active: <strong className="text-white">{activeHero.name}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              triggerInstantSave(100);
              onClose();
            }}
            className={`${BTN_PRIMARY} px-6`}
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ───────────────────────── settings modal ───────────────────────── */

export function GrindBotSettingsModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const {
    grindBotAutoOpen,
    setGrindBotAutoOpen,
    grindBotDailyFocusGoalMins,
    setGrindBotDailyFocusGoalMins,
    grindBotDesktopSize,
    setGrindBotDesktopSize,
    grindBotMobileSize,
    setGrindBotMobileSize,
    grindBotLocked,
    setGrindBotLocked,
    grindBotDesktopPos,
    setGrindBotDesktopPos,
  } = useDashboardStore();

  const ids = useId();
  const [mounted, setMounted] = useState(false);
  const [goalHrsStr, setGoalHrsStr] = useState<string>(
    String(Math.floor((grindBotDailyFocusGoalMins || 240) / 60))
  );
  const [goalMinsStr, setGoalMinsStr] = useState<string>(
    String((grindBotDailyFocusGoalMins || 240) % 60)
  );
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const safe = grindBotDailyFocusGoalMins || 240;
    setGoalHrsStr(String(Math.floor(safe / 60)));
    setGoalMinsStr(String(safe % 60));
  }, [grindBotDailyFocusGoalMins]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onPointerDownOutside = (e: PointerEvent) => {
      if (isFilePickerActive()) return;
      const target = e.target as HTMLElement | null;
      if (!target || cardRef.current?.contains(target)) return;
      onClose();
    };
    const onOverlayOutside = () => {
      if (isFilePickerActive()) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('grindboard-overlay-outside-click', onOverlayOutside);
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('grindboard-overlay-outside-click', onOverlayOutside);
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
    };
  }, [isOpen, onClose]);

  const applyCustomGoal = () => {
    const h = parseInt(goalHrsStr || '0', 10) || 0;
    const m = parseInt(goalMinsStr || '0', 10) || 0;
    const clamped = Math.max(30, Math.min(960, h * 60 + m || 240));
    setGrindBotDailyFocusGoalMins(clamped);
  };

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[10060] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label="GrindBot Settings"
    >
      <div
        ref={cardRef}
        data-overlay-interactive="true"
        className={`${MODAL_SHELL} w-full max-w-xl max-h-[90dvh] sm:max-h-[85dvh]`}
      >
        <div className="flex items-center justify-between gap-3 shrink-0 px-4 sm:px-6 py-4 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <Settings2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-bold text-white truncate">GrindBot settings</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GrindBot settings"
            className={`${ICON_BTN} shrink-0`}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-4 sm:px-6 py-4">
          <div className="flex flex-col gap-5 pb-2">
            <section aria-label="Daily focus goal" className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Daily focus goal</span>
                <span className="font-mono font-bold tabular-nums text-emerald-400">
                  {formatDurationHrsMin(grindBotDailyFocusGoalMins || 240)}
                </span>
              </div>

              <div role="group" aria-label="Daily focus goal presets" className="grid grid-cols-5 gap-1.5">
                {[120, 180, 240, 360, 480].map((m) => {
                  const active = grindBotDailyFocusGoalMins === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setGrindBotDailyFocusGoalMins(m)}
                      className={`min-h-[38px] py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                        active
                          ? 'bg-emerald-400 border-emerald-300 text-slate-950 font-bold'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {m / 60}h
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Custom</span>
                <div className="flex items-center gap-1.5 min-h-[38px] px-2.5 py-1 rounded-xl border border-slate-800 bg-slate-950">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Custom daily focus goal hours"
                    value={goalHrsStr}
                    onChange={(e) => setGoalHrsStr(sanitizeDigits(e.target.value, 2))}
                    onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                    className={`w-8 py-0.5 text-center font-mono font-bold ${INPUT_BASE}`}
                    placeholder="4"
                  />
                  <span className="text-slate-500">h</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Custom daily focus goal minutes"
                    value={goalMinsStr}
                    onChange={(e) => setGoalMinsStr(sanitizeDigits(e.target.value, 2))}
                    onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                    className={`w-8 py-0.5 text-center font-mono font-bold ${INPUT_BASE}`}
                    placeholder="0"
                  />
                  <span className="text-slate-500">m</span>
                </div>
                <button
                  type="button"
                  onClick={applyCustomGoal}
                  className={BTN_GHOST}
                >
                  Set goal
                </button>
              </div>
            </section>

            <section aria-label="Auto-popup rule" className="pt-4 border-t border-slate-800/80 flex flex-col gap-2.5">
              <span id={`${ids}-auto-popup-label`} className="text-xs font-semibold text-slate-200">
                Auto-popup after wake-up log
              </span>
              <div
                role="radiogroup"
                aria-labelledby={`${ids}-auto-popup-label`}
                className="grid grid-cols-1 sm:grid-cols-3 gap-1.5"
              >
                {(
                  [
                    { id: 'always', label: 'Every refresh' },
                    { id: 'pending', label: 'When pending' },
                    { id: 'off', label: 'Manual only' },
                  ] as { id: GrindBotAutoOpenMode; label: string }[]
                ).map((m) => {
                  const selected = grindBotAutoOpen === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setGrindBotAutoOpen(m.id)}
                      className={`min-h-[38px] py-1.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                        selected
                          ? 'bg-sky-400/15 border-sky-400 text-sky-200 font-bold'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section aria-label="Companion size and position" className="pt-4 border-t border-slate-800/80 flex flex-col gap-3">
              <span className="text-xs font-semibold text-slate-200">Companion size</span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor={`${ids}-desktop-size`} className="text-slate-300">
                      Desktop
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold tabular-nums text-sky-300">
                        {grindBotDesktopSize || 96}px
                      </span>
                      {(grindBotDesktopSize || 96) !== 96 && (
                        <button
                          type="button"
                          onClick={() => setGrindBotDesktopSize(96)}
                          className={`text-[11px] text-slate-400 hover:text-white cursor-pointer ${FOCUS_RING}`}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    id={`${ids}-desktop-size`}
                    type="range"
                    min={56}
                    max={150}
                    step={2}
                    value={grindBotDesktopSize || 96}
                    onChange={(e) => setGrindBotDesktopSize(Number(e.target.value))}
                    className={`w-full accent-sky-400 cursor-pointer h-1.5 rounded-lg ${FOCUS_RING}`}
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor={`${ids}-mobile-size`} className="text-slate-300">
                      Mobile
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold tabular-nums text-emerald-400">
                        {grindBotMobileSize || 76}px
                      </span>
                      {(grindBotMobileSize || 76) !== 76 && (
                        <button
                          type="button"
                          onClick={() => setGrindBotMobileSize(76)}
                          className={`text-[11px] text-slate-400 hover:text-white cursor-pointer ${FOCUS_RING}`}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    id={`${ids}-mobile-size`}
                    type="range"
                    min={48}
                    max={120}
                    step={2}
                    value={grindBotMobileSize || 76}
                    onChange={(e) => setGrindBotMobileSize(Number(e.target.value))}
                    className={`w-full accent-emerald-400 cursor-pointer h-1.5 rounded-lg ${FOCUS_RING}`}
                  />
                </div>
              </div>

              <div className="hidden sm:flex items-center justify-between gap-3 pt-3 border-t border-slate-800/60">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-slate-200">Desktop position</span>
                  <span className="text-xs text-slate-400">
                    Drag companion anytime to reposition
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {grindBotDesktopPos && (
                    <button
                      type="button"
                      onClick={() => {
                        setGrindBotDesktopPos(null);
                        setGrindBotLocked(false);
                        saveCompanionOverlayLayout({ x: null, y: null, locked: false });
                      }}
                      className={BTN_GHOST}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section className="pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold text-slate-200">Quote &amp; Idle Overlay</span>
                <span className="text-xs text-slate-400 truncate">
                  Trigger interval, squeeze cooldown &amp; quotes
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  useDashboardStore.setState({
                    isSettingsOpen: true,
                    settingsActiveTab: 'quotes',
                    connectInitialTab: undefined,
                  });
                }}
                className={`${BTN_GHOST} shrink-0`}
              >
                <span>Quote Settings</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </section>
          </div>
        </div>

        <div className="flex items-center justify-end px-4 sm:px-6 py-3.5 border-t border-slate-800/80 bg-slate-950 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerInstantSave(100);
              onClose();
            }}
            className={`${BTN_PRIMARY} px-6`}
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}


