'use client';

import { useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { getLocalDateString } from '@/utils/date';
import { attachGlobalAudioUnlockListeners, claimMainSoundLeader } from '@/lib/alarmAudio';
import { getDeviceId } from '@/utils/deviceId';
import { isTargetCompletedOn, isTargetScheduledForDate } from '@/lib/grindBotEngine';
import {
  OVERLAY_BROADCAST_CHANNEL,
  OverlayCommand,
  OverlayDashboardSnapshot,
  isTauriDesktop,
  readOverlayWidgetsConfig,
  saveOverlayWidgetsConfig,
  tauriInvoke,
  writeOverlaySnapshot,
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

  return {
    timerEndAt: st.timerEndAt ?? null,
    timerPausedLeft: st.timerPausedLeft ?? null,
    timerInitialMins: st.timerInitialMins ?? null,
    stopwatchStartTime: st.stopwatchStartTime ?? null,
    stopwatchPausedSecs: pausedSw,
    isAlarmPlaying: Boolean(st.isAlarmPlaying),
    isIntervalRinging: false,
    todayMins,
    isHidden: Boolean(st.isHidden),
    isPanicHidden: Boolean(st.isPanicHidden),
    grindBotSkin: st.grindBotSkin || 'system_hero',
    grindBotDailyFocusGoalMins: st.grindBotDailyFocusGoalMins || 240,
    pendingTargetsCount,
    updatedAt: Date.now(),
  };
}

export default function OverlaySyncBridge({
  onNextWallpaper,
}: {
  onNextWallpaper?: () => void;
}) {
  const onNextWallpaperRef = useRef(onNextWallpaper);
  onNextWallpaperRef.current = onNextWallpaper;
  const timerEndAt = useDashboardStore((s) => s.timerEndAt);
  const timerPausedLeft = useDashboardStore((s) => s.timerPausedLeft);
  const timerInitialMins = useDashboardStore((s) => s.timerInitialMins);
  const stopwatchStartTime = useDashboardStore((s) => s.stopwatchStartTime);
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
  }, [
    timerEndAt,
    timerPausedLeft,
    timerInitialMins,
    stopwatchStartTime,
    isAlarmPlaying,
    history,
    isHidden,
    isPanicHidden,
    grindBotSkin,
    grindBotDailyFocusGoalMins,
    grindTargets,
  ]);

  // Listen to control actions sent from floating overlay windows & keep Rust state synced
  useEffect(() => {
    if (typeof window === 'undefined') return;
    attachGlobalAudioUnlockListeners();
    claimMainSoundLeader();
    const leaderHeartbeat = setInterval(claimMainSoundLeader, 5000);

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
          st.setIsAlarmPlaying(false);
          break;
        case 'TOGGLE_TIMER_PAUSE':
          if (st.timerEndAt) {
            const left = Math.max(0, Math.floor((st.timerEndAt - Date.now()) / 1000));
            st.setTimerPausedLeft(left);
            st.setTimerEndAt(null);
          } else if (st.timerPausedLeft !== null) {
            st.setTimerEndAt(Date.now() + st.timerPausedLeft * 1000);
            st.setTimerPausedLeft(null);
            st.setTimerDeviceId(getDeviceId());
          } else {
            st.triggerTimer(25);
          }
          break;
        case 'START_QUICK_TIMER':
          st.triggerTimer(Math.max(1, msg.mins || 25));
          break;
        case 'STOP_TIMER':
          st.setIsAlarmPlaying(false);
          st.clearTimerState();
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
          writeOverlaySnapshot(buildSnapshot());
          break;
        case 'TOGGLE_HIDE':
          st.toggleHide();
          break;
        case 'TOGGLE_PANIC':
          st.togglePanicHide();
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

    const onTauriTraySync = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (detail) {
        saveOverlayWidgetsConfig(detail, { syncRust: false }).catch(() => {});
      }
    };
    window.addEventListener('grindboard-tray-overlay-sync', onTauriTraySync);

    return () => {
      clearInterval(leaderHeartbeat);
      channel?.close();
      window.removeEventListener('grindboard-tray-overlay-sync', onTauriTraySync);
    };
  }, []);

  return null;
}
