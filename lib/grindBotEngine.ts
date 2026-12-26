import type { GrindTarget } from '@/store/dashboardStore/types';

export const SPACED_REPETITION_STEPS = [1, 3, 7, 14, 30] as const;

export type GrindBotMood = 'proud' | 'focused' | 'nudge' | 'urgent';

export interface LeaderboardEntryLite {
  id?: string;
  displayName?: string;
  isMe?: boolean;
  todayFocused?: number;
  thisWeekFocused?: number;
  thisMonthFocused?: number;
  wakeupTime?: string | number | null;
  streak?: number;
}

/**
 * Returns local calendar date in YYYY-MM-DD shifted by offsetDays.
 */
export function getLocalDateStr(offsetDays = 0): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Parses YYYY-MM-DD into a local Date at midnight.
 */
export function parseLocalDateStr(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/**
 * Adds days to a YYYY-MM-DD string cleanly in local time.
 */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const d = parseLocalDateStr(dateKey);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns weekday index (0 = Sun .. 6 = Sat) for a YYYY-MM-DD key.
 */
export function getWeekdayOfDateKey(dateKey: string): number {
  return parseLocalDateStr(dateKey).getDay();
}

export function isTargetCompletedOn(target: GrindTarget, dateKey: string): boolean {
  return Array.isArray(target.completedDates) && target.completedDates.includes(dateKey);
}

/**
 * Determines whether a target belongs in today's active queue (either still pending today or completed today).
 */
export function isTargetScheduledForDate(target: GrindTarget, dateKey: string): boolean {
  if (target.paused) return false;
  if (isTargetCompletedOn(target, dateKey)) return true;
  if (target.snoozedUntilDate && target.snoozedUntilDate > dateKey) return false;

  if (target.cadence === 'daily') return true;
  if (target.cadence === 'weekdays') {
    const wd = getWeekdayOfDateKey(dateKey);
    return Array.isArray(target.weekdays) && target.weekdays.includes(wd);
  }
  if (target.cadence === 'interval' || target.cadence === 'spaced') {
    if (!target.nextDueDate) return true;
    return target.nextDueDate <= dateKey;
  }
  return false;
}

/**
 * Marks a target as completed on todayKey and computes the next interval / spaced repetition due date.
 */
export function completeTargetOnDate(target: GrindTarget, todayKey: string): GrindTarget {
  const existing = Array.isArray(target.completedDates) ? target.completedDates : [];
  const completedDates = existing.includes(todayKey) ? existing : [...existing, todayKey].slice(-120);

  let nextDueDate = target.nextDueDate || null;
  let spacedStepIndex = target.spacedStepIndex ?? 0;

  if (target.cadence === 'interval') {
    const gap = Math.max(1, Number(target.intervalDays) || 3);
    nextDueDate = addDaysToDateKey(todayKey, gap);
  } else if (target.cadence === 'spaced') {
    const stepDays = SPACED_REPETITION_STEPS[Math.min(spacedStepIndex, SPACED_REPETITION_STEPS.length - 1)];
    nextDueDate = addDaysToDateKey(todayKey, stepDays);
    spacedStepIndex = Math.min(spacedStepIndex + 1, SPACED_REPETITION_STEPS.length - 1);
  }

  return {
    ...target,
    completedDates,
    snoozedUntilDate: null,
    nextDueDate,
    spacedStepIndex,
  };
}

/**
 * Undoes completion for todayKey and restores due date back to todayKey if interval/spaced.
 */
export function undoTargetOnDate(target: GrindTarget, todayKey: string): GrindTarget {
  const completedDates = (target.completedDates || []).filter((d) => d !== todayKey);
  let spacedStepIndex = target.spacedStepIndex ?? 0;
  let nextDueDate = target.nextDueDate ?? null;

  if (target.cadence === 'spaced') {
    spacedStepIndex = Math.max(0, spacedStepIndex - 1);
    nextDueDate = todayKey;
  } else if (target.cadence === 'interval') {
    nextDueDate = todayKey;
  }

  return {
    ...target,
    completedDates,
    nextDueDate,
    spacedStepIndex,
  };
}

/**
 * Computes consecutive scheduled completions up to todayKey.
 */
export function getTargetStreak(target: GrindTarget, todayKey: string): number {
  const doneSet = new Set(target.completedDates || []);
  if (doneSet.size === 0) return 0;

  if (target.cadence === 'daily' || target.cadence === 'weekdays') {
    let streak = 0;
    let cursor = todayKey;
    // Start counting from today if done today, otherwise from the previous due day
    if (!doneSet.has(todayKey)) {
      cursor = addDaysToDateKey(todayKey, -1);
    }
    for (let i = 0; i < 90; i++) {
      const wd = getWeekdayOfDateKey(cursor);
      const isDueThatDay =
        target.cadence === 'daily' ||
        (Array.isArray(target.weekdays) && target.weekdays.includes(wd));
      if (!isDueThatDay) {
        cursor = addDaysToDateKey(cursor, -1);
        continue;
      }
      if (doneSet.has(cursor)) {
        streak++;
        cursor = addDaysToDateKey(cursor, -1);
      } else {
        break;
      }
    }
    return streak;
  }

  return doneSet.size;
}

/**
 * Computes companion mood based on today's focus time, daily target, pending quests, and current hour.
 */
export function computeGrindBotMood(params: {
  todayMins: number;
  dailyGoalMins: number;
  pendingCount: number;
  hour: number;
}): GrindBotMood {
  const { todayMins, dailyGoalMins, pendingCount, hour } = params;
  if (pendingCount === 0 && todayMins >= Math.min(60, dailyGoalMins)) return 'proud';
  if (pendingCount === 0) return 'proud';
  if (todayMins === 0 && hour >= 12) return 'urgent';
  if (pendingCount >= 4 && todayMins < dailyGoalMins * 0.4 && hour >= 17) return 'urgent';
  if (todayMins > 0) return 'focused';
  return 'nudge';
}

/**
 * Infers animated companion mood on the public GrindBoard leaderboard from rank position & focus time.
 */
export function computeLeaderboardMood(params: {
  rankIndex: number;
  totalActive: number;
  focusedMins: number;
}): GrindBotMood {
  const { rankIndex, totalActive, focusedMins } = params;
  if (focusedMins <= 0) return 'nudge';
  if (rankIndex < 3) return 'proud';
  if (totalActive >= 6 && rankIndex < Math.ceil(totalActive * 0.25)) return 'proud';
  if (rankIndex < Math.max(4, Math.ceil(totalActive * 0.65))) return 'focused';
  return 'urgent';
}

/**
 * Returns a hardcoded Solo Leveling System-style message tailored to time of day, today's focus hrs, pending targets, and rank.
 */
export function getDynamicSystemQuote(params: {
  hour: number;
  todayMins: number;
  dailyGoalMins: number;
  pendingCount: number;
  totalTodayCount: number;
  todayRank: number | null;
}): string {
  const { hour, todayMins, dailyGoalMins, pendingCount, totalTodayCount, todayRank } = params;
  const hrs = (todayMins / 60).toFixed(1);
  const goalHrs = (dailyGoalMins / 60).toFixed(1);

  if (totalTodayCount > 0 && pendingCount === 0) {
    if (todayMins >= dailyGoalMins) {
      return `[SYSTEM CLEAR] All ${totalTodayCount} daily quests & ${hrs}h focus quota conquered! You outworked yesterday.`;
    }
    return `[QUESTS COMPLETE] Every target cleared! Push focus from ${hrs}h toward ${goalHrs}h to maximize today's rank.`;
  }

  if (todayMins === 0) {
    if (hour < 11) {
      return `[MORNING AWAKENING] 0m logged so far — ignite the timer early and lock in your first quest before noon.`;
    }
    if (hour < 17) {
      return `[SYSTEM ALERT] Day is halfway gone with 0m focused. Pick the spotlight target and start a 25m sprint now.`;
    }
    if (hour < 22) {
      return `[PENALTY WARNING] 0m logged today with ${pendingCount} pending quest${pendingCount === 1 ? '' : 's'}. One focused block turns the whole day around.`;
    }
    return `[MIDNIGHT DUNGEON] Late-night clutch window open — clear at least 1 quest before sleeping!`;
  }

  if (todayMins >= dailyGoalMins) {
    const rankNote = todayRank && todayRank <= 3 ? `Holding Rank #${todayRank} today — ` : '';
    return `[OVERDRIVE] ${rankNote}${hrs}h / ${goalHrs}h daily target beaten! Clear the remaining ${pendingCount} quest${pendingCount === 1 ? '' : 's'} for total domination.`;
  }

  if (pendingCount === 1) {
    return `[FINAL BOSS] Only 1 target left today (${hrs}h focused). Finish it cleanly and claim full completion!`;
  }

  if (hour >= 21) {
    return `[FINAL HOUR PUSH] ${hrs}h logged, ${pendingCount} targets remaining. Wrap up key revisions before bed.`;
  }

  if (todayRank && todayRank <= 5) {
    return `[RANK #${todayRank} ACTIVE] ${hrs}h logged today. Knock down these ${pendingCount} quests to defend your spot!`;
  }

  return `[MOMENTUM ACTIVE] ${hrs}h / ${goalHrs}h focused today. Lock onto the top quest and eliminate ${pendingCount} remaining target${pendingCount === 1 ? '' : 's'}.`;
}

/**
 * Computes today's leaderboard rank matching LeaderboardTab's exact tie-break sorting,
 * counting ONLY active users with > 1 min focused today, while overriding "isMe"
 * with the fresher local todayMins so rank updates immediately on every minute gain.
 */
export function computeTodayRankFromLeaderboard(
  leaderboard: LeaderboardEntryLite[],
  localTodayMins: number
): { rank: number | null; total: number } {
  if (!Array.isArray(leaderboard) || leaderboard.length === 0) {
    return { rank: null, total: 0 };
  }

  const normalized = leaderboard.map((u) =>
    u.isMe
      ? { ...u, todayFocused: Math.max(u.todayFocused || 0, localTodayMins) }
      : u
  );

  // Only count active users who focused > 1 minute today
  const activeUsers = normalized.filter((u) => (u.todayFocused || 0) > 1);

  const sorted = [...activeUsers].sort((a, b) => {
    const valA = a.todayFocused || 0;
    const valB = b.todayFocused || 0;
    if (valA !== valB) return valB - valA;

    const wakeA = a.wakeupTime ? new Date(a.wakeupTime).getTime() : Infinity;
    const wakeB = b.wakeupTime ? new Date(b.wakeupTime).getTime() : Infinity;
    if (wakeA !== wakeB) return wakeA < wakeB ? -1 : 1;

    const streakA = a.streak || 0;
    const streakB = b.streak || 0;
    if (streakA !== streakB) return streakB - streakA;

    const weekA = a.thisWeekFocused || 0;
    const weekB = b.thisWeekFocused || 0;
    if (weekA !== weekB) return weekB - weekA;

    const monthA = a.thisMonthFocused || 0;
    const monthB = b.thisMonthFocused || 0;
    if (monthA !== monthB) return monthB - monthA;

    return 0;
  });

  const idx = sorted.findIndex((u) => u.isMe);
  return {
    rank: idx >= 0 ? idx + 1 : null,
    total: sorted.length,
  };
}

export interface UpcomingDeadlineSummary {
  id: string;
  text: string;
  date: string;
  daysLeft: number;
}

export function getUpcomingCalendarDeadlines(
  deadlines: any[],
  todayKey: string,
  limit = 2
): UpcomingDeadlineSummary[] {
  if (!Array.isArray(deadlines)) return [];
  const todayDate = parseLocalDateStr(todayKey);

  return deadlines
    .filter((d) => d && !d.isDone && d.date)
    .map((d) => {
      const targetDate = new Date(d.date);
      targetDate.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((targetDate.getTime() - todayDate.getTime()) / 86400000);
      return {
        id: String(d.id || `${d.date}-${d.text}`),
        text: String(d.text || d.title || 'Deadline'),
        date: String(d.date),
        daysLeft,
      };
    })
    .filter((d) => !isNaN(d.daysLeft) && d.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, limit);
}

export const COUNTDOWN_AUTO_DELETE_MS = 5 * 60 * 1000;

export function parseCountdownTargetMs(endDate: string | null | undefined): number {
  if (!endDate) return Infinity;
  const normalized = endDate.includes('T') ? endDate : `${endDate}T23:59:59`;
  const ms = new Date(normalized).getTime();
  return isNaN(ms) ? Infinity : ms;
}

export function sortCountdownsNearestFirst<T extends { id: string; endDate: string | null }>(
  countdowns: T[],
  nowMs = Date.now()
): T[] {
  if (!Array.isArray(countdowns)) return [];
  return [...countdowns].sort((a, b) => {
    const aMs = parseCountdownTargetMs(a.endDate);
    const bMs = parseCountdownTargetMs(b.endDate);
    const aUnset = aMs === Infinity;
    const bUnset = bMs === Infinity;
    if (aUnset && bUnset) return 0;
    if (aUnset) return 1;
    if (bUnset) return -1;

    const aDiff = aMs - nowMs;
    const bDiff = bMs - nowMs;
    const aUpcoming = aDiff > 0;
    const bUpcoming = bDiff > 0;

    // Active upcoming countdowns always sort before reached ones, smallest remaining first
    if (aUpcoming && bUpcoming) return aDiff - bDiff;
    if (aUpcoming) return -1;
    if (bUpcoming) return 1;
    return bDiff - aDiff;
  });
}

export function getClosestCountdowns<T extends { id: string; title: string; endDate: string | null }>(
  countdowns: T[],
  nowMs = Date.now(),
  limit = 3
): Array<T & { remainingMs: number }> {
  const sorted = sortCountdownsNearestFirst(countdowns, nowMs);
  return sorted
    .map((c) => {
      const targetMs = parseCountdownTargetMs(c.endDate);
      return { ...c, remainingMs: targetMs - nowMs };
    })
    .filter((c) => c.remainingMs !== Infinity && c.remainingMs > -COUNTDOWN_AUTO_DELETE_MS)
    .slice(0, limit);
}

export function formatCountdownBrief(remainingMs: number): string {
  if (remainingMs <= 0) {
    const delLeftSecs = Math.max(0, Math.ceil((COUNTDOWN_AUTO_DELETE_MS + remainingMs) / 1000));
    const m = Math.floor(delLeftSecs / 60);
    const s = delLeftSecs % 60;
    return `Reached (${m}:${String(s).padStart(2, '0')} left)`;
  }
  const totalMins = Math.max(1, Math.ceil(remainingMs / 60000));
  const days = Math.floor(totalMins / (60 * 24));
  const hrs = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export interface ActiveQuestTimerSnapshot {
  activeTaskId: string | null;
  timerInitialMins: number | null;
  timerEndAt: number | null;
  timerPausedLeft: number | null;
  timerLastSavedChunks: number;
}

/**
 * Returns unsaved whole minutes elapsed on the currently running or paused timer
 * for `targetId`, closing the 5-minute chunk-save gap without extra DB writes.
 */
export function getLiveTargetUnsavedMins(
  targetId: string,
  timer: ActiveQuestTimerSnapshot | null | undefined,
  nowMs = Date.now()
): number {
  if (!timer || !timer.activeTaskId || timer.activeTaskId !== targetId) return 0;
  const initMins = Number(timer.timerInitialMins) || 0;
  if (initMins <= 0) return 0;

  let remainingSecs: number | null = null;
  if (typeof timer.timerEndAt === 'number' && timer.timerEndAt > 0) {
    remainingSecs = Math.max(0, Math.floor((timer.timerEndAt - nowMs) / 1000));
  } else if (typeof timer.timerPausedLeft === 'number' && timer.timerPausedLeft >= 0) {
    remainingSecs = Math.floor(timer.timerPausedLeft);
  }
  if (remainingSecs === null) return 0;

  const totalElapsedSecs = Math.max(0, initMins * 60 - remainingSecs);
  const savedSecs = Math.max(0, (Number(timer.timerLastSavedChunks) || 0) * 300);
  const unsavedSecs = Math.max(0, totalElapsedSecs - savedSecs);
  return Math.floor(unsavedSecs / 60);
}

export function getTargetSpentToday(
  target: GrindTarget,
  dateKey: string,
  liveExtraMins = 0
): number {
  const saved = Math.max(0, Number(target.focusSpentByDate?.[dateKey]) || 0);
  const extra = Math.max(0, Math.floor(Number(liveExtraMins) || 0));
  return saved + extra;
}

export function getTargetRemainingToday(
  target: GrindTarget,
  dateKey: string,
  liveExtraMins = 0
): number {
  const base = Math.max(1, Number(target.durationMins) || 25);
  const spent = getTargetSpentToday(target, dateKey, liveExtraMins);
  return Math.max(0, base - spent);
}

export function formatDurationHrsMin(totalMins: number): string {
  const safe = Math.max(0, Math.round(totalMins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function formatCadenceLabel(target: GrindTarget): string {
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (target.cadence === 'daily') return 'Daily';
  if (target.cadence === 'weekdays') {
    const days = (target.weekdays || []).slice().sort((a, b) => a - b).map((d) => DAY_SHORT[d]);
    return days.length > 0 ? days.join(' • ') : 'Weekdays';
  }
  if (target.cadence === 'interval') {
    const n = Math.max(1, target.intervalDays || 3);
    return `Every ${n}d`;
  }
  if (target.cadence === 'spaced') {
    const step = SPACED_REPETITION_STEPS[Math.min(target.spacedStepIndex ?? 0, SPACED_REPETITION_STEPS.length - 1)];
    return `Spaced (${step}d)`;
  }
  return 'Daily';
}
