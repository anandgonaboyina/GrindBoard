'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check, Plus, Play, Clock, Flame, Trash2, Edit3, Pause, PlayCircle,
  SkipForward, CalendarDays, Trophy, Save, X, Lock, Unlock,
  Timer, Calendar, Settings2, Palette,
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
  getLocalDateStr,
  getTargetRemainingToday,
  getTargetSpentToday,
  getTargetStreak,
  isTargetCompletedOn,
  isTargetScheduledForDate,
  addDaysToDateKey,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import {
  AVAILABLE_GRINDBOT_CHARACTERS,
  PENDING_QUOTA_CHARACTERS,
  getCompanionMeta,
} from '@/lib/grindBotCharacters';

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
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950';

const SURFACE_CARD =
  'rounded-2xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md shadow-lg shadow-black/25';

const BTN_GHOST = `min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800/75 hover:bg-slate-800 border border-slate-700/80 text-slate-200 hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${FOCUS_RING}`;

const BTN_PRIMARY = `min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-[0.98] shadow-sm shadow-sky-500/20 ${FOCUS_RING}`;

const ICON_BTN = `min-w-[36px] min-h-[36px] p-1.5 rounded-xl bg-slate-800/75 hover:bg-slate-700/80 border border-slate-700/70 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors ${FOCUS_RING}`;

const INPUT_BASE = `bg-slate-950/85 border border-slate-700/80 focus:border-sky-400 rounded-xl text-slate-100 placeholder:text-slate-500 outline-none transition-colors ${FOCUS_RING}`;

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
      ? `${view.label} · ${view.countdown} left`
      : view.label;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
        view.isOverdue
          ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
          : 'bg-amber-500/10 border-amber-400/30 text-amber-200'
      }`}
    >
      <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

function StatTile({
  title,
  value,
  sub,
  tone = 'sky',
}: {
  title: string;
  value: string;
  sub?: string;
  tone?: 'sky' | 'amber' | 'rose';
}) {
  const valueColor =
    tone === 'amber'
      ? 'text-amber-200'
      : tone === 'rose'
        ? 'text-rose-200'
        : 'text-sky-200';

  return (
    <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 px-3 py-2 min-w-0 flex flex-col gap-0.5">
      <p className="text-[11px] font-medium text-slate-400">{title}</p>
      <p className={`text-base sm:text-lg font-bold font-mono tabular-nums leading-tight truncate ${valueColor}`}>
        {value}
      </p>
      {sub && <p className="text-[11px] text-slate-400 truncate">{sub}</p>}
    </div>
  );
}

/* ───────────────────────── header-ready day countdown ───────────────────────── */

export interface HeaderDayCountdownProps {
  openCount?: number;
  focusLeftMins?: number;
  className?: string;
}

/** Compact live day-left bar designed to sit inside the modal header or as a slim strip. */
export function HeaderDayCountdown({
  openCount,
  focusLeftMins,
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

  return (
    <div
      role="timer"
      aria-label={`${hh} hours ${mm} minutes left today`}
      className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 shrink-0 ${
        urgent
          ? 'border-rose-500/35 bg-rose-950/30'
          : 'border-slate-800/90 bg-slate-900/75'
      } ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Timer
          className={`w-4 h-4 shrink-0 ${urgent ? 'text-rose-400' : 'text-amber-400'}`}
          aria-hidden="true"
        />
        <span className="text-xs font-semibold text-slate-300 whitespace-nowrap">
          Left today
        </span>
        <span
          className={`font-mono font-extrabold text-sm sm:text-base tabular-nums tracking-tight ${
            urgent ? 'text-rose-200' : 'text-amber-200'
          }`}
        >
          {hh}:{mm}:{ss}
        </span>
      </div>

      <div className="flex items-center gap-2.5 min-w-0">
        {typeof openCount === 'number' && (
          <span className="hidden sm:inline text-xs text-slate-400 truncate">
            {openCount} open
            {focusLeftMins && focusLeftMins > 0
              ? ` · ${formatDurationHrsMin(focusLeftMins)} focus`
              : ''}
          </span>
        )}
        <div
          role="progressbar"
          aria-label="Share of today already gone"
          aria-valuenow={Math.round(pctGone)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="w-16 sm:w-24 h-1.5 rounded-full bg-slate-800 overflow-hidden shrink-0"
        >
          <div
            className={`h-full rounded-full transition-all duration-1000 ${
              urgent ? 'bg-rose-400' : 'bg-amber-400'
            }`}
            style={{ width: `${pctGone}%` }}
          />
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
          ? 'flex flex-col gap-3.5'
          : `${SURFACE_CARD} border-sky-500/30 p-4 flex flex-col gap-3.5 shrink-0`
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
        <label htmlFor={titleInputId} className="block text-xs font-semibold text-slate-300 mb-1.5">
          Quest title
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
          placeholder="What do you want to finish? (e.g. Solve 3 Graph problems)"
          className={`w-full px-3.5 py-2.5 text-sm resize-none leading-snug ${INPUT_BASE}`}
        />
      </div>

      <div>
        <span className="block text-xs font-semibold text-slate-300 mb-1.5">Repeat cadence</span>
        <div role="radiogroup" aria-label="Quest cadence" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                className={`min-h-[40px] px-2.5 py-1.5 rounded-xl font-semibold text-xs border transition-colors cursor-pointer ${FOCUS_RING} ${
                  selected
                    ? 'bg-sky-500/20 border-sky-400/80 text-sky-100'
                    : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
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
                    ? 'bg-sky-500 text-slate-950 border-sky-400'
                    : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700'
                }`}
              >
                {w.medium}
              </button>
            );
          })}
        </div>
      )}

      {cadence === 'interval' && (
        <div className="flex items-center gap-2.5 min-h-[42px] bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2 text-xs">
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
          className="flex items-center justify-between gap-2 min-h-[42px] bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-1.5"
        >
          <span className="text-xs text-slate-300 font-medium flex items-center gap-1.5 shrink-0">
            <Clock className="w-4 h-4 text-sky-400" aria-hidden="true" />
            Focus time
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Target hours"
              value={hrsStr}
              onChange={(e) => setHrsStr(sanitizeDigits(e.target.value, 2))}
              className={`w-9 py-1 text-center text-white font-bold ${INPUT_BASE}`}
              placeholder="0"
            />
            <span className="text-slate-400">h</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Target minutes"
              value={minsStr}
              onChange={(e) => setMinsStr(sanitizeDigits(e.target.value, 3))}
              className={`w-10 py-1 text-center text-white font-bold ${INPUT_BASE}`}
              placeholder="25"
            />
            <span className="text-slate-400">m</span>
          </div>
        </div>

        <label
          htmlFor={`${formId}-deadline`}
          className="flex items-center justify-between gap-2 min-h-[42px] bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-1.5 cursor-pointer"
        >
          <span className="text-xs text-slate-300 font-medium flex items-center gap-1.5 shrink-0">
            <Calendar className="w-4 h-4 text-amber-400" aria-hidden="true" />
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
              ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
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
        className="pointer-events-auto relative w-full max-w-lg max-h-[90dvh] flex flex-col rounded-3xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/80 overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center">
              <Plus className="w-4 h-4 text-sky-400" aria-hidden="true" />
            </span>
            <h3 className="text-sm sm:text-base font-bold text-white">New quest</h3>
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

        <div className="flex items-center justify-end gap-2 px-4 sm:px-5 py-3.5 border-t border-slate-800 bg-slate-950 shrink-0">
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
        className="pointer-events-auto relative w-full max-w-lg max-h-[85dvh] flex flex-col rounded-3xl border border-emerald-500/30 bg-slate-950 shadow-2xl shadow-black/80 overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-bold text-white">
              Completed today ({completedToday.length})
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close completed quests" className={ICON_BTN}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar p-4 sm:p-5">
          {completedToday.length === 0 ? (
            <p className="text-center py-8 text-xs text-slate-400">No quests completed yet today.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {completedToday.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      aria-label={`Undo completion for "${item.title}"`}
                      onClick={() => onUndo(item.id, todayKey)}
                      className={`w-7 h-7 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0 cursor-pointer ${FOCUS_RING}`}
                      title="Undo completion"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                    </button>
                    <span className="text-slate-200 line-through truncate">{item.title}</span>
                  </div>
                  <span className="text-xs text-emerald-300 shrink-0">{formatCadenceLabel(item)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end px-4 sm:px-5 py-3 border-t border-slate-800 shrink-0">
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
  hideCountdown = false,
}: TodaySystemViewProps) {
  const { toggleGrindTargetToday, snoozeGrindTargetToDate } = useDashboardStore();
  const now = useNow(30000);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [completedModalOpen, setCompletedModalOpen] = useState(false);

  const spotlight = pendingToday.find((t) => t.id === spotlightId) || pendingToday[0] || null;
  const sideQueue = spotlight ? pendingToday.filter((t) => t.id !== spotlight.id) : [];

  const focusLeftMins = useMemo(
    () => pendingToday.reduce((sum, t) => sum + getTargetRemainingToday(t, todayKey), 0),
    [pendingToday, todayKey]
  );

  const spotlightBase = spotlight ? Math.max(1, Number(spotlight.durationMins) || 25) : 25;
  const spotlightSpent = spotlight ? getTargetSpentToday(spotlight, todayKey) : 0;
  const spotlightRemaining = spotlight ? getTargetRemainingToday(spotlight, todayKey) : 0;
  const spotlightPct = Math.min(100, Math.round((spotlightSpent / spotlightBase) * 100));
  const spotlightDeadline = spotlight ? getDeadlineView(spotlight.nextDueDate, todayKey, now) : null;
  const spotlightStreak = spotlight ? getTargetStreak(spotlight, todayKey) : 0;

  return (
    <div className="flex-1 min-h-0 h-full overflow-y-auto overscroll-contain md:overflow-hidden custom-scrollbar flex flex-col gap-3">
      {!hideCountdown && (
        <HeaderDayCountdown openCount={pendingToday.length} focusLeftMins={focusLeftMins} />
      )}

      {spotlight && spotlightDeadline ? (
        <div className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:flex-1 md:min-h-0 md:overflow-hidden">
          {/* ── Active quest (compact, zero internal scroll) ── */}
          <section
            aria-label="Active priority quest"
            className="flex flex-col justify-between gap-3 rounded-2xl border border-sky-500/35 bg-gradient-to-br from-sky-950/45 via-slate-900/90 to-slate-950 p-3.5 sm:p-4 lg:p-5 shadow-lg shadow-black/30 shrink-0 md:shrink md:h-full"
          >
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                    Active quest
                  </span>
                  {spotlight.priority === 'high' && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200">
                      ★ High
                    </span>
                  )}
                  {spotlight.category && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-200">
                      {spotlight.category}
                    </span>
                  )}
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-200">
                    {formatCadenceLabel(spotlight)}
                  </span>
                  {spotlightStreak > 0 && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-200 flex items-center gap-0.5">
                      <Flame className="w-3 h-3" aria-hidden="true" />
                      {spotlightStreak}d
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-slate-800/80 border border-slate-700 text-slate-300 shrink-0">
                  1 / {pendingToday.length}
                </span>
              </div>

              <h3 className="text-lg sm:text-xl lg:text-2xl font-extrabold tracking-tight text-white break-words leading-snug line-clamp-3">
                {spotlight.title}
              </h3>

              <div className="grid grid-cols-2 gap-2.5">
                <StatTile
                  title="Focus left"
                  value={spotlightRemaining > 0 ? formatDurationHrsMin(spotlightRemaining) : 'Target met'}
                  sub={`Goal ${formatDurationHrsMin(spotlightBase)}`}
                />
                <StatTile
                  title="Deadline"
                  value={spotlightDeadline.countdown || 'Today'}
                  sub={spotlightDeadline.hasDate ? spotlightDeadline.label : 'No date set'}
                  tone={spotlightDeadline.isOverdue ? 'rose' : 'amber'}
                />
              </div>

              {spotlightSpent > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-300 font-medium">
                    <span>Logged {formatDurationHrsMin(spotlightSpent)}</span>
                    <span className="font-mono text-sky-300">{spotlightPct}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Quest focus progress today"
                    aria-valuenow={spotlightPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1.5 rounded-full bg-slate-800 overflow-hidden"
                  >
                    <div
                      className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-500"
                      style={{ width: `${spotlightPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-800/90">
              <button
                type="button"
                onClick={() => toggleGrindTargetToday(spotlight.id, todayKey)}
                className={`col-span-2 min-h-[42px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-sm shadow-emerald-500/25 transition-all active:scale-[0.98] cursor-pointer ${FOCUS_RING}`}
              >
                <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                <span>Complete quest</span>
              </button>
              <button
                type="button"
                onClick={() => onStartFocus(spotlight)}
                className={`min-h-[40px] rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-100 font-semibold text-xs flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer ${FOCUS_RING}`}
              >
                <Play className="w-3.5 h-3.5 fill-sky-300 text-sky-300 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Focus {formatDurationHrsMin(spotlightRemaining > 0 ? spotlightRemaining : spotlightBase)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => snoozeGrindTargetToDate(spotlight.id, addDaysToDateKey(todayKey, 1))}
                className={`min-h-[40px] ${BTN_GHOST}`}
                title="Move to tomorrow"
              >
                <SkipForward className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Tomorrow</span>
              </button>
            </div>
          </section>

          {/* ── Up next (independent scrollable queue on desktop, natural flow on mobile) ── */}
          <section
            aria-label="Up next"
            className={`${SURFACE_CARD} flex flex-col p-3.5 sm:p-4 md:min-h-0 md:h-full md:overflow-hidden`}
          >
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-800 shrink-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
                Up next ({sideQueue.length})
              </h3>
              <div className="flex items-center gap-1.5 shrink-0">
                {completedToday.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCompletedModalOpen(true)}
                    className={`min-h-[32px] px-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${FOCUS_RING}`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                    <span>{completedToday.length}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className={`min-h-[32px] px-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer transition-all active:scale-[0.98] ${FOCUS_RING}`}
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                  <span>Add quest</span>
                </button>
              </div>
            </div>

            <div className="md:flex-1 md:min-h-0 md:overflow-y-auto overscroll-contain custom-scrollbar pr-0.5">
              {sideQueue.length === 0 ? (
                <p className="text-center py-8 text-xs text-slate-400">
                  This is the last quest for today.
                </p>
              ) : (
                <ul className="flex flex-col gap-2 pb-1">
                  {sideQueue.map((item) => {
                    const rem = getTargetRemainingToday(item, todayKey);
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
                          className={`group flex items-start gap-2.5 p-3 rounded-xl bg-slate-950/65 hover:bg-slate-800/75 border border-slate-800 hover:border-sky-500/40 cursor-pointer transition-colors ${FOCUS_RING}`}
                        >
                          <button
                            type="button"
                            aria-label={`Mark "${item.title}" as completed`}
                            title="Mark done"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGrindTargetToday(item.id, todayKey);
                            }}
                            className={`mt-0.5 w-7 h-7 rounded-lg border border-slate-600 bg-slate-900 hover:bg-emerald-500/20 hover:border-emerald-400 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${FOCUS_RING}`}
                          >
                            <Check
                              className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-300"
                              aria-hidden="true"
                            />
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-white leading-snug break-words line-clamp-2">
                              {item.priority === 'high' && (
                                <span className="text-amber-400 mr-1">★</span>
                              )}
                              {item.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              <span className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-sky-200 bg-sky-500/15 px-2 py-0.5 rounded-md">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                {rem > 0 ? `${formatDurationHrsMin(rem)} left` : 'Target met'}
                              </span>
                              <DeadlineChip view={dl} />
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
                            className={`mt-0.5 min-w-[34px] min-h-[34px] rounded-xl bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0 cursor-pointer transition-colors ${FOCUS_RING}`}
                          >
                            <Play className="w-3.5 h-3.5 fill-sky-300" aria-hidden="true" />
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
          className="rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/40 via-slate-900/90 to-slate-950 p-6 sm:p-8 text-center shadow-lg shadow-black/25 flex flex-col items-center gap-3 shrink-0"
        >
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-bold">
            <Trophy className="w-4 h-4" aria-hidden="true" /> Daily quest cleared
          </div>
          <h3 className="text-lg sm:text-2xl font-extrabold text-white">
            {completedToday.length > 0
              ? `All ${completedToday.length} quests for today are done.`
              : 'No quests scheduled for today.'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-300 max-w-md">
            {completedToday.length > 0
              ? 'Small wins every day compound into rank and skill gains.'
              : 'Add your first quest to lock in today’s focus.'}
          </p>
          <div className="flex items-center gap-2 mt-1">
            {completedToday.length > 0 && (
              <button type="button" onClick={() => setCompletedModalOpen(true)} className={BTN_GHOST}>
                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <span>View completed ({completedToday.length})</span>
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
    <div className="flex flex-col gap-3 flex-1 min-h-0 h-full overflow-hidden">
      <div className={`${SURFACE_CARD} flex items-center justify-between gap-3 px-4 py-2.5 shrink-0`}>
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white truncate">Week plan</h2>
        </div>
        <button type="button" onClick={() => setAddModalOpen(true)} className={`${BTN_PRIMARY} shrink-0`}>
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
          <span>Add to {selectedMeta.medium}</span>
        </button>
      </div>

      {repeatingCount > 0 && (
        <section aria-label="Repeating quests" className={`${SURFACE_CARD} px-4 py-3 shrink-0`}>
          <p className="text-[11px] font-semibold text-slate-400 mb-2">
            Repeats daily or on cycle ({repeatingCount})
          </p>
          <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto overscroll-contain custom-scrollbar">
            {dailyTargets.map((t) => (
              <span
                key={t.id}
                className="text-xs px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-100 font-medium"
              >
                {t.title} · Daily
              </span>
            ))}
            {repeatingTargets.map((t) => (
              <span
                key={t.id}
                className="text-xs px-2.5 py-0.5 rounded-full bg-purple-500/15 border border-purple-400/30 text-purple-100 font-medium"
              >
                {t.title} · {formatCadenceLabel(t)}
              </span>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-col md:flex-row gap-3 flex-1 min-h-0 overflow-hidden">
        <div
          role="tablist"
          aria-label="Select weekday"
          className="grid grid-cols-7 gap-1 md:flex md:flex-col md:gap-1.5 md:w-48 lg:w-52 shrink-0"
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
                    ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                    : isToday
                      ? 'bg-sky-950/60 text-sky-100 border-sky-500/45 font-semibold'
                      : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700 font-medium'
                }`}
              >
                <span className="text-xs">
                  <span className="md:hidden">{w.medium}</span>
                  <span className="hidden md:inline">{w.label}</span>
                  {isToday && (
                    <span
                      className={`hidden md:inline ml-2 text-[10px] px-1.5 py-0.5 rounded font-bold ${
                        isSelected ? 'bg-slate-950/20 text-slate-950' : 'bg-sky-500 text-slate-950'
                      }`}
                    >
                      Today
                    </span>
                  )}
                </span>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    isSelected ? 'text-slate-950' : 'text-slate-400'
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
          className={`${SURFACE_CARD} flex-1 min-w-0 min-h-0 flex flex-col p-3.5 sm:p-4 overflow-hidden`}
        >
          <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-800 shrink-0">
            <h3 className="text-sm font-bold text-white">
              {selectedMeta.label}
              {selectedDay === todayWd && (
                <span className="ml-2 text-xs font-semibold text-sky-400">Today</span>
              )}
            </h3>
            <span className="text-xs text-slate-400">{selectedItems.length} scheduled</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar pr-0.5">
            <div className="flex flex-col gap-2 pb-2">
              {selectedItems.length === 0 ? (
                <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-8 text-center text-xs text-slate-400">
                  Nothing specific on {selectedMeta.label}.
                  {repeatingCount > 0 ? ' Your repeating quests still apply.' : ''}
                </p>
              ) : (
                selectedItems.map((t) => {
                  const doneToday = selectedDay === todayWd && isTargetCompletedOn(t, todayKey);
                  const dl = getDeadlineView(t.nextDueDate, todayKey, now);
                  return (
                    <div
                      key={`${selectedDay}-${t.id}`}
                      className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                        doneToday
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-slate-950/60 border-slate-800'
                      }`}
                    >
                      {doneToday && (
                        <Check className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-semibold break-words leading-snug ${
                            doneToday ? 'text-emerald-200 line-through' : 'text-white'
                          }`}
                        >
                          {t.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-sky-200 bg-sky-500/15 px-2 py-0.5 rounded-md">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            {formatDurationHrsMin(t.durationMins || 25)}
                          </span>
                          {t.nextDueDate && <DeadlineChip view={dl} />}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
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
  onOpenHeroPicker?: () => void;
  onOpenSettings?: () => void;
}

export function ManageAndStyleView({
  todayKey,
  onStartFocus,
  onOpenHeroPicker,
  onOpenSettings,
}: ManageAndStyleViewProps) {
  const {
    grindTargets,
    updateGrindTarget,
    deleteGrindTarget,
    grindBotSkin,
    grindBotDailyFocusGoalMins,
  } = useDashboardStore();

  const resolvedTodayKey = todayKey || getLocalDateStr();
  const activeHero = getCompanionMeta(grindBotSkin);

  const [questFilter, setQuestFilter] = useState<'open' | 'all'>('open');
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCadence, setEditCadence] = useState<GrindTargetCadence>('daily');
  const [editWeekdays, setEditWeekdays] = useState<number[]>([1, 3, 5]);
  const [editIntervalStr, setEditIntervalStr] = useState<string>('3');
  const [editHrsStr, setEditHrsStr] = useState<string>('0');
  const [editMinsStr, setEditMinsStr] = useState<string>('25');
  const [editDueDate, setEditDueDate] = useState<string>('');

  const { openTodayCount, totalRemainingTodayMins, displayedTargets } = useMemo(() => {
    const all = grindTargets || [];
    let openCount = 0;
    let remainingSum = 0;

    const scored = all.map((t) => {
      const scheduled = !t.paused && isTargetScheduledForDate(t, resolvedTodayKey);
      const done = isTargetCompletedOn(t, resolvedTodayKey);
      const rem = scheduled && !done ? getTargetRemainingToday(t, resolvedTodayKey) : 0;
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
        : scored
    )
      .slice()
      .sort((a, b) => a.rank - b.rank || b.rem - a.rem);

    return {
      openTodayCount: openCount,
      totalRemainingTodayMins: remainingSum,
      displayedTargets: filtered.map((item) => item.t),
    };
  }, [grindTargets, questFilter, resolvedTodayKey]);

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
    <div className="flex flex-col gap-3 flex-1 min-h-0 h-full overflow-hidden">
      <div className={`${SURFACE_CARD} p-3.5 flex flex-col gap-2.5 shrink-0`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs sm:text-sm text-slate-300 min-w-0">
            <span className="font-extrabold font-mono text-white text-base tabular-nums">
              {totalRemainingTodayMins > 0 ? formatDurationHrsMin(totalRemainingTodayMins) : '0m'}
            </span>{' '}
            left · {openTodayCount} open
          </p>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenHeroPicker && (
              <button
                type="button"
                onClick={onOpenHeroPicker}
                className={BTN_GHOST}
                title="Change companion hero"
              >
                <Palette className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                <span className="truncate max-w-[110px]">{activeHero.name}</span>
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className={BTN_GHOST}
                title="Companion size, rules and daily goal"
              >
                <Settings2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Settings</span>
                <span className="hidden sm:inline text-xs font-mono text-slate-400">
                  {formatDurationHrsMin(grindBotDailyFocusGoalMins || 240)}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-800">
          <div
            role="tablist"
            aria-label="Filter quest list"
            className="inline-flex items-center gap-1 bg-slate-950/75 p-1 rounded-xl border border-slate-800"
          >
            {(
              [
                { id: 'open', label: `Open (${openTodayCount})` },
                { id: 'all', label: `All (${(grindTargets || []).length})` },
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
                    ? 'bg-sky-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className={`${BTN_PRIMARY} min-h-[34px]`}
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
            <span>New quest</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar pr-0.5">
        <section aria-label="Quests" className="flex flex-col gap-2.5 pb-4">
          {displayedTargets.length === 0 ? (
            <div className={`${SURFACE_CARD} p-8 text-center flex flex-col items-center gap-3`}>
              <p className="text-xs sm:text-sm text-slate-400">
                {questFilter === 'open' && (grindTargets || []).length > 0
                  ? 'Nothing left to do on today’s scheduled quests.'
                  : 'No quests yet. Create your first one above.'}
              </p>
              {questFilter === 'open' && (grindTargets || []).length > 0 && (
                <button type="button" onClick={() => setQuestFilter('all')} className={BTN_GHOST}>
                  View all ({(grindTargets || []).length})
                </button>
              )}
            </div>
          ) : (
            displayedTargets.map((t) => {
              const isScheduledToday = !t.paused && isTargetScheduledForDate(t, resolvedTodayKey);
              const isDoneToday = isTargetCompletedOn(t, resolvedTodayKey);
              const spentMins = getTargetSpentToday(t, resolvedTodayKey);
              const targetMins = Math.max(1, t.durationMins || 25);
              const remainingMins = isScheduledToday ? getTargetRemainingToday(t, resolvedTodayKey) : 0;
              const progressPct = isScheduledToday
                ? Math.min(100, Math.round((spentMins / targetMins) * 100))
                : 0;

              return (
                <div
                  key={t.id}
                  className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 transition-opacity ${
                    t.paused
                      ? 'bg-slate-900/40 border-slate-800/70 opacity-65'
                      : isScheduledToday && !isDoneToday
                        ? 'bg-slate-900/80 border-sky-500/30'
                        : 'bg-slate-900/60 border-slate-800'
                  }`}
                >
                  {editingId === t.id ? (
                    <div className="flex flex-col gap-2.5">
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
                              className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-xs font-semibold capitalize cursor-pointer ${FOCUS_RING} ${
                                selected
                                  ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                                  : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white'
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
                                    ? 'bg-sky-500 text-slate-950 border-sky-400'
                                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white'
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
                          <div className="flex items-center gap-1.5 min-h-[38px] bg-slate-950/60 border border-slate-800 rounded-xl px-2.5 py-1">
                            <span className="text-slate-300">Every</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label="Edit repeat interval in days"
                              value={editIntervalStr}
                              onChange={(e) => setEditIntervalStr(sanitizeDigits(e.target.value, 2))}
                              className={`w-10 py-0.5 text-center font-bold ${INPUT_BASE}`}
                            />
                            <span className="text-slate-300">days</span>
                          </div>
                        )}

                        <div
                          role="group"
                          aria-label="Edit target duration"
                          className="flex items-center gap-1.5 min-h-[38px] bg-slate-950/60 border border-slate-800 rounded-xl px-2.5 py-1"
                        >
                          <Clock className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="Edit target hours"
                            value={editHrsStr}
                            onChange={(e) => setEditHrsStr(sanitizeDigits(e.target.value, 2))}
                            className={`w-8 py-0.5 text-center font-bold ${INPUT_BASE}`}
                          />
                          <span className="text-slate-400">h</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="Edit target minutes"
                            value={editMinsStr}
                            onChange={(e) => setEditMinsStr(sanitizeDigits(e.target.value, 3))}
                            className={`w-9 py-0.5 text-center font-bold ${INPUT_BASE}`}
                          />
                          <span className="text-slate-400">m</span>
                        </div>

                        <label className="flex items-center gap-1.5 min-h-[38px] bg-slate-950/60 border border-slate-800 rounded-xl px-2.5 py-1 cursor-pointer">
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

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                        <button type="button" onClick={() => setEditingId(null)} className={BTN_GHOST}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(t.id)}
                          className={`min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer ${FOCUS_RING}`}
                        >
                          <Save className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white break-words leading-snug">
                            {t.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px]">
                            {t.paused ? (
                              <span className="font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200">
                                Paused
                              </span>
                            ) : isDoneToday ? (
                              <span className="font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-200">
                                Completed
                              </span>
                            ) : isScheduledToday ? (
                              <span className="font-mono font-semibold px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-sky-200">
                                {formatDurationHrsMin(remainingMins)} left
                              </span>
                            ) : null}
                            <span className="text-slate-300 bg-slate-800/80 px-2 py-0.5 rounded-md">
                              {formatCadenceLabel(t)}
                            </span>
                            {t.nextDueDate && (
                              <span className="text-amber-200 bg-amber-500/10 px-2 py-0.5 rounded-md font-medium">
                                Due {t.nextDueDate}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {onStartFocus && isScheduledToday && !isDoneToday && (
                            <button
                              type="button"
                              aria-label={`Start focus timer for "${t.title}"`}
                              onClick={() => onStartFocus(t)}
                              className={`min-h-[36px] px-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98] ${FOCUS_RING}`}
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

                      {isScheduledToday && (
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isDoneToday
                                  ? 'bg-emerald-400'
                                  : 'bg-gradient-to-r from-sky-400 to-cyan-300'
                              }`}
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono text-slate-400 shrink-0">
                            {spentMins}/{targetMins}m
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
      const target = e.target as HTMLElement | null;
      if (!target || cardRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('grindboard-overlay-outside-click', onClose);
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('grindboard-overlay-outside-click', onClose);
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
        className="pointer-events-auto relative w-full max-w-4xl h-[90dvh] sm:h-[85dvh] max-h-[760px] flex flex-col rounded-3xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/80 overflow-hidden p-4 sm:p-6 gap-4"
      >
        <div className="flex items-start justify-between gap-3 shrink-0 pb-3.5 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <GrindBotAvatar skin={activeHero.id} mood="focused" size={48} showEmote={false} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold text-white">Choose companion hero</h3>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200">
                  {AVAILABLE_GRINDBOT_CHARACTERS.length} sprites
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate mt-0.5">
                Active: <span className="font-semibold text-slate-200">{activeHero.name}</span> ·{' '}
                {activeHero.series}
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

        <div
          role="tablist"
          aria-label="Filter companion heroes by series"
          className="flex items-center gap-1.5 flex-wrap shrink-0"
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
                className={`min-h-[34px] px-3 py-1 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                  active
                    ? 'bg-sky-500 border-sky-400 text-slate-950 font-bold'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                {series}
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar pr-1">
          <div
            role="radiogroup"
            aria-label="Companion characters"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 pb-3"
          >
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
                  className={`relative flex flex-col items-center gap-2 p-3 rounded-2xl border transition-colors cursor-pointer ${FOCUS_RING} ${
                    active
                      ? 'bg-sky-500/15 text-white'
                      : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-5 h-5 rounded-full bg-sky-400 text-slate-950 flex items-center justify-center shadow"
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                  <GrindBotAvatar skin={s.id} mood="focused" size={62} showEmote={false} />
                  <span className="text-xs font-bold text-center leading-tight mt-0.5">
                    {s.name}
                  </span>
                  <span className="text-[11px] text-sky-300 font-semibold">{s.tag}</span>
                </button>
              );
            })}
          </div>
          {PENDING_QUOTA_CHARACTERS.length > 0 && (
            <p className="text-xs text-slate-400 leading-relaxed pt-3 border-t border-slate-800">
              Queued for next image quota reset:{' '}
              {PENDING_QUOTA_CHARACTERS.map((c) => c.name).join(', ')}.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 pt-3.5 border-t border-slate-800 shrink-0">
          <span className="text-xs text-slate-400 truncate">
            Selected: <strong className="text-white">{activeHero.name}</strong>
          </span>
          <button type="button" onClick={onClose} className={`${BTN_PRIMARY} px-6`}>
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
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const applyCustomGoal = () => {
    const h = parseInt(goalHrsStr || '0', 10) || 0;
    const m = parseInt(goalMinsStr || '0', 10) || 0;
    const clamped = Math.max(30, Math.min(960, h * 60 + m || 240));
    setGrindBotDailyFocusGoalMins(clamped);
  };

  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || cardRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener('grindboard-overlay-outside-click', onClose);
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('grindboard-overlay-outside-click', onClose);
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
    };
  }, [isOpen, onClose]);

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
        className="pointer-events-auto relative w-full max-w-xl max-h-[90dvh] sm:max-h-[85dvh] flex flex-col rounded-3xl border border-slate-800 bg-slate-950 shadow-2xl shadow-black/80 overflow-hidden p-4 sm:p-6 gap-4"
      >
        <div className="flex items-center justify-between gap-3 shrink-0 pb-3.5 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Settings2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white">GrindBot settings</h3>
              <p className="text-xs text-slate-400 truncate">
                Daily goal, auto-popup, companion size and lock
              </p>
            </div>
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

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar pr-1">
          <div className="flex flex-col gap-3.5 pb-2">
            <section
              aria-label="Daily focus goal"
              className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-200">Daily focus goal</span>
                <span className="font-mono font-bold text-emerald-300">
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
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-bold'
                          : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {m / 60}h
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-300 font-medium">Custom</span>
                <div className="flex items-center gap-1.5 min-h-[38px] bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Custom daily focus goal hours"
                    value={goalHrsStr}
                    onChange={(e) => setGoalHrsStr(sanitizeDigits(e.target.value, 2))}
                    onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                    className={`w-8 py-0.5 text-center font-bold ${INPUT_BASE}`}
                    placeholder="4"
                  />
                  <span className="text-slate-400">h</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Custom daily focus goal minutes"
                    value={goalMinsStr}
                    onChange={(e) => setGoalMinsStr(sanitizeDigits(e.target.value, 2))}
                    onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                    className={`w-8 py-0.5 text-center font-bold ${INPUT_BASE}`}
                    placeholder="0"
                  />
                  <span className="text-slate-400">m</span>
                </div>
                <button
                  type="button"
                  onClick={applyCustomGoal}
                  className={`min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 font-semibold cursor-pointer ${FOCUS_RING}`}
                >
                  Set goal
                </button>
              </div>
            </section>

            <section
              aria-label="Auto-popup rule"
              className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5"
            >
              <span id={`${ids}-auto-popup-label`} className="text-xs font-bold text-slate-200">
                Auto-popup after wake-up log
              </span>
              <div
                role="radiogroup"
                aria-labelledby={`${ids}-auto-popup-label`}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2"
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
                      className={`min-h-[40px] py-1.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${FOCUS_RING} ${
                        selected
                          ? 'bg-sky-500/20 border-sky-400 text-sky-100 font-bold'
                          : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section
              aria-label="Companion size and position"
              className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3"
            >
              <span className="text-xs font-bold text-slate-200">Companion size</span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor={`${ids}-desktop-size`} className="font-semibold text-slate-200">
                      Desktop
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sky-300">
                        {grindBotDesktopSize || 96}px
                      </span>
                      {(grindBotDesktopSize || 96) !== 96 && (
                        <button
                          type="button"
                          onClick={() => setGrindBotDesktopSize(96)}
                          className={`text-xs px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer ${FOCUS_RING}`}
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
                    className={`w-full accent-sky-400 cursor-pointer h-2 rounded-lg ${FOCUS_RING}`}
                  />
                </div>

                <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor={`${ids}-mobile-size`} className="font-semibold text-slate-200">
                      Mobile
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-emerald-300">
                        {grindBotMobileSize || 76}px
                      </span>
                      {(grindBotMobileSize || 76) !== 76 && (
                        <button
                          type="button"
                          onClick={() => setGrindBotMobileSize(76)}
                          className={`text-xs px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer ${FOCUS_RING}`}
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
                    className={`w-full accent-emerald-400 cursor-pointer h-2 rounded-lg ${FOCUS_RING}`}
                  />
                </div>
              </div>

              <div className="hidden sm:flex items-center justify-between gap-3 pt-3 border-t border-slate-800">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-bold text-slate-200">Desktop position</span>
                  <span className="text-xs text-slate-400">
                    {grindBotLocked
                      ? 'Locked. Hold the companion for the quick wheel.'
                      : 'Unlocked. Drag the companion anywhere.'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {grindBotDesktopPos && (
                    <button
                      type="button"
                      onClick={() => {
                        setGrindBotDesktopPos(null);
                        setGrindBotLocked(true);
                      }}
                      className={BTN_GHOST}
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    aria-pressed={!grindBotLocked}
                    onClick={() => setGrindBotLocked(!grindBotLocked)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${FOCUS_RING} ${
                      grindBotLocked
                        ? 'bg-sky-500/15 border-sky-400/50 text-sky-200'
                        : 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    }`}
                  >
                    {grindBotLocked ? (
                      <>
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Locked</span>
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Movable</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>

            <section className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-bold text-slate-200">Quote &amp; Idle Overlay</span>
                <span className="text-xs text-slate-400">
                  Manage intervals, quote showing duration, squeeze cooldowns &amp; custom quotes in Quote Settings.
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
                Quote Settings &rarr;
              </button>
            </section>
          </div>
        </div>

        <div className="flex items-center justify-end pt-3.5 border-t border-slate-800 shrink-0">
          <button type="button" onClick={onClose} className={`${BTN_PRIMARY} px-6`}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
