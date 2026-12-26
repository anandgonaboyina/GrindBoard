import { createJSONStorage } from 'zustand/middleware';
import { useDashboardStore } from './index';
import { getSyncToken, getSyncLastModified, setSyncLastModified, mergeDailyTimes } from './helpers';
import { DEMO_STORAGE_KEYS, isDemoSessionActive } from '@/lib/demoSession';
import {
  applyDotUpdatesToObject,
  detectOutboundWipeConflict,
  detectRefreshWipeConflict,
  flattenQueuedUpdates,
  isPrimaryDashboardRoute,
  isSettingsSyncFrozen,
  readSettingsOfflineQueue,
} from '@/lib/settingsQueue';

export let failedToLoadDB = false;
export let hasUnsavedChanges = false;
export let pendingValue: string | null = null;
export let lastSavedValue: string | null = null;
export let isSaving = false;
export let isSyncing = false;
export let isSyncingFromCloud = false;
export let isRemoteHydration = false;
export let isAuthTransition = false;
export let bypassCloudSync = false;
export let abortInstantLoad = false;
export let hasCloudStoreSynced = false;

let saveTimeout: NodeJS.Timeout | null = null;
let skipNextCloudGetItem = false;
let lastSyncedPayloadHash: string | null = null;
let localEditRevision = 0;
let inFlightLocalRehydrate: Promise<void> | null = null;
let queuedLocalRehydrate = false;
let lastStoreFetchAt = 0;
let inFlightStoreFetch: Promise<{
  ok: boolean;
  upToDate?: boolean;
  lastModified?: number;
  data?: { state?: Record<string, any> };
} | null> | null = null;

export const isOverlaySyncDisabled = (): boolean =>
  typeof window !== 'undefined' && !isPrimaryDashboardRoute();

export const setSyncingFromCloud = (val: boolean) => {
  isSyncingFromCloud = val;
  isRemoteHydration = val;
};

const computeStablePayloadHash = (rawValue: string | null): string | null => {
  if (!rawValue) return null;
  try {
    const parsed = JSON.parse(rawValue);
    const st = parsed?.state && typeof parsed.state === 'object' ? { ...parsed.state } : {};
    delete st.timerLastUpdated;
    delete st.lastModified;
    delete st.currentQuote;
    delete st.awayFromFocusStartedAt;
    delete st.snoozedUntil;
    delete st.isAlarmPlaying;
    delete st.isTimerIntervalRinging;
    delete st.isStopwatchIntervalRinging;
    delete st.timerDeadmanActive;
    delete st.stopwatchDeadmanActive;
    return generateHash(JSON.stringify(st));
  } catch {
    return generateHash(rawValue);
  }
};

export async function fetchStoreFromCloudShared(opts: {
  minIntervalMs?: number;
  timeoutMs?: number;
} = {}): Promise<{
  ok: boolean;
  upToDate?: boolean;
  lastModified?: number;
  data?: { state?: Record<string, any> };
} | null> {
  if (typeof window === 'undefined' || !navigator.onLine || isOverlaySyncDisabled() || isDemoSessionActive() || isSettingsSyncFrozen()) {
    return null;
  }
  const token = getSyncToken();
  if (!token) return null;

  if (inFlightStoreFetch) {
    return inFlightStoreFetch;
  }

  const minGap = opts.minIntervalMs ?? 0;
  if (minGap > 0 && Date.now() - lastStoreFetchAt < minGap) {
    return null;
  }

  lastStoreFetchAt = Date.now();
  inFlightStoreFetch = (async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
      const localLastMod = getSyncLastModified() || 0;
      const res = await fetch(`/api/store?t=${Date.now()}&localModified=${localLastMod}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      inFlightStoreFetch = null;
    }
  })();

  return inFlightStoreFetch;
}

export async function rehydrateDashboardFromLocalOnly(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (inFlightLocalRehydrate) {
    queuedLocalRehydrate = true;
    return inFlightLocalRehydrate;
  }
  inFlightLocalRehydrate = (async () => {
    do {
      queuedLocalRehydrate = false;
      skipNextCloudGetItem = true;
      setSyncingFromCloud(true);
      try {
        await useDashboardStore.persist.rehydrate();
      } finally {
        skipNextCloudGetItem = false;
        setSyncingFromCloud(false);
      }
    } while (queuedLocalRehydrate);
  })().finally(() => {
    inFlightLocalRehydrate = null;
  });
  return inFlightLocalRehydrate;
}
export const setAuthTransition = (val: boolean) => { isAuthTransition = val; };
export const setBypassCloudSync = (bypass: boolean = true) => { bypassCloudSync = bypass; };
export const setAbortInstantLoad = (val: boolean) => { abortInstantLoad = val; };

// ----------------------------------------------------------------------
// ANTI-TAMPER SECURE QUEUE ENGINE (Focus Minutes)
// ----------------------------------------------------------------------
const generateHash = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash &= hash; 
  }
  return hash.toString(36);
};

const createFocusSyncId = (dateKey: string) =>
  `${dateKey}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

const readSecureFocusQueueRecord = (): { data: Record<string, number>; syncIds: Record<string, string> } => {
  if (typeof window === 'undefined') return { data: {}, syncIds: {} };
  const raw = localStorage.getItem('unsaved_focus_mins');
  if (!raw) return { data: {}, syncIds: {} };

  try {
    const parsed = JSON.parse(raw);
    if (!parsed.sig || !parsed.data) {
      localStorage.removeItem('unsaved_focus_mins');
      return { data: {}, syncIds: {} };
    }
    const token = getSyncToken() || "offline_fallback_salt";
    if (generateHash(JSON.stringify(parsed.data) + token) !== parsed.sig) {
      localStorage.removeItem('unsaved_focus_mins');
      return { data: {}, syncIds: {} };
    }
    const syncIds = parsed.syncIds && typeof parsed.syncIds === 'object' ? parsed.syncIds : {};
    return { data: parsed.data, syncIds };
  } catch (e) {
    localStorage.removeItem('unsaved_focus_mins');
    return { data: {}, syncIds: {} };
  }
};

export const getSecureFocusQueue = (): Record<string, number> => {
  return readSecureFocusQueueRecord().data;
};

const setSecureFocusQueueRecord = (
  queueData: Record<string, number>,
  syncIds: Record<string, string> = {}
) => {
  if (typeof window === 'undefined') return;
  if (Object.keys(queueData).length === 0) {
    localStorage.removeItem('unsaved_focus_mins');
    return;
  }
  const token = getSyncToken() || "offline_fallback_salt";
  const sig = generateHash(JSON.stringify(queueData) + token);
  const cleanSyncIds: Record<string, string> = {};
  for (const dateKey of Object.keys(queueData)) {
    cleanSyncIds[dateKey] = syncIds[dateKey] || createFocusSyncId(dateKey);
  }
  localStorage.setItem('unsaved_focus_mins', JSON.stringify({ data: queueData, syncIds: cleanSyncIds, sig }));
};

export const setSecureFocusQueue = (queueData: Record<string, number>) => {
  setSecureFocusQueueRecord(queueData);
};

// ----------------------------------------------------------------------
// DEDICATED QUEUE SYNC: Securely pushes offline minutes to the DB
// ----------------------------------------------------------------------
let isSyncingQueue = false;
const FOCUS_SYNC_LOCK_KEY = 'unsaved_focus_sync_lock';
const FOCUS_SYNC_LOCK_TTL_MS = 15000;

export const syncFocusQueue = async () => {
  if (typeof window === 'undefined' || !navigator.onLine || isOverlaySyncDisabled() || isDemoSessionActive()) return;
  if (isSyncingQueue) return;

  const token = getSyncToken();
  if (!token) return;

  const existingLock = Number(localStorage.getItem(FOCUS_SYNC_LOCK_KEY) || '0');
  if (existingLock && Date.now() - existingLock < FOCUS_SYNC_LOCK_TTL_MS) return;

  const { data: queue, syncIds } = readSecureFocusQueueRecord();
  if (Object.keys(queue).length === 0) return;

  isSyncingQueue = true;
  localStorage.setItem(FOCUS_SYNC_LOCK_KEY, Date.now().toString());
  setSecureFocusQueueRecord({});

  let failedQueue: Record<string, number> = {};
  let failedSyncIds: Record<string, string> = {};
  let hasFailures = false;

  try {
    for (const dateStr of Object.keys(queue)) {
      const mins = queue[dateStr];
      if (mins <= 0) continue;
      const syncId = syncIds[dateStr] || createFocusSyncId(dateStr);

      try {
        const res = await fetch('/api/users/streak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ dateStr, minutes: mins, syncId }),
          keepalive: true
        });

        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          if (json.lastModified) setSyncLastModified(json.lastModified);
        } else {
          failedQueue[dateStr] = (failedQueue[dateStr] || 0) + mins;
          failedSyncIds[dateStr] = syncId;
          hasFailures = true;
        }
      } catch (e) {
        failedQueue[dateStr] = (failedQueue[dateStr] || 0) + mins;
        failedSyncIds[dateStr] = syncId;
        hasFailures = true;
      }
    }

    if (hasFailures) {
      const current = readSecureFocusQueueRecord();
      for (const dateStr in failedQueue) {
        const hadExisting = (current.data[dateStr] || 0) > 0;
        current.data[dateStr] = (current.data[dateStr] || 0) + failedQueue[dateStr];
        current.syncIds[dateStr] = hadExisting ? createFocusSyncId(dateStr) : failedSyncIds[dateStr];
      }
      setSecureFocusQueueRecord(current.data, current.syncIds);
    }
  } finally {
    isSyncingQueue = false;
    localStorage.removeItem(FOCUS_SYNC_LOCK_KEY);
  }
};

export const pushStreakToDB = (dateKey: string, minutes: number) => {
  if (typeof window === 'undefined' || minutes <= 0 || isOverlaySyncDisabled() || isDemoSessionActive()) return;

  const token = getSyncToken();
  const syncId = createFocusSyncId(dateKey);

  const enqueue = () => {
    try {
      const current = readSecureFocusQueueRecord();
      const hadExisting = (current.data[dateKey] || 0) > 0;
      current.data[dateKey] = (current.data[dateKey] || 0) + minutes;
      current.syncIds[dateKey] = hadExisting ? createFocusSyncId(dateKey) : syncId;
      setSecureFocusQueueRecord(current.data, current.syncIds);
    } catch (e) {}
  };

  if (!token || !navigator.onLine) {
    enqueue();
    return;
  }

  fetch('/api/users/streak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ dateStr: dateKey, minutes, syncId }),
    keepalive: true
  })
  .then(res => {
    if (!res.ok) throw new Error(`streak API ${res.status}`);
    return res.json();
  })
  .then(json => {
     if (json.lastModified) setSyncLastModified(json.lastModified);
  })
  .catch(() => {
    enqueue();
  });
};

// ----------------------------------------------------------------------
// CROSS-DEVICE TIMER CHECK
// ----------------------------------------------------------------------
export const checkTimerStillActiveInDB = async (type: 'timer' | 'stopwatch'): Promise<'active' | 'stopped' | 'unknown'> => {
  if (typeof window === 'undefined' || !navigator.onLine || isOverlaySyncDisabled() || isDemoSessionActive()) return 'unknown';
  const token = getSyncToken();
  if (!token) return 'unknown';

  try {
    const json = await fetchStoreFromCloudShared({ minIntervalMs: 15000, timeoutMs: 6000 });
    if (!json) return 'unknown';
    if (json.upToDate) return 'active';

    const cloudState = json?.data?.state;
    if (!cloudState) return 'unknown';

    if (type === 'timer') {
      if (cloudState.timerEndAt && cloudState.timerEndAt > Date.now()) return 'active';
      return 'stopped';
    } else {
      if (cloudState.stopwatchStartTime) return 'active';
      return 'stopped';
    }
  } catch {
    return 'unknown';
  }
};

// ----------------------------------------------------------------------
// MAIN STATE SAVE: Only handles DashboardStorage now!
// ----------------------------------------------------------------------
export const performSave = async () => {
  if (isOverlaySyncDisabled() || isDemoSessionActive()) {
    saveTimeout = null;
    pendingValue = null;
    hasUnsavedChanges = false;
    return;
  }
  await syncFocusQueue();

  if (!pendingValue || isSyncingFromCloud || isRemoteHydration || isAuthTransition || isSettingsSyncFrozen()) {
    saveTimeout = null;
    return;
  }

  const nextHash = computeStablePayloadHash(pendingValue);
  if (nextHash && nextHash === lastSyncedPayloadHash) {
    pendingValue = null;
    hasUnsavedChanges = false;
    saveTimeout = null;
    return;
  }

  if (isSyncing) {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(performSave, 500);
    return;
  }
  isSyncing = true;

  if (typeof window !== 'undefined' && !navigator.onLine) {
    hasUnsavedChanges = true;
    isSaving = false;
    isSyncing = false;
    if (!saveTimeout) saveTimeout = setTimeout(performSave, 5000);
    return;
  }

  // Always serialize the latest committed Zustand state at execution time (prevents stale slider/toggle snapshots)
  const freshPayload = buildFilteredStatePayload();
  if (freshPayload) {
    pendingValue = freshPayload;
  }
  const valueToSave = pendingValue!;
  const saveRevision = localEditRevision;
  isSaving = true;

  if (failedToLoadDB || !getSyncToken()) {
    if (pendingValue === valueToSave) {
      pendingValue = null; hasUnsavedChanges = false; saveTimeout = null;
    } else {
      saveTimeout = setTimeout(performSave, 5000);
    }
    isSaving = false;
    isSyncing = false;
    return;
  }

  let success = false;
  try {
    const lastModified = getSyncLastModified();
    let modifiedCollections: string[] = ['DashboardStorage'];
    let modifiedKeys: string[] = [];

    if (lastSavedValue) {
      const oldState = JSON.parse(lastSavedValue).state || {};
      const newState = JSON.parse(valueToSave).state || {};
      
      const TRANSIENT_KEYS = [
        'isSaving', 'hasUnsavedChanges', '_hasHydrated', 'isTaskManagerOpen', 'isCalendarOpen',
        'isTimetableOpen', 'isPlansOpen', 'isNotesOpen', 'isSettingsOpen', 'isNewsOpen',
        'isStatsOpen', 'isMobileCountdownsVisible', 'isCalendarBusy', 'expandedLeaderboardUserId',
        'pendingValue', 'saveTimeout', 'activeNoteId', 'activeCountdownIndex',
        'settingsActiveTab', 'connectInitialTab', 'currentQuote', 'awayFromFocusStartedAt', 'snoozedUntil',
        'isDayStartModalOpen', 'isTourOpen', 'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging', 'timerDeadmanActive', 'stopwatchDeadmanActive', 'isQuotePopupOpen', 'isGrindBotOpen', 'isHidden', 'isPanicHidden'
      ];

      Object.keys(newState).forEach(key => {
        if (key === 'lastModified' || TRANSIENT_KEYS.includes(key)) return;
        if (JSON.stringify(newState[key]) !== JSON.stringify(oldState[key])) {
          modifiedKeys.push(key);
        }
      });

      if (modifiedKeys.length === 0) {
        isSaving = false; hasUnsavedChanges = false; pendingValue = null; saveTimeout = null; 
        isSyncing = false; 
        return;
      }
    } else {
      const newState = JSON.parse(valueToSave).state || {};
      modifiedKeys = Object.keys(newState);
    }

    let parsedData = null;
    try {
      parsedData = JSON.parse(valueToSave);
    } catch (parseErr) {
      isSaving = false; isSyncing = false; return;
    }

    if (parsedData?.state) {
      const LOCAL_ONLY_MEDIA_KEYS = ['customDesktopWallpapers', 'customMobileWallpapers'];
      LOCAL_ONLY_MEDIA_KEYS.forEach(key => {
        if (Array.isArray(parsedData.state[key])) {
          parsedData.state[key] = parsedData.state[key].filter((v: string) => typeof v === 'string' && !v.startsWith('data:'));
        }
      });
      if (typeof parsedData.state.peekModeWallpaper === 'string' && parsedData.state.peekModeWallpaper.startsWith('data:')) {
        delete parsedData.state.peekModeWallpaper;
      }
      
      // 1. Live Timers
      delete parsedData.state.timerEndAt;
      delete parsedData.state.timerPausedLeft;
      delete parsedData.state.timerInitialMins;
      delete parsedData.state.stopwatchStartTime;

      // 2. Primary Collections
      delete parsedData.state.history;
      delete parsedData.state.dailyTimes;
      delete parsedData.state.countdowns;
      delete parsedData.state.deadlines;
      delete parsedData.state.syntheticDeadlines;
      delete parsedData.state.tasks;
      delete parsedData.state.tomorrowTasks;
      delete parsedData.state.notes;
      delete parsedData.state.roadmaps;

      // 3. Timetable
      delete parsedData.state.timetableGrid;
      delete parsedData.state.timetableColors;
      delete parsedData.state.weekdayTimes;
      delete parsedData.state.weekendTimes;

      // 4. UI Configurations & Media Arrays (only guard against uninitialized full-sync wipes when no baseline exists)
      if (!lastSavedValue) {
        delete parsedData.state.hideConfig;
        delete parsedData.state.mobileHideConfig;
        delete parsedData.state.clockOffsets;
        delete parsedData.state.widgetOffsets;
        delete parsedData.state.customDesktopWallpapers;
        delete parsedData.state.customMobileWallpapers;
        if (!modifiedKeys.includes('customQuotes') && (!Array.isArray(parsedData.state.customQuotes) || parsedData.state.customQuotes.length === 0)) {
          delete parsedData.state.customQuotes;
        }
        delete parsedData.state.customAlarmSounds;
        delete parsedData.state.hiddenWallpapers;
        delete parsedData.state.lockedWidgets;
      }

      if (modifiedKeys && modifiedKeys.length > 0) {
        const diffState: any = {};
        modifiedKeys.forEach(k => {
          if (parsedData.state[k] !== undefined) {
            diffState[k] = parsedData.state[k];
          }
        });
        parsedData.state = diffState;
      }
    }

    const DEADLINE_SYNC_KEYS = [
      'deadlines', 'syntheticDeadlines', 'deadlineAlertDays',
      'dismissedDeadlineAlerts', 'disableDeadlineLockOnToday', 'hideYouInLeaderboard'
    ];
    const hasDeadlineChange = modifiedKeys.some((k) => DEADLINE_SYNC_KEYS.includes(k));
    if (hasDeadlineChange && !modifiedCollections.includes('Deadlines')) {
      modifiedCollections.push('Deadlines');
    }

    const SETTINGS_SYNC_KEYS = [
      'wallpaper', 'bgIndex', 'currentBgType', 'lockedWallpaper', 'theme', 'notesThemeOverride', 'timetableThemeOverride', 'is24HourClock',
      'dashboardScale', 'mobileDashboardScale', 'dockScale', 'dockOffset', 'panicShortcutKey', 'focusShortcutKey',
      'panicWallpaperSwitch', 'enablePanicButton', 'panicButtonMode', 'hideConfig', 'mobileHideConfig',
      'clockOffsets', 'widgetOffsets', 'clockStyle', 'fontFamily', 'activeTheme',
      'soundEffectVolume', 'selectedSound', 'alarmSound', 'alarmDurationSecs', 'alarmVolume',
      'enableAlarmSound', 'enableAlarmVibration', 'customAlarmSounds',
      'isTimerIntervalEnabled', 'timerIntervalMins', 'isTaskIntervalAlertEnabled', 'taskIntervalAlertMins', 'taskIntervalRingSecs',
      'isStopwatchIntervalEnabled', 'stopwatchIntervalMins', 'stopwatchAddToStats',
      'showTimer', 'showStopwatch', 'showCountdowns', 'showDeadlines', 'showNotes',
      'showPlans', 'showStats', 'showLeaderboard', 'showTimetable', 'showNews',
      'customDesktopWallpapers', 'customMobileWallpapers', 'hiddenWallpapers',
      'activeDesktopCustomIndex', 'activeMobileCustomIndex', 'customLocalWallpaperName', 'selectedLocalWallpaperName',
      'showGrindBot', 'grindTargets', 'grindBotSkin', 'grindBotAutoOpen', 'grindBotDailyFocusGoalMins',
      'grindBotDesktopPos', 'grindBotLocked', 'grindBotDesktopSize', 'grindBotMobileSize',
      'grindBotIdleNudgeEnabled', 'grindBotIdleNudgeMins', 'grindBotClickMode',
      'idleOverlayEnabled', 'timerCompleteQuoteEnabled', 'intervalQuoteEnabled', 'idleThresholdMins', 'idleCooldownMins', 'quoteDisplayDurationSecs',
      'idleQuoteSource', 'useDefaultQuotes', 'useCustomQuotes', 'customQuotes',
      'notesThemeOverride', 'timetableThemeOverride', 'lastSeenNewsTime', 'hasUnreadNews',
      'isSlideshowEnabled', 'slideshowIntervalMins', 'hasSeenOnboarding',
      'lockedWidgets', 'rightWidgetsOffset', 'enableRightToolbarPeek', 'autoOpenCountdowns',
    ];
    const hasSettingsChange = modifiedKeys.some(
      (k) =>
        SETTINGS_SYNC_KEYS.includes(k) ||
        ((k.startsWith('show') || k.startsWith('hide') || k.startsWith('is')) && k !== 'hideConfig' && k !== 'mobileHideConfig'),
    );
    if (hasSettingsChange && !modifiedCollections.includes('Settings')) {
      modifiedCollections.push('Settings');
    }

    // Strict guard: never push before BOTH initial cloud hydration finished AND user made an explicit edit.
    if (!hasHydratedFromCloud || !hasUserMutated) {
      isSaving = false;
      isSyncing = false;
      if (!hasHydratedFromCloud) scheduleCloudReconcileRetry();
      return;
    }

    // Outbound empty-overwrite / wipe-risk guard (same rules as inbound)
    if (lastSavedValue) {
      try {
        const baselineObj = JSON.parse(lastSavedValue)?.state;
        const outgoingObj = JSON.parse(valueToSave)?.state;
        const outboundConflict = detectOutboundWipeConflict(
          baselineObj,
          outgoingObj,
          lastModified,
          'performSave',
        );
        if (outboundConflict) {
          isSaving = false;
          isSyncing = false;
          pendingValue = null;
          hasUnsavedChanges = false;
          saveTimeout = null;
          return;
        }
      } catch {
        /* continue if baseline JSON cannot be parsed */
      }
    }

    const payload = JSON.stringify({ 
      data: parsedData, 
      lastModified, 
      modifiedCollections, 
      modifiedKeys,
      clientBootSynced: hasHydratedFromCloud,
      isFullSync: false // HARDCODED FALSE: Kills the "First Load Nuke"
    });

    const res = await fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getSyncToken()}` },
      body: payload,
      keepalive: true
    });

    if (res.status === 409) {
      const json = await res.json();
      const parsedCloud = json.cloudData;
      const latestLiveStr = buildFilteredStatePayload() || valueToSave;
      const parsedLocal = JSON.parse(latestLiveStr);

      const userModifications: any = {};
      const liveModifiedKeys = new Set<string>(modifiedKeys || []);
      if (parsedCloud?.state && parsedLocal?.state) {
        Object.keys(parsedLocal.state).forEach((k) => {
          if (k !== 'lastModified' && JSON.stringify(parsedLocal.state[k]) !== JSON.stringify(parsedCloud.state[k])) {
            liveModifiedKeys.add(k);
          }
        });
      }
      const pendingQueueOn409 = readSettingsOfflineQueue();
      const { updates: pendingDeltasOn409 } = flattenQueuedUpdates(pendingQueueOn409);

      if (liveModifiedKeys.size > 0) {
        liveModifiedKeys.forEach((k) => {
          if (k !== 'lastModified' && parsedLocal.state && parsedLocal.state[k] !== undefined) {
            userModifications[k] = parsedLocal.state[k];
          }
        });
      }

      const baseMerged409 = {
        ...parsedLocal.state,
        ...parsedCloud.state,
        ...userModifications,
        history: parsedCloud.state?.history || parsedLocal.state?.history || {},
        dailyTimes: mergeDailyTimes(parsedLocal.state?.dailyTimes || {}, parsedCloud.state?.dailyTimes || {}),
      };
      // Check if cloud 409 response would overwrite populated local settings with defaults
      const conflict409 = detectRefreshWipeConflict(
        parsedLocal.state,
        parsedCloud?.state,
        Number(json.cloudLastModified || 0),
        'Server returned a conflict containing defaults that would overwrite your local settings.',
      );
      if (conflict409) {
        isSaving = false;
        isSyncing = false;
        pendingValue = null;
        hasUnsavedChanges = false;
        saveTimeout = null;
        return;
      }
      // Preserve offline-queued edits across all settings sections (matches Notes/Roadmaps resilience)
      const mergedState =
        pendingQueueOn409.length > 0
          ? applyDotUpdatesToObject(baseMerged409, pendingDeltasOn409)
          : baseMerged409;

      const transientKeys = ['isQuotePopupOpen', 'isTaskManagerOpen', 'isStatsOpen', 'timerTrigger', 'isNotesOpen', 'isPlansOpen', 'isTimetableOpen', 'isDayStartModalOpen', 'isVideoMuted', 'isVideoPlaying', 'isSettingsOpen', 'isStopwatchOpen', '_hasHydrated', 'widgetZIndices', 'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging', 'timerDeadmanActive', 'stopwatchDeadmanActive', 'isTourOpen', 'isNewsOpen', 'isGrindBotOpen', 'selectedGroupId'];
      transientKeys.forEach(key => delete (mergedState as any)[key]);

      const mergedStr = JSON.stringify({ version: 2, state: mergedState });

      setSyncingFromCloud(true);
      if (json.cloudLastModified) setSyncLastModified(json.cloudLastModified);

      if (localEditRevision === saveRevision) {
        writeDashboardLocalWithBackup(mergedStr);
        useDashboardStore.setState(mergedState);
      }

      const pureCloudBaseline = { ...parsedLocal.state, ...parsedCloud.state };
      lastSavedValue = JSON.stringify({ version: 2, state: pureCloudBaseline });
      lastSyncedPayloadHash = computeStablePayloadHash(lastSavedValue);

      const hasRealUserMods = Object.keys(userModifications).length > 0 || localEditRevision !== saveRevision;
      if (hasRealUserMods) {
        pendingValue = localEditRevision !== saveRevision ? (buildFilteredStatePayload() || mergedStr) : mergedStr;
        hasUnsavedChanges = true;
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(performSave, 500);
      } else {
        pendingValue = null;
        hasUnsavedChanges = false;
        lastSavedValue = mergedStr;
        lastSyncedPayloadHash = computeStablePayloadHash(mergedStr);
      }

      setTimeout(() => { setSyncingFromCloud(false); }, 500);
      isSaving = false;
      isSyncing = false;
      return;
    }

    if (!res.ok) throw new Error(`API save failed with status ${res.status}`);

    const json = await res.json();
    if (json.lastModified) setSyncLastModified(json.lastModified);

    success = true;
    lastSavedValue = valueToSave;
    lastSyncedPayloadHash = computeStablePayloadHash(valueToSave);

    if (json.updatedHistory) {
      setSyncingFromCloud(true);
      try {
        useDashboardStore.setState((state: any) => ({ history: { ...state.history, ...json.updatedHistory } }));
        const currentPending = JSON.parse(pendingValue || lastSavedValue);
        if (currentPending.state) {
          currentPending.state.history = { ...currentPending.state.history, ...json.updatedHistory };
          const updatedStr = JSON.stringify(currentPending);
          if (localEditRevision === saveRevision) {
            pendingValue = updatedStr;
          }
          lastSavedValue = updatedStr;
          lastSyncedPayloadHash = computeStablePayloadHash(updatedStr);
        }
      } finally {
        setSyncingFromCloud(false);
      }
    }
  } catch (err) {
    console.warn("Failed to save to DB, storing locally:", err);
  } finally {
    isSaving = false;
    isSyncing = false;
    
    if (success) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('deadlines_offline_queue');
        localStorage.removeItem('countdowns_offline_queue');
        localStorage.removeItem('tasks_offline_queue');
        localStorage.removeItem('notes_offline_queue');
        localStorage.removeItem('timetable_offline_queue');
        localStorage.removeItem('daily_routine_offline_queue');
        localStorage.removeItem('roadmaps_offline_queue');
      }

      const latestLiveStr = buildFilteredStatePayload();
      const latestLiveHash = computeStablePayloadHash(latestLiveStr);
      const hasNewerEdits =
        localEditRevision !== saveRevision ||
        Boolean(latestLiveStr && latestLiveHash && latestLiveHash !== lastSyncedPayloadHash);

      if (!hasNewerEdits) {
        pendingValue = null;
        hasUnsavedChanges = false;
        if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
      } else {
        if (latestLiveStr) pendingValue = latestLiveStr;
        hasUnsavedChanges = true;
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(performSave, 400);
      }
    } else {
      hasUnsavedChanges = true;
      if (saveTimeout) clearTimeout(saveTimeout);
      saveTimeout = setTimeout(performSave, 5000);
    }
  }
};

export const forcePushTimerState = () => {
  if (typeof window !== 'undefined' && !isOverlaySyncDisabled() && !isDemoSessionActive()) {
    if (pendingValue) {
      if (!isSaving) { saveTimeout = setTimeout(performSave, 0); }
      const token = getSyncToken();
      if (token && navigator.onLine) {
        try {
          const parsedData = JSON.parse(pendingValue);
          const explicitModifiedKeys = [
            'timerEndAt', 'timerPausedLeft', 'timerInitialMins', 'timerDeviceId', 
            'timerLastSavedChunks', 'timerLastAlertedChunks', 'timerLastUpdated', 
            'activeTaskId', 'activeTaskTitle',
            'stopwatchStartTime', 'stopwatchDeviceId', 'stopwatchLastSavedChunks'
          ];

          if (parsedData?.state) {
            delete parsedData.state.userGroups;
            delete parsedData.state.selectedGroupId;
            delete parsedData.state.viewingFriend;
            delete parsedData.state.syntheticDeadlines;

            const diffState: any = {};
            explicitModifiedKeys.forEach(k => {
              if (parsedData.state[k] !== undefined) {
                diffState[k] = parsedData.state[k];
              }
            });
            parsedData.state = diffState;
          }

          const payload = JSON.stringify({
            data: parsedData,
            lastModified: getSyncLastModified(), 
            modifiedCollections: ['DashboardStorage'],
            modifiedKeys: explicitModifiedKeys,
            isFullSync: false
          });
          
          fetch('/api/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: payload,
            keepalive: true
          })
          .then(res => res.json())
          .then(json => {
            if (json.lastModified) setSyncLastModified(json.lastModified);
          })
          .catch(() => {});
        } catch (e) { }
      }
    }
  }
};

export let hasHydratedFromCloud = false;
export let hasUserMutated = false;
let systemBootMutationDepth = 0;
let cloudReconcileTimer: ReturnType<typeof setTimeout> | null = null;
let cloudReconcileAttempt = 0;

export const runSystemBootMutation = (fn: () => void) => {
  systemBootMutationDepth += 1;
  try {
    fn();
  } finally {
    systemBootMutationDepth = Math.max(0, systemBootMutationDepth - 1);
  }
};

export const markUserMutated = () => {
  if (!isSyncingFromCloud && !isRemoteHydration && systemBootMutationDepth === 0) {
    hasUserMutated = true;
  }
};

const DASHBOARD_BACKUP_KEY = 'dashboard-storage.bak';

// Protect last-known-good local cache & .bak from being overwritten by empty/default boot snapshots.
const isDefaultWipeOverPopulated = (prevRaw: string | null, nextRaw: string): boolean => {
  if (!prevRaw || !nextRaw) return false;
  try {
    const prevState = JSON.parse(prevRaw)?.state;
    const nextState = JSON.parse(nextRaw)?.state;
    if (!prevState || !nextState || typeof prevState !== 'object' || typeof nextState !== 'object') {
      return false;
    }
    const prevCustomWp = Array.isArray(prevState.customDesktopWallpapers) ? prevState.customDesktopWallpapers.length : 0;
    const nextCustomWp = Array.isArray(nextState.customDesktopWallpapers) ? nextState.customDesktopWallpapers.length : 0;
    const prevCustomQuotes = Array.isArray(prevState.customQuotes) ? prevState.customQuotes.length : 0;
    const nextCustomQuotes = Array.isArray(nextState.customQuotes) ? nextState.customQuotes.length : 0;
    const prevCustomSounds = Array.isArray(prevState.customAlarmSounds) ? prevState.customAlarmSounds.length : 0;
    const nextCustomSounds = Array.isArray(nextState.customAlarmSounds) ? nextState.customAlarmSounds.length : 0;
    const prevHistory = prevState.history && typeof prevState.history === 'object' ? Object.keys(prevState.history).length : 0;
    const nextHistory = nextState.history && typeof nextState.history === 'object' ? Object.keys(nextState.history).length : 0;

    let drops = 0;
    if (prevCustomWp > 0 && nextCustomWp === 0) drops += 1;
    if (prevCustomQuotes > 0 && nextCustomQuotes === 0) drops += 1;
    if (prevCustomSounds > 0 && nextCustomSounds === 0) drops += 1;
    if (prevHistory >= 2 && nextHistory === 0) drops += 1;
    if (prevState.idleOverlayEnabled === true && nextState.idleOverlayEnabled === false) drops += 1;
    if (prevState.timerCompleteQuoteEnabled === true && nextState.timerCompleteQuoteEnabled === false) drops += 1;
    if (prevState.hasSeenOnboarding === true && nextState.hasSeenOnboarding === false) drops += 1;

    return drops >= 2;
  } catch {
    return false;
  }
};

const readDashboardLocalWithBackup = (): string | null => {
  if (typeof window === 'undefined') return null;
  let primaryRaw: string | null = null;
  try {
    const raw = localStorage.getItem('dashboard-storage');
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.state) {
        primaryRaw = raw;
      }
    }
  } catch {
    /* corrupted primary storage; try backup */
  }
  try {
    const bak = localStorage.getItem(DASHBOARD_BACKUP_KEY);
    if (bak && bak.trim()) {
      const parsed = JSON.parse(bak);
      if (parsed && typeof parsed === 'object' && parsed.state) {
        if (!primaryRaw) {
          console.warn('[Persistence] Restored dashboard-storage from .bak snapshot after missing/corrupted boot read.');
          try { localStorage.setItem('dashboard-storage', bak); } catch {}
          return bak;
        }
        // Self-heal if primary was somehow wiped to defaults while .bak still holds real user data
        if (isDefaultWipeOverPopulated(bak, primaryRaw)) {
          console.warn('[Persistence] Restored dashboard-storage from .bak snapshot after detecting default wipe.');
          try { localStorage.setItem('dashboard-storage', bak); } catch {}
          return bak;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return primaryRaw;
};

const writeDashboardLocalWithBackup = (value: string, opts?: { force?: boolean }) => {
  if (typeof window === 'undefined') return;
  try {
    const allowForce = Boolean(opts?.force);
    const currentBak = localStorage.getItem(DASHBOARD_BACKUP_KEY);
    const currentPrimary = localStorage.getItem('dashboard-storage');
    const baseline = currentBak || currentPrimary;
    if (!allowForce && baseline && isDefaultWipeOverPopulated(baseline, value)) {
      console.warn('[Persistence] Blocked default-wipe write to dashboard-storage / .bak');
      return;
    }
    localStorage.setItem('dashboard-storage', value);
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && parsed.state) {
        localStorage.setItem(DASHBOARD_BACKUP_KEY, value);
      }
    } catch {
      /* ignore invalid JSON backup */
    }
  } catch {
    /* ignore quota errors */
  }
};

export async function reconcileCloudAfterBootFailure(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (isOverlaySyncDisabled() || isDemoSessionActive()) return false;
  if (hasHydratedFromCloud) return true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  const token = getSyncToken();
  if (!token) return false;

  try {
    const json = await fetchStoreFromCloudShared({ minIntervalMs: 1500, timeoutMs: 8000 });
    if (!json) {
      scheduleCloudReconcileRetry();
      return false;
    }

    failedToLoadDB = false;
    cloudReconcileAttempt = 0;
    if (cloudReconcileTimer) {
      clearTimeout(cloudReconcileTimer);
      cloudReconcileTimer = null;
    }

    if (json.lastModified) setSyncLastModified(json.lastModified);

    if (json.upToDate || !json.data || !json.data.state) {
      hasHydratedFromCloud = true;
      hasCloudStoreSynced = true;
      const curRoadmaps = useDashboardStore.getState().roadmaps;
      const looksLikeSeed =
        !Array.isArray(curRoadmaps) ||
        curRoadmaps.length === 0 ||
        (curRoadmaps.length === 1 &&
          (curRoadmaps[0]?.id === 'default-roadmap-id' ||
            (curRoadmaps[0]?.id === 'default' && (!Array.isArray(curRoadmaps[0]?.nodes) || curRoadmaps[0].nodes.length === 0))));
      if (looksLikeSeed) {
        void useDashboardStore.getState().fetchRoadmaps(true);
      }
      if (hasUserMutated && pendingValue) {
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(performSave, 400);
      }
      return true;
    }

    const cloudState = json.data.state;
    const localStr = readDashboardLocalWithBackup();
    let localState: any = {};
    if (localStr) {
      try { localState = JSON.parse(localStr).state || {}; } catch {}
    }

    // Block silent full-wipe overwrites on boot-recovery reconcile too
    const refreshConflict = detectRefreshWipeConflict(
      localState,
      cloudState,
      Number(json.lastModified || 0),
    );
    if (refreshConflict) {
      lastSavedValue = localStr;
      lastSyncedPayloadHash = computeStablePayloadHash(localStr);
      hasHydratedFromCloud = true;
      hasCloudStoreSynced = true;
      return false;
    }

    setSyncingFromCloud(true);
    try {
      const currentState = useDashboardStore.getState();
      const baseMerged: any = {
        ...cloudState,
        isHidden: false,
        isPanicHidden: false,
        isAlarmPlaying: Boolean(currentState.isAlarmPlaying),
        enableAlarmSound: cloudState.enableAlarmSound ?? true,
        isSettingsOpen: false,
        settingsActiveTab: 'preferences' as const,
        connectInitialTab: undefined,
        history: { ...(cloudState.history || {}) },
        dailyTimes: mergeDailyTimes(localState.dailyTimes || {}, cloudState.dailyTimes || {}),
      };
      // If the user explicitly mutated while offline/unhydrated, preserve local cache over defaults only if local had real baseline
      const isCompanionDraggingNow =
        typeof window !== 'undefined' &&
        Boolean((window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING);
      const pendingQueueOnReconcile = readSettingsOfflineQueue();
      const { updates: pendingDeltasOnReconcile } = flattenQueuedUpdates(pendingQueueOnReconcile);
      const baseWithPending: any =
        pendingQueueOnReconcile.length > 0
          ? applyDotUpdatesToObject(baseMerged, pendingDeltasOnReconcile)
          : baseMerged;

      // Never clobber an actively running local/offline timer or stopwatch during cloud boot reconcile
      const localTimerActive =
        (typeof currentState.timerEndAt === 'number' && currentState.timerEndAt > Date.now()) ||
        currentState.timerPausedLeft !== null;
      const localStopwatchActive = Boolean(currentState.stopwatchStartTime);
      const liveTimerPreservation: Record<string, any> = {};
      if (localTimerActive) {
        liveTimerPreservation.timerEndAt = currentState.timerEndAt;
        liveTimerPreservation.timerPausedLeft = currentState.timerPausedLeft;
        liveTimerPreservation.timerInitialMins = currentState.timerInitialMins;
        liveTimerPreservation.timerDeviceId = currentState.timerDeviceId;
        liveTimerPreservation.timerLastSavedChunks = currentState.timerLastSavedChunks;
        liveTimerPreservation.timerLastAlertedChunks = currentState.timerLastAlertedChunks;
        liveTimerPreservation.activeTaskId = currentState.activeTaskId;
        liveTimerPreservation.activeTaskTitle = currentState.activeTaskTitle;
      }
      if (localStopwatchActive) {
        liveTimerPreservation.stopwatchStartTime = currentState.stopwatchStartTime;
        liveTimerPreservation.stopwatchDeviceId = currentState.stopwatchDeviceId;
        liveTimerPreservation.stopwatchLastSavedChunks = currentState.stopwatchLastSavedChunks;
      }

      const finalState: any = hasUserMutated && lastSavedValue !== null
        ? { ...baseWithPending, ...localState, ...liveTimerPreservation, history: baseMerged.history, dailyTimes: baseMerged.dailyTimes }
        : {
            ...currentState,
            ...baseWithPending,
            ...liveTimerPreservation,
            ...(isCompanionDraggingNow ? { grindBotDesktopPos: currentState.grindBotDesktopPos } : {}),
          };

      const transientKeys = ['isQuotePopupOpen', 'currentQuote', 'awayFromFocusStartedAt', 'snoozedUntil', 'isTaskManagerOpen', 'isStatsOpen', 'isTasksModalOpen', 'isTimetableModalOpen', 'isLeaderboardModalOpen', 'timerTrigger', 'isNotesOpen', 'isPlansOpen', 'isTimetableOpen', 'isDayStartModalOpen', 'isVideoMuted', 'isVideoPlaying', 'isSettingsOpen', 'isStopwatchOpen', '_hasHydrated', 'widgetZIndices', 'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging', 'timerDeadmanActive', 'stopwatchDeadmanActive', 'isTourOpen', 'isNewsOpen', 'isGrindBotOpen', 'settingsActiveTab', 'connectInitialTab', 'isHidden', 'isPanicHidden'];
      const cleanState: any = { ...finalState };
      transientKeys.forEach((k) => delete cleanState[k]);

      const mergedStr = JSON.stringify({ version: 2, state: cleanState });
      writeDashboardLocalWithBackup(mergedStr);
      useDashboardStore.setState(finalState);
      lastSavedValue = JSON.stringify({ version: 2, state: cloudState });
      lastSyncedPayloadHash = computeStablePayloadHash(lastSavedValue);
      hasHydratedFromCloud = true;
      hasCloudStoreSynced = true;

      if (!hasUserMutated) {
        pendingValue = null;
        hasUnsavedChanges = false;
      }
      return true;
    } finally {
      setTimeout(() => setSyncingFromCloud(false), 300);
    }
  } catch {
    scheduleCloudReconcileRetry();
    return false;
  }
}

export function scheduleCloudReconcileRetry() {
  if (typeof window === 'undefined') return;
  if (isOverlaySyncDisabled() || isDemoSessionActive() || hasHydratedFromCloud) return;
  if (!getSyncToken()) return;
  if (cloudReconcileTimer) return;

  const delays = [3000, 6000, 12000, 24000, 45000];
  const delayMs = delays[Math.min(cloudReconcileAttempt, delays.length - 1)];
  cloudReconcileAttempt += 1;
  cloudReconcileTimer = setTimeout(() => {
    cloudReconcileTimer = null;
    void reconcileCloudAfterBootFailure();
  }, delayMs);
}

const buildFilteredStatePayload = (): string | null => {
  try {
    const stateObj = useDashboardStore.getState();
    if (!stateObj || typeof stateObj !== 'object' || !stateObj._hasHydrated) return null;
    const filteredState = { ...stateObj } as any;
    const transientKeys = [
      'isQuotePopupOpen', 'currentQuote', 'awayFromFocusStartedAt', 'snoozedUntil',
      'isTaskManagerOpen', 'isStatsOpen', 'isTasksModalOpen', 'isTimetableModalOpen',
      'isLeaderboardModalOpen', 'timerTrigger', 'isNotesOpen', 'isPlansOpen',
      'isTimetableOpen', 'isDayStartModalOpen', 'isVideoMuted', 'isVideoPlaying',
      'isSettingsOpen', 'isStopwatchOpen', '_hasHydrated', 'widgetZIndices',
      'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging',
      'timerDeadmanActive', 'stopwatchDeadmanActive', 'isTourOpen', 'isNewsOpen',
      'isGrindBotOpen', 'settingsActiveTab', 'connectInitialTab', 'isHidden', 'isPanicHidden'
    ];
    transientKeys.forEach((key) => delete filteredState[key]);
    return JSON.stringify({ version: 2, state: filteredState });
  } catch {
    return null;
  }
};

export const triggerInstantSave = (delayMs: number = 400) => {
  if (typeof window !== 'undefined' && !isOverlaySyncDisabled() && !isDemoSessionActive()) {
    markUserMutated();
    const serialized = buildFilteredStatePayload();
    if (serialized) {
      const nextHash = computeStablePayloadHash(serialized);
      if (!nextHash || nextHash !== lastSyncedPayloadHash) {
        localEditRevision += 1;
        pendingValue = serialized;
        hasUnsavedChanges = true;
      }
    }
    if (!hasHydratedFromCloud) {
      scheduleCloudReconcileRetry();
      return;
    }
    if (!pendingValue) return;
    if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
    saveTimeout = setTimeout(performSave, Math.max(0, delayMs));
  }
};

if (typeof window !== 'undefined') {
  const triggerAutoSyncOnOnline = () => {
    if (isOverlaySyncDisabled() || isDemoSessionActive()) return;
    if (!hasHydratedFromCloud) {
      // Boot cloud fetch failed or was offline: hydrate from cloud first (read-only), NEVER push defaults!
      void reconcileCloudAfterBootFailure();
      return;
    }
    if (!hasUserMutated && !hasUnsavedChanges) {
      return;
    }
    try {
      syncFocusQueue();
      const serialized = buildFilteredStatePayload();
      if (!serialized) return;
      const nextHash = computeStablePayloadHash(serialized);
      if (nextHash && nextHash === lastSyncedPayloadHash) return;

      pendingValue = serialized;
      hasUnsavedChanges = true;
      failedToLoadDB = false;
      if (!saveTimeout) saveTimeout = setTimeout(performSave, 2000);
    } catch (e) { console.warn("Auto sync trigger failed:", e); }
  };
  const flushPendingSaveNow = () => {
    if (isOverlaySyncDisabled() || isDemoSessionActive()) return;
    if (!hasHydratedFromCloud || !hasUserMutated) return;
    if (!pendingValue && hasUnsavedChanges) {
      pendingValue = buildFilteredStatePayload();
    }
    if (pendingValue && !isSaving && navigator.onLine) {
      if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
      void performSave();
    }
  };
  window.addEventListener('online', triggerAutoSyncOnOnline);
  window.addEventListener('app_sync_now', triggerAutoSyncOnOnline);
  window.addEventListener('pagehide', flushPendingSaveNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSaveNow();
  });
}

// ----------------------------------------------------------------------
// DATA CLEARING APIS
// ----------------------------------------------------------------------
export const clearOldDataAPI = async (_days: number) => { };
export const clearAllDataAPI = async () => {
  if (typeof window === 'undefined' || isDemoSessionActive()) return;
  const token = getSyncToken();
  if (token) {
    try {
      await fetch('/api/store', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ clearAll: true }),
      });
    } catch (e) {
      console.warn('Cloud clearAll failed:', e);
    }
  }
  const workspaceKeys = [
    'dashboard-storage',
    'notes-storage',
    'tasks-storage',
    'timetable-storage',
    'notes_offline_queue',
    'tasks_offline_queue',
    'timetable_offline_queue',
    'settings_offline_queue',
    'deadlines_offline_queue',
    'countdowns_offline_queue',
    'daily_routine_offline_queue',
    'roadmaps_offline_queue',
    'unsaved_focus_mins',
    'dashboard_last_modified',
    'dashboard_sync_last_modified',
  ];
  workspaceKeys.forEach((k) => {
    try { localStorage.removeItem(k); } catch {}
  });
};

// ----------------------------------------------------------------------
// FILE STORAGE (Local cache manager & Cloud Puller)
// ----------------------------------------------------------------------
export const fileStorage = createJSONStorage(() => ({
  getItem: async (_name: string): Promise<string | null> => {
    if (typeof window === 'undefined') return null;

    if (isDemoSessionActive()) {
      const demoDataStr = window.sessionStorage.getItem(DEMO_STORAGE_KEYS.dashboard);
      lastSavedValue = demoDataStr;
      lastSyncedPayloadHash = computeStablePayloadHash(demoDataStr);
      hasCloudStoreSynced = true;
      return demoDataStr;
    }

    const localDataStr = readDashboardLocalWithBackup();

    // /overlay and local-only rehydrations must NEVER hit /api/store or write back to localStorage.
    if (
      isOverlaySyncDisabled() ||
      skipNextCloudGetItem ||
      bypassCloudSync ||
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      abortInstantLoad
    ) {
      const wasLocalRehydrate = skipNextCloudGetItem;
      const wasOverlayDisabled = isOverlaySyncDisabled();
      abortInstantLoad = false;
      bypassCloudSync = false;
      // Preserve existing cloud baseline during local-only rehydration so unsaved /overlay edits are still diffed & pushed
      if (!wasLocalRehydrate || lastSavedValue === null) {
        lastSavedValue = localDataStr;
        lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
      }
      if (wasOverlayDisabled || wasLocalRehydrate) {
        hasCloudStoreSynced = true;
      } else {
        // Offline or boot bypass: keep cloud hydration locked read-only until cloud GET succeeds
        hasHydratedFromCloud = false;
        hasCloudStoreSynced = false;
        failedToLoadDB = true;
        scheduleCloudReconcileRetry();
      }
      return localDataStr;
    }

    const token = getSyncToken();
    if (token) {
      try {
        const json = await fetchStoreFromCloudShared({ timeoutMs: 8000 });
        if (json) {
          failedToLoadDB = false;
          void syncFocusQueue();
          if (json.lastModified) setSyncLastModified(json.lastModified);
          if (json.upToDate) {
            if (localDataStr) writeDashboardLocalWithBackup(localDataStr);
            lastSavedValue = localDataStr;
            lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
            hasCloudStoreSynced = true;
            hasHydratedFromCloud = true;
            return localDataStr;
          }

          if (json.data && json.data.state) {
            setSyncingFromCloud(true);
            try {
              let localState: any = {};
              if (localDataStr) { try { localState = JSON.parse(localDataStr).state || {}; } catch (e) { } }

              const cloudState = json.data.state;
              // Block silent wipe-to-default overwrites on page/app refresh (shows 10s non-blocking widget)
              const refreshConflict = detectRefreshWipeConflict(
                localState,
                cloudState,
                Number(json.lastModified || 0),
              );
              if (refreshConflict) {
                lastSavedValue = localDataStr;
                lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
                hasCloudStoreSynced = true;
                hasHydratedFromCloud = true;
                return localDataStr;
              }
              const hasExistingUserActivity =
                Object.keys(cloudState.history || {}).length > 0 ||
                Object.keys(cloudState.dailyTimes || {}).length > 0 ||
                (Array.isArray(cloudState.roadmaps) && cloudState.roadmaps.length > 0) ||
                (Array.isArray(cloudState.deadlines) && cloudState.deadlines.length > 0);

              const isBrandNewRegistration = localStorage.getItem('grindboard_newly_registered') === '1';
              const resolvedHasSeenOnboarding =
                Boolean(cloudState.hasSeenOnboarding) ||
                (!isBrandNewRegistration && (cloudState.hasSeenOnboarding !== false || hasExistingUserActivity));

              if (resolvedHasSeenOnboarding) {
                localStorage.setItem('grindboard_has_seen_onboarding', 'true');
              }

              const mergedDaily = mergeDailyTimes(localState.dailyTimes || {}, cloudState.dailyTimes || {});
              const cloudDailyNormalized = cloudState.dailyTimes || {};

              const resolvedIdleEnabled =
                cloudState.idleOverlayEnabled !== undefined
                  ? Boolean(cloudState.idleOverlayEnabled)
                  : Boolean(cloudState.grindBotIdleNudgeEnabled ?? false);
              const resolvedIdleThreshold =
                typeof cloudState.idleThresholdMins === 'number'
                  ? cloudState.idleThresholdMins
                  : typeof cloudState.grindBotIdleNudgeMins === 'number'
                    ? cloudState.grindBotIdleNudgeMins
                    : 15;

              const mergedState = {
                ...localState,
                ...cloudState,
                hasSeenOnboarding: resolvedHasSeenOnboarding,
                isHidden: false,
                isPanicHidden: false,
                isAlarmPlaying: Boolean(useDashboardStore.getState().isAlarmPlaying),
                enableAlarmSound: cloudState.enableAlarmSound ?? true,
                idleOverlayEnabled: resolvedIdleEnabled,
                grindBotIdleNudgeEnabled: resolvedIdleEnabled,
                timerCompleteQuoteEnabled: Boolean(cloudState.timerCompleteQuoteEnabled ?? false),
                intervalQuoteEnabled: Boolean(cloudState.intervalQuoteEnabled ?? false),
                idleThresholdMins: resolvedIdleThreshold,
                grindBotIdleNudgeMins: resolvedIdleThreshold,
                idleCooldownMins:
                  typeof cloudState.idleCooldownMins === 'number' ? cloudState.idleCooldownMins : 5,
                quoteDisplayDurationSecs:
                  typeof cloudState.quoteDisplayDurationSecs === 'number'
                    ? cloudState.quoteDisplayDurationSecs
                    : 0,
                idleQuoteSource:
                  cloudState.idleQuoteSource === 'custom' ||
                  cloudState.idleQuoteSource === 'default' ||
                  cloudState.idleQuoteSource === 'both'
                    ? cloudState.idleQuoteSource
                    : 'both',
                useDefaultQuotes: cloudState.useDefaultQuotes ?? true,
                useCustomQuotes: cloudState.useCustomQuotes ?? false,
                customQuotes: Array.isArray(cloudState.customQuotes) ? cloudState.customQuotes : [],
                isSettingsOpen: false, settingsActiveTab: 'preferences', connectInitialTab: undefined,
                history: { ...(cloudState.history || {}) },
                dailyTimes: mergedDaily,
                activeDesktopCustomIndex: localState.activeDesktopCustomIndex !== undefined ? localState.activeDesktopCustomIndex : cloudState.activeDesktopCustomIndex,
                activeMobileCustomIndex: localState.activeMobileCustomIndex !== undefined ? localState.activeMobileCustomIndex : cloudState.activeMobileCustomIndex,
                activePeekModeCustomIndex: localState.activePeekModeCustomIndex !== undefined ? localState.activePeekModeCustomIndex : cloudState.activePeekModeCustomIndex,
              };

              // Preserve any offline queued settings deltas across shutdown -> online reopen (never flash/wipe to cloud defaults!)
              const pendingSettingsQueue = readSettingsOfflineQueue();
              const { updates: pendingDotDeltas } = flattenQueuedUpdates(pendingSettingsQueue);
              const mergedWithPending =
                pendingSettingsQueue.length > 0
                  ? applyDotUpdatesToObject(mergedState, pendingDotDeltas)
                  : mergedState;

              const cloudStr = JSON.stringify({ version: 2, state: mergedWithPending });
              writeDashboardLocalWithBackup(cloudStr);
              const isCompanionDraggingNow =
                Boolean((window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING);
              if (
                !isCompanionDraggingNow &&
                !hasUserMutated &&
                (cloudState.grindBotDesktopPos !== undefined || cloudState.grindBotLocked !== undefined)
              ) {
                try {
                  localStorage.setItem(
                    'grindboard_companion_overlay_layout_v2',
                    JSON.stringify({
                      x: typeof cloudState.grindBotDesktopPos?.x === 'number' ? cloudState.grindBotDesktopPos.x : null,
                      y: typeof cloudState.grindBotDesktopPos?.y === 'number' ? cloudState.grindBotDesktopPos.y : null,
                      locked: false,
                    }),
                  );
                } catch {}
              }

              if (pendingSettingsQueue.length > 0) {
                lastSavedValue = JSON.stringify({ version: 2, state: cloudState });
                lastSyncedPayloadHash = computeStablePayloadHash(lastSavedValue);
                hasCloudStoreSynced = true;
                hasHydratedFromCloud = true;
                setTimeout(() => {
                  void import('./index').then((m) => m.syncSettingsQueue()).catch(() => {});
                }, 800);
                return cloudStr;
              }
              if (JSON.stringify(mergedDaily) !== JSON.stringify(cloudDailyNormalized)) {
                lastSavedValue = JSON.stringify({ version: 2, state: cloudState });
                lastSyncedPayloadHash = computeStablePayloadHash(lastSavedValue);
                pendingValue = cloudStr;
                hasUnsavedChanges = true;
                if (saveTimeout) clearTimeout(saveTimeout);
                saveTimeout = setTimeout(performSave, 2000);
              } else {
                lastSavedValue = cloudStr;
                lastSyncedPayloadHash = computeStablePayloadHash(cloudStr);
              }
              hasCloudStoreSynced = true;
              hasHydratedFromCloud = true;
              return cloudStr;
            } finally {
              setTimeout(() => setSyncingFromCloud(false), 300);
            }
          }
          // Server confirmed empty initial store for new account (json.data === null)
          if (json.data === null) {
            hasCloudStoreSynced = true;
            hasHydratedFromCloud = true;
            lastSavedValue = localDataStr;
            lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
            return localDataStr;
          }
        }
      } catch (e) { console.warn("Cloud fetch failed (network error), falling back to local cache."); }
      // Cloud fetch failed or timed out: stay read-only for auto-sync and schedule backoff reconcile
      failedToLoadDB = true;
      hasHydratedFromCloud = false;
      hasCloudStoreSynced = false;
      lastSavedValue = localDataStr;
      lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
      scheduleCloudReconcileRetry();
      return localDataStr;
    }
    if (!localDataStr) failedToLoadDB = true;
    lastSavedValue = localDataStr;
    lastSyncedPayloadHash = computeStablePayloadHash(localDataStr);
    hasHydratedFromCloud = !token;
    hasCloudStoreSynced = !token;
    return localDataStr;
  },
  setItem: async (_name: string, value: string): Promise<void> => {
    if (typeof window === 'undefined' || isSyncingFromCloud || isRemoteHydration || isAuthTransition) return;
    // Read-only secondary windows never write dashboard-storage or broadcast sync requests.
    if (
      window.location.pathname.startsWith('/idle-overlay') ||
      window.location.pathname.startsWith('/admin')
    ) {
      return;
    }
    if (useDashboardStore?.getState && !useDashboardStore.getState()._hasHydrated) return;

    if (isDemoSessionActive()) {
      try { window.sessionStorage.setItem(DEMO_STORAGE_KEYS.dashboard, value); } catch {}
      return;
    }

    if (isSettingsSyncFrozen()) {
      return;
    }

    const nextHash = computeStablePayloadHash(value);
    if (value === lastSavedValue || (nextHash && nextHash === lastSyncedPayloadHash)) {
      writeDashboardLocalWithBackup(value);
      return;
    }

    // Never persist unhydrated pre-boot defaults over populated local cache or .bak
    if (!hasHydratedFromCloud && !hasUserMutated) {
      const existing = readDashboardLocalWithBackup();
      if (existing && isDefaultWipeOverPopulated(existing, value)) {
        console.warn('[Persistence] Blocked pre-hydration default state write.');
        scheduleCloudReconcileRetry();
        return;
      }
    }

    writeDashboardLocalWithBackup(value);
    if (isOverlaySyncDisabled()) {
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          const ch = new BroadcastChannel('grindboard-overlay-sync');
          ch.postMessage({ type: 'DASHBOARD_CLOUD_SYNC_REQUEST' });
          ch.close();
        } catch {}
      }
      return;
    }

    if (systemBootMutationDepth > 0) {
      return;
    }
    hasUserMutated = true;

    if (!hasHydratedFromCloud) {
      scheduleCloudReconcileRetry();
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      localEditRevision += 1;
      pendingValue = value;
      hasUnsavedChanges = true;
      if (saveTimeout) clearTimeout(saveTimeout);
      saveTimeout = setTimeout(performSave, 800);
    }
  },
  removeItem: async (_name: string): Promise<void> => {
    if (typeof window === 'undefined') return;
    if (isDemoSessionActive()) {
      window.sessionStorage.removeItem(DEMO_STORAGE_KEYS.dashboard);
      return;
    }
    localStorage.removeItem('dashboard-storage');
    localStorage.removeItem(DASHBOARD_BACKUP_KEY);
  },
}));
