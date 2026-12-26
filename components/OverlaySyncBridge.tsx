'use client';

import { useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useNoteStore } from '@/store/noteStore';
import { useTaskStore } from '@/store/taskStore';
import { useTimetableStore } from '@/store/timetableStore';
import { getLocalDateString } from '@/utils/date';
import { attachGlobalAudioUnlockListeners, forceStopNativeTauriAudio, stopAlarmPlayback, stopIntervalChime, updateLiveAudioVolume } from '@/lib/alarmAudio';
import { getDeviceId } from '@/utils/deviceId';
import { forcePushTimerState, rehydrateDashboardFromLocalOnly } from '@/store/dashboardStore/sync';
import { isTargetCompletedOn, isTargetScheduledForDate } from '@/lib/grindBotEngine';
import { clearQuotePrompt } from '@/lib/idleState';
import {
  OVERLAY_BROADCAST_CHANNEL,
  OVERLAY_DASHBOARD_READY_KEY,
  OverlayCommand,
  OverlayDashboardSnapshot,
  SHARED_MODALS_STATE_KEY,
  SharedOverlayModalsState,
  broadcastOverlayMessage,
  hasAnySharedOverlayModalOpen,
  isTauriDesktop,
  pickSharedOverlayModalsState,
  readCompanionOverlayLayout,
  readOverlayWidgetsConfig,
  readSharedOverlayModalsState,
  saveCompanionOverlayLayout,
  saveOverlayWidgetsConfig,
  setIdleNudgeActiveState,
  sharedModalsEqual,
  startFreshAppLocalSession,
  tauriInvoke,
  writeIdleLastFocusAt,
  writeOverlaySnapshot,
  writeSharedOverlayModalsState,
} from '@/lib/desktopOverlay';

function buildSnapshot(): OverlayDashboardSnapshot {
  const st = useDashboardStore.getState();
  const today = getLocalDateString();
  const todayMins = st.history?.[today] || 0;
  const pausedSw =
    typeof window !== 'undefined'
      ? parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0
      : 0;
  const pendingTargetsCount = (st.grindTargets || []).filter(
    (t) => isTargetScheduledForDate(t, today) && !isTargetCompletedOn(t, today),
  ).length;

  const isTimerIntervalRinging = Boolean(st.isTimerIntervalRinging);
  const isStopwatchIntervalRinging = Boolean(st.isStopwatchIntervalRinging);
  const intervalSpanMins = isTimerIntervalRinging
    ? st.timerIntervalMins || 5
    : isStopwatchIntervalRinging
      ? st.stopwatchIntervalMins || 5
      : null;

  return {
    timerEndAt: st.timerEndAt ?? null,
    timerPausedLeft: st.timerPausedLeft ?? null,
    timerInitialMins: st.timerInitialMins ?? null,
    stopwatchStartTime: st.stopwatchStartTime ?? null,
    stopwatchPausedSecs: pausedSw,
    isAlarmPlaying: Boolean(st.isAlarmPlaying),
    isIntervalRinging: isTimerIntervalRinging || isStopwatchIntervalRinging,
    intervalSpanMins,
    todayMins,
    isHidden: Boolean(st.isHidden),
    isPanicHidden: Boolean(st.isPanicHidden),
    grindBotSkin: st.grindBotSkin || 'orb',
    grindBotDailyFocusGoalMins: st.grindBotDailyFocusGoalMins || 240,
    pendingTargetsCount,
    updatedAt: Date.now(),
  };
}

export default function OverlaySyncBridge({
  onNextWallpaper,
  isDashboardReady = true,
}: {
  onNextWallpaper?: () => void;
  isDashboardReady?: boolean;
}) {
  const onNextWallpaperRef = useRef(onNextWallpaper);
  onNextWallpaperRef.current = onNextWallpaper;
  const lastSyncedModalsRef = useRef<SharedOverlayModalsState>(
    pickSharedOverlayModalsState(useDashboardStore.getState()),
  );

  // Gate overlay creation/visibility behind authenticated dashboard + LoadingScreen completion
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
    const ready = Boolean(isDashboardReady && token && token !== 'null');
    if (ready) {
      localStorage.setItem(OVERLAY_DASHBOARD_READY_KEY, '1');
    } else {
      localStorage.removeItem(OVERLAY_DASHBOARD_READY_KEY);
    }
    broadcastOverlayMessage({ type: 'DASHBOARD_READY_CHANGED', ready });
    if (isTauriDesktop()) {
      void tauriInvoke('set_overlay_dashboard_ready', { ready });
    }
  }, [isDashboardReady]);

  useEffect(() => {
    return () => {
      if (typeof window === 'undefined') return;
      localStorage.removeItem(OVERLAY_DASHBOARD_READY_KEY);
      broadcastOverlayMessage({ type: 'DASHBOARD_READY_CHANGED', ready: false });
      if (isTauriDesktop()) {
        void tauriInvoke('set_overlay_dashboard_ready', { ready: false });
      }
    };
  }, []);
  const timerEndAt = useDashboardStore((s) => s.timerEndAt);
  const timerPausedLeft = useDashboardStore((s) => s.timerPausedLeft);
  const timerInitialMins = useDashboardStore((s) => s.timerInitialMins);
  const stopwatchStartTime = useDashboardStore((s) => s.stopwatchStartTime);
  const stopwatchAddToStats = useDashboardStore((s) => s.stopwatchAddToStats);
  const isTimerIntervalEnabled = useDashboardStore((s) => s.isTimerIntervalEnabled);
  const timerIntervalMins = useDashboardStore((s) => s.timerIntervalMins);
  const isStopwatchIntervalEnabled = useDashboardStore((s) => s.isStopwatchIntervalEnabled);
  const stopwatchIntervalMins = useDashboardStore((s) => s.stopwatchIntervalMins);
  const isTimerIntervalRinging = useDashboardStore((s) => s.isTimerIntervalRinging);
  const isStopwatchIntervalRinging = useDashboardStore((s) => s.isStopwatchIntervalRinging);
  const activeTaskId = useDashboardStore((s) => s.activeTaskId);
  const taskIntervalAlertMins = useDashboardStore((s) => s.taskIntervalAlertMins);
  const isAlarmPlaying = useDashboardStore((s) => s.isAlarmPlaying);
  const history = useDashboardStore((s) => s.history);
  const isHidden = useDashboardStore((s) => s.isHidden);
  const isPanicHidden = useDashboardStore((s) => s.isPanicHidden);
  const grindBotSkin = useDashboardStore((s) => s.grindBotSkin);
  const grindBotDailyFocusGoalMins = useDashboardStore((s) => s.grindBotDailyFocusGoalMins);
  const grindTargets = useDashboardStore((s) => s.grindTargets);

  // Publish live dashboard snapshot whenever relevant state updates
  useEffect(() => {
    writeOverlaySnapshot(buildSnapshot());
    if (timerEndAt || stopwatchStartTime) {
      writeIdleLastFocusAt(Date.now());
      setIdleNudgeActiveState(false);
    }
  }, [
    timerEndAt,
    timerPausedLeft,
    timerInitialMins,
    stopwatchStartTime,
    stopwatchAddToStats,
    isTimerIntervalEnabled,
    timerIntervalMins,
    isStopwatchIntervalEnabled,
    stopwatchIntervalMins,
    isTimerIntervalRinging,
    isStopwatchIntervalRinging,
    activeTaskId,
    taskIntervalAlertMins,
    isAlarmPlaying,
    history,
    isHidden,
    isPanicHidden,
    grindBotSkin,
    grindBotDailyFocusGoalMins,
    grindTargets,
  ]);

  // Listen to control actions sent from floating overlay window & keep Rust state synced
  useEffect(() => {
    if (typeof window === 'undefined') return;
    startFreshAppLocalSession();
    attachGlobalAudioUnlockListeners();
    if (isTauriDesktop()) {
      void tauriInvoke('set_overlay_modals_open', { open: false });
    }

    const initialModals = pickSharedOverlayModalsState(useDashboardStore.getState());
    lastSyncedModalsRef.current = initialModals;
    writeSharedOverlayModalsState(initialModals, 'main');

    const unsubModals = useDashboardStore.subscribe((state) => {
      const next = pickSharedOverlayModalsState(state);
      if (sharedModalsEqual(lastSyncedModalsRef.current, next)) return;
      lastSyncedModalsRef.current = next;
      writeSharedOverlayModalsState(next, 'main');
      if (isTauriDesktop()) {
        void tauriInvoke('set_overlay_modals_open', { open: hasAnySharedOverlayModalOpen(next) });
      }
    });

    if (isTauriDesktop()) {
      tauriInvoke('get_overlay_widgets').then((rustCfg: unknown) => {
        if (rustCfg && typeof rustCfg === 'object') {
          saveOverlayWidgetsConfig(rustCfg as any, { syncRust: false }).catch(() => {});
        } else {
          const localCfg = readOverlayWidgetsConfig();
          tauriInvoke('set_overlay_widgets', { config: localCfg }).catch(() => {});
        }
      });
    }

    const handleCmd = (msg: OverlayCommand | null | undefined) => {
      if (!msg || typeof msg !== 'object') return;
      const st = useDashboardStore.getState();

      switch (msg.type) {
        case 'REQUEST_SNAPSHOT':
          writeOverlaySnapshot(buildSnapshot());
          break;
        case 'STOP_ALARM':
          clearQuotePrompt('timer_complete');
          st.setIsAlarmPlaying(false);
          forceStopNativeTauriAudio('STOP_ALARM');
          break;
        case 'CONTINUE_INTERVAL_QUOTE': {
          const ch = msg.channel;
          clearQuotePrompt('interval', ch);
          if (!ch || ch === 'timer') {
            st.setIsTimerIntervalRinging(false);
            stopIntervalChime('timer');
          }
          if (!ch || ch === 'stopwatch') {
            st.setIsStopwatchIntervalRinging(false);
            stopIntervalChime('stopwatch');
          }
          if (!st.isAlarmPlaying) {
            forceStopNativeTauriAudio('CONTINUE_INTERVAL_QUOTE');
          }
          break;
        }
        case 'SET_ALARM_VOLUME': {
          const nextVol = typeof msg.volume === 'number' && Number.isFinite(msg.volume)
            ? Math.max(0, Math.min(1, msg.volume))
            : 1;
          updateLiveAudioVolume(nextVol);
          if (Math.abs((st.alarmVolume ?? 1) - nextVol) > 0.001) {
            st.setAlarmVolume(nextVol);
          }
          break;
        }
        case 'TOGGLE_TIMER_PAUSE':
          if (st.timerEndAt) {
            const left = Math.max(0, Math.floor((st.timerEndAt - Date.now()) / 1000));
            st.setTimerPausedLeft(left);
            st.setTimerEndAt(null);
            forcePushTimerState();
          } else if (st.timerPausedLeft !== null) {
            st.setTimerEndAt(Date.now() + st.timerPausedLeft * 1000);
            st.setTimerPausedLeft(null);
            st.setTimerDeviceId(getDeviceId());
            forcePushTimerState();
          } else {
            st.triggerTimer(25);
          }
          break;
        case 'START_QUICK_TIMER':
          st.triggerTimer(Math.max(1, msg.mins || 25));
          break;
        case 'START_CUSTOM_TIMER':
          st.triggerTimer(Math.max(1, Math.round((msg.seconds || 1500) / 60)));
          break;
        case 'START_TASK_TIMER':
          st.triggerTimer(Math.max(1, msg.mins || 25), msg.taskId, msg.taskTitle);
          break;
        case 'STOP_TIMER':
          clearQuotePrompt('timer_complete');
          clearQuotePrompt('interval', 'timer');
          st.setIsAlarmPlaying(false);
          st.setIsTimerIntervalRinging(false);
          stopAlarmPlayback('timer');
          stopIntervalChime('timer');
          st.clearTimerState();
          break;
        case 'TOGGLE_TIMER_INTERVAL':
          st.setIsTimerIntervalEnabled(!st.isTimerIntervalEnabled);
          break;
        case 'SET_TIMER_INTERVAL_MINS':
          st.setTimerIntervalMins(Math.max(0, msg.mins || 0));
          break;
        case 'TOGGLE_STOPWATCH':
          if (st.stopwatchStartTime) {
            const elapsed = Math.max(0, Math.floor((Date.now() - st.stopwatchStartTime) / 1000));
            localStorage.setItem('stopwatch_paused_secs', String(elapsed));
            st.setStopwatchStartTime(null);
          } else {
            const paused = parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0;
            localStorage.removeItem('stopwatch_paused_secs');
            st.setStopwatchAddToStats(true);
            st.setStopwatchDeviceId(getDeviceId());
            st.setStopwatchStartTime(Date.now() - paused * 1000);
          }
          forcePushTimerState();
          writeOverlaySnapshot(buildSnapshot());
          break;
        case 'START_STOPWATCH': {
          const paused = parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0;
          localStorage.removeItem('stopwatch_paused_secs');
          if (paused === 0) {
            st.setStopwatchLastSavedChunks(0);
          }
          st.setStopwatchAddToStats(Boolean(msg.addToStats));
          st.setStopwatchDeviceId(getDeviceId());
          st.setStopwatchStartTime(Date.now() - paused * 1000);
          forcePushTimerState();
          writeOverlaySnapshot(buildSnapshot());
          break;
        }
        case 'PAUSE_STOPWATCH':
          if (st.stopwatchStartTime) {
            const elapsed = Math.max(0, Math.floor((Date.now() - st.stopwatchStartTime) / 1000));
            localStorage.setItem('stopwatch_paused_secs', String(elapsed));
            st.setStopwatchStartTime(null);
            st.setIsStopwatchIntervalRinging(false);
            stopIntervalChime('stopwatch');
            forcePushTimerState();
            writeOverlaySnapshot(buildSnapshot());
          }
          break;
        case 'STOP_STOPWATCH': {
          const liveElapsedSecs = st.stopwatchStartTime
            ? Math.max(0, Math.floor((Date.now() - st.stopwatchStartTime) / 1000))
            : parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0;
          if (msg.saveToStats && liveElapsedSecs >= 300 && st.stopwatchAddToStats) {
            const totalMinsToSave = Math.floor(liveElapsedSecs / 60);
            const savedMinsSoFar = (st.stopwatchLastSavedChunks || 0) * 5;
            const diffMins = totalMinsToSave - savedMinsSoFar;
            if (diffMins > 0) {
              st.addMins(getLocalDateString(), diffMins);
            }
          }
          st.setStopwatchStartTime(null);
          st.setStopwatchDeviceId(null);
          st.setStopwatchLastSavedChunks(0);
          st.setIsStopwatchIntervalRinging(false);
          st.setStopwatchDeadmanActive(false);
          stopIntervalChime('stopwatch');
          clearQuotePrompt('interval', 'stopwatch');
          localStorage.removeItem('stopwatch_paused_secs');
          localStorage.removeItem('stopwatch_last_active');
          localStorage.removeItem('stopwatch_last_tick');
          forcePushTimerState();
          writeOverlaySnapshot(buildSnapshot());
          break;
        }
        case 'TOGGLE_STOPWATCH_INTERVAL':
          st.setIsStopwatchIntervalEnabled(!st.isStopwatchIntervalEnabled);
          break;
        case 'SET_STOPWATCH_INTERVAL_MINS':
          st.setStopwatchIntervalMins(Math.max(0, msg.mins || 0));
          break;
        case 'TOGGLE_HIDE':
          st.toggleHide();
          break;
        case 'TOGGLE_PANIC':
          st.togglePanicHide();
          break;
        case 'ENTER_SLEEP_MODE':
          window.dispatchEvent(new CustomEvent('grindboard-enter-sleep'));
          break;
        case 'NEXT_WALLPAPER':
          onNextWallpaperRef.current?.();
          break;
        case 'OPEN_SETTINGS':
          useDashboardStore.setState({ isSettingsOpen: true, settingsActiveTab: 'preferences' });
          break;
        case 'OPEN_GRINDBOT':
          st.setIsGrindBotOpen(!st.isGrindBotOpen);
          break;
        case 'OPEN_NOTES':
          useDashboardStore.setState((s) => ({ isNotesOpen: !s.isNotesOpen }));
          break;
        case 'OPEN_PLANS':
          useDashboardStore.setState({ isPlansOpen: true });
          break;
        case 'OPEN_STATS':
          useDashboardStore.setState({ isStatsOpen: true });
          break;
        case 'OPEN_LEADERBOARD':
          useDashboardStore.setState({
            isSettingsOpen: true,
            settingsActiveTab: 'connect',
            connectInitialTab: 'leaderboard',
          });
          break;
        case 'OPEN_NEWS':
          useDashboardStore.setState({ isNewsOpen: true });
          break;
        case 'OPEN_APP_TIME_MODAL':
          useDashboardStore.setState({ isSettingsOpen: false });
          window.dispatchEvent(new CustomEvent('grindboard-open-app-time-modal'));
          break;
        case 'DASHBOARD_CLOUD_SYNC_REQUEST':
          void rehydrateDashboardFromLocalOnly().then(() => {
            void import('@/lib/settingsQueue').then((q) => {
              if (q.readSettingsOfflineQueue().length > 0 && !q.isSettingsSyncFrozen()) {
                void import('@/store/dashboardStore').then((m) => m.syncSettingsQueue()).catch(() => {});
              }
            }).catch(() => {});
          });
          break;
        case 'SHARED_MODALS_SYNC': {
          if (msg.sender === 'main') break;
          const prevSettingsOpen = Boolean(lastSyncedModalsRef.current?.isSettingsOpen);
          lastSyncedModalsRef.current = msg.state;
          const patch: Record<string, any> = {
            isNotesOpen: msg.state.isNotesOpen,
            isPlansOpen: msg.state.isPlansOpen,
            isStatsOpen: msg.state.isStatsOpen,
            isSettingsOpen: msg.state.isSettingsOpen,
            isTasksModalOpen: msg.state.isTasksModalOpen,
            isTimetableModalOpen: msg.state.isTimetableModalOpen,
            isLeaderboardModalOpen: msg.state.isLeaderboardModalOpen,
            isNewsOpen: msg.state.isNewsOpen,
            viewingFriend: msg.state.viewingFriend,
          };
          if (!prevSettingsOpen && msg.state.isSettingsOpen && msg.state.settingsActiveTab) {
            patch.settingsActiveTab = msg.state.settingsActiveTab;
            patch.connectInitialTab = msg.state.connectInitialTab;
          }
          useDashboardStore.setState(patch);
          break;
        }
        case 'STORE_REHYDRATE':
          if (msg.target === 'notes') {
            void useNoteStore.persist.rehydrate();
          } else if (msg.target === 'tasks') {
            void useTaskStore.persist.rehydrate();
          } else if (msg.target === 'timetable') {
            void useTimetableStore.persist.rehydrate();
          } else {
            void rehydrateDashboardFromLocalOnly();
          }
          break;
        case 'SIGN_OUT_REDIRECT': {
          const target = msg.redirectPath && msg.redirectPath.startsWith('/') ? msg.redirectPath : '/';
          window.location.replace(target);
          break;
        }
        default:
          break;
      }
    };

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => handleCmd(ev.data as OverlayCommand);
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'dashboard-storage') {
        void rehydrateDashboardFromLocalOnly().then(() => {
          void import('@/lib/settingsQueue').then((q) => {
            if (q.readSettingsOfflineQueue().length > 0 && !q.isSettingsSyncFrozen()) {
              void import('@/store/dashboardStore').then((m) => m.syncSettingsQueue()).catch(() => {});
            }
          }).catch(() => {});
        });
      } else if (ev.key === 'notes-storage') {
        void useNoteStore.persist.rehydrate();
      } else if (ev.key === 'tasks-storage') {
        void useTaskStore.persist.rehydrate();
      } else if (ev.key === 'timetable-storage') {
        void useTimetableStore.persist.rehydrate();
      } else if (ev.key === SHARED_MODALS_STATE_KEY) {
        const remote = readSharedOverlayModalsState();
        if (remote && !sharedModalsEqual(lastSyncedModalsRef.current, remote)) {
          const prevSettingsOpen = Boolean(lastSyncedModalsRef.current?.isSettingsOpen);
          lastSyncedModalsRef.current = remote;
          const patch: Record<string, any> = {
            isNotesOpen: remote.isNotesOpen,
            isPlansOpen: remote.isPlansOpen,
            isStatsOpen: remote.isStatsOpen,
            isSettingsOpen: remote.isSettingsOpen,
            isTasksModalOpen: remote.isTasksModalOpen,
            isTimetableModalOpen: remote.isTimetableModalOpen,
            isLeaderboardModalOpen: remote.isLeaderboardModalOpen,
            isNewsOpen: remote.isNewsOpen,
            viewingFriend: remote.viewingFriend,
          };
          if (!prevSettingsOpen && remote.isSettingsOpen && remote.settingsActiveTab) {
            patch.settingsActiveTab = remote.settingsActiveTab;
            patch.connectInitialTab = remote.connectInitialTab;
          }
          useDashboardStore.setState(patch);
        }
      }
    };
    window.addEventListener('storage', onStorage);

    const onTauriTraySync = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (detail) {
        saveOverlayWidgetsConfig(detail, { syncRust: false }).catch(() => {});
      }
    };
    const onTauriLockSync = (ev: Event) => {
      const nextLocked = Boolean((ev as CustomEvent<boolean>).detail);
      useDashboardStore.getState().setGrindBotLocked(nextLocked);
      const cur = readCompanionOverlayLayout();
      saveCompanionOverlayLayout({ ...cur, locked: nextLocked });
    };
    const onTauriOpenSettings = () => {
      useDashboardStore.setState({
        isSettingsOpen: true,
        settingsActiveTab: 'preferences',
        connectInitialTab: undefined,
      });
    };
    window.addEventListener('grindboard-tray-overlay-sync', onTauriTraySync);
    window.addEventListener('grindboard-tray-companion-lock', onTauriLockSync);
    window.addEventListener('grindboard-tray-open-settings', onTauriOpenSettings);

    return () => {
      unsubModals();
      channel?.close();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('grindboard-tray-overlay-sync', onTauriTraySync);
      window.removeEventListener('grindboard-tray-companion-lock', onTauriLockSync);
      window.removeEventListener('grindboard-tray-open-settings', onTauriOpenSettings);
    };
  }, []);

  return null;
}
