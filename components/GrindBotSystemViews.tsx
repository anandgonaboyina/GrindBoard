'use client';

import React, { useEffect, useState } from 'react';
import {
  Check, Plus, Play, Clock, Flame, Trash2, Edit3, Pause, PlayCircle,
  SkipForward, CalendarDays, Sliders, Sparkles, Trophy, ChevronDown, ChevronUp, Save, X
} from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import type { GrindTarget, GrindTargetCadence, GrindCompanionSkin, GrindBotAutoOpenMode } from '@/store/dashboardStore/types';
import {
  formatCadenceLabel,
  formatDurationHrsMin,
  getTargetRemainingToday,
  getTargetSpentToday,
  getTargetStreak,
  isTargetCompletedOn,
  addDaysToDateKey,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import { AVAILABLE_GRINDBOT_CHARACTERS, PENDING_QUOTA_CHARACTERS } from '@/lib/grindBotCharacters';
import ScrollableWithArrows from './ScrollableWithArrows';

const WEEKDAY_BUTTONS = [
  { day: 1, label: 'Mon', short: 'M' },
  { day: 2, label: 'Tue', short: 'T' },
  { day: 3, label: 'Wed', short: 'W' },
  { day: 4, label: 'Thu', short: 'T' },
  { day: 5, label: 'Fri', short: 'F' },
  { day: 6, label: 'Sat', short: 'S' },
  { day: 0, label: 'Sun', short: 'S' },
];

const CATEGORIES = ['Study', 'Revision', 'DSA', 'Work', 'Habit'];

function sanitizeDigits(val: string, maxLen = 3): string {
  return val.replace(/[^0-9]/g, '').slice(0, maxLen);
}

function parseHrsMinInputs(hrsStr: string, minsStr: string, fallbackMins = 25): number {
  const h = parseInt(hrsStr || '0', 10) || 0;
  const m = parseInt(minsStr || '0', 10) || 0;
  const total = h * 60 + m;
  return total > 0 ? Math.min(720, total) : fallbackMins;
}

interface QuickAddFormProps {
  defaultWeekdays?: number[];
  onAdded?: () => void;
}

export function QuickAddTargetForm({ defaultWeekdays, onAdded }: QuickAddFormProps) {
  const addGrindTarget = useDashboardStore((s) => s.addGrindTarget);
  const [title, setTitle] = useState('');
  const [cadence, setCadence] = useState<GrindTargetCadence>(defaultWeekdays ? 'weekdays' : 'daily');
  const [weekdays, setWeekdays] = useState<number[]>(defaultWeekdays || [new Date().getDay()]);
  const [intervalDaysStr, setIntervalDaysStr] = useState<string>('3');
  const [category, setCategory] = useState<string>('Study');
  const [hrsStr, setHrsStr] = useState<string>('0');
  const [minsStr, setMinsStr] = useState<string>('25');
  const [priority, setPriority] = useState<'high' | 'normal'>('normal');
  const [showAdvanced, setShowAdvanced] = useState(Boolean(defaultWeekdays));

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
      category,
      priority,
      durationMins: totalMins,
      paused: false,
    });
    setTitle('');
    if (!defaultWeekdays) setShowAdvanced(false);
    if (onAdded) onAdded();
  };

  return (
    <form onSubmit={handleSubmit} className="bg-sky-950/25 border border-sky-400/25 rounded-xl p-2 flex flex-col gap-2 shrink-0">
      <div className="flex items-start gap-2">
        <textarea
          rows={1}
          value={title}
          onChange={(e) => {
            const val = e.target.value;
            setTitle(val);
            if (val.length > 0 && !showAdvanced) {
              setShowAdvanced(true);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="Add daily quest, revision topic, or weekday goal..."
          className="flex-1 min-w-0 bg-black/50 border border-sky-500/20 focus:border-sky-400/70 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-sky-200/35 outline-none resize-none leading-snug max-h-20 overflow-y-auto hidden-scrollbar"
        />
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className={`px-2 py-1.5 rounded-lg border text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
            showAdvanced
              ? 'bg-sky-500/20 border-sky-400/50 text-sky-100'
              : 'bg-white/5 hover:bg-white/10 border-white/10 text-sky-200/80'
          }`}
          title="Schedule & time options"
        >
          <Sliders className="w-3 h-3" />
          <span className="hidden sm:inline">{formatCadenceSummary(cadence, weekdays, parseInt(intervalDaysStr || '3', 10) || 3)}</span>
        </button>
        <button
          type="submit"
          disabled={!title.trim()}
          className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-black text-xs flex items-center gap-1 shrink-0 cursor-pointer transition-all active:scale-95 shadow-[0_0_12px_rgba(56,189,248,0.35)]"
        >
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </div>

      {showAdvanced && (
        <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-sky-500/15 text-[10px]">
          <div className="flex items-center gap-1 flex-wrap">
            {([
              { id: 'daily', label: 'Daily' },
              { id: 'weekdays', label: 'Weekdays' },
              { id: 'interval', label: 'Every N Days' },
              { id: 'spaced', label: 'Spaced 1→30d' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCadence(opt.id)}
                className={`px-2 py-1 rounded-md font-bold border transition-all cursor-pointer ${
                  cadence === opt.id
                    ? 'bg-sky-500/25 border-sky-400/70 text-sky-200'
                    : 'bg-black/40 border-white/10 text-white/55 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {cadence === 'weekdays' && (
            <div className="flex items-center gap-1">
              {WEEKDAY_BUTTONS.map((w) => {
                const active = weekdays.includes(w.day);
                return (
                  <button
                    key={w.day}
                    type="button"
                    onClick={() => toggleWeekday(w.day)}
                    className={`w-6 h-6 rounded-md font-black border text-[9px] cursor-pointer ${
                      active
                        ? 'bg-sky-500 text-slate-950 border-sky-300'
                        : 'bg-black/40 text-white/50 border-white/10 hover:text-white'
                    }`}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
          )}

          {cadence === 'interval' && (
            <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-md px-2 py-0.5">
              <span className="text-white/60">Every</span>
              <input
                type="text"
                inputMode="numeric"
                value={intervalDaysStr}
                onChange={(e) => setIntervalDaysStr(sanitizeDigits(e.target.value, 2))}
                className="w-8 bg-transparent text-center text-sky-200 font-bold outline-none"
                placeholder="3"
              />
              <span className="text-white/60">days</span>
            </div>
          )}

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="bg-black/50 border border-white/15 rounded-md px-2 py-1 text-white/85 font-semibold outline-none"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c} className="bg-slate-900">
                {c}
              </option>
            ))}
          </select>

          {/* Separate Clearable Hrs & Min Inputs */}
          <div className="flex items-center gap-1.5 bg-black/40 border border-white/15 rounded-md px-2 py-0.5">
            <Clock className="w-3 h-3 text-sky-400 shrink-0" />
            <input
              type="text"
              inputMode="numeric"
              value={hrsStr}
              onChange={(e) => setHrsStr(sanitizeDigits(e.target.value, 2))}
              className="w-7 bg-transparent text-center text-white font-bold outline-none border-b border-white/15 focus:border-sky-400"
              placeholder="0"
              title="Target Hours"
            />
            <span className="text-white/50">h</span>
            <input
              type="text"
              inputMode="numeric"
              value={minsStr}
              onChange={(e) => setMinsStr(sanitizeDigits(e.target.value, 3))}
              className="w-8 bg-transparent text-center text-white font-bold outline-none border-b border-white/15 focus:border-sky-400"
              placeholder="0"
              title="Target Minutes"
            />
            <span className="text-white/50">m</span>
          </div>

          <button
            type="button"
            onClick={() => setPriority((p) => (p === 'high' ? 'normal' : 'high'))}
            className={`px-2 py-1 rounded-md font-bold border cursor-pointer ${
              priority === 'high'
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                : 'bg-black/40 border-white/10 text-white/50'
            }`}
          >
            {priority === 'high' ? '★ High' : 'Normal'}
          </button>
        </div>
      )}
    </form>
  );
}

function formatCadenceSummary(cadence: GrindTargetCadence, weekdays: number[], intervalDays: number) {
  if (cadence === 'daily') return 'Daily';
  if (cadence === 'weekdays') return `${weekdays.length}d/wk`;
  if (cadence === 'interval') return `Every ${intervalDays}d`;
  return 'Spaced';
}

interface TodaySystemViewProps {
  todayKey: string;
  pendingToday: GrindTarget[];
  completedToday: GrindTarget[];
  spotlightId: string | null;
  onSelectSpotlight: (id: string) => void;
  onStartFocus: (target: GrindTarget) => void;
}

export function TodaySystemView({
  todayKey,
  pendingToday,
  completedToday,
  spotlightId,
  onSelectSpotlight,
  onStartFocus,
}: TodaySystemViewProps) {
  const { toggleGrindTargetToday, snoozeGrindTargetToDate } = useDashboardStore();
  const [showCompletedList, setShowCompletedList] = useState(false);

  const spotlight =
    pendingToday.find((t) => t.id === spotlightId) || pendingToday[0] || null;
  const sideQueue = spotlight ? pendingToday.filter((t) => t.id !== spotlight.id) : [];

  const spotlightBase = spotlight ? Math.max(1, Number(spotlight.durationMins) || 25) : 25;
  const spotlightSpent = spotlight ? getTargetSpentToday(spotlight, todayKey) : 0;
  const spotlightRemaining = spotlight ? getTargetRemainingToday(spotlight, todayKey) : 25;

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0 h-full">
      <QuickAddTargetForm />

      {spotlight ? (
        <div className="grid grid-cols-1 md:grid-cols-[1.35fr_1fr] gap-2.5 flex-1 min-h-0 items-stretch">
          {/* TOP / CENTER FOCUSED QUEST SPOTLIGHT */}
          <div className="relative rounded-2xl border border-sky-400/50 bg-gradient-to-br from-sky-950/60 via-[#07132a]/90 to-indigo-950/60 p-3 sm:p-4 shadow-[0_0_30px_rgba(56,189,248,0.16)] overflow-hidden flex flex-col justify-between min-h-0">
            <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-sky-400 rounded-tl-md pointer-events-none" />
            <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-sky-400 rounded-tr-md pointer-events-none" />
            <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-sky-400 rounded-bl-md pointer-events-none" />
            <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-sky-400 rounded-br-md pointer-events-none" />

            <div className="flex items-center justify-between gap-2 mb-1.5 shrink-0">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-400 animate-pulse" />
                Active Priority Quest
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-sky-200 font-bold">
                {pendingToday.length} Pending
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col">
              <ScrollableWithArrows className="pr-1">
                <div className="text-center py-2 sm:py-3 px-1 sm:px-2 my-auto">
                  <div className="flex items-center justify-center gap-1.5 flex-wrap mb-2">
                    {spotlight.priority === 'high' && (
                      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200">
                        ★ High Priority
                      </span>
                    )}
                    {spotlight.category && (
                      <span className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-sky-100">
                        {spotlight.category}
                      </span>
                    )}
                    <span className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300">
                      {formatCadenceLabel(spotlight)}
                    </span>
                    {getTargetStreak(spotlight, todayKey) > 0 && (
                      <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/40 text-orange-300 flex items-center gap-1">
                        <Flame className="w-3 h-3" /> {getTargetStreak(spotlight, todayKey)}
                      </span>
                    )}
                  </div>

                  <h3 className="text-base sm:text-xl md:text-2xl font-black tracking-tight text-white drop-shadow-[0_0_18px_rgba(56,189,248,0.35)] break-words whitespace-pre-wrap leading-tight">
                    {spotlight.title}
                  </h3>

                  <div className="flex flex-col items-center gap-1 mt-2">
                    <p className="text-[11px] text-sky-200/80 font-medium">
                      {spotlightSpent > 0 ? (
                        spotlightRemaining > 0 ? (
                          <>
                            Remaining Today: <strong className="text-emerald-300">{formatDurationHrsMin(spotlightRemaining)}</strong>{' '}
                            <span className="text-white/45">({formatDurationHrsMin(spotlightSpent)} / {formatDurationHrsMin(spotlightBase)} done)</span>
                          </>
                        ) : (
                          <span className="text-emerald-300 font-bold">
                            Target Time Completed! ({formatDurationHrsMin(spotlightSpent)} / {formatDurationHrsMin(spotlightBase)})
                          </span>
                        )
                      ) : (
                        <>
                          Focus Target: <strong className="text-sky-100">{formatDurationHrsMin(spotlightBase)}</strong>
                        </>
                      )}
                    </p>
                    {spotlightSpent > 0 && (
                      <div className="w-40 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-500"
                          style={{ width: `${Math.min(100, Math.round((spotlightSpent / spotlightBase) * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </ScrollableWithArrows>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 mt-2 pt-2.5 border-t border-sky-400/20 shrink-0">
              <button
                type="button"
                onClick={() => toggleGrindTargetToday(spotlight.id, todayKey)}
                className="flex-1 min-w-[120px] py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-[0_0_20px_rgba(16,185,129,0.4)] transition-all active:scale-95 cursor-pointer"
              >
                <Check className="w-4 h-4 stroke-[3]" /> Complete
              </button>
              <button
                type="button"
                onClick={() => onStartFocus(spotlight)}
                className="py-2 px-3 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-sky-100 font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                title="Launch Focus Timer for remaining quest time today"
              >
                <Play className="w-3.5 h-3.5 fill-sky-300 text-sky-300" /> Focus ({formatDurationHrsMin(spotlightRemaining > 0 ? spotlightRemaining : spotlightBase)})
              </button>
              <button
                type="button"
                onClick={() => snoozeGrindTargetToDate(spotlight.id, addDaysToDateKey(todayKey, 1))}
                className="py-2 px-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white/70 hover:text-white font-semibold text-xs flex items-center gap-1 transition-all cursor-pointer"
                title="Skip today and show tomorrow"
              >
                <SkipForward className="w-3.5 h-3.5" /> Skip
              </button>
            </div>
          </div>

          {/* SIDE / BOTTOM REMAINING QUEUE WITH ScrollableWithArrows (NO TRUNCATE) */}
          <div className="flex flex-col gap-1.5 bg-black/35 border border-sky-400/20 rounded-2xl p-2.5 min-h-[120px] flex-1 overflow-hidden">
            <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10 shrink-0">
              <span className="text-[10px] font-black uppercase tracking-widest text-sky-300/80">
                Up Next ({sideQueue.length})
              </span>
              <span className="text-[9px] text-white/40">Click to focus</span>
            </div>

            <ScrollableWithArrows className="pr-1">
              {sideQueue.length === 0 ? (
                <div className="text-center py-6 text-xs text-sky-200/50 italic">
                  This is your last pending quest for today!
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 pb-1">
                  {sideQueue.map((item) => {
                    const rem = getTargetRemainingToday(item, todayKey);
                    const spent = getTargetSpentToday(item, todayKey);
                    return (
                      <div
                        key={item.id}
                        onClick={() => onSelectSpotlight(item.id)}
                        className="group flex items-start gap-2.5 p-2 rounded-xl bg-white/[0.04] hover:bg-sky-500/15 border border-white/10 hover:border-sky-400/40 cursor-pointer transition-all"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleGrindTargetToday(item.id, todayKey);
                          }}
                          className="w-5 h-5 mt-0.5 rounded-md border border-sky-400/50 bg-black/40 hover:bg-emerald-500/30 hover:border-emerald-400 flex items-center justify-center shrink-0 cursor-pointer"
                          title="Mark done"
                        >
                          <Check className="w-3 h-3 text-transparent group-hover:text-emerald-300" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white break-words whitespace-pre-wrap leading-snug">{item.title}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[9px] text-sky-200/60 mt-0.5">
                            <span>{formatCadenceLabel(item)}</span>
                            <span>• {spent > 0 ? `${formatDurationHrsMin(rem)} left` : formatDurationHrsMin(item.durationMins || 25)}</span>
                            {item.priority === 'high' && <span className="text-amber-300 font-bold">• ★</span>}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onStartFocus(item);
                          }}
                          className="p-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 shrink-0 cursor-pointer"
                          title="Start Timer"
                        >
                          <Play className="w-3 h-3 fill-sky-300" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollableWithArrows>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-emerald-400/40 bg-gradient-to-br from-emerald-950/50 via-[#071a18]/85 to-teal-950/50 p-5 text-center shadow-[0_0_25px_rgba(16,185,129,0.15)]">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-black uppercase tracking-widest mb-2">
            <Trophy className="w-3.5 h-3.5" /> Daily Quest Cleared
          </div>
          <h3 className="text-base sm:text-xl font-black text-white">
            {completedToday.length > 0
              ? `All ${completedToday.length} quests for today are completed!`
              : 'No quests scheduled yet — add your first daily or weekly target above!'}
          </h3>
          <p className="text-xs text-emerald-200/70 mt-1">
            Consistent small wins every day compound into massive rank & skill gains.
          </p>
        </div>
      )}

      {/* COMPLETED TODAY COLLAPSIBLE */}
      {completedToday.length > 0 && (
        <div className="bg-black/30 border border-white/10 rounded-xl p-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowCompletedList((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-bold text-emerald-300/90 px-1 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" /> Completed Today ({completedToday.length})
            </span>
            {showCompletedList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showCompletedList && (
            <div className="max-h-28 mt-2 pt-2 border-t border-white/10 flex flex-col">
              <ScrollableWithArrows className="pr-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {completedToday.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => toggleGrindTargetToday(item.id, todayKey)}
                          className="w-4 h-4 mt-0.5 rounded bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0 cursor-pointer"
                          title="Undo completion"
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </button>
                        <span className="text-white/75 line-through break-words whitespace-pre-wrap leading-snug">{item.title}</span>
                      </div>
                      {isTargetCompletedOn(item, todayKey) && (
                        <span className="text-[9px] text-emerald-300/80 font-mono shrink-0">
                          {formatCadenceLabel(item)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollableWithArrows>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WeeklyPlannerView({ todayKey }: { todayKey: string }) {
  const { grindTargets } = useDashboardStore();
  const todayWd = new Date().getDay();
  const [selectedDay, setSelectedDay] = useState<number>(todayWd);

  const dailyTargets = (grindTargets || []).filter((t) => !t.paused && t.cadence === 'daily');
  const intervalTargets = (grindTargets || []).filter((t) => !t.paused && (t.cadence === 'interval' || t.cadence === 'spaced'));

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0 h-full">
      <QuickAddTargetForm defaultWeekdays={[selectedDay]} />

      {(dailyTargets.length > 0 || intervalTargets.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 px-1 shrink-0">
          <span className="text-[10px] font-black uppercase tracking-wider text-sky-300/80 mr-1">Always Active:</span>
          {dailyTargets.map((t) => (
            <span key={t.id} className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200 font-semibold break-words">
              {t.title} (Daily)
            </span>
          ))}
          {intervalTargets.map((t) => (
            <span key={t.id} className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-400/30 text-purple-200 font-semibold break-words">
              {t.title} ({formatCadenceLabel(t)})
            </span>
          ))}
        </div>
      )}

      <ScrollableWithArrows className="pr-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pb-2">
          {WEEKDAY_BUTTONS.map((w) => {
            const isToday = w.day === todayWd;
            const isSelected = w.day === selectedDay;
            const dayItems = (grindTargets || []).filter(
              (t) => !t.paused && (t.cadence === 'daily' || (t.cadence === 'weekdays' && (t.weekdays || []).includes(w.day)))
            );
            return (
              <div
                key={w.day}
                onClick={() => setSelectedDay(w.day)}
                className={`rounded-xl border p-2.5 flex flex-col gap-1.5 cursor-pointer transition-all ${
                  isToday
                    ? 'border-sky-400/70 bg-sky-950/40 shadow-[0_0_15px_rgba(56,189,248,0.18)]'
                    : isSelected
                      ? 'border-indigo-400/50 bg-white/[0.06]'
                      : 'border-white/10 bg-black/35 hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center justify-between border-b border-white/10 pb-1">
                  <span className="text-xs font-black text-white flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5 text-sky-400" /> {w.label}
                    {isToday && (
                      <span className="text-[8px] px-1.5 py-0.5 rounded bg-sky-500 text-slate-950 font-black uppercase">
                        Today
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-white/50">{dayItems.length}</span>
                </div>
                {dayItems.length === 0 ? (
                  <p className="text-[10px] text-white/35 italic py-2">No quests assigned</p>
                ) : (
                  dayItems.map((t) => (
                    <div
                      key={`${w.day}-${t.id}`}
                      className={`text-[10.5px] px-2 py-1 rounded-lg border flex items-start justify-between gap-1.5 ${
                        isToday && isTargetCompletedOn(t, todayKey)
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200 line-through'
                          : 'bg-white/[0.04] border-white/10 text-white/85'
                      }`}
                    >
                      <span className="font-semibold break-words whitespace-pre-wrap leading-snug">{t.title}</span>
                      <span className="text-[8.5px] text-sky-300/75 shrink-0 mt-0.5">
                        {t.cadence === 'daily' ? 'Daily' : formatDurationHrsMin(t.durationMins || 25)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      </ScrollableWithArrows>
    </div>
  );
}

export function ManageAndStyleView() {
  const {
    grindTargets, updateGrindTarget, deleteGrindTarget,
    grindBotSkin, setGrindBotSkin,
    grindBotAutoOpen, setGrindBotAutoOpen,
    grindBotDailyFocusGoalMins, setGrindBotDailyFocusGoalMins,
  } = useDashboardStore();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCadence, setEditCadence] = useState<GrindTargetCadence>('daily');
  const [editWeekdays, setEditWeekdays] = useState<number[]>([1, 3, 5]);
  const [editIntervalStr, setEditIntervalStr] = useState<string>('3');
  const [editHrsStr, setEditHrsStr] = useState<string>('0');
  const [editMinsStr, setEditMinsStr] = useState<string>('25');

  // Custom daily focus goal strings (Hrs + Min)
  const [goalHrsStr, setGoalHrsStr] = useState<string>(String(Math.floor((grindBotDailyFocusGoalMins || 240) / 60)));
  const [goalMinsStr, setGoalMinsStr] = useState<string>(String((grindBotDailyFocusGoalMins || 240) % 60));

  useEffect(() => {
    const safe = grindBotDailyFocusGoalMins || 240;
    setGoalHrsStr(String(Math.floor(safe / 60)));
    setGoalMinsStr(String(safe % 60));
  }, [grindBotDailyFocusGoalMins]);

  const applyCustomGoal = () => {
    const h = parseInt(goalHrsStr || '0', 10) || 0;
    const m = parseInt(goalMinsStr || '0', 10) || 0;
    const clamped = Math.max(30, Math.min(960, h * 60 + m || 240));
    setGrindBotDailyFocusGoalMins(clamped);
  };

  const startEdit = (t: GrindTarget) => {
    const base = Math.max(1, t.durationMins || 25);
    setEditingId(t.id);
    setEditTitle(t.title);
    setEditCadence(t.cadence);
    setEditWeekdays(t.weekdays || [1, 3, 5]);
    setEditIntervalStr(String(t.intervalDays || 3));
    setEditHrsStr(String(Math.floor(base / 60)));
    setEditMinsStr(String(base % 60));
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
    });
    setEditingId(null);
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      <ScrollableWithArrows className="pr-1">
        <div className="flex flex-col gap-3 pb-2">
          {/* COMPANION APPEARANCE & BEHAVIOR */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-black/40 border border-sky-400/25 rounded-xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                  Companion Form ({AVAILABLE_GRINDBOT_CHARACTERS.length} Studio Sprites)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {AVAILABLE_GRINDBOT_CHARACTERS.map((s) => {
                  const active = grindBotSkin === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setGrindBotSkin(s.id as GrindCompanionSkin)}
                      style={
                        active
                          ? { borderColor: s.accentHex, boxShadow: `0 0 14px ${s.glowRgba}` }
                          : undefined
                      }
                      className={`flex flex-col items-center gap-1.5 p-2 rounded-xl border transition-all cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 text-white'
                          : 'bg-white/[0.03] border-white/10 text-white/60 hover:text-white'
                      }`}
                    >
                      <GrindBotAvatar skin={s.id} mood="focused" size={56} showEmote={false} />
                      <span className="text-[10px] font-bold text-center leading-tight">{s.name}</span>
                      <span className="text-[8px] text-sky-300/80 uppercase font-black">{s.tag}</span>
                    </button>
                  );
                })}
              </div>
              {PENDING_QUOTA_CHARACTERS.length > 0 && (
                <p className="text-[9px] text-white/45 leading-snug pt-1 border-t border-white/10">
                  Next batch queued ({PENDING_QUOTA_CHARACTERS.map((c) => c.name).join(', ')}) pending image generation quota reset.
                </p>
              )}
            </div>

            <div className="bg-black/40 border border-sky-400/25 rounded-xl p-3 flex flex-col justify-between gap-2.5">
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-sky-300 block mb-1.5">
                  Auto-Popup Rule (After Wake-Up Log)
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 'always', label: 'Every Refresh' },
                    { id: 'pending', label: 'When Pending' },
                    { id: 'off', label: 'Manual Only' },
                  ] as { id: GrindBotAutoOpenMode; label: string }[]).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setGrindBotAutoOpen(m.id)}
                      className={`py-1.5 px-2 rounded-lg border text-[10px] font-bold cursor-pointer transition-all ${
                        grindBotAutoOpen === m.id
                          ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-black uppercase tracking-widest text-sky-300">Daily Focus Goal</span>
                  <span className="font-mono font-bold text-white">
                    {formatDurationHrsMin(grindBotDailyFocusGoalMins || 240)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[120, 180, 240, 360, 480].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGrindBotDailyFocusGoalMins(m)}
                      className={`flex-1 py-1 rounded-md border text-[10px] font-bold cursor-pointer ${
                        grindBotDailyFocusGoalMins === m
                          ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                      }`}
                    >
                      {m / 60}h
                    </button>
                  ))}
                </div>
                {/* User Custom Daily Focus Goal Input */}
                <div className="flex items-center gap-1.5 pt-1 text-[10px]">
                  <span className="text-white/55 font-semibold">Custom:</span>
                  <div className="flex items-center gap-1 bg-black/50 border border-white/15 rounded-md px-2 py-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={goalHrsStr}
                      onChange={(e) => setGoalHrsStr(sanitizeDigits(e.target.value, 2))}
                      onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                      className="w-7 bg-transparent text-center text-white font-bold outline-none border-b border-white/15 focus:border-sky-400"
                      placeholder="4"
                    />
                    <span className="text-white/50">h</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={goalMinsStr}
                      onChange={(e) => setGoalMinsStr(sanitizeDigits(e.target.value, 2))}
                      onKeyDown={(e) => e.key === 'Enter' && applyCustomGoal()}
                      className="w-7 bg-transparent text-center text-white font-bold outline-none border-b border-white/15 focus:border-sky-400"
                      placeholder="0"
                    />
                    <span className="text-white/50">m</span>
                  </div>
                  <button
                    type="button"
                    onClick={applyCustomGoal}
                    className="px-2.5 py-1 rounded-md bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-200 font-bold cursor-pointer"
                  >
                    Set Goal
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* ALL TARGETS CRUD LIST (Multiline wrap + textarea edit) */}
          <div className="bg-black/40 border border-white/10 rounded-xl p-3 flex flex-col gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-sky-300">
              All Configured Quests ({(grindTargets || []).length})
            </span>
            {(grindTargets || []).length === 0 ? (
              <p className="text-xs text-white/40 italic py-4 text-center">No quests created yet.</p>
            ) : (
              (grindTargets || []).map((t) => (
                <div
                  key={t.id}
                  className={`rounded-xl border p-2.5 flex flex-col gap-2 ${
                    t.paused ? 'bg-white/[0.02] border-white/5 opacity-60' : 'bg-white/[0.04] border-white/10'
                  }`}
                >
                  {editingId === t.id ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-start gap-2">
                        <textarea
                          rows={2}
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              saveEdit(t.id);
                            }
                          }}
                          className="flex-1 bg-black/60 border border-sky-400/40 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none resize-none leading-snug"
                        />
                        <button
                          type="button"
                          onClick={() => saveEdit(t.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Save className="w-3 h-3" /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1.5 rounded-lg bg-white/10 text-white/70 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {(['daily', 'weekdays', 'interval', 'spaced'] as const).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setEditCadence(c)}
                            className={`px-2 py-0.5 rounded border font-bold cursor-pointer ${
                              editCadence === c ? 'bg-sky-500/25 border-sky-400 text-sky-200' : 'bg-black/40 border-white/10 text-white/55'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                        {editCadence === 'weekdays' &&
                          WEEKDAY_BUTTONS.map((w) => (
                            <button
                              key={w.day}
                              type="button"
                              onClick={() =>
                                setEditWeekdays((prev) =>
                                  prev.includes(w.day) ? (prev.length > 1 ? prev.filter((x) => x !== w.day) : prev) : [...prev, w.day]
                                )
                              }
                              className={`w-5 h-5 rounded border text-[9px] font-bold cursor-pointer ${
                                editWeekdays.includes(w.day) ? 'bg-sky-500 text-slate-950 border-sky-300' : 'bg-black/40 border-white/10 text-white/50'
                              }`}
                            >
                              {w.short}
                            </button>
                          ))}
                        {editCadence === 'interval' && (
                          <div className="flex items-center gap-1 bg-black/50 border border-white/15 rounded px-1.5 py-0.5">
                            <span className="text-white/55">Every</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={editIntervalStr}
                              onChange={(e) => setEditIntervalStr(sanitizeDigits(e.target.value, 2))}
                              className="w-8 bg-transparent text-center text-white font-bold outline-none"
                            />
                            <span className="text-white/55">d</span>
                          </div>
                        )}
                        <div className="flex items-center gap-1 bg-black/50 border border-white/15 rounded px-2 py-0.5">
                          <Clock className="w-3 h-3 text-sky-400" />
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editHrsStr}
                            onChange={(e) => setEditHrsStr(sanitizeDigits(e.target.value, 2))}
                            className="w-7 bg-transparent text-center text-white font-bold outline-none"
                            title="Target Hours"
                          />
                          <span className="text-white/50">h</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editMinsStr}
                            onChange={(e) => setEditMinsStr(sanitizeDigits(e.target.value, 3))}
                            className="w-8 bg-transparent text-center text-white font-bold outline-none"
                            title="Target Minutes"
                          />
                          <span className="text-white/50">m</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white break-words whitespace-pre-wrap leading-snug">{t.title}</div>
                        <div className="text-[10px] text-sky-200/60 flex flex-wrap items-center gap-2 mt-0.5">
                          <span>{formatCadenceLabel(t)}</span>
                          <span>• {formatDurationHrsMin(t.durationMins || 25)}</span>
                          {t.nextDueDate && <span>• Next: {t.nextDueDate}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateGrindTarget(t.id, { paused: !t.paused })}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
                          title={t.paused ? 'Resume' : 'Pause'}
                        >
                          {t.paused ? <PlayCircle className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(t)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-sky-500/20 text-white/70 hover:text-sky-300 cursor-pointer"
                          title="Edit"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteGrindTarget(t.id)}
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-white/70 hover:text-red-400 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </ScrollableWithArrows>
    </div>
  );
}
