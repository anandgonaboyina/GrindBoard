'use client';

import { useDashboardStore } from '@/store/dashboardStore';
import { useTaskStore } from '@/store/taskStore';
import { getLocalDateString } from '@/utils/date';
import { getDeviceId } from '@/utils/deviceId';
import { forcePushTimerState } from '@/store/dashboardStore/sync';
import {
  stopAlarmPlayback,
  stopIntervalChime,
  unlockAlarmAudio,
} from '@/lib/alarmAudio';

export const processTimerChunks = (
  currentRemainingSecs: number,
  forceFinalize: boolean = false,
): void => {
  if (typeof window === 'undefined') return;

  const storeState = useDashboardStore.getState();
  const taskStoreState = useTaskStore.getState();

  if (!storeState.timerInitialMins || storeState.timerDeviceId !== getDeviceId()) return;

  const elapsedSecs = storeState.timerInitialMins * 60 - currentRemainingSecs;
  if (elapsedSecs <= 0) return;

  const totalMinsToSave = forceFinalize
    ? Math.floor(elapsedSecs / 60)
    : Math.floor(elapsedSecs / 300) * 5;

  const latestSavedChunks = storeState.timerLastSavedChunks || 0;
  const savedMinsSoFar = latestSavedChunks * 5;
  const diffMins = totalMinsToSave - savedMinsSoFar;

  if (diffMins > 0) {
    storeState.setTimerLastSavedChunks(totalMinsToSave / 5);
    storeState.addMins(getLocalDateString(), diffMins);

    if (storeState.activeTaskId) {
      storeState.updateTaskDuration(storeState.activeTaskId, diffMins);
      if (taskStoreState && typeof taskStoreState.updateTaskDuration === 'function') {
        taskStoreState.updateTaskDuration(storeState.activeTaskId, diffMins);
      }
      storeState.incrementGroupTaskTimeSpent(storeState.activeTaskId, diffMins);
      storeState.logGrindTargetFocus(storeState.activeTaskId, getLocalDateString(), diffMins);
    }

    forcePushTimerState();
  }
};

export const processStopwatchChunks = (
  currentElapsedSecs: number,
  forceFinalize: boolean = false,
): void => {
  if (typeof window === 'undefined') return;

  const storeState = useDashboardStore.getState();
  if (!storeState.stopwatchAddToStats || storeState.stopwatchDeviceId !== getDeviceId()) return;

  const totalMinsToSave = forceFinalize
    ? Math.floor(currentElapsedSecs / 60)
    : Math.floor(currentElapsedSecs / 300) * 5;

  const latestSavedChunks = storeState.stopwatchLastSavedChunks || 0;
  const savedMinsSoFar = latestSavedChunks * 5;
  const diffMins = totalMinsToSave - savedMinsSoFar;

  if (diffMins > 0) {
    storeState.setStopwatchLastSavedChunks(totalMinsToSave / 5);
    storeState.addMins(getLocalDateString(), diffMins);
    forcePushTimerState();
  }
};

export function saveAndClearActiveTaskTimer(): void {
  const currentSt = useDashboardStore.getState();
  if (
    currentSt.timerInitialMins &&
    (currentSt.timerEndAt || currentSt.timerPausedLeft !== null)
  ) {
    const currentRemaining = currentSt.timerEndAt
      ? Math.max(0, Math.floor((currentSt.timerEndAt - Date.now()) / 1000))
      : currentSt.timerPausedLeft!;
    processTimerChunks(currentRemaining, true);
  }
  currentSt.setActiveTask(null, null);
  currentSt.setTimerLastSavedChunks(0);
  currentSt.setTimerLastAlertedChunks(0);
  currentSt.setTimerInitialMins(null);
  currentSt.setIsTimerIntervalRinging(false);
  stopIntervalChime('timer');
}

export async function scheduleTimerNotification(targetTime: number): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'TimestampTrigger' in window &&
    Notification.permission === 'granted'
  ) {
    const st = useDashboardStore.getState();
    const title =
      st.enableAlarmSound && st.enableAlarmVibration
        ? 'PWA_ALARM_RING_VIBRATE'
        : st.enableAlarmSound
          ? 'PWA_ALARM_RING'
          : st.enableAlarmVibration
            ? 'PWA_ALARM_VIBRATE'
            : 'PWA_ALARM_TRIGGER';
    try {
      const reg = await navigator.serviceWorker.ready;
      const TriggerCtor = (window as unknown as { TimestampTrigger: new (ts: number) => unknown })
        .TimestampTrigger;
      await reg.showNotification(title, {
        body: 'Session ended.',
        icon: '/icon-192x192.png',
        silent: !st.enableAlarmSound,
        requireInteraction: true,
        tag: 'alarm-alert',
        showTrigger: new TriggerCtor(targetTime),
      } as NotificationOptions);
    } catch {}
  }
}

export function startTimerSession(
  seconds: number,
  options: { isTask?: boolean; closeMobileDrawer?: boolean; isTest?: boolean; caller?: string } = {},
): void {
  const st = useDashboardStore.getState();
  const endAt = Date.now() + seconds * 1000;
  console.log('[ALARM-TRACE]', '1_TIMER_START', {
    caller: options.caller ?? (options.isTest ? 'Test3sTimer' : options.isTask ? 'TaskTimer' : 'MainTimer'),
    seconds,
    timerEndAt: endAt,
    enableAlarmSound: st.enableAlarmSound,
    isAlarmPlaying: st.isAlarmPlaying,
    volume: st.alarmVolume ?? 1,
    selectedRingtone: st.alarmSound,
    isOverlayRoute: typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay'),
  });

  if (st.enableAlarmSound && typeof window !== 'undefined') {
    unlockAlarmAudio(st.alarmSound);
  }

  if (!options.isTask) {
    saveAndClearActiveTaskTimer();
  }

  const initialMins = options.isTest ? 0 : Math.round(seconds / 60);

  st.setTimerInitialMins(initialMins);
  st.setTimerPausedLeft(null);
  st.setTimerEndAt(endAt);
  st.setTimerLastSavedChunks(0);
  st.setTimerLastAlertedChunks(0);
  st.setTimerDeviceId(getDeviceId());
  st.setIsAlarmPlaying(false);
  st.setIsTimerIntervalRinging(false);
  st.setTimerDeadmanActive(false);

  stopAlarmPlayback('timer');
  stopIntervalChime('timer');

  if (typeof window !== 'undefined') {
    localStorage.setItem('timer_last_active', Date.now().toString());
    if (options.closeMobileDrawer && window.innerWidth < 768) {
      setTimeout(() => useDashboardStore.setState({ isTimerOpen: false }), 3000);
    }
    if (!options.isTest && 'Notification' in window && Notification.permission === 'granted') {
      void scheduleTimerNotification(endAt);
    }
  }

  forcePushTimerState();
}
