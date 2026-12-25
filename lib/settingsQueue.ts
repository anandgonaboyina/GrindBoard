'use client';

import { isDemoSessionActive } from '@/lib/demoSession';

export const SETTINGS_OFFLINE_QUEUE_KEY = 'settings_offline_queue';
export const SETTINGS_PRECONFLICT_BACKUP_KEY = 'settings-storage.preconflict.bak';

export interface SettingsQueueAction {
  type: 'UPDATE_SETTINGS';
  updates: Record<string, any>;
  queuedAt?: number;
  baseLastModified?: number;
}

export interface ConflictFieldDiff {
  key: string;
  label: string;
  localValue: any;
  cloudValue: any;
  reason: 'both_changed' | 'overwrite_risk';
}

export interface SettingsConflictSnapshot {
  id: string;
  diffs: ConflictFieldDiff[];
  cloudLastModified: number;
  localUpdatedAt: number;
  cloudData: Record<string, any>;
  localUpdates: Record<string, any>;
  sentSerialized: string[];
  notice?: string | null;
}

export type SettingsGuardAction =
  | 'pull-blocked'
  | 'push-blocked'
  | 'preview-applied'
  | 'reverted'
  | 'committed-local'
  | 'committed-cloud';

export function isPrimaryDashboardRoute(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname.startsWith('/dashboard');
}

/** Console-only diagnostic logger (never prints tokens or secrets). */
export function logSettingsGuard(
  action: SettingsGuardAction,
  detail: {
    fieldCount?: number;
    localTs?: number;
    cloudTs?: number;
    reason?: string;
    route?: string;
  } = {},
): void {
  if (typeof window === 'undefined') return;
  try {
    console.warn('[settings-guard]', {
      route: detail.route ?? window.location.pathname,
      action,
      fieldCount: detail.fieldCount ?? 0,
      localTs: detail.localTs ?? 0,
      cloudTs: detail.cloudTs ?? 0,
      reason: detail.reason ?? 'unspecified',
    });
  } catch {
    /* ignore logging errors */
  }
}

export interface FlushSettingsQueueOptions {
  isExcluded?: () => boolean;
  getIsBootSynced: () => boolean;
  ensureBootSynced?: () => Promise<boolean>;
  getBaseLastModified: () => number;
  getBaselineState?: () => Record<string, any> | null;
  sanitizeAction?: (action: SettingsQueueAction) => SettingsQueueAction;
  onSuccess?: (lastModified: number | null, queueEmpty: boolean) => void;
  onConflict?: (cloudData: Record<string, any> | null, cloudLastModified: number | null) => void;
}

let isFlushingSettingsQueue = false;
let syncFrozen = false;
let pendingConflict: SettingsConflictSnapshot | null = null;
const conflictListeners = new Set<(c: SettingsConflictSnapshot | null) => void>();

const applyLocalResolvedHandlers: Array<(updates: Record<string, any>, lastModified: number, opts?: { isPreview?: boolean }) => void> = [];
const applyCloudResolvedHandlers: Array<(cloudData: Record<string, any>, lastModified: number, opts?: { isPreview?: boolean }) => void> = [];

export function registerConflictResolutionHandlers(handlers: {
  applyLocal?: (updates: Record<string, any>, lastModified: number, opts?: { isPreview?: boolean }) => void;
  applyCloud?: (cloudData: Record<string, any>, lastModified: number, opts?: { isPreview?: boolean }) => void;
}) {
  if (handlers.applyLocal && !applyLocalResolvedHandlers.includes(handlers.applyLocal)) {
    applyLocalResolvedHandlers.push(handlers.applyLocal);
  }
  if (handlers.applyCloud && !applyCloudResolvedHandlers.includes(handlers.applyCloud)) {
    applyCloudResolvedHandlers.push(handlers.applyCloud);
  }
}

export function isSettingsSyncFrozen(): boolean {
  return syncFrozen;
}

export function setSettingsSyncFrozen(frozen: boolean): void {
  syncFrozen = frozen;
}

export function getPendingSettingsConflict(): SettingsConflictSnapshot | null {
  return pendingConflict;
}

export function subscribeSettingsConflict(
  fn: (c: SettingsConflictSnapshot | null) => void,
): () => void {
  conflictListeners.add(fn);
  return () => {
    conflictListeners.delete(fn);
  };
}

function emitConflict(snapshot: SettingsConflictSnapshot | null) {
  pendingConflict = snapshot;
  syncFrozen = snapshot !== null;
  conflictListeners.forEach((fn) => fn(snapshot));
}

export function readSettingsOfflineQueue(): SettingsQueueAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SETTINGS_OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Synchronously appends/merges a dot-notation delta into `settings_offline_queue`
 * so an abrupt offline shutdown never drops pending user edits.
 */
export function appendSettingsDelta(
  updates: Record<string, any>,
  baseLastModified: number,
): SettingsQueueAction[] {
  if (typeof window === 'undefined' || isDemoSessionActive()) return [];
  const queue = readSettingsOfflineQueue();
  const now = Date.now();
  const cleanBase = Number.isFinite(Number(baseLastModified)) ? Number(baseLastModified) : 0;

  if (queue.length > 0 && queue[queue.length - 1].type === 'UPDATE_SETTINGS') {
    const last = queue[queue.length - 1];
    last.updates = { ...last.updates, ...updates };
    last.queuedAt = now;
    if (last.baseLastModified === undefined) {
      last.baseLastModified = cleanBase;
    }
  } else {
    queue.push({
      type: 'UPDATE_SETTINGS',
      updates: { ...updates },
      queuedAt: now,
      baseLastModified: cleanBase,
    });
  }

  try {
    localStorage.setItem(SETTINGS_OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* ignore quota error */
  }
  return queue;
}

export function flattenQueuedUpdates(queue: SettingsQueueAction[]): {
  updates: Record<string, any>;
  earliestBaseLm: number;
  latestQueuedAt: number;
} {
  const updates: Record<string, any> = {};
  let earliestBaseLm = Infinity;
  let latestQueuedAt = 0;

  for (const action of queue) {
    if (action?.type !== 'UPDATE_SETTINGS' || !action.updates || typeof action.updates !== 'object') {
      continue;
    }
    if (typeof action.baseLastModified === 'number' && Number.isFinite(action.baseLastModified)) {
      earliestBaseLm = Math.min(earliestBaseLm, action.baseLastModified);
    }
    if (typeof action.queuedAt === 'number' && action.queuedAt > latestQueuedAt) {
      latestQueuedAt = action.queuedAt;
    }
    Object.assign(updates, action.updates);
  }

  return {
    updates,
    earliestBaseLm: Number.isFinite(earliestBaseLm) ? earliestBaseLm : 0,
    latestQueuedAt: latestQueuedAt || Date.now(),
  };
}

export function getNestedValue(obj: Record<string, any> | null | undefined, dotKey: string): any {
  if (!obj || typeof obj !== 'object') return undefined;
  if (dotKey in obj) return obj[dotKey];
  const parts = dotKey.split('.');
  let cur: any = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

export function applyDotUpdatesToObject(
  target: Record<string, any>,
  dotUpdates: Record<string, any>,
): Record<string, any> {
  const result = { ...target };
  for (const [dotKey, val] of Object.entries(dotUpdates)) {
    if (dotKey.startsWith('clockOffsets.')) {
      const subKey = dotKey.slice('clockOffsets.'.length);
      const prev =
        result.clockOffsets && typeof result.clockOffsets === 'object' && !Array.isArray(result.clockOffsets)
          ? { ...result.clockOffsets }
          : {};
      prev[subKey] = val;
      result.clockOffsets = prev;
      continue;
    }
    if (!dotKey.includes('.')) {
      result[dotKey] = val;
    } else {
      const parts = dotKey.split('.');
      let cur = result;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts[i];
        cur[p] = cur[p] && typeof cur[p] === 'object' && !Array.isArray(cur[p]) ? { ...cur[p] } : {};
        cur = cur[p];
      }
      cur[parts[parts.length - 1]] = val;
    }
  }
  return result;
}

function isEmptyLike(val: any): boolean {
  if (val === undefined || val === null || val === '') return true;
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object') return Object.keys(val).length === 0;
  return false;
}

const KNOWN_SETTING_DEFAULTS: Record<string, any> = {
  wallpaper: '/wallpapers/naruto.webp',
  theme: 'dark',
  clockStyle: 'default',
  fontFamily: 'Inter',
  activeTheme: 'default',
  panicShortcutKey: 'ctrl+z',
  focusShortcutKey: 'ctrl+h',
  idleThresholdMins: 15,
  idleCooldownMins: 5,
  quoteDisplayDurationSecs: 0,
  idleQuoteSource: 'both',
  useDefaultQuotes: true,
  useCustomQuotes: false,
  enableAlarmSound: true,
  enableAlarmVibration: false,
  idleOverlayEnabled: false,
  timerCompleteQuoteEnabled: false,
  intervalQuoteEnabled: false,
  alarmVolume: 0.8,
  soundEffectVolume: 0.5,
  dashboardScale: 1,
  mobileDashboardScale: 1,
  dockScale: 1,
};

const NESTED_COMPARE_SECTIONS = new Set([
  'generalSettings',
  'displaySettings',
  'hideConfig',
  'mobileHideConfig',
  'clockOffsets',
  'widgetOffsets',
  'lockedWidgets',
]);

const TRANSIENT_COMPARE_KEYS = new Set([
  '_hasHydrated',
  'lastModified',
  'timerEndAt',
  'timerPausedLeft',
  'timerInitialMins',
  'timerDeviceId',
  'timerLastSavedChunks',
  'timerLastAlertedChunks',
  'timerLastUpdated',
  'stopwatchStartTime',
  'stopwatchDeviceId',
  'stopwatchLastSavedChunks',
  'activeTaskId',
  'activeTaskTitle',
  'history',
  'dailyTimes',
  'countdowns',
  'deadlines',
  'syntheticDeadlines',
  'tasks',
  'tomorrowTasks',
  'notes',
  'roadmaps',
  'timetableGrid',
  'timetableColors',
  'weekdayTimes',
  'weekendTimes',
  'isQuotePopupOpen',
  'currentQuote',
  'awayFromFocusStartedAt',
  'snoozedUntil',
  'isTaskManagerOpen',
  'isStatsOpen',
  'isTasksModalOpen',
  'isTimetableModalOpen',
  'isLeaderboardModalOpen',
  'timerTrigger',
  'isNotesOpen',
  'isPlansOpen',
  'isTimetableOpen',
  'isDayStartModalOpen',
  'isVideoMuted',
  'isVideoPlaying',
  'isSettingsOpen',
  'isStopwatchOpen',
  'isAlarmPlaying',
  'isTimerIntervalRinging',
  'isStopwatchIntervalRinging',
  'timerDeadmanActive',
  'stopwatchDeadmanActive',
  'isTourOpen',
  'isNewsOpen',
  'isGrindBotOpen',
  'settingsActiveTab',
  'connectInitialTab',
  'isHidden',
  'isPanicHidden',
  'isDemoMode',
  'demoDisplayName',
  'demoExpiresAt',
  'userGroups',
  'selectedGroupId',
  'viewingFriend',
]);

function isDefaultOrEmptyValue(key: string, val: any): boolean {
  if (isEmptyLike(val)) return true;
  const base = key
    .replace(/^generalSettings\./, '')
    .replace(/^displaySettings\./, '');
  if (base in KNOWN_SETTING_DEFAULTS) {
    return areValuesEqual(val, KNOWN_SETTING_DEFAULTS[base]);
  }
  return false;
}

function flattenSettingsForCompare(
  obj: Record<string, any> | null | undefined,
): Record<string, any> {
  const out: Record<string, any> = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (TRANSIENT_COMPARE_KEYS.has(k) || typeof v === 'function') continue;
    if (NESTED_COMPARE_SECTIONS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) {
      const isSettingsEnvelope = k === 'generalSettings' || k === 'displaySettings';
      for (const [subK, subV] of Object.entries(v)) {
        if (typeof subV === 'function' || TRANSIENT_COMPARE_KEYS.has(subK)) continue;
        // Normalize generalSettings.*/displaySettings.* to base key so flat dashboard-storage
        // matches nested GET /api/settings documents without false overwrite conflicts.
        out[isSettingsEnvelope ? subK : `${k}.${subK}`] = subV;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function humanizeSettingKey(dotKey: string): string {
  const stripped = dotKey
    .replace(/^generalSettings\./, '')
    .replace(/^displaySettings\./, '')
    .replace(/^hideConfig\./, 'Widget visibility: ')
    .replace(/^mobileHideConfig\./, 'Mobile visibility: ');

  const known: Record<string, string> = {
    wallpaper: 'Wallpaper',
    theme: 'Theme',
    activeTheme: 'Active Theme',
    clockStyle: 'Clock Style',
    fontFamily: 'Font Family',
    alarmSound: 'Alarm Sound',
    alarmVolume: 'Alarm Volume',
    alarmDurationSecs: 'Alarm Duration (s)',
    selectedSound: 'Ambient Sound',
    soundEffectVolume: 'Sound Effect Volume',
    enableAlarmSound: 'Alarm Sound Enabled',
    enableAlarmVibration: 'Alarm Vibration',
    grindBotSkin: 'Companion Skin',
    grindBotLocked: 'Companion Position Lock',
    grindBotDailyFocusGoalMins: 'Daily Focus Goal (min)',
    grindBotIdleNudgeEnabled: 'Idle Focus Nudge',
    grindBotIdleNudgeMins: 'Idle Nudge Threshold (min)',
    grindBotClickMode: 'Companion Click Mapping',
    grindTargets: 'Daily Quests',
    idleOverlayEnabled: 'Idle Overlay',
    idleThresholdMins: 'Idle Threshold (min)',
    idleCooldownMins: 'Idle Cooldown (min)',
    dashboardScale: 'Dashboard Scale',
    mobileDashboardScale: 'Mobile Scale',
    dockScale: 'Dock Scale',
    isSlideshowEnabled: 'Wallpaper Slideshow',
    slideshowIntervalMins: 'Slideshow Interval (min)',
    customQuotes: 'Custom Quotes',
    hideDesktopIcons: 'Hide Windows Desktop Icons',
    startupLockEnabled: 'Startup Lock Screen',
    startupLockQuotesEnabled: 'Startup Lock Quotes',
    startupLockQuotePosition: 'Startup Lock Quote Position',
  };

  if (known[stripped]) return known[stripped];
  return stripped
    .replace(/\./g, ' → ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

function areValuesEqual(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

const ROUTINE_EXCLUDED_CONFLICT_KEYS = new Set([
  'wallpaper',
  'currentBgSrc',
  'currentBgType',
  'activeDesktopCustomIndex',
  'activeMobileCustomIndex',
  'isSlideshowEnabled',
  'slideshowIntervalMins',
  'grindBotSkin',
  'grindBotLocked',
  'grindBotDesktopPos',
  'grindBotMobilePos',
  'grindBotDesktopSize',
  'grindBotMobileSize',
  'grindBotClickMode',
  'clockOffset',
  'dockOffset',
  'rightWidgetsOffset',
  'widgetPositions',
  'widgetZIndices',
  'lockedWidgets',
  'dashboardScale',
  'mobileDashboardScale',
  'dockScale',
  'clockScale',
  'hideDesktopIcons',
  'startupLockEnabled',
  'startupLockQuotesEnabled',
  'startupLockQuotePosition',
  'lastModified',
]);

/**
 * Full-wipe conflict threshold:
 * - Routine single-field edits (wallpaper switches, Companion x/y position moves,
 *   layout/scale tweaks, offsets, desktop-icon prefs) ALWAYS auto-merge silently.
 * - Show the conflict widget ONLY when:
 *   1. >= 2 populated fields would be reverted to empty/default (`wipeRiskCount >= 2`), OR
 *   2. >= 3 distinct core (non-excluded) setting sections would be overwritten simultaneously.
 */
export const FULL_WIPE_RISK_MIN_FIELDS = 2;
export const FULL_WIPE_CORE_SECTIONS_MIN = 3;

const CRITICAL_NON_EMPTY_ARRAY_KEYS = new Set([
  'customDesktopWallpapers',
  'customMobileWallpapers',
  'customQuotes',
  'customAlarmSounds',
  'grindTargets',
]);

export function isFullWipeConflict(diffs: ConflictFieldDiff[]): boolean {
  if (diffs.length === 0) return false;
  const nonRoutine = diffs.filter((d) => {
    const base = d.key
      .replace(/^generalSettings\./, '')
      .replace(/^displaySettings\./, '');
    return !ROUTINE_EXCLUDED_CONFLICT_KEYS.has(base) && !base.startsWith('widgetPositions.');
  });
  if (nonRoutine.length === 0) return false;

  // Always block silently emptying any critical user-created array (1+ items -> 0 items)
  const hasCriticalArrayWipe = nonRoutine.some((d) => {
    if (d.reason !== 'overwrite_risk') return false;
    const base = d.key
      .replace(/^generalSettings\./, '')
      .replace(/^displaySettings\./, '');
    if (!CRITICAL_NON_EMPTY_ARRAY_KEYS.has(base)) return false;
    const localPopulated = Array.isArray(d.localValue) && d.localValue.length > 0;
    const cloudPopulated = Array.isArray(d.cloudValue) && d.cloudValue.length > 0;
    const localEmpty = !Array.isArray(d.localValue) || d.localValue.length === 0;
    const cloudEmpty = !Array.isArray(d.cloudValue) || d.cloudValue.length === 0;
    return (localPopulated && cloudEmpty) || (cloudPopulated && localEmpty);
  });
  if (hasCriticalArrayWipe) return true;

  const wipeRiskCount = nonRoutine.filter((d) => d.reason === 'overwrite_risk').length;
  if (wipeRiskCount >= FULL_WIPE_RISK_MIN_FIELDS) return true;

  const coreSections = new Set(
    nonRoutine.map((d) => d.key.split('.')[0] || d.key),
  );
  return nonRoutine.length >= FULL_WIPE_CORE_SECTIONS_MIN && coreSections.size >= 2;
}

export function buildSettingsConflictSnapshot(
  cloudData: Record<string, any> | null,
  cloudLastModified: number,
  queue: SettingsQueueAction[],
  sentSerialized: string[],
  notice?: string | null,
): SettingsConflictSnapshot | null {
  if (!cloudData || queue.length === 0) return null;
  const { updates, earliestBaseLm, latestQueuedAt } = flattenQueuedUpdates(queue);
  const keys = Object.keys(updates);
  if (keys.length === 0) return null;

  const cloudMovedSinceLocalEdit = cloudLastModified > 0 && earliestBaseLm < cloudLastModified;
  const diffs: ConflictFieldDiff[] = [];

  for (const key of keys) {
    const localValue = updates[key];
    const cloudValue = getNestedValue(cloudData, key);
    if (areValuesEqual(localValue, cloudValue)) continue;

    // Bi-directional wipe detection (defaults or empty wiping populated settings in either direction)
    const localWipingCloud =
      !isDefaultOrEmptyValue(key, cloudValue) && isDefaultOrEmptyValue(key, localValue);
    const cloudWipingLocal =
      !isDefaultOrEmptyValue(key, localValue) && isDefaultOrEmptyValue(key, cloudValue);
    const overwriteRisk = localWipingCloud || cloudWipingLocal;
    if (cloudMovedSinceLocalEdit || overwriteRisk) {
      diffs.push({
        key,
        label: humanizeSettingKey(key),
        localValue,
        cloudValue,
        reason: overwriteRisk ? 'overwrite_risk' : 'both_changed',
      });
    }
  }

  // Silently auto-merge routine/frequent edits (wallpaper switch, Companion pos, single-field tweaks)
  if (!isFullWipeConflict(diffs)) return null;

  return {
    id: `conflict_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    diffs,
    cloudLastModified,
    localUpdatedAt: latestQueuedAt,
    cloudData,
    localUpdates: updates,
    sentSerialized,
    notice: notice || null,
  };
}

/**
 * Guards page/app refresh & startup cloud hydration against silent full-wipe overwrites
 * (e.g., Cloud defaults/empty overwriting populated Local settings OR vice versa).
 * Uses the exact same `isFullWipeConflict` threshold so routine edits stay silent.
 */
export function detectRefreshWipeConflict(
  localState: Record<string, any> | null | undefined,
  cloudState: Record<string, any> | null | undefined,
  cloudLastModified: number,
  notice?: string | null,
): SettingsConflictSnapshot | null {
  if (typeof window === 'undefined' || isDemoSessionActive()) return null;
  if (!localState || !cloudState) return null;

  const flatLocal = flattenSettingsForCompare(localState);
  const flatCloud = flattenSettingsForCompare(cloudState);
  const allKeys = new Set([...Object.keys(flatLocal), ...Object.keys(flatCloud)]);
  const diffs: ConflictFieldDiff[] = [];
  const localUpdates: Record<string, any> = {};

  for (const key of allKeys) {
    const base = key
      .replace(/^generalSettings\./, '')
      .replace(/^displaySettings\./, '');
    if (ROUTINE_EXCLUDED_CONFLICT_KEYS.has(base) || base.startsWith('widgetPositions.')) continue;

    const hasLocal = key in flatLocal;
    const hasCloud = key in flatCloud;
    const localValue = hasLocal ? flatLocal[key] : undefined;
    const cloudValue = hasCloud ? flatCloud[key] : undefined;
    if (areValuesEqual(localValue, cloudValue)) continue;

    // Only flag fields where cloud EXPLICITLY holds a default/empty value overwriting a customized local value.
    // Missing/undefined keys on the cloud doc are uninitialized fields (never a wipe!) — skipping them
    // prevents false conflicts that freeze background DB saves.
    if (!hasCloud || cloudValue === undefined) continue;
    const cloudWipingLocal =
      !isDefaultOrEmptyValue(key, localValue) && isDefaultOrEmptyValue(key, cloudValue);
    // Keep the exact cloud path when writing back to PATCH /api/settings so Settings doc updates cleanly
    const writeKey =
      cloudState.generalSettings && key in cloudState.generalSettings
        ? `generalSettings.${key}`
        : cloudState.displaySettings && key in cloudState.displaySettings
          ? `displaySettings.${key}`
          : key;
    if (cloudWipingLocal) {
      diffs.push({
        key: writeKey,
        label: humanizeSettingKey(key),
        localValue,
        cloudValue,
        reason: 'overwrite_risk',
      });
      localUpdates[writeKey] = localValue;
    }
  }

  if (!isFullWipeConflict(diffs)) return null;

  const snapshot: SettingsConflictSnapshot = {
    id: `refresh_conflict_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    diffs,
    cloudLastModified: Number.isFinite(cloudLastModified) ? cloudLastModified : 0,
    localUpdatedAt: Number(localState.lastModified || Date.now()),
    cloudData: cloudState,
    localUpdates,
    sentSerialized: [],
    notice:
      notice ||
      'Refresh blocked a potential reset to defaults. Review your local vs. cloud settings before applying.',
  };
  logSettingsGuard('pull-blocked', {
    fieldCount: diffs.length,
    localTs: snapshot.localUpdatedAt,
    cloudTs: snapshot.cloudLastModified,
    reason: 'detectRefreshWipeConflict',
  });
  emitConflict(snapshot);
  return snapshot;
}

/**
 * Outbound empty-overwrite / wipe-risk guard (same rules as inbound).
 * Blocks automatic or manual pushes before sending if the outgoing state shrinks
 * populated arrays to empty or flips multiple enabled features back to defaults.
 */
export function detectOutboundWipeConflict(
  baselineState: Record<string, any> | null | undefined,
  outgoingState: Record<string, any> | null | undefined,
  cloudLastModified: number,
  reason: string,
  sentSerialized: string[] = [],
): SettingsConflictSnapshot | null {
  if (typeof window === 'undefined' || isDemoSessionActive()) return null;
  if (!baselineState || !outgoingState) return null;

  const flatBase = flattenSettingsForCompare(baselineState);
  const flatOut = flattenSettingsForCompare(outgoingState);
  const allKeys = new Set([...Object.keys(flatBase), ...Object.keys(flatOut)]);
  const diffs: ConflictFieldDiff[] = [];
  const localUpdates: Record<string, any> = {};

  for (const key of allKeys) {
    const base = key
      .replace(/^generalSettings\./, '')
      .replace(/^displaySettings\./, '');
    if (ROUTINE_EXCLUDED_CONFLICT_KEYS.has(base) || base.startsWith('widgetPositions.')) continue;
    if (!(key in flatOut)) continue;

    const baseVal = flatBase[key];
    const outVal = flatOut[key];
    if (areValuesEqual(baseVal, outVal)) continue;

    // Only flag destructive/default-reset outbound writes (populated -> empty/default)
    const wipingBaseline =
      !isDefaultOrEmptyValue(key, baseVal) && isDefaultOrEmptyValue(key, outVal);
    if (wipingBaseline) {
      diffs.push({
        key,
        label: humanizeSettingKey(key),
        localValue: outVal,
        cloudValue: baseVal,
        reason: 'overwrite_risk',
      });
      localUpdates[key] = outVal;
    }
  }

  if (!isFullWipeConflict(diffs)) return null;

  const snapshot: SettingsConflictSnapshot = {
    id: `outbound_conflict_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    diffs,
    cloudLastModified: Number.isFinite(cloudLastModified) ? cloudLastModified : 0,
    localUpdatedAt: Number(outgoingState.lastModified || Date.now()),
    cloudData: baselineState,
    localUpdates,
    sentSerialized,
    notice: `Outbound push blocked (${reason}): local state appears to reset populated settings to defaults.`,
  };
  logSettingsGuard('push-blocked', {
    fieldCount: diffs.length,
    localTs: snapshot.localUpdatedAt,
    cloudTs: snapshot.cloudLastModified,
    reason,
  });
  emitConflict(snapshot);
  return snapshot;
}

export interface SettingsPreviewRollback {
  choice: 'local' | 'cloud';
  dashboardStorageRaw: string | null;
  settingsStorageRaw: string | null;
  lastModifiedRaw: string | null;
  queueRaw: string | null;
  previousLocalState: Record<string, any>;
}

/**
 * Stages a conflict resolution choice as a LOCAL PREVIEW ONLY (zero cloud push, sync stays paused).
 * Saves `settings-storage.preconflict.bak` and returns an exact rollback copy for instant Revert.
 */
export function applySettingsConflictPreview(
  choice: 'local' | 'cloud',
  snapshot: SettingsConflictSnapshot,
): SettingsPreviewRollback | null {
  if (typeof window === 'undefined' || isDemoSessionActive()) return null;

  const dashboardStorageRaw = localStorage.getItem('dashboard-storage');
  const settingsStorageRaw = localStorage.getItem('settings-storage');
  const lastModifiedRaw = localStorage.getItem('dashboard_last_modified');
  const queueRaw = localStorage.getItem(SETTINGS_OFFLINE_QUEUE_KEY);

  let previousLocalState: Record<string, any> = {};
  if (dashboardStorageRaw) {
    try {
      previousLocalState = JSON.parse(dashboardStorageRaw)?.state || {};
    } catch {
      previousLocalState = {};
    }
  }

  savePreConflictBackup({
    stage: 'preview',
    chosenSide: choice,
    losingSide: choice === 'local' ? 'cloud' : 'local',
    cloudLastModified: snapshot.cloudLastModified,
    localUpdatedAt: snapshot.localUpdatedAt,
    cloudData: snapshot.cloudData,
    localUpdates: snapshot.localUpdates,
    diffs: snapshot.diffs,
    dashboardStorageRaw,
    settingsStorageRaw,
    lastModifiedRaw,
    queueRaw,
  });

  // Keep sync frozen while the 10s top-left preview pill counts down
  syncFrozen = true;
  if (choice === 'cloud') {
    applyCloudResolvedHandlers.forEach((fn) =>
      fn(snapshot.cloudData, snapshot.cloudLastModified, { isPreview: true }),
    );
  } else {
    applyLocalResolvedHandlers.forEach((fn) =>
      fn(snapshot.localUpdates, snapshot.localUpdatedAt || Date.now(), { isPreview: true }),
    );
  }

  logSettingsGuard('preview-applied', {
    fieldCount: snapshot.diffs.length,
    localTs: snapshot.localUpdatedAt,
    cloudTs: snapshot.cloudLastModified,
    reason: choice === 'local' ? 'preview-local-to-cloud' : 'preview-cloud-to-local',
  });

  return {
    choice,
    dashboardStorageRaw,
    settingsStorageRaw,
    lastModifiedRaw,
    queueRaw,
    previousLocalState,
  };
}

/**
 * Reverts a staged conflict preview back to the exact pre-apply snapshot, keeps sync frozen,
 * and re-emits the conflict snapshot so the modal reopens cleanly on Step 2.
 */
export function revertSettingsConflictPreview(
  rollback: SettingsPreviewRollback | null,
  snapshot: SettingsConflictSnapshot,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (rollback) {
      if (rollback.dashboardStorageRaw !== null) {
        localStorage.setItem('dashboard-storage', rollback.dashboardStorageRaw);
      }
      if (rollback.settingsStorageRaw !== null) {
        localStorage.setItem('settings-storage', rollback.settingsStorageRaw);
      }
      if (rollback.lastModifiedRaw !== null) {
        localStorage.setItem('dashboard_last_modified', rollback.lastModifiedRaw);
      }
      if (rollback.queueRaw !== null) {
        localStorage.setItem(SETTINGS_OFFLINE_QUEUE_KEY, rollback.queueRaw);
      }
      applyCloudResolvedHandlers.forEach((fn) =>
        fn(rollback.previousLocalState, Number(rollback.lastModifiedRaw || 0), { isPreview: true }),
      );
    }
  } catch {
    /* ignore storage restore error */
  }
  syncFrozen = true;
  logSettingsGuard('reverted', {
    fieldCount: snapshot.diffs.length,
    localTs: snapshot.localUpdatedAt,
    cloudTs: snapshot.cloudLastModified,
    reason: 'user-revert-to-step2',
  });
  emitConflict(snapshot);
}

function savePreConflictBackup(payload: Record<string, any>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      SETTINGS_PRECONFLICT_BACKUP_KEY,
      JSON.stringify({ savedAt: Date.now(), ...payload }),
    );
  } catch {
    /* ignore quota error */
  }
}

/**
 * Removes only the acknowledged snapshot items from localStorage,
 * preserving any new edits appended or merged mid-flight.
 */
function pruneAcknowledgedItems(sentSerialized: string[]): boolean {
  const current = readSettingsOfflineQueue();
  const remaining: SettingsQueueAction[] = [];

  for (let i = 0; i < current.length; i++) {
    if (i < sentSerialized.length && JSON.stringify(current[i]) === sentSerialized[i]) {
      continue;
    }
    remaining.push(current[i]);
  }

  if (remaining.length === 0) {
    localStorage.removeItem(SETTINGS_OFFLINE_QUEUE_KEY);
    return true;
  }

  localStorage.setItem(SETTINGS_OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
  return false;
}

/**
 * Commits the user's explicit choice from the Settings Conflict Resolution Modal.
 * Saves the losing side to `settings-storage.preconflict.bak` right before applying.
 */
export async function commitSettingsConflictChoice(
  choice: 'local' | 'cloud',
  snapshot: SettingsConflictSnapshot,
): Promise<{ ok: boolean; refreshed?: boolean; error?: string }> {
  if (typeof window === 'undefined' || isDemoSessionActive()) {
    emitConflict(null);
    return { ok: true };
  }

  if (choice === 'cloud') {
    savePreConflictBackup({
      losingSide: 'local',
      chosenSide: 'cloud',
      cloudLastModified: snapshot.cloudLastModified,
      localUpdatedAt: snapshot.localUpdatedAt,
      localUpdates: snapshot.localUpdates,
      diffs: snapshot.diffs,
    });
    pruneAcknowledgedItems(snapshot.sentSerialized);
    localStorage.setItem('dashboard_last_modified', String(snapshot.cloudLastModified));
    applyCloudResolvedHandlers.forEach((fn) => fn(snapshot.cloudData, snapshot.cloudLastModified));
    logSettingsGuard('committed-cloud', {
      fieldCount: snapshot.diffs.length,
      localTs: snapshot.localUpdatedAt,
      cloudTs: snapshot.cloudLastModified,
      reason: 'commitSettingsConflictChoice',
    });
    emitConflict(null);
    return { ok: true };
  }

  // choice === 'local': save losing Cloud snapshot, then guard overwrite with expectedCloudLastModified
  const token = localStorage.getItem('dashboard_sync_token');
  if (!token || !navigator.onLine) {
    return { ok: false, error: 'You are offline. Reconnect before saving local edits to the cloud.' };
  }

  savePreConflictBackup({
    losingSide: 'cloud',
    chosenSide: 'local',
    cloudLastModified: snapshot.cloudLastModified,
    localUpdatedAt: snapshot.localUpdatedAt,
    cloudData: snapshot.cloudData,
    diffs: snapshot.diffs,
  });

  try {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        actions: [{ type: 'UPDATE_SETTINGS', updates: snapshot.localUpdates }],
        clientBootSynced: true,
        baseLastModified: snapshot.cloudLastModified,
        expectedCloudLastModified: snapshot.cloudLastModified,
      }),
    });

    if (res.status === 409) {
      const json = await res.json().catch(() => null);
      const freshCloud = json?.data && typeof json.data === 'object' ? json.data : null;
      const freshLm = Number(json?.cloudLastModified ?? freshCloud?.lastModified ?? 0);
      const queueNow = readSettingsOfflineQueue();
      const refreshed = buildSettingsConflictSnapshot(
        freshCloud,
        freshLm,
        queueNow,
        queueNow.map((item) => JSON.stringify(item)),
        'Cloud DB changed again during the countdown. Review the refreshed comparison before applying.',
      );
      if (refreshed) {
        emitConflict(refreshed);
        return { ok: false, refreshed: true };
      }
      emitConflict(null);
      return { ok: true };
    }

    if (!res.ok) {
      return { ok: false, error: `Failed to save local edits (HTTP ${res.status}). Queue kept safe.` };
    }

    const json = await res.json().catch(() => null);
    const newLm = Number(json?.lastModified || Date.now());
    localStorage.setItem('dashboard_last_modified', String(newLm));
    pruneAcknowledgedItems(snapshot.sentSerialized);
    applyLocalResolvedHandlers.forEach((fn) => fn(snapshot.localUpdates, newLm));
    logSettingsGuard('committed-local', {
      fieldCount: snapshot.diffs.length,
      localTs: snapshot.localUpdatedAt,
      cloudTs: newLm,
      reason: 'commitSettingsConflictChoice',
    });
    emitConflict(null);
    window.dispatchEvent(new CustomEvent('app_sync_now'));
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error while saving. Local edits and queue were kept safe.' };
  }
}

/**
 * Single shared flusher for `settings_offline_queue` with one in-flight lock.
 * - Auto-merges non-conflicting deltas silently onto the latest cloud doc.
 * - On real conflict or overwrite-wipe risk, freezes background sync and triggers
 *   the Settings Conflict Resolution Modal instead of silently wiping either side.
 */
export async function flushSettingsOfflineQueue(
  opts: FlushSettingsQueueOptions,
): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine || isDemoSessionActive()) return;
  if (!isPrimaryDashboardRoute()) return;
  if (syncFrozen) return;
  if (opts.isExcluded?.()) return;
  if (isFlushingSettingsQueue) return;

  const token = localStorage.getItem('dashboard_sync_token');
  if (!token) return;

  if (!opts.getIsBootSynced()) {
    if (!opts.ensureBootSynced) return;
    const synced = await opts.ensureBootSynced();
    if (!synced) return;
  }

  const initialQueue = readSettingsOfflineQueue();
  if (initialQueue.length === 0) return;

  isFlushingSettingsQueue = true;
  try {
    let retriedAfterNonConflicting409 = false;
    const { earliestBaseLm } = flattenQueuedUpdates(initialQueue);
    let baseLastModified = earliestBaseLm > 0
      ? Math.min(earliestBaseLm, Number(opts.getBaseLastModified() || earliestBaseLm))
      : Number(opts.getBaseLastModified() || 0);

    while (true) {
      if (syncFrozen) return;
      const snapshot = readSettingsOfflineQueue();
      if (snapshot.length === 0) return;

      const sentSerialized = snapshot.map((item) => JSON.stringify(item));
      const payloadActions = opts.sanitizeAction
        ? snapshot.map(opts.sanitizeAction)
        : snapshot;

      // Outbound wipe-risk check before dispatching PATCH /api/settings
      const baselineState = opts.getBaselineState?.() ?? null;
      if (baselineState) {
        const { updates: flatUpdates } = flattenQueuedUpdates(payloadActions);
        const simulatedOut = applyDotUpdatesToObject(baselineState, flatUpdates);
        const outboundConflict = detectOutboundWipeConflict(
          baselineState,
          simulatedOut,
          baseLastModified,
          'flushSettingsOfflineQueue',
          sentSerialized,
        );
        if (outboundConflict) {
          return;
        }
      }

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          actions: payloadActions,
          clientBootSynced: opts.getIsBootSynced(),
          baseLastModified,
        }),
      });

      if (res.ok) {
        const json = await res.json().catch(() => null);
        const lm = json?.lastModified ? Number(json.lastModified) : null;
        if (lm) {
          localStorage.setItem('dashboard_last_modified', String(lm));
        }
        const queueEmpty = pruneAcknowledgedItems(sentSerialized);
        opts.onSuccess?.(lm, queueEmpty);
        return;
      }

      if (res.status === 409) {
        const json = await res.json().catch(() => null);
        const cloudData = json?.data && typeof json.data === 'object' ? json.data : null;
        const cloudLmRaw = json?.cloudLastModified ?? cloudData?.lastModified;
        const cloudLm = Number.isFinite(Number(cloudLmRaw)) ? Number(cloudLmRaw) : 0;

        // Check for real conflicts or overwrite-wipe risk before auto-merging
        const conflict = buildSettingsConflictSnapshot(
          cloudData,
          cloudLm,
          payloadActions,
          sentSerialized,
        );
        if (conflict) {
          emitConflict(conflict);
          return;
        }

        // Non-conflicting delta merge: update baseline silently and replay only modified fields once
        if (cloudLm > 0) {
          localStorage.setItem('dashboard_last_modified', String(cloudLm));
          baseLastModified = cloudLm;
        }
        opts.onConflict?.(cloudData, cloudLm > 0 ? cloudLm : null);

        if (!retriedAfterNonConflicting409 && cloudLm > 0) {
          retriedAfterNonConflicting409 = true;
          continue;
        }
        return;
      }

      return;
    }
  } catch (e) {
    console.warn('[SettingsQueue] Failed to push offline queue. Will retry later.', e);
  } finally {
    isFlushingSettingsQueue = false;
  }
}
