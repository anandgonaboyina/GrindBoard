/**
 * AI Timetable Import / Export & Dynamic Slot Engine
 * Ensures AI-generated or edited schedules align cleanly with dynamically
 * calculated time rows (startTime + cumulative durations).
 */

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const;
export const WEEKENDS = ['Sat', 'Sun'] as const;
export type TimetableScope = 'weekdays' | 'weekends' | 'both';

const DAY_ALIASES: Record<string, string> = {
  mon: 'Mon',
  monday: 'Mon',
  tue: 'Tue',
  tues: 'Tue',
  tuesday: 'Tue',
  wed: 'Wed',
  wednesday: 'Wed',
  thu: 'Thu',
  thur: 'Thu',
  thurs: 'Thu',
  thursday: 'Thu',
  fri: 'Fri',
  friday: 'Fri',
  sat: 'Sat',
  saturday: 'Sat',
  sun: 'Sun',
  sunday: 'Sun',
};

export interface TimetableStoreSnapshot {
  timetableGrid: Record<string, Record<string, string>>;
  timetableColors: Record<string, Record<string, string>>;
  weekdayTimes: any[];
  weekendTimes: any[];
  timetableStartTime: number;
  timetableWeekendStartTime: number;
  timetableCategories?: any[];
}

export function formatSlotTime(totalMins: number): string {
  let h = Math.floor(totalMins / 60) % 24;
  const m = ((totalMins % 60) + 60) % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${ampm}`;
}

export function parseTimeToMins(val: string | number | undefined, fallback = 540): number {
  if (typeof val === 'number' && !isNaN(val)) {
    return Math.max(0, Math.min(1439, Math.round(val)));
  }
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  if (/^\d+$/.test(trimmed)) return Math.max(0, Math.min(1439, parseInt(trimmed, 10)));

  const ampmMatch = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    const ampm = ampmMatch[3].toUpperCase();
    if (h === 12 && ampm === 'AM') h = 0;
    else if (h !== 12 && ampm === 'PM') h += 12;
    return h * 60 + m;
  }

  const h24Match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (h24Match) {
    const h = parseInt(h24Match[1], 10);
    const m = parseInt(h24Match[2], 10);
    return Math.max(0, Math.min(1439, h * 60 + m));
  }
  return fallback;
}

export function normalizeDurations(rawTimes: any[] | undefined): number[] {
  if (!Array.isArray(rawTimes) || rawTimes.length === 0) {
    return [60, 60, 60, 60, 60, 60, 60, 60, 60];
  }
  return rawTimes.map((t) => {
    if (typeof t === 'number' && t > 0) return Math.round(t);
    if (typeof t === 'string') {
      const cleaned = t.trim().toLowerCase();
      if (/^\d+$/.test(cleaned)) {
        const n = parseInt(cleaned, 10);
        return n > 0 ? n : 60;
      }
      const hm = cleaned.match(/^(\d+)\s*h(?:\s*(\d+)\s*m)?$/);
      if (hm) return parseInt(hm[1], 10) * 60 + (hm[2] ? parseInt(hm[2], 10) : 0);
      const mOnly = cleaned.match(/^(\d+)\s*m$/);
      if (mOnly) return Math.max(5, parseInt(mOnly[1], 10));
    }
    return 60;
  });
}

export function computeSlotLabels(startMins: number, durations: number[]): string[] {
  let acc = startMins;
  return durations.map((dur) => {
    const label = formatSlotTime(acc);
    acc += dur;
    return label;
  });
}

function normalizeDayKey(key: string): string | null {
  return DAY_ALIASES[key.trim().toLowerCase()] || null;
}

function serializeSection(
  daysList: readonly string[],
  startMins: number,
  rawTimes: any[],
  grid: Record<string, Record<string, string>>
) {
  const durations = normalizeDurations(rawTimes);
  const timeSlots = computeSlotLabels(startMins, durations);
  const days: Record<string, string[]> = {};
  daysList.forEach((day) => {
    const dayObj = grid?.[day] || {};
    days[day] = timeSlots.map((slot) => (dayObj[slot] ?? 'Free'));
  });
  return {
    startTime: formatSlotTime(startMins),
    durations,
    timeSlots,
    days,
  };
}

export function exportAiTimetableSnapshot(
  state: TimetableStoreSnapshot,
  scope: TimetableScope = 'both'
): Record<string, any> {
  const result: Record<string, any> = {};
  if (scope === 'weekdays' || scope === 'both') {
    result.weekdays = serializeSection(
      WEEKDAYS,
      state.timetableStartTime ?? 540,
      state.weekdayTimes,
      state.timetableGrid
    );
  }
  if (scope === 'weekends' || scope === 'both') {
    result.weekends = serializeSection(
      WEEKENDS,
      state.timetableWeekendStartTime ?? 540,
      state.weekendTimes,
      state.timetableGrid
    );
  }
  return result;
}

export function buildAiRulesPrompt(
  state: TimetableStoreSnapshot,
  scope: TimetableScope = 'both'
): string {
  const snapshot = exportAiTimetableSnapshot(state, scope);
  return `Edit or create my GrindBoard Timetable following these STRICT JSON rules so dynamic time slots align cleanly:

RULES:
1. Return ONLY valid JSON (wrapped in \`\`\`json ... \`\`\` or plain JSON).
2. Output \`"weekdays"\` (Mon-Fri), \`"weekends"\` (Sat-Sun), or BOTH. Any omitted section stays untouched on my existing timetable!
3. Inside each section:
   - \`"startTime"\`: 12-hour string like \`"09:00 AM"\` (or minutes from midnight like \`540\`).
   - \`"durations"\`: array of slot lengths in MINUTES, e.g. \`[60, 60, 45, 90, 60]\`.
   - \`"days"\`: object keyed by \`"Mon"\`, \`"Tue"\`, \`"Wed"\`, \`"Thu"\`, \`"Fri"\` (or \`"Sat"\`, \`"Sun"\`), where EACH day is an ARRAY of strings whose index matches \`"durations"[i]\`!
4. Never hardcode mismatched clock keys — using arrays under \`"days"\` guarantees every slot aligns with \`startTime + cumulative durations\`.
5. Use \`"Free"\` or \`""\` for empty/available slots, and separate multiple topics in one slot with commas (e.g. \`"Graphs, DP"\`). Keep breaks/meals like \`"Lunch"\` intact if present.

MY CURRENT TIMETABLE:
\`\`\`json
${JSON.stringify(snapshot, null, 2)}
\`\`\``;
}

function resolveSectionImport(params: {
  sectionData: any;
  daysObj?: Record<string, any>;
  allowedDays: readonly string[];
  existingStartMins: number;
  existingTimes: any[];
  existingGrid: Record<string, Record<string, string>>;
}) {
  const { sectionData, daysObj, allowedDays, existingStartMins, existingTimes, existingGrid } = params;

  const nextStart =
    sectionData?.startTime !== undefined
      ? parseTimeToMins(sectionData.startTime, existingStartMins)
      : existingStartMins;

  let nextDurations = sectionData?.durations || sectionData?.times
    ? normalizeDurations(sectionData.durations || sectionData.times)
    : normalizeDurations(existingTimes);

  const rawDays: Record<string, any> = sectionData?.days || daysObj || {};

  // Check if any day array is longer than current durations
  let maxLen = nextDurations.length;
  allowedDays.forEach((d) => {
    const val = rawDays[d];
    if (Array.isArray(val) && val.length > maxLen) {
      maxLen = val.length;
    }
  });
  while (nextDurations.length < maxLen) {
    nextDurations.push(60);
  }

  const slotLabels = computeSlotLabels(nextStart, nextDurations);
  const updatedDaysGrid: Record<string, Record<string, string>> = {};

  allowedDays.forEach((day) => {
    const incoming = rawDays[day];
    if (!incoming) {
      if (existingGrid[day]) updatedDaysGrid[day] = { ...existingGrid[day] };
      return;
    }

    const mappedDay: Record<string, string> = {};
    if (Array.isArray(incoming)) {
      slotLabels.forEach((label, idx) => {
        const cellVal = incoming[idx];
        mappedDay[label] = typeof cellVal === 'string' ? cellVal : cellVal != null ? String(cellVal) : 'Free';
      });
    } else if (typeof incoming === 'object') {
      // Normalize any object keys ("9:00 AM" / "09:00" / "slot 0") onto exact slotLabels
      const normalizedKeyLookup = new Map<string, string>();
      Object.entries(incoming).forEach(([k, v]) => {
        const parsedK = /^\d+$/.test(k.trim())
          ? slotLabels[parseInt(k.trim(), 10)]
          : formatSlotTime(parseTimeToMins(k, -1));
        if (parsedK) {
          normalizedKeyLookup.set(parsedK, typeof v === 'string' ? v : String(v ?? 'Free'));
        }
      });

      slotLabels.forEach((label) => {
        if (normalizedKeyLookup.has(label)) {
          mappedDay[label] = normalizedKeyLookup.get(label)!;
        } else if (existingGrid[day]?.[label] !== undefined) {
          mappedDay[label] = existingGrid[day][label];
        } else {
          mappedDay[label] = 'Free';
        }
      });
    }
    updatedDaysGrid[day] = mappedDay;
  });

  return {
    startMins: nextStart,
    times: nextDurations.map((d) => String(d)),
    daysGrid: updatedDaysGrid,
  };
}

export interface AiImportResult {
  success: boolean;
  error?: string;
  updatedScopes?: ('weekdays' | 'weekends')[];
  patch?: Partial<TimetableStoreSnapshot>;
  summary?: string;
}

export function parseAndApplyAiImport(
  rawInput: string,
  currentState: TimetableStoreSnapshot
): AiImportResult {
  const cleaned = rawInput
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    return { success: false, error: 'Paste valid timetable JSON first.' };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { success: false, error: 'Invalid JSON syntax. Please check braces and quotes.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, error: 'JSON root must be an object containing weekdays and/or weekends.' };
  }

  // Collect normalized flat days if provided at root or under timetableGrid
  const flatDays: Record<string, any> = {};
  const candidateSources = [parsed.timetableGrid, parsed.days, parsed];
  candidateSources.forEach((src) => {
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      Object.entries(src).forEach(([k, v]) => {
        const normDay = normalizeDayKey(k);
        if (normDay && v && typeof v === 'object') {
          flatDays[normDay] = v;
        }
      });
    }
  });

  // Also normalize day keys inside parsed.weekdays.days / parsed.weekends.days
  const normalizeSectionDays = (sec: any) => {
    if (!sec || typeof sec !== 'object') return sec;
    const rawDays = sec.days || sec.grid || sec.schedule;
    if (!rawDays || typeof rawDays !== 'object') return sec;
    const norm: Record<string, any> = {};
    Object.entries(rawDays).forEach(([k, v]) => {
      const d = normalizeDayKey(k);
      if (d) norm[d] = v;
    });
    return { ...sec, days: norm };
  };

  const wdSection = normalizeSectionDays(parsed.weekdays);
  const weSection = normalizeSectionDays(parsed.weekends);

  const hasWeekdays = Boolean(
    wdSection ||
      Array.isArray(parsed.weekdayTimes) ||
      WEEKDAYS.some((d) => flatDays[d] !== undefined)
  );
  const hasWeekends = Boolean(
    weSection ||
      Array.isArray(parsed.weekendTimes) ||
      WEEKENDS.some((d) => flatDays[d] !== undefined)
  );

  if (!hasWeekdays && !hasWeekends) {
    return {
      success: false,
      error: 'No weekday (Mon-Fri) or weekend (Sat-Sun) schedule fields found in JSON.',
    };
  }

  const nextGrid: Record<string, Record<string, string>> = { ...(currentState.timetableGrid || {}) };
  const patch: Partial<TimetableStoreSnapshot> = {};
  const updatedScopes: ('weekdays' | 'weekends')[] = [];

  if (hasWeekdays) {
    const resWd = resolveSectionImport({
      sectionData: {
        startTime: wdSection?.startTime ?? parsed.timetableStartTime,
        durations: wdSection?.durations ?? wdSection?.times ?? parsed.weekdayTimes,
        days: wdSection?.days,
      },
      daysObj: flatDays,
      allowedDays: WEEKDAYS,
      existingStartMins: currentState.timetableStartTime ?? 540,
      existingTimes: currentState.weekdayTimes,
      existingGrid: currentState.timetableGrid,
    });
    Object.assign(nextGrid, resWd.daysGrid);
    patch.weekdayTimes = resWd.times;
    patch.timetableStartTime = resWd.startMins;
    updatedScopes.push('weekdays');
  }

  if (hasWeekends) {
    const resWe = resolveSectionImport({
      sectionData: {
        startTime: weSection?.startTime ?? parsed.timetableWeekendStartTime,
        durations: weSection?.durations ?? weSection?.times ?? parsed.weekendTimes,
        days: weSection?.days,
      },
      daysObj: flatDays,
      allowedDays: WEEKENDS,
      existingStartMins: currentState.timetableWeekendStartTime ?? 540,
      existingTimes: currentState.weekendTimes,
      existingGrid: currentState.timetableGrid,
    });
    Object.assign(nextGrid, resWe.daysGrid);
    patch.weekendTimes = resWe.times;
    patch.timetableWeekendStartTime = resWe.startMins;
    updatedScopes.push('weekends');
  }

  patch.timetableGrid = nextGrid;
  if (parsed.timetableColors && typeof parsed.timetableColors === 'object') {
    patch.timetableColors = { ...(currentState.timetableColors || {}), ...parsed.timetableColors };
  }
  if (Array.isArray(parsed.timetableCategories)) {
    patch.timetableCategories = parsed.timetableCategories;
  }

  const scopeLabel =
    updatedScopes.length === 2
      ? 'Weekdays & Weekends'
      : updatedScopes[0] === 'weekdays'
        ? 'Weekdays (Mon–Fri) only'
        : 'Weekends (Sat–Sun) only';

  return {
    success: true,
    updatedScopes,
    patch,
    summary: `Imported ${scopeLabel} cleanly!`,
  };
}

export interface TopicFillResult {
  placed: { day: string; slot: string; topic: string }[];
  unplaced: string[];
  nextGrid: Record<string, Record<string, string>>;
}

export function fillCommaTopicsIntoAvailableSlots(
  topicsRaw: string,
  currentState: TimetableStoreSnapshot,
  scope: TimetableScope,
  treatFreeAsAvailable = true
): TopicFillResult {
  const topics = topicsRaw
    .split(/[,\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const nextGrid: Record<string, Record<string, string>> = {};
  Object.entries(currentState.timetableGrid || {}).forEach(([d, cells]) => {
    nextGrid[d] = { ...(cells || {}) };
  });

  if (topics.length === 0) {
    return { placed: [], unplaced: [], nextGrid };
  }

  const slotsByScope: { days: readonly string[]; slotLabels: string[] }[] = [];
  if (scope === 'weekdays' || scope === 'both') {
    slotsByScope.push({
      days: WEEKDAYS,
      slotLabels: computeSlotLabels(
        currentState.timetableStartTime ?? 540,
        normalizeDurations(currentState.weekdayTimes)
      ),
    });
  }
  if (scope === 'weekends' || scope === 'both') {
    slotsByScope.push({
      days: WEEKENDS,
      slotLabels: computeSlotLabels(
        currentState.timetableWeekendStartTime ?? 540,
        normalizeDurations(currentState.weekendTimes)
      ),
    });
  }

  const isAvailableCell = (val: string | undefined): boolean => {
    const trimmed = (val || '').trim();
    if (!trimmed) return true;
    if (treatFreeAsAvailable && /^(free|open|empty|-|tbd)$/i.test(trimmed)) return true;
    return false;
  };

  const placed: { day: string; slot: string; topic: string }[] = [];
  let topicIdx = 0;

  for (const group of slotsByScope) {
    for (const day of group.days) {
      if (!nextGrid[day]) nextGrid[day] = {};
      for (const slot of group.slotLabels) {
        if (topicIdx >= topics.length) break;
        if (isAvailableCell(nextGrid[day][slot])) {
          const topic = topics[topicIdx++];
          nextGrid[day][slot] = topic;
          placed.push({ day, slot, topic });
        }
      }
      if (topicIdx >= topics.length) break;
    }
    if (topicIdx >= topics.length) break;
  }

  return {
    placed,
    unplaced: topics.slice(topicIdx),
    nextGrid,
  };
}
