import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DashboardState, CustomAlarmSound, Roadmap } from './types';
import { getLocalDateString } from '@/utils/date';
import { filterActiveDeadlines, mergeDailyTimes } from './helpers';
import { completeTargetOnDate, undoTargetOnDate, isTargetCompletedOn } from '@/lib/grindBotEngine';
import { useTaskStore } from '@/store/taskStore';
import { unlockAlarmAudio } from '@/lib/alarmAudio';
import { markIdleActivity } from '@/lib/idleState';
import { broadcastOverlayMessage, isTauriDesktop, saveOverlayWidgetsConfig, tauriInvoke } from '@/lib/desktopOverlay';
import { getDemoSessionMeta, isDemoSessionActive, updateDemoSessionMeta } from '@/lib/demoSession';
import { SETTING_ARRAY_KEYS } from '@/lib/syncKeys';
import {
    appendSettingsDelta,
    applyDotUpdatesToObject,
    flushSettingsOfflineQueue,
    isSettingsSyncFrozen,
    registerConflictResolutionHandlers,
} from '@/lib/settingsQueue';

import {
  getSyncToken, getSyncLastModified, setSyncLastModified,
  mergeArraysById
} from './helpers';

import {
  fileStorage, triggerInstantSave, pushStreakToDB,
  clearOldDataAPI, clearAllDataAPI, forcePushTimerState, checkTimerStillActiveInDB,
  fetchStoreFromCloudShared, isOverlaySyncDisabled, setSyncingFromCloud,
  hasHydratedFromCloud, markUserMutated, reconcileCloudAfterBootFailure, runSystemBootMutation,
} from './sync';

// ----------------------------------------------------------------------
// ATOMIC OFFLINE QUEUES
// ----------------------------------------------------------------------
const processQueue = async (queueName: string, url: string) => {
    if (typeof window === 'undefined' || !navigator.onLine || isDemoSessionActive()) return;
    const token = localStorage.getItem('dashboard_sync_token');
    if (!token) return;

    if (queueName === 'settings_offline_queue' && !hasHydratedFromCloud) {
        const synced = await reconcileCloudAfterBootFailure();
        if (!synced) return;
    }

    const queueStr = localStorage.getItem(queueName);
    if (!queueStr) return;

    let actions: any[] = [];
    try { actions = JSON.parse(queueStr); } catch (e) { return; }
    if (actions.length === 0) return;

    try {
        const res = await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({
              actions,
              clientBootSynced: hasHydratedFromCloud,
              baseLastModified: getSyncLastModified(),
            })
        });
        if (res.ok) {
            const json = await res.json().catch(() => ({}));
            if (json?.lastModified) setSyncLastModified(json.lastModified);
            localStorage.removeItem(queueName);
        }
    } catch (e) { console.warn(`[Queue] Failed to push ${queueName}`); }
};

// Settings (shared unified flusher with single in-flight lock & 409 preservation)
export const syncSettingsQueue = () =>
    flushSettingsOfflineQueue({
        isExcluded: isOverlaySyncDisabled,
        getIsBootSynced: () => hasHydratedFromCloud,
        ensureBootSynced: reconcileCloudAfterBootFailure,
        getBaseLastModified: () => getSyncLastModified(),
        getBaselineState: () => useDashboardStore.getState() as unknown as Record<string, any>,
        onSuccess: (lm, queueEmpty) => {
            if (lm) setSyncLastModified(lm);
            if (!queueEmpty) {
                if (syncSettingsTimeout) clearTimeout(syncSettingsTimeout);
                syncSettingsTimeout = setTimeout(syncSettingsQueue, 500);
            }
        },
        onConflict: (_cloudData, cloudLm) => {
            if (cloudLm !== null) setSyncLastModified(cloudLm);
        },
    });
let syncSettingsTimeout: NodeJS.Timeout | null = null;
if (typeof window !== 'undefined') {
    const flushSettingsNow = () => {
        if (isDemoSessionActive() || isOverlaySyncDisabled() || isSettingsSyncFrozen()) return;
        if (navigator.onLine && hasHydratedFromCloud) {
            if (syncSettingsTimeout) {
                clearTimeout(syncSettingsTimeout);
                syncSettingsTimeout = null;
            }
            void syncSettingsQueue();
        }
    };
    window.addEventListener('online', flushSettingsNow);
    window.addEventListener('app_sync_now', flushSettingsNow);
    window.addEventListener('pagehide', flushSettingsNow);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushSettingsNow();
    });
}
export const queueSettingsAction = (updates: Record<string, any>) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    if (!useDashboardStore.getState()._hasHydrated) return;
    // Persist the dot-notation delta synchronously even from `/overlay` (SettingsModal in Tauri!)
    // so settings edits survive refresh/close identically to Notes & Roadmaps.
    appendSettingsDelta(updates, getSyncLastModified());
    if (isOverlaySyncDisabled()) return;
    markUserMutated();
    if (navigator.onLine && hasHydratedFromCloud && !isSettingsSyncFrozen()) {
        if (syncSettingsTimeout) clearTimeout(syncSettingsTimeout);
        syncSettingsTimeout = setTimeout(syncSettingsQueue, 800);
    }
};

registerConflictResolutionHandlers({
    applyCloud: (cloudData, lm, opts) => {
        if (!opts?.isPreview) setSyncLastModified(lm);
        setSyncingFromCloud(true);
        try {
            useDashboardStore.setState({ ...(cloudData as any), lastModified: lm });
        } finally {
            setTimeout(() => setSyncingFromCloud(false), 300);
        }
    },
    applyLocal: (updates, lm, opts) => {
        if (!opts?.isPreview) setSyncLastModified(lm);
        const cur = useDashboardStore.getState() as unknown as Record<string, any>;
        const patched = applyDotUpdatesToObject(cur, updates);
        setSyncingFromCloud(true);
        try {
            useDashboardStore.setState({ ...(patched as any), lastModified: lm });
        } finally {
            setTimeout(() => setSyncingFromCloud(false), 300);
        }
    },
});

export const queueSetting = (key: string, value: any) => {
   if (SETTING_ARRAY_KEYS.includes(key)) queueSettingsAction({ [key]: value });
   else if ((key.startsWith('show') || key.startsWith('hide') || key.startsWith('is')) && key !== 'hideConfig' && key !== 'mobileHideConfig') queueSettingsAction({ [`displaySettings.${key}`]: value });
   else queueSettingsAction({ [`generalSettings.${key}`]: value });
};

// Deadlines
export const syncDeadlinesQueue = () => processQueue('deadlines_offline_queue', '/api/deadlines');
const queueDeadlineAction = (action: any) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    let queue: any[] = [];
    try { const qs = localStorage.getItem('deadlines_offline_queue'); if (qs) queue = JSON.parse(qs); } catch (e) {}
    queue.push(action);
    localStorage.setItem('deadlines_offline_queue', JSON.stringify(queue));
    if (navigator.onLine) syncDeadlinesQueue();
};
let deadlineTypingTimer: NodeJS.Timeout | null = null;

// Countdowns
export const syncCountdownsQueue = () => processQueue('countdowns_offline_queue', '/api/countdowns');
const queueCountdownAction = (action: any) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    let queue: any[] = [];
    try { const qs = localStorage.getItem('countdowns_offline_queue'); if (qs) queue = JSON.parse(qs); } catch (e) {}
    queue.push(action);
    localStorage.setItem('countdowns_offline_queue', JSON.stringify(queue));
    if (navigator.onLine) syncCountdownsQueue();
};

// Daily Routine
export const syncDailyRoutineQueue = () => processQueue('daily_routine_offline_queue', '/api/daily-routine');
const queueDailyRoutineAction = (action: any) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    let queue: any[] = [];
    try { const qs = localStorage.getItem('daily_routine_offline_queue'); if (qs) queue = JSON.parse(qs); } catch (e) {}
    queue.push(action);
    localStorage.setItem('daily_routine_offline_queue', JSON.stringify(queue));
    if (navigator.onLine) syncDailyRoutineQueue();
};

// Roadmaps 
let inFlightRoadmapsFetch: Promise<void> | null = null;
let lastRoadmapsFetchAt = 0;

export const isDefaultSeedRoadmapList = (list: Roadmap[] | undefined | null): boolean => {
    if (!Array.isArray(list) || list.length === 0) return true;
    if (list.length !== 1) return false;
    const only = list[0];
    if (!only) return true;
    if (only.id === 'default-roadmap-id') return true;
    if (only.id === 'default' && (!Array.isArray(only.nodes) || only.nodes.length === 0)) return true;
    return false;
};

export const syncRoadmapsQueue = async () => {
    if (typeof window === 'undefined' || !navigator.onLine || isDemoSessionActive()) return;
    const token = localStorage.getItem('dashboard_sync_token');
    if (!token) return;
    const queueStr = localStorage.getItem('roadmaps_offline_queue');
    if (!queueStr) return;
    let actions: any[] = [];
    try { actions = JSON.parse(queueStr); } catch { return; }
    if (actions.length === 0) return;

    try {
        const res = await fetch('/api/roadmap', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ actions }),
        });
        if (res.ok) {
            const json = await res.json().catch(() => null);
            if (json?.lastModified) setSyncLastModified(json.lastModified);
            localStorage.removeItem('roadmaps_offline_queue');
            if (json && (Array.isArray(json.syncedRoadmapIds) || Array.isArray(json.skippedRoadmapIds) || Array.isArray(json.oversizedRoadmapIds))) {
                const syncedSet = new Set<string>(json.syncedRoadmapIds || []);
                const oversizedSet = new Set<string>(json.oversizedRoadmapIds || []);
                setSyncingFromCloud(true);
                try {
                    useDashboardStore.setState((state) => ({
                        roadmaps: (state.roadmaps || []).map((r) => ({
                            ...r,
                            syncStatus: oversizedSet.has(r.id)
                                ? 'oversized'
                                : syncedSet.has(r.id)
                                    ? 'synced'
                                    : 'local_only',
                        })),
                    }));
                } finally {
                    setSyncingFromCloud(false);
                }
            }
        }
    } catch {
        console.warn('[Queue] Failed to push roadmaps_offline_queue');
    }
};
let roadmapDebounceTimer: NodeJS.Timeout | null = null;
const queueRoadmapAction = (action: any) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    localStorage.setItem('roadmaps_offline_queue', JSON.stringify([action]));
    if (navigator.onLine) {
        if (roadmapDebounceTimer) clearTimeout(roadmapDebounceTimer);
        roadmapDebounceTimer = setTimeout(syncRoadmapsQueue, 1500);
    }
};

if (typeof window !== 'undefined') {
    const runAllQueues = () => {
        syncSettingsQueue(); syncDeadlinesQueue(); syncCountdownsQueue(); 
        syncDailyRoutineQueue(); syncRoadmapsQueue();
    };
    window.addEventListener('online', runAllQueues);
    window.addEventListener('app_sync_now', runAllQueues);
}

// ----------------------------------------------------------------------
// MAIN DASHBOARD STORE
// ----------------------------------------------------------------------
export const useDashboardStore = create<DashboardState>()(
  persist(
    (set, get) => ({
      wallpaper: '/wallpapers/naruto.webp',
      bgIndex: 0,
      currentBgType: null,
      lockedWallpaper: null,
      history: {},
      syncTodayFocus: async () => {
          if (
            typeof window === 'undefined' ||
            !navigator.onLine ||
            isOverlaySyncDisabled() ||
            isDemoSessionActive() ||
            (typeof document !== 'undefined' && document.hidden)
          ) {
            return;
          }
          try {
            const json = await fetchStoreFromCloudShared({ minIntervalMs: 25000, timeoutMs: 5000 });
            if (!json || json.upToDate) return;
            if (json.lastModified) setSyncLastModified(json.lastModified);

            if (json.data?.state?.history) {
              const clientOffset = new Date().getTimezoneOffset();
              const now = Date.now();
              const localMs = now - (clientOffset * 60 * 1000);
              const todayStr = new Date(localMs).toISOString().split('T')[0];
              const dbToday = json.data.state.history[todayStr] || 0;
              const currentLocal = get().history[todayStr] || 0;

              if (dbToday != currentLocal) {
                setSyncingFromCloud(true);
                try {
                  set((state) => ({ history: { ...state.history, [todayStr]: dbToday } }));
                } finally {
                  setSyncingFromCloud(false);
                }
              }
            }
          } catch (e) {}
        },
      isHidden: false,
      _hasHydrated: false,
      isDemoMode: false,
      demoDisplayName: 'Guest Grinder',
      demoExpiresAt: null,
      setDemoDisplayName: (name) => {
        const clean = name.trim() || 'Guest Grinder';
        updateDemoSessionMeta({ demoDisplayName: clean });
        set({ demoDisplayName: clean });
      },
      theme: 'dark',
      notesThemeOverride: 'light',
      timetableThemeOverride: 'light',
      userGroups: [],
      setUserGroups: (groups) => set({ userGroups: groups }),
      selectedGroupId: null,
      setSelectedGroupId: (id) => set({ selectedGroupId: id }),
      setTheme: (theme) => set((state) => {
        queueSettingsAction({ 'generalSettings.theme': theme, 'generalSettings.notesThemeOverride': null, 'generalSettings.timetableThemeOverride': null });
        return { theme, notesThemeOverride: null, timetableThemeOverride: null };
      }),
      setNotesThemeOverride: (theme) => set((state) => { queueSetting('notesThemeOverride', theme); return { notesThemeOverride: theme }; }),
      setTimetableThemeOverride: (theme) => set((state) => { queueSetting('timetableThemeOverride', theme); return { timetableThemeOverride: theme }; }),
      setHasHydrated: (state) => set({ _hasHydrated: state }),

      toggleLockWallpaper: () => set((state) => { const nextVal = state.lockedWallpaper ? null : state.wallpaper; queueSetting('lockedWallpaper', nextVal); return { lockedWallpaper: nextVal }; }),
      setLockedWallpaper: (filename) => set((state) => { queueSetting('lockedWallpaper', filename); return { lockedWallpaper: filename }; }),
      setWallpaper: (url) => set((state) => { queueSetting('wallpaper', url); return { wallpaper: url }; }),
      cycleBackground: () => set((state) => {
        const BUILT_IN = [ "/wallpapers/naruto.webp", "https://static.toiimg.com/photo/imgsize-23456,msid-122440968,resizemode-4/naruto-vs-sasuke.jpg", "https://images4.alphacoders.com/140/1402795.mp4", "https://images4.alphacoders.com/476/thumb-1920-47698.png" ];
        const nextIndex = (state.bgIndex + 1) % BUILT_IN.length;
        queueSettingsAction({ lockedWallpaper: null, bgIndex: nextIndex, wallpaper: BUILT_IN[nextIndex] });
        return { lockedWallpaper: null, bgIndex: nextIndex, wallpaper: BUILT_IN[nextIndex] };
      }),
      setCurrentBgType: (type) => set((state) => { queueSetting('currentBgType', type); return { currentBgType: type }; }),
      isVideoMuted: true,
      setIsVideoMuted: (muted) => set({ isVideoMuted: muted }),
      isVideoPlaying: true,
      setIsVideoPlaying: (playing) => set({ isVideoPlaying: playing }),

      customDesktopWallpapers: [],
      setCustomDesktopWallpapers: (urls) => set((state) => { queueSetting('customDesktopWallpapers', urls); return { customDesktopWallpapers: urls }; }),
      activeDesktopCustomIndex: null,
      setActiveDesktopCustomIndex: (index) => set((state) => { queueSetting('activeDesktopCustomIndex', index); return { activeDesktopCustomIndex: index }; }),

      customMobileWallpapers: [],
      setCustomMobileWallpapers: (urls) => set((state) => { queueSetting('customMobileWallpapers', urls); return { customMobileWallpapers: urls }; }),
      activeMobileCustomIndex: null,
      setActiveMobileCustomIndex: (index) => set((state) => { queueSetting('activeMobileCustomIndex', index); return { activeMobileCustomIndex: index }; }),

      showGrindBot: true,
      setShowGrindBot: (show) => set(() => { queueSetting('showGrindBot', show); return { showGrindBot: show }; }),
      isGrindBotOpen: false,
      setIsGrindBotOpen: (open) => set({ isGrindBotOpen: open }),
      toggleGrindBotOpen: () => set((state) => ({ isGrindBotOpen: !state.isGrindBotOpen })),

      grindBotSkin: 'orb',
      setGrindBotSkin: (skin) => set(() => {
        if (isDemoSessionActive()) {
          updateDemoSessionMeta({ demoCompanionSkin: skin });
        }
        queueSetting('grindBotSkin', skin);
        return { grindBotSkin: skin };
      }),
      grindBotAutoOpen: 'always',
      setGrindBotAutoOpen: (mode) => set(() => { queueSetting('grindBotAutoOpen', mode); return { grindBotAutoOpen: mode }; }),
      grindBotDailyFocusGoalMins: 240,
      setGrindBotDailyFocusGoalMins: (mins) => set(() => {
        const safe = Math.max(30, Math.min(960, Math.round(Number(mins) || 240)));
        queueSetting('grindBotDailyFocusGoalMins', safe);
        return { grindBotDailyFocusGoalMins: safe };
      }),
      grindBotDesktopPos: null,
      setGrindBotDesktopPos: (pos) => set(() => { queueSetting('grindBotDesktopPos', pos); return { grindBotDesktopPos: pos }; }),
      grindBotLocked: false,
      setGrindBotLocked: (locked) => set(() => { queueSetting('grindBotLocked', locked); return { grindBotLocked: locked }; }),
      grindBotDesktopSize: 96,
      setGrindBotDesktopSize: (size) => set(() => {
        const safe = Math.max(56, Math.min(150, Math.round(Number(size) || 96)));
        queueSetting('grindBotDesktopSize', safe);
        return { grindBotDesktopSize: safe };
      }),
      grindBotMobileSize: 76,
      setGrindBotMobileSize: (size) => set(() => {
        const safe = Math.max(48, Math.min(120, Math.round(Number(size) || 76)));
        queueSetting('grindBotMobileSize', safe);
        return { grindBotMobileSize: safe };
      }),
      grindBotIdleNudgeEnabled: false,
      setGrindBotIdleNudgeEnabled: (enabled) => set(() => {
        queueSetting('grindBotIdleNudgeEnabled', enabled);
        queueSetting('idleOverlayEnabled', enabled);
        return { grindBotIdleNudgeEnabled: enabled, idleOverlayEnabled: enabled };
      }),
      grindBotClickMode: 'default',
      setGrindBotClickMode: (mode) => set(() => {
        queueSetting('grindBotClickMode', mode);
        return { grindBotClickMode: mode };
      }),
      grindBotIdleNudgeMins: 15,
      setGrindBotIdleNudgeMins: (mins) => set(() => {
        const safe = Math.max(1, Math.min(180, Math.round(Number(mins) || 15)));
        queueSetting('grindBotIdleNudgeMins', safe);
        queueSetting('idleThresholdMins', safe);
        return { grindBotIdleNudgeMins: safe, idleThresholdMins: safe };
      }),

      idleOverlayEnabled: false,
      setIdleOverlayEnabled: (enabled) => set(() => {
        queueSetting('idleOverlayEnabled', enabled);
        queueSetting('grindBotIdleNudgeEnabled', enabled);
        return { idleOverlayEnabled: enabled, grindBotIdleNudgeEnabled: enabled };
      }),
      timerCompleteQuoteEnabled: false,
      setTimerCompleteQuoteEnabled: (enabled) => set(() => {
        queueSetting('timerCompleteQuoteEnabled', enabled);
        return { timerCompleteQuoteEnabled: enabled };
      }),
      intervalQuoteEnabled: false,
      setIntervalQuoteEnabled: (enabled) => set(() => {
        queueSetting('intervalQuoteEnabled', enabled);
        return { intervalQuoteEnabled: enabled };
      }),
      idleThresholdMins: 15,
      setIdleThresholdMins: (mins) => set(() => {
        const safe = Math.max(1, Math.min(180, Math.round(Number(mins) || 15)));
        queueSetting('idleThresholdMins', safe);
        queueSetting('grindBotIdleNudgeMins', safe);
        return { idleThresholdMins: safe, grindBotIdleNudgeMins: safe };
      }),
      idleCooldownMins: 5,
      setIdleCooldownMins: (mins) => set(() => {
        const safe = Math.max(1, Math.min(120, Math.round(Number(mins) || 5)));
        queueSetting('idleCooldownMins', safe);
        return { idleCooldownMins: safe };
      }),
      quoteDisplayDurationSecs: 0,
      setQuoteDisplayDurationSecs: (secs) => set(() => {
        const parsed = Math.round(Number(secs) || 0);
        const safe = parsed <= 0 ? 0 : Math.min(600, Math.max(5, parsed));
        queueSetting('quoteDisplayDurationSecs', safe);
        return { quoteDisplayDurationSecs: safe };
      }),
      idleQuoteSource: 'both',
      setIdleQuoteSource: (source) => set(() => {
        const safe = source === 'custom' || source === 'default' || source === 'both' ? source : 'both';
        queueSetting('idleQuoteSource', safe);
        return { idleQuoteSource: safe };
      }),
      useDefaultQuotes: true,
      setUseDefaultQuotes: (useDefault) => set(() => {
        queueSetting('useDefaultQuotes', useDefault);
        return { useDefaultQuotes: useDefault };
      }),

      grindTargets: [],
      setGrindTargets: (targets) => set(() => { queueSetting('grindTargets', targets); return { grindTargets: targets }; }),
      addGrindTarget: (target) => set((state) => {
        const genId = typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `gb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newTarget = {
          ...target,
          id: genId,
          completedDates: [],
          createdAt: Date.now(),
        };
        const updated = [newTarget, ...(state.grindTargets || [])];
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),
      updateGrindTarget: (id, updates) => set((state) => {
        const updated = (state.grindTargets || []).map((t) => (t.id === id ? { ...t, ...updates } : t));
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),
      deleteGrindTarget: (id) => set((state) => {
        const updated = (state.grindTargets || []).filter((t) => t.id !== id);
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),
      toggleGrindTargetToday: (id, dateKey) => set((state) => {
        let completedNow = false;
        const updated = (state.grindTargets || []).map((t) => {
          if (t.id !== id) return t;
          const wasCompleted = isTargetCompletedOn(t, dateKey);
          if (!wasCompleted) completedNow = true;
          return wasCompleted
            ? undoTargetOnDate(t, dateKey)
            : completeTargetOnDate(t, dateKey);
        });
        if (completedNow && typeof window !== 'undefined') {
          markIdleActivity();
        }
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),
      snoozeGrindTargetToDate: (id, nextDateKey) => set((state) => {
        const updated = (state.grindTargets || []).map((t) =>
          t.id === id ? { ...t, snoozedUntilDate: nextDateKey } : t
        );
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),
      logGrindTargetFocus: (id, dateKey, mins) => set((state) => {
        if (!id || mins <= 0) return state;
        let touched = false;
        const updated = (state.grindTargets || []).map((t) => {
          if (t.id !== id) return t;
          touched = true;
          const prevMap = { ...(t.focusSpentByDate || {}) };
          prevMap[dateKey] = (prevMap[dateKey] || 0) + mins;
          // Prune to recent 14 date keys to keep synced settings compact
          const keys = Object.keys(prevMap).sort();
          if (keys.length > 14) {
            keys.slice(0, keys.length - 14).forEach((k) => delete prevMap[k]);
          }
          return { ...t, focusSpentByDate: prevMap };
        });
        if (!touched) return state;
        if (typeof window !== 'undefined') {
          markIdleActivity();
        }
        queueSetting('grindTargets', updated);
        return { grindTargets: updated };
      }),

        addMins: (dateKey, mins) => {
        if (mins <= 0) return;
        set((state) => {
          const oldTotal = state.history[dateKey] || 0;
          const newTotal = oldTotal + mins;
          const existingWorkStarted = (state.dailyTimes[dateKey] || {}).workStartedTime;
          const newBedTime = Date.now();

          if (!existingWorkStarted) { queueDailyRoutineAction({ type: 'UPDATE_DAILY_TIME', dateKey, field: 'workStartedTime', timestamp: newBedTime }); }
          queueDailyRoutineAction({ type: 'UPDATE_DAILY_TIME', dateKey, field: 'bedTime', timestamp: newBedTime });

          return {
            history: { ...state.history, [dateKey]: newTotal },
            dailyTimes: { ...state.dailyTimes, [dateKey]: { ...(state.dailyTimes[dateKey] || {}), workStartedTime: existingWorkStarted || newBedTime, bedTime: newBedTime } },
            lastModified: Date.now()
          } as any;
        });
        if (typeof window !== 'undefined') { pushStreakToDB(dateKey, mins); }
      },

      toggleHide: () => set((state) => {
        if (state.isPanicHidden) return {};
        const nextVal = !state.isHidden;
        return { isHidden: nextVal };
      }),

      isTaskManagerOpen: false,
      toggleTaskManager: () => set((state) => {
        const next = !state.isTaskManagerOpen; let extra = {};
        if (next) { const currentZ = state.widgetZIndices || {}; const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50; extra = { widgetZIndices: { ...currentZ, tasks: maxZ + 1 } }; }
        return { isTaskManagerOpen: next, ...extra };
      }),

      isStatsOpen: false,
      toggleStats: () => set((state) => ({ isStatsOpen: !state.isStatsOpen })),
      isTasksModalOpen: false,
      setIsTasksModalOpen: (open) => set({ isTasksModalOpen: open }),
      isTimetableModalOpen: false,
      setIsTimetableModalOpen: (open) => set({ isTimetableModalOpen: open }),
      isLeaderboardModalOpen: false,
      setIsLeaderboardModalOpen: (open) => set({ isLeaderboardModalOpen: open }),

      isTimerOpen: false,
      toggleTimer: () => set((state) => {
        const next = !state.isTimerOpen; let extra = {};
        if (next) { const currentZ = state.widgetZIndices || {}; const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50; extra = { widgetZIndices: { ...currentZ, timer: maxZ + 1 } }; }
        return { isTimerOpen: next, ...extra };
      }),

      isCalendarOpen: false,
      isCalendarBusy: false,
      setIsCalendarBusy: (busy) => set({ isCalendarBusy: busy }),
      toggleCalendar: () => set((state) => {
        const next = !state.isCalendarOpen; let extra = {};
        if (next) { const currentZ = state.widgetZIndices || {}; const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50; extra = { widgetZIndices: { ...currentZ, calendar: maxZ + 1 } }; }
        return { isCalendarOpen: next, ...extra };
      }),

      isClockOpen: true,
      toggleClock: () => set((state) => {
        const next = !state.isClockOpen; let extra = {};
        if (next) { const currentZ = state.widgetZIndices || {}; const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50; extra = { widgetZIndices: { ...currentZ, clock: maxZ + 1 } }; }
        return { isClockOpen: next, ...extra };
      }),

      isSettingsOpen: false,
      lastSeenNewsTime: 0,
      updateLastSeenNews: (timestamp) => set((state) => {
          queueSetting('lastSeenNewsTime', timestamp);
          return { lastSeenNewsTime: timestamp, lastModified: Date.now() };
      }),
      isNewsOpen: false,
      hasUnreadNews: true,
      toggleNews: () => set((state) => ({ isNewsOpen: !state.isNewsOpen })),
      setHasUnreadNews: (val: boolean) => set((state) => {
        if (state.hasUnreadNews === val) return state;
        queueSetting('hasUnreadNews', val);
        return { hasUnreadNews: val };
      }),
      settingsActiveTab: 'preferences',
      connectInitialTab: undefined,

      toggleSettings: () => {
        const willClose = get().isSettingsOpen;
        set((state) => ({
          isSettingsOpen: !state.isSettingsOpen, isAlarmPlaying: false, isGrindBotOpen: false,
          ...(willClose ? { connectInitialTab: undefined } : { settingsActiveTab: state.settingsActiveTab === 'connect' ? 'preferences' : state.settingsActiveTab, connectInitialTab: undefined })
        }));
        if (willClose && typeof window !== 'undefined') { triggerInstantSave(150); }
      },

      setSettingsActiveTab: (tab) => set({ settingsActiveTab: tab }),
      setConnectInitialTab: (tab) => set({ connectInitialTab: tab }),
      hasSeenOnboarding: false,
      setHasSeenOnboarding: (seen: boolean) => set((state) => {
        if (typeof window !== 'undefined' && seen) { localStorage.setItem('grindboard_has_seen_onboarding', 'true'); }
        queueSetting('hasSeenOnboarding', seen);
        return { hasSeenOnboarding: seen };
      }),

      isTourOpen: false,
      setIsTourOpen: (open) => set({ isTourOpen: open }),
      startTour: () => set({ isTourOpen: true }),
      timerTrigger: null,

      triggerTimer: (mins, taskId, taskTitle) => {
        const safeMins = Math.max(1, Number(mins) || 25);
        // Inside /overlay, PersistentTimerAudioManager is NOT mounted; relay to main dashboard window
        if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
          broadcastOverlayMessage({ type: 'START_TASK_TIMER', mins: safeMins, taskId, taskTitle });
          return;
        }
        set((state) => {
          if (typeof window !== 'undefined' && (state.enableAlarmSound ?? true)) {
            unlockAlarmAudio(state.alarmSound);
          }
          const currentZ = state.widgetZIndices || {};
          const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50;
          return {
            timerTrigger: { mins: safeMins, ts: Date.now(), taskId, taskTitle }, showTimer: true, isTimerOpen: true, isHidden: false,
            hideConfig: { ...state.hideConfig, timer: false }, mobileHideConfig: { ...state.mobileHideConfig, timer: false },
            widgetZIndices: { ...currentZ, timer: maxZ + 1 }
          };
        });
      },

      activeTaskId: null,
      activeTaskTitle: null,
      setActiveTask: (id, title) => { set({ activeTaskId: id, activeTaskTitle: title }); triggerInstantSave(); },
      updateTaskDuration: (id, decreaseMins) => {
        set((state) => {
          const newTasks = ((state as any).tasks || []).map((t: any) => t.id === id ? { ...t, duration: Math.max(0, t.duration - decreaseMins), timeSpent: (t.timeSpent || 0) + decreaseMins } : t);
          const newTomorrowTasks = ((state as any).tomorrowTasks || []).map((t: any) => t.id === id ? { ...t, duration: Math.max(0, t.duration - decreaseMins), timeSpent: (t.timeSpent || 0) + decreaseMins } : t);
          return { tasks: newTasks, tomorrowTasks: newTomorrowTasks } as any;
        });
        triggerInstantSave();
      },
      editTaskDuration: (id, newDuration, tab = 'today') => {
        set((state) => ({ ...(tab === 'today' && { tasks: ((state as any).tasks || []).map((t: any) => t.id === id ? { ...t, duration: newDuration } : t) }), ...(tab === 'tomorrow' && { tomorrowTasks: ((state as any).tomorrowTasks || []).map((t: any) => t.id === id ? { ...t, duration: newDuration } : t) }) } as any));
        triggerInstantSave();
      },
      incrementGroupTaskTimeSpent: (id, minsToSave) => {
        set((state) => {
          let updatedGroups = state.userGroups;
          if (updatedGroups && Array.isArray(updatedGroups)) {
            const todayStr = getLocalDateString();
            const token = getSyncToken();

            updatedGroups = updatedGroups.map(group => {
              if (!group) return group;
              
              // Automatically find the member who owns this task
              let targetMemberId: string | null = null;
              if (group.memberTasks) {
                for (const mId in group.memberTasks) {
                  if (Array.isArray(group.memberTasks[mId]) && group.memberTasks[mId].some((t: any) => t.id === id)) {
                    targetMemberId = mId;
                    break;
                  }
                }
              }

              // Fallback for admin tasks stored directly on the group
              if (!targetMemberId && Array.isArray(group.tasks) && group.tasks.some((t: any) => t.id === id)) {
                targetMemberId = group.adminId || group.members?.[0]?.userId || null;
              }

              if (!targetMemberId) return group;

              const currentCompletions = group.completions?.[targetMemberId]?.[todayStr] || {};
              const currentTaskComp = currentCompletions[id] || { completed: false, timeSpent: 0 };
              const newTimeSpent = (currentTaskComp.timeSpent || 0) + minsToSave;

              const newCompletions = {
                ...group.completions,
                [targetMemberId]: {
                  ...(group.completions?.[targetMemberId] || {}),
                  [todayStr]: {
                    ...currentCompletions,
                    [id]: { ...currentTaskComp, timeSpent: newTimeSpent }
                  }
                }
              };

              // Persist directly to the group endpoint
              if (token && typeof window !== 'undefined') {
                fetch(`/api/groups/${group._id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                  body: JSON.stringify({
                    action: 'update_completion',
                    dateStr: todayStr,
                    taskId: id,
                    completed: currentTaskComp.completed,
                    timeSpent: newTimeSpent,
                    targetUserId: targetMemberId
                  })
                }).catch(() => {});
              }

              return { ...group, completions: newCompletions };
            });
          }
          return { userGroups: updatedGroups };
        });
      },
      editTaskTimeSpent: (id, newTimeSpent, tab = 'today') => {
        set((state) => ({ ...(tab === 'today' && { tasks: ((state as any).tasks || []).map((t: any) => t.id === id ? { ...t, timeSpent: newTimeSpent } : t) }), ...(tab === 'tomorrow' && { tomorrowTasks: ((state as any).tomorrowTasks || []).map((t: any) => t.id === id ? { ...t, timeSpent: newTimeSpent } : t) }) } as any));
        triggerInstantSave();
      },
      updateTaskTitle: (id, title, tab = 'today') => {
        set((state) => {
          const isCurrentlyActive = state.activeTaskId === id; const currentTasks = (state as any).tasks || []; const currentTomorrow = (state as any).tomorrowTasks || [];
          if (tab === 'today') { return { tasks: currentTasks.map((t: any) => t.id === id ? { ...t, title } : t), ...(isCurrentlyActive && { activeTaskTitle: title }), }; }
          return { tomorrowTasks: currentTomorrow.map((t: any) => t.id === id ? { ...t, title } : t), ...(isCurrentlyActive && { activeTaskTitle: title }), };
        });
        triggerInstantSave();
      },

      timerEndAt: null,
      timerPausedLeft: null,
      timerInitialMins: null,
      timerDeviceId: null,
      timerLastSavedChunks: 0,
      timerLastAlertedChunks: 0,
      timerLastUpdated: 0,
      isAlarmPlaying: false,
      isTimerIntervalRinging: false,
      isStopwatchIntervalRinging: false,
      timerDeadmanActive: false,
      stopwatchDeadmanActive: false,
      alarmSound: '/ringtones/narutoBGM.mp3',
      customAlarmSounds: [],

      addCustomAlarmSound: (name, url) => set((state) => {
        const currentList = state.customAlarmSounds || [];
        if (currentList.length >= 3) return state;
        const newSound: CustomAlarmSound = { id: Date.now().toString(), name, url };
        const updatedList = [...currentList, newSound];
        queueSetting('customAlarmSounds', updatedList); queueSetting('alarmSound', url);
        return { customAlarmSounds: updatedList, alarmSound: url };
      }),
      deleteCustomAlarmSound: (id) => set((state) => {
        const currentList = state.customAlarmSounds || [];
        const soundToDelete = currentList.find(s => s.id === id); const updatedList = currentList.filter(s => s.id !== id);
        const activeSound = state.alarmSound === soundToDelete?.url ? '/ringtones/narutoBGM.mp3' : state.alarmSound;
        queueSetting('customAlarmSounds', updatedList); queueSetting('alarmSound', activeSound);
        return { customAlarmSounds: updatedList, alarmSound: activeSound };
      }),

      alarmVolume: 0.8,
      setTimerEndAt: (time) => set({ timerEndAt: time, timerLastUpdated: Date.now() }),
      setTimerPausedLeft: (time) => set({ timerPausedLeft: time, timerLastUpdated: Date.now() }),
      setTimerInitialMins: (mins) => set({ timerInitialMins: mins, timerLastUpdated: Date.now() }),
      setTimerDeviceId: (id) => set({ timerDeviceId: id, timerLastUpdated: Date.now() }),

      clearTimerState: () => {
        set({ timerEndAt: null, timerPausedLeft: null, timerInitialMins: null, timerDeviceId: null, timerLastSavedChunks: 0, timerLastAlertedChunks: 0, timerLastUpdated: Date.now(), activeTaskId: null, activeTaskTitle: null });
        forcePushTimerState();
      },

      setTimerLastSavedChunks: (chunks) => set({ timerLastSavedChunks: chunks }),
      setTimerLastAlertedChunks: (chunks) => set({ timerLastAlertedChunks: chunks }),
      setIsAlarmPlaying: (playing) => set({ isAlarmPlaying: playing }),
      setIsTimerIntervalRinging: (ringing) => set({ isTimerIntervalRinging: ringing }),
      setIsStopwatchIntervalRinging: (ringing) => set({ isStopwatchIntervalRinging: ringing }),
      setTimerDeadmanActive: (active) => set({ timerDeadmanActive: active }),
      setStopwatchDeadmanActive: (active) => set({ stopwatchDeadmanActive: active }),
      
      setAlarmSound: (sound) => set((state) => { queueSetting('alarmSound', sound); return { alarmSound: sound }; }),
      alarmDurationSecs: 60,
      setAlarmDurationSecs: (secs) => set((state) => { queueSetting('alarmDurationSecs', secs); return { alarmDurationSecs: secs }; }),
      setAlarmVolume: (vol) => set((state) => { queueSetting('alarmVolume', vol); return { alarmVolume: vol }; }),
      enableAlarmSound: true,
      enableAlarmVibration: true,
      enablePanicButton: true,
      panicButtonMode: 'hide',
      taskIntervalAlertMins: 10,
      setEnableAlarmSound: (val) => set((state) => { queueSetting('enableAlarmSound', val); return { enableAlarmSound: val }; }),
      setEnableAlarmVibration: (val) => set((state) => { queueSetting('enableAlarmVibration', val); return { enableAlarmVibration: val }; }),
      isTaskIntervalAlertEnabled: false,
      setIsTaskIntervalAlertEnabled: (enabled) => set((state) => { queueSetting('isTaskIntervalAlertEnabled', enabled); return { isTaskIntervalAlertEnabled: enabled }; }),
      setTaskIntervalAlertMins: (mins) => set((state) => { queueSetting('taskIntervalAlertMins', mins); return { taskIntervalAlertMins: mins }; }),
      taskIntervalRingSecs: 10,
      setTaskIntervalRingSecs: (secs) => set((state) => { queueSetting('taskIntervalRingSecs', secs); return { taskIntervalRingSecs: secs }; }),

      isTimerIntervalEnabled: false,
      setIsTimerIntervalEnabled: (enabled) => set((state) => { queueSetting('isTimerIntervalEnabled', enabled); return { isTimerIntervalEnabled: enabled }; }),
      timerIntervalMins: 5,
      setTimerIntervalMins: (mins) => set((state) => { queueSetting('timerIntervalMins', mins); return { timerIntervalMins: mins }; }),

      isStopwatchIntervalEnabled: false,
      setIsStopwatchIntervalEnabled: (enabled) => set((state) => { queueSetting('isStopwatchIntervalEnabled', enabled); return { isStopwatchIntervalEnabled: enabled }; }),
      stopwatchIntervalMins: 5,
      setStopwatchIntervalMins: (mins) => set((state) => { queueSetting('stopwatchIntervalMins', mins); return { stopwatchIntervalMins: mins }; }),
      setEnablePanicButton: (val) => set((state) => { queueSetting('enablePanicButton', val); return { enablePanicButton: val }; }),
      setPanicButtonMode: (val) => set((state) => { queueSetting('panicButtonMode', val); return { panicButtonMode: val }; }),

      currentQuote: null,
      isQuotePopupOpen: false,
      showQuotePopup: (quote) => set({ currentQuote: quote, isQuotePopupOpen: true }),
      hideQuotePopup: () => set({ isQuotePopupOpen: false }),
      customQuotes: [],
      setCustomQuotes: (quotes) => set((state) => { queueSetting('customQuotes', quotes); return { customQuotes: quotes }; }),
      useCustomQuotes: false,
      setUseCustomQuotes: (useCustom) => set((state) => { queueSetting('useCustomQuotes', useCustom); return { useCustomQuotes: useCustom }; }),

      isNotesOpen: false,
      toggleNotes: () => set((state) => ({ isNotesOpen: !state.isNotesOpen })),

      isTimetableOpen: false,
      setIsTimetableOpen: (isOpen) => set({ isTimetableOpen: isOpen }),
      timetableGrid: {}, timetableColors: {}, weekdayTimes: [], weekendTimes: [], timetableStartTime: 540, timetableWeekendStartTime: 540,

      isStopwatchOpen: false,
      toggleStopwatch: () => set((state) => { const next = !state.isStopwatchOpen; let extra = {}; if (next) { const currentZ = state.widgetZIndices || {}; const maxZ = Object.values(currentZ).length > 0 ? Math.max(...Object.values(currentZ)) : 50; extra = { widgetZIndices: { ...currentZ, stopwatch: maxZ + 1 } }; } return { isStopwatchOpen: next, ...extra }; }),
      stopwatchStartTime: null, setStopwatchStartTime: (time) => set({ stopwatchStartTime: time }),
      stopwatchDeviceId: null, setStopwatchDeviceId: (id) => set({ stopwatchDeviceId: id }),
      stopwatchLastSavedChunks: 0, setStopwatchLastSavedChunks: (chunks) => set({ stopwatchLastSavedChunks: chunks }),
      stopwatchAddToStats: true, setStopwatchAddToStats: (val) => set((state) => { queueSetting('stopwatchAddToStats', val); return { stopwatchAddToStats: val }; }),

      roadmaps: [{ id: 'default-roadmap-id', name: 'My Personal Goals', targetDate: '2026-12-31', nodes: [{ id: 'node-seed-1', title: 'Core Objective 1', description: 'Primary milestone focus area', status: 'in-progress', subItems: [{ id: 'node-seed-1-1', title: 'Action Item A', status: 'completed' }, { id: 'node-seed-1-2', title: 'Action Item B', status: 'pending' }] }, { id: 'node-seed-2', title: 'Core Objective 2', description: 'Secondary milestone focus area', status: 'pending', subItems: [{ id: 'node-seed-2-1', title: 'Sub-task Alpha', status: 'pending' }] }] }],
      setRoadmaps: (roadmaps) => set((state) => { queueRoadmapAction({ type: 'REPLACE_ALL', roadmaps }); return { roadmaps }; }),
      fetchRoadmaps: async (force = false) => {
        if (typeof window === 'undefined' || isDemoSessionActive()) return;
        if (!navigator.onLine) return;
        const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
        if (!token) return;
        if (inFlightRoadmapsFetch) return inFlightRoadmapsFetch;

        const queueStr = localStorage.getItem('roadmaps_offline_queue');
        if (queueStr) {
          try {
            const parsedQueue = JSON.parse(queueStr);
            if (Array.isArray(parsedQueue) && parsedQueue.length > 0) {
              await syncRoadmapsQueue();
              if (localStorage.getItem('roadmaps_offline_queue')) return;
            }
          } catch {
            /* ignore malformed queue */
          }
        }

        if (!force && Date.now() - lastRoadmapsFetchAt < 10_000) return;

        inFlightRoadmapsFetch = (async () => {
          try {
            const res = await fetch(`/api/roadmap?t=${Date.now()}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            });
            if (!res.ok) return;
            lastRoadmapsFetchAt = Date.now();
            const json = await res.json().catch(() => null);
            const cloudRoadmaps = json?.data?.roadmaps;
            if (!json?.success || !Array.isArray(cloudRoadmaps)) return;
            if (json?.data?.lastModified) {
              setSyncLastModified(Number(json.data.lastModified));
            }
            if (cloudRoadmaps.length === 0) return;

            setSyncingFromCloud(true);
            try {
              set((state) => {
                const cloudIds = new Set(cloudRoadmaps.map((r: Roadmap) => r.id));
                const unsyncedLocals = (state.roadmaps || []).filter(
                  (r) =>
                    !cloudIds.has(r.id) &&
                    r.syncStatus &&
                    r.syncStatus !== 'synced' &&
                    r.id !== 'default-roadmap-id' &&
                    !(r.id === 'default' && (!Array.isArray(r.nodes) || r.nodes.length === 0)),
                );
                return { roadmaps: [...cloudRoadmaps, ...unsyncedLocals] };
              });
            } finally {
              setSyncingFromCloud(false);
            }
          } catch (e) {
            console.warn('Failed to fetch roadmaps from DB', e);
          } finally {
            inFlightRoadmapsFetch = null;
          }
        })();

        return inFlightRoadmapsFetch;
      },
      toggleRoadmapPinSync: (roadmapId) => set((state) => {
        const updated = (state.roadmaps || []).map((r) =>
          r.id === roadmapId ? { ...r, isPinnedSync: !(r.isPinnedSync !== false), updatedAt: Date.now() } : r
        );
        queueRoadmapAction({ type: 'REPLACE_ALL', roadmaps: updated });
        return { roadmaps: updated };
      }),
      syntheticDeadlines: {},
      setSyntheticDeadline: (status, date) => set((state) => { const payload = { syntheticDeadlines: { ...state.syntheticDeadlines, [status]: date } }; queueDeadlineAction({ type: 'UPDATE_SETTINGS', updates: payload }); return payload; }),
      isPlansOpen: false, togglePlans: () => set((state) => ({ isPlansOpen: !state.isPlansOpen })),

      is24HourClock: false, toggle24HourClock: () => set((state) => { const nextVal = !state.is24HourClock; queueSetting('is24HourClock', nextVal); return { is24HourClock: nextVal }; }),
      clockScale: 1, setClockScale: (scale) => set((state) => { queueSetting('clockScale', scale); return { clockScale: scale }; }),
      dashboardScale: 1, setDashboardScale: (scale) => set((state) => { queueSetting('dashboardScale', scale); return { dashboardScale: scale }; }),
      mobileDashboardScale: 1, setMobileDashboardScale: (scale) => set((state) => { queueSetting('mobileDashboardScale', scale); return { mobileDashboardScale: scale }; }),
      dockScale: 1, setDockScale: (scale) => set((state) => { queueSetting('dockScale', scale); return { dockScale: scale }; }),
      dockOffset: 0, setDockOffset: (offset) => set((state) => { queueSetting('dockOffset', offset); return { dockOffset: offset }; }),

      countdowns: [],
      autoOpenCountdowns: true, setAutoOpenCountdowns: (enabled) => set((state) => { queueSetting('autoOpenCountdowns', enabled); return { autoOpenCountdowns: enabled }; }), 
      addCountdown: (title = 'New Target', endDate = null) => { let newId = ''; set((state) => { if (state.countdowns.length >= 5) return state; newId = Date.now().toString(); const newCountdown = { id: newId, title, endDate }; queueCountdownAction({ type: 'ADD_COUNTDOWN', countdown: newCountdown }); return { countdowns: [...state.countdowns, newCountdown] }; }); return newId; },
      updateCountdown: (id, title, endDate) => set((state) => { queueCountdownAction({ type: 'UPDATE_COUNTDOWN', countdownId: id, updates: { title, endDate } }); return { countdowns: state.countdowns.map(c => c.id === id ? { ...c, title, endDate } : c) }; }),
      deleteCountdown: (id) => set((state) => { queueCountdownAction({ type: 'DELETE_COUNTDOWN', countdownId: id }); return { countdowns: state.countdowns.filter(c => c.id !== id) }; }),

      deadlines: [],
      addDeadline: (date, text) => { const id = Date.now().toString() + Math.random().toString(36).substr(2, 5); set((state) => { const newDeadline = { id, date, text, isDone: false }; queueDeadlineAction({ type: 'ADD_DEADLINE', deadline: newDeadline }); return { deadlines: [...filterActiveDeadlines(state.deadlines), newDeadline] }; }); return id; },
      updateDeadline: (id, text) => {
        set((state) => ({ deadlines: state.deadlines.map(d => d.id === id ? { ...d, text } : d) }));
        if (deadlineTypingTimer) clearTimeout(deadlineTypingTimer);
        if (!text || text.trim() === '') return;
        deadlineTypingTimer = setTimeout(() => { const currentState = get(); const updatedDeadline = currentState.deadlines.find(d => d.id === id); if (updatedDeadline && updatedDeadline.text.trim() !== '') { queueDeadlineAction({ type: 'UPDATE_DEADLINE', deadlineId: id, updates: { text: updatedDeadline.text } }); } }, 3000);
      },
      deleteDeadline: (id) => set((state) => { queueDeadlineAction({ type: 'DELETE_DEADLINE', deadlineId: id }); return { deadlines: state.deadlines.filter(d => d.id !== id) }; }),
      toggleDeadlineDone: (id) => set((state) => { const deadline = state.deadlines.find(d => d.id === id); if (deadline) { queueDeadlineAction({ type: 'UPDATE_DEADLINE', deadlineId: id, updates: { isDone: !deadline.isDone } }); } return { deadlines: state.deadlines.map(d => d.id === id ? { ...d, isDone: !d.isDone } : d) }; }),
      deleteAllDeadlinesForDay: (date) => set((state) => { const newDeadlines = state.deadlines.filter(d => d.date !== date); queueDeadlineAction({ type: 'REPLACE_ALL', data: { deadlines: newDeadlines } }); return { deadlines: newDeadlines }; }),
      deleteAllDeadlines: () => set(() => { queueDeadlineAction({ type: 'REPLACE_ALL', data: { deadlines: [] } }); return { deadlines: [] }; }),
      cleanOldDeadlines: () => set((state) => { const filtered = filterActiveDeadlines(state.deadlines); const didChange = filtered.length !== state.deadlines.length; const isHydrated = useDashboardStore.getState()._hasHydrated; if (didChange && isHydrated && state.deadlines.length > 0) { queueDeadlineAction({ type: 'REPLACE_ALL', data: { deadlines: filtered } }); } return { deadlines: filtered }; }),
      deadlineAlertDays: 0, setDeadlineAlertDays: (days) => set(() => { const val = Math.max(0, days); queueDeadlineAction({ type: 'UPDATE_SETTINGS', updates: { deadlineAlertDays: val } }); return { deadlineAlertDays: val }; }),
      dismissedDeadlineAlerts: [], dismissDeadlineAlert: (id) => set((state) => { const newAlerts = Array.from(new Set([...(state.dismissedDeadlineAlerts || []), id])); queueDeadlineAction({ type: 'UPDATE_SETTINGS', updates: { dismissedDeadlineAlerts: newAlerts } }); return { dismissedDeadlineAlerts: newAlerts }; }),
      disableDeadlineLockOnToday: false, setDisableDeadlineLockOnToday: (disabled) => set(() => { queueDeadlineAction({ type: 'UPDATE_SETTINGS', updates: { disableDeadlineLockOnToday: disabled } }); return { disableDeadlineLockOnToday: disabled }; }),
      hideYouInLeaderboard: false, setHideYouInLeaderboard: (hide) => set(() => { queueDeadlineAction({ type: 'UPDATE_SETTINGS', updates: { hideYouInLeaderboard: hide } }); return { hideYouInLeaderboard: hide }; }),

      isDeadlinesCollapsed: false, setIsDeadlinesCollapsed: (collapsed) => set({ isDeadlinesCollapsed: collapsed }),
      viewingFriend: null, setViewingFriend: (friend) => set({ viewingFriend: friend }),
      dailyTimes: {}, isDayStartModalOpen: false, toggleDayStartModal: () => set((state) => ({ isDayStartModalOpen: !state.isDayStartModalOpen })),
      updateDailyTime: (dateKey, field, timestamp) => {
        set((state) => {
          const newData = { ...state.dailyTimes }; if (!newData[dateKey]) newData[dateKey] = {}; newData[dateKey] = { ...newData[dateKey], [field]: timestamp };
          queueDailyRoutineAction({ type: 'UPDATE_DAILY_TIME', dateKey, field, timestamp });
          return { dailyTimes: newData };
        });
      },

      clockOffsets: {}, updateClockOffset: (bgSrc, x, y) => set((state) => { const nextOffsets = { ...state.clockOffsets, [bgSrc]: { x, y } }; queueSettingsAction({ clockOffsets: nextOffsets }); return { clockOffsets: nextOffsets }; }),
      resetClockOffset: (bgSrc) => set((state) => { const newOffsets = { ...state.clockOffsets }; delete newOffsets[bgSrc]; queueSettingsAction({ clockOffsets: newOffsets }); return { clockOffsets: newOffsets }; }),
      widgetOffsets: {}, updateWidgetOffset: (bgSrc, widgetId, x, y) => set((state) => { const currentBgOffsets = state.widgetOffsets[bgSrc] || {}; queueSettingsAction({ [`widgetOffsets.${bgSrc}`]: { ...currentBgOffsets, [widgetId]: { x, y } } }); return { widgetOffsets: { ...state.widgetOffsets, [bgSrc]: { ...currentBgOffsets, [widgetId]: { x, y } } } }; }),
      resetWidgetOffset: (bgSrc, widgetId) => set((state) => { if (!state.widgetOffsets[bgSrc]) return state; const newBgOffsets = { ...state.widgetOffsets[bgSrc] }; delete newBgOffsets[widgetId]; queueSettingsAction({ [`widgetOffsets.${bgSrc}`]: newBgOffsets }); return { widgetOffsets: { ...state.widgetOffsets, [bgSrc]: newBgOffsets } }; }),
      lockedWidgets: ['quote', 'countdowns', 'timer', 'stopwatch', 'toolbar'], toggleWidgetLock: (widgetId) => set((state) => { const newArr = state.lockedWidgets.includes(widgetId) ? state.lockedWidgets.filter(id => id !== widgetId) : [...state.lockedWidgets, widgetId]; queueSetting('lockedWidgets', newArr); return { lockedWidgets: newArr }; }),
      widgetZIndices: {}, bringToFront: (widgetId) => set((state) => { const currentZIndices = state.widgetZIndices || {}; const values = Object.values(currentZIndices); const maxZ = values.length > 0 ? Math.max(...values) : 50; if (currentZIndices[widgetId] === maxZ && maxZ > 50) return state; return { widgetZIndices: { ...currentZIndices, [widgetId]: maxZ + 1 } }; }),
      resetAllOffsets: (bgSrc) => set((state) => { const newClockOffsets = { ...state.clockOffsets }; delete newClockOffsets[bgSrc]; const newWidgetOffsets = { ...state.widgetOffsets }; delete newWidgetOffsets[bgSrc]; queueSettingsAction({ clockOffsets: newClockOffsets, widgetOffsets: newWidgetOffsets }); return { clockOffsets: newClockOffsets, widgetOffsets: newWidgetOffsets }; }),
      
      currentBgSrc: null, setCurrentBgSrc: (src) => set((state) => { queueSetting('currentBgSrc', src); return { currentBgSrc: src }; }),
      hiddenWallpapers: [], toggleWallpaperVisibility: (filename) => set((state) => { const newArr = state.hiddenWallpapers.includes(filename) ? state.hiddenWallpapers.filter(name => name !== filename) : [...state.hiddenWallpapers, filename]; queueSetting('hiddenWallpapers', newArr); return { hiddenWallpapers: newArr }; }),
      isSlideshowEnabled: false, setIsSlideshowEnabled: (enabled) => set((state) => { queueSetting('isSlideshowEnabled', enabled); return { isSlideshowEnabled: enabled }; }),
      isMobileCountdownsVisible: true, setIsMobileCountdownsVisible: (visible) => set((state) => {
        if (state.isMobileCountdownsVisible === visible) return state;
        queueSetting('isMobileCountdownsVisible', visible);
        return { isMobileCountdownsVisible: visible };
      }),
      slideshowIntervalMins: 5, setSlideshowIntervalMins: (mins) => set((state) => { const safeMins = Math.max(1, Math.min(1440, Math.round(Number(mins) || 5))); queueSetting('slideshowIntervalMins', safeMins); return { slideshowIntervalMins: safeMins }; }),
      upiId: '', setUpiId: (id) => set((state) => { queueSetting('upiId', id); return { upiId: id }; }),

      showQuote: true, showTimer: true, showCountdowns: true, showVideoControls: true, showClock: true, showTasks: true, showCalendar: true, showTodayWork: true, showStats: true, showPlans: true, showNotes: true, showTimetable: true, showDock: true, showDeadlineAlerts: true, showBgSwitcher: true, showSettingsBtn: true, showStopwatch: true,
      toggleVisibility: (key) => set((state) => { const nextVal = !state[key]; queueSetting(key, nextVal); return { [key]: nextVal }; }),
      hideConfig: { quote: true, timer: false, countdowns: true, videoControls: true, clock: true, tasks: true, calendar: true, todayFocusPill: false, timerPill: false, stats: true, plans: true, notes: true, timetable: true, dock: true, deadlineAlerts: true, bgSwitcher: true, settingsBtn: true, stopwatch: true, grindBot: true },
      setHideConfig: (key, value) => set((state) => { queueSettingsAction({ [`hideConfig.${key}`]: value }); return { hideConfig: { ...state.hideConfig, [key]: value } }; }),
      setHideAll: (hide) => set((state) => { const newConfig = (hide ? { quote: true, timer: true, countdowns: true, videoControls: true, clock: true, tasks: true, calendar: true, todayFocusPill: false, timerPill: false, stats: true, plans: true, notes: true, timetable: true, dock: true, deadlineAlerts: true, bgSwitcher: true, settingsBtn: true, stopwatch: true, grindBot: true } : {}) as Record<string, boolean>; queueSettingsAction({ hideConfig: newConfig }); return { hideConfig: newConfig }; }),

      mobileHideConfig: { quote: true, timer: true, countdowns: true, videoControls: true, clock: true, tasks: true, calendar: true, todayFocusPill: false, timerPill: false, stats: true, plans: true, notes: true, timetable: true, dock: true, deadlineAlerts: true, bgSwitcher: true, settingsBtn: true, stopwatch: true, grindBot: true },
      setMobileHideConfig: (key, value) => set((state) => { queueSettingsAction({ [`mobileHideConfig.${key}`]: value }); return { mobileHideConfig: { ...state.mobileHideConfig, [key]: value } }; }),
      setMobileHideAll: (hide) => set((state) => { const newConfig = (hide ? { quote: true, timer: true, countdowns: true, videoControls: true, clock: true, tasks: true, calendar: true, todayFocusPill: false, timerPill: false, stats: true, plans: true, notes: true, timetable: true, dock: true, deadlineAlerts: true, bgSwitcher: true, settingsBtn: true, stopwatch: true, grindBot: true } : {}) as Record<string, boolean>; queueSettingsAction({ mobileHideConfig: newConfig }); return { mobileHideConfig: newConfig }; }),

      isPanicHidden: false,
      togglePanicHide: () => set((state) => {
        if (state.isHidden) return {};
        const nextVal = !state.isPanicHidden;
        return { isPanicHidden: nextVal };
      }),
      unlockDashboardModes: () => set(() => {
        queueSettingsAction({ 'displaySettings.isHidden': false, 'displaySettings.isPanicHidden': false });
        return { isHidden: false, isPanicHidden: false };
      }),
      panicShortcutKey: 'ctrl+z', setPanicShortcutKey: (key) => set((state) => { const lowerKey = key.toLowerCase(); queueSetting('panicShortcutKey', lowerKey); return { panicShortcutKey: lowerKey }; }),
      focusShortcutKey: 'ctrl+h', setFocusShortcutKey: (key) => set((state) => { const lowerKey = key.toLowerCase(); queueSetting('focusShortcutKey', lowerKey); return { focusShortcutKey: lowerKey }; }),
      panicWallpaperSwitch: false, setPanicWallpaperSwitch: (val) => set((state) => { queueSetting('panicWallpaperSwitch', val); return { panicWallpaperSwitch: val }; }),
      peekModeWallpaper: null, setPeekModeWallpaper: (url) => set((state) => { queueSetting('peekModeWallpaper', url); return { peekModeWallpaper: url }; }),
      customPeekModeWallpapers: [], setCustomPeekModeWallpapers: (urls) => set((state) => { queueSetting('customPeekModeWallpapers', urls); return { customPeekModeWallpapers: urls }; }),
      activePeekModeCustomIndex: null, setActivePeekModeCustomIndex: (index) => set((state) => { queueSetting('activePeekModeCustomIndex', index); return { activePeekModeCustomIndex: index }; }),
      rightWidgetsOffset: 48, setRightWidgetsOffset: (offset) => set((state) => { const safeOffset = Math.max(0, offset); queueSetting('rightWidgetsOffset', safeOffset); return { rightWidgetsOffset: safeOffset }; }),
      dismissedBroadcasts: [], dismissBroadcast: (id) => set((state) => { if (!state.dismissedBroadcasts.includes(id)) { const newArr = [...state.dismissedBroadcasts, id]; queueSetting('dismissedBroadcasts', newArr); return { dismissedBroadcasts: newArr }; } return state; }),

      clearOldData: async (days: number) => {
        try {
          await clearOldDataAPI(days);
          set((state) => {
            const newHistory = { ...state.history }; const cutoffDate = new Date(); cutoffDate.setDate(cutoffDate.getDate() - days);
            const cutoffDateStr = cutoffDate.toISOString().split('T')[0];
            Object.keys(newHistory).forEach((key) => { if (key < cutoffDateStr) delete newHistory[key]; });
            const newDailyTimes = { ...state.dailyTimes };
            Object.keys(newDailyTimes).forEach((key) => { if (key < cutoffDateStr) delete newDailyTimes[key]; });
            return { history: newHistory, dailyTimes: newDailyTimes };
          });
        } catch (err) { }
      },
      clearAllData: async () => { try { await clearAllDataAPI(); localStorage.removeItem('dashboard-storage'); window.location.reload(); } catch (err) { } },
      clearAllTasksAndPlans: () => { useTaskStore.setState({ tasks: [], tomorrowTasks: [] }); triggerInstantSave(); },
      resetTimetable: () => { queueSettingsAction({ timetableGrid: {}, timetableColors: {} }); set({ timetableGrid: {}, timetableColors: {} }); },
      forceInstantSave: () => { triggerInstantSave(); },
      pushWallpapersToDB: () => { triggerInstantSave(); },
    }),
    {
      name: 'dashboard-storage',
      storage: fileStorage,
      version: 2,
      migrate: (persistedState: any, version: number) => { if (version < 2) { if (!persistedState.hideConfig) persistedState.hideConfig = {}; } return persistedState; },
      partialize: (state) => Object.fromEntries(
        Object.entries(state).filter(([key]) => ![
          'isQuotePopupOpen', 'currentQuote', 'isTaskManagerOpen', 'isStatsOpen', 'isTasksModalOpen',
          'isTimetableModalOpen', 'isLeaderboardModalOpen', 'timerTrigger',
          'isNotesOpen', 'isPlansOpen', 'isTimetableOpen', 'isDayStartModalOpen',
          'isVideoMuted', 'isVideoPlaying', 'isSettingsOpen', 'isStopwatchOpen', '_hasHydrated',
          'widgetZIndices', 'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging',
          'timerDeadmanActive', 'stopwatchDeadmanActive', 'isTourOpen', 'isGrindBotOpen', 'isNewsOpen',
          'isHidden', 'isPanicHidden'
        ].includes(key))
      ),
      merge: (persistedState: any, currentState: DashboardState) => {
        if (!persistedState) return currentState;
        const transientKeys = [
          'isQuotePopupOpen', 'currentQuote', 'isTaskManagerOpen', 'isStatsOpen', 'isTasksModalOpen',
          'isTimetableModalOpen', 'isLeaderboardModalOpen', 'timerTrigger',
          'isNotesOpen', 'isPlansOpen', 'isTimetableOpen', 'isDayStartModalOpen',
          'isVideoMuted', 'isVideoPlaying', 'isSettingsOpen', 'isStopwatchOpen', '_hasHydrated',
          'isAlarmPlaying', 'isTimerIntervalRinging', 'isStopwatchIntervalRinging',
          'timerDeadmanActive', 'stopwatchDeadmanActive', 'isTourOpen', 'isNewsOpen',
          'isGrindBotOpen', 'selectedGroupId', 'isHidden', 'isPanicHidden'
        ];
        transientKeys.forEach(key => { if (persistedState[key] !== undefined) delete persistedState[key]; });
        if (persistedState.showGrindBot === undefined && persistedState.showManifestationBoard !== undefined) {
          persistedState.showGrindBot = persistedState.showManifestationBoard;
        }
        if (persistedState.wallpaper === "/wallpapers/defaultWallpaper2.jpeg") persistedState.wallpaper = "/wallpapers/naruto.webp";
        
        if (persistedState.timerEndAt && persistedState.timerEndAt < Date.now()) {
          persistedState.timerEndAt = null; persistedState.timerPausedLeft = null; persistedState.timerInitialMins = null; persistedState.timerDeviceId = null;
          persistedState.timerLastSavedChunks = 0; persistedState.timerLastAlertedChunks = 0; persistedState.activeTaskId = null; persistedState.activeTaskTitle = null;
        } else if (!persistedState.timerEndAt && (persistedState.timerPausedLeft === null || persistedState.timerPausedLeft === undefined)) {
          persistedState.timerInitialMins = null; persistedState.timerDeviceId = null; persistedState.timerLastSavedChunks = 0; persistedState.timerLastAlertedChunks = 0; persistedState.activeTaskId = null; persistedState.activeTaskTitle = null;
        }
        // Preserve live ringing state across local-only rehydrates (false on fresh boot).
        persistedState.isAlarmPlaying = Boolean(currentState.isAlarmPlaying);
        if (persistedState.enableAlarmSound === undefined) persistedState.enableAlarmSound = true;
        // Keep Idle & Motivational Quote Overlays disabled by default unless explicitly opted in
        if (persistedState.idleOverlayEnabled === undefined) {
          persistedState.idleOverlayEnabled = false;
          persistedState.grindBotIdleNudgeEnabled = false;
        } else {
          persistedState.grindBotIdleNudgeEnabled = Boolean(persistedState.idleOverlayEnabled);
        }
        if (persistedState.timerCompleteQuoteEnabled === undefined) {
          persistedState.timerCompleteQuoteEnabled = false;
        } else {
          persistedState.timerCompleteQuoteEnabled = Boolean(persistedState.timerCompleteQuoteEnabled);
        }
        if (persistedState.intervalQuoteEnabled === undefined) {
          persistedState.intervalQuoteEnabled = false;
        } else {
          persistedState.intervalQuoteEnabled = Boolean(persistedState.intervalQuoteEnabled);
        }
        if (persistedState.idleThresholdMins === undefined) {
          persistedState.idleThresholdMins =
            typeof persistedState.grindBotIdleNudgeMins === 'number'
              ? persistedState.grindBotIdleNudgeMins
              : 15;
        }
        persistedState.grindBotIdleNudgeMins = persistedState.idleThresholdMins;
        if (persistedState.idleCooldownMins === undefined) persistedState.idleCooldownMins = 5;
        if (persistedState.quoteDisplayDurationSecs === undefined) persistedState.quoteDisplayDurationSecs = 0;
        if (persistedState.idleQuoteSource === undefined) persistedState.idleQuoteSource = 'both';
        if (persistedState.useDefaultQuotes === undefined) persistedState.useDefaultQuotes = true;
        if (persistedState.hideConfig && currentState.hideConfig) persistedState.hideConfig = { ...currentState.hideConfig, ...persistedState.hideConfig };
        if (persistedState.mobileHideConfig && currentState.mobileHideConfig) persistedState.mobileHideConfig = { ...currentState.mobileHideConfig, ...persistedState.mobileHideConfig };
        if (!persistedState._focusPillDefaultsUpdated) {
          if (persistedState.hideConfig) { persistedState.hideConfig.todayFocusPill = false; persistedState.hideConfig.timerPill = false; }
          if (persistedState.mobileHideConfig) { persistedState.mobileHideConfig.todayFocusPill = false; persistedState.mobileHideConfig.timerPill = false; }
          persistedState._focusPillDefaultsUpdated = true;
        }
        if (!persistedState.customAlarmSounds) persistedState.customAlarmSounds = [];
        if (persistedState.deadlines && Array.isArray(persistedState.deadlines)) persistedState.deadlines = filterActiveDeadlines(persistedState.deadlines);
        if (!persistedState.tomorrowTasks) persistedState.tomorrowTasks = [];
        if (!persistedState.tasksDate) persistedState.tasksDate = getLocalDateString();

        const safeState = { ...currentState, ...persistedState };
        safeState.dashboardScale = typeof persistedState.dashboardScale === 'number' ? persistedState.dashboardScale : 1;
        safeState.mobileDashboardScale = typeof persistedState.mobileDashboardScale === 'number' ? persistedState.mobileDashboardScale : 1;
        safeState.dockScale = typeof persistedState.dockScale === 'number' ? persistedState.dockScale : 1;
        safeState.dockOffset = typeof persistedState.dockOffset === 'number' ? persistedState.dockOffset : 0;
        safeState.roadmaps = Array.isArray(persistedState.roadmaps) ? persistedState.roadmaps : currentState.roadmaps;
        safeState.deadlines = filterActiveDeadlines(persistedState.deadlines || []);
        if (persistedState.history && typeof persistedState.history === 'object') safeState.history = { ...currentState.history, ...persistedState.history };
        if (persistedState.dailyTimes && typeof persistedState.dailyTimes === 'object') safeState.dailyTimes = mergeDailyTimes(currentState.dailyTimes || {}, persistedState.dailyTimes || {});
        
        const hasSeenLocal = !isDemoSessionActive() && typeof window !== 'undefined' && localStorage.getItem('grindboard_has_seen_onboarding') === 'true';
        safeState.hasSeenOnboarding = Boolean(persistedState?.hasSeenOnboarding || currentState?.hasSeenOnboarding || hasSeenLocal);
        const demoMeta = getDemoSessionMeta();
        if (demoMeta) {
          safeState.isDemoMode = true;
          safeState.demoDisplayName = demoMeta.demoDisplayName || persistedState?.demoDisplayName || 'Guest Grinder';
          safeState.demoExpiresAt = demoMeta.demoExpiresAt || persistedState?.demoExpiresAt || null;
          if (demoMeta.demoCompanionSkin) {
            safeState.grindBotSkin = demoMeta.demoCompanionSkin as any;
          }
        } else {
          safeState.isDemoMode = false;
          safeState.demoDisplayName = 'Guest Grinder';
          safeState.demoExpiresAt = null;
        }
        
        if (persistedState.clockOffsets && typeof persistedState.clockOffsets === 'object') safeState.clockOffsets = { ...currentState.clockOffsets, ...persistedState.clockOffsets };
        if (persistedState.widgetOffsets && typeof persistedState.widgetOffsets === 'object') safeState.widgetOffsets = { ...currentState.widgetOffsets, ...persistedState.widgetOffsets };
        if (persistedState.hideConfig && typeof persistedState.hideConfig === 'object') safeState.hideConfig = { ...(currentState.hideConfig || {}), ...persistedState.hideConfig };
        if (persistedState.mobileHideConfig && typeof persistedState.mobileHideConfig === 'object') safeState.mobileHideConfig = { ...(currentState.mobileHideConfig || {}), ...persistedState.mobileHideConfig };
        return safeState;
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) console.error("Hydration failed!", error);
        Promise.resolve().then(() => {
          if (state && typeof state.setHasHydrated === 'function') state.setHasHydrated(true);
          else useDashboardStore.getState().setHasHydrated(true);

          if (
            typeof window !== 'undefined' &&
            !window.location.pathname.startsWith('/overlay') &&
            !window.location.pathname.startsWith('/idle-overlay') &&
            !window.location.pathname.startsWith('/notes') &&
            isTauriDesktop()
          ) {
            void tauriInvoke<{
              autoStart?: boolean;
              wallpaperMode?: boolean;
              overlayWidgets?: boolean;
              idleQuoteOverlay?: boolean;
            } | null>('consume_installer_prefs').then((prefs) => {
              if (!prefs || typeof prefs !== 'object') return;
              const store = useDashboardStore.getState();
              if (typeof prefs.idleQuoteOverlay === 'boolean' && !getSyncToken()) {
                runSystemBootMutation(() => {
                  useDashboardStore.setState({
                    idleOverlayEnabled: Boolean(prefs.idleQuoteOverlay),
                    grindBotIdleNudgeEnabled: Boolean(prefs.idleQuoteOverlay),
                  });
                });
              }
              if (typeof prefs.overlayWidgets === 'boolean') {
                void saveOverlayWidgetsConfig(
                  {
                    topPill: prefs.overlayWidgets,
                    companion: prefs.overlayWidgets,
                    quickToggles: false,
                  },
                  { syncRust: true },
                );
              }
            });
          }
        });
      },
    }
  )
);
export * from './helpers';
export * from './types';