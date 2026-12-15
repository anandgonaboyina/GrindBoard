'use client';

import { useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { fetchQuote } from '@/utils/quoteEngine';
import { getDeviceId } from '@/utils/deviceId';
import { checkTimerStillActiveInDB, forcePushTimerState } from '@/store/dashboardStore/sync';
import {
  attachGlobalAudioUnlockListeners,
  playIntervalChime,
  startAlarmLoop,
  stopAlarmPlayback,
  stopIntervalChime,
  unlockAlarmAudio,
} from '@/lib/alarmAudio';
import {
  processStopwatchChunks,
  processTimerChunks,
  saveAndClearActiveTaskTimer,
  startTimerSession,
} from '@/lib/timerSession';

const DEADMAN_INTERVAL_SECS = 180 * 60; // 3 hours
const SLEEP_GAP_MS = 15 * 60 * 1000; // 15 mins without a tick = PC sleep/shutdown
const STOPWATCH_LAST_TICK_KEY = 'stopwatch_last_tick';

export default function PersistentTimerAudioManager() {
  const timerEndAt = useDashboardStore((s) => s.timerEndAt);
  const timerInitialMins = useDashboardStore((s) => s.timerInitialMins);
  const timerDeviceId = useDashboardStore((s) => s.timerDeviceId);
  const timerTrigger = useDashboardStore((s) => s.timerTrigger);
  const isAlarmPlaying = useDashboardStore((s) => s.isAlarmPlaying);
  const isTimerIntervalRinging = useDashboardStore((s) => s.isTimerIntervalRinging);
  const isStopwatchIntervalRinging = useDashboardStore((s) => s.isStopwatchIntervalRinging);
  const enableAlarmSound = useDashboardStore((s) => s.enableAlarmSound);
  const enableAlarmVibration = useDashboardStore((s) => s.enableAlarmVibration);
  const alarmSound = useDashboardStore((s) => s.alarmSound);
  const alarmVolume = useDashboardStore((s) => s.alarmVolume);
  const taskIntervalRingSecs = useDashboardStore((s) => s.taskIntervalRingSecs);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);

  const stopwatchStartTime = useDashboardStore((s) => s.stopwatchStartTime);
  const stopwatchDeviceId = useDashboardStore((s) => s.stopwatchDeviceId);
  const stopwatchAddToStats = useDashboardStore((s) => s.stopwatchAddToStats);
  const isStopwatchIntervalEnabled = useDashboardStore((s) => s.isStopwatchIntervalEnabled);
  const stopwatchIntervalMins = useDashboardStore((s) => s.stopwatchIntervalMins);
  const stopwatchDeadmanActive = useDashboardStore((s) => s.stopwatchDeadmanActive);

  // Timer refs
  const timerLastTickRef = useRef<number>(Date.now());
  const timerAlertedChunksRef = useRef<number>(0);
  const timerLastIntervalMinsRef = useRef<number>(0);
  const timerLastIntervalEnabledRef = useRef<boolean>(false);
  const timerDeadmanTriggeredAtRef = useRef<number | null>(null);
  const timerDeadmanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alarmTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerIntervalTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alarmTriggeredDirectlyRef = useRef<boolean>(false);
  const prevSettingsOpenRef = useRef<boolean>(isSettingsOpen);

  // Stopwatch refs
  const swLastTickRef = useRef<number>(Date.now());
  const swLastHeartbeatWriteRef = useRef<number>(0);
  const swAlertedChunksRef = useRef<number>(0);
  const swDeadmanCyclesRef = useRef<number>(0);
  const swDeadmanTriggeredAtRef = useRef<number | null>(null);
  const swDeadmanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swIntervalTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getAlarmTitle = () => {
    const st = useDashboardStore.getState();
    return st.enableAlarmSound && st.enableAlarmVibration
      ? 'PWA_ALARM_RING_VIBRATE'
      : st.enableAlarmSound
        ? 'PWA_ALARM_RING'
        : st.enableAlarmVibration
          ? 'PWA_ALARM_VIBRATE'
          : 'PWA_ALARM_TRIGGER';
  };

  const clearAlarmTimeout = () => {
    if (alarmTimeoutRef.current) {
      clearTimeout(alarmTimeoutRef.current);
      alarmTimeoutRef.current = null;
    }
  };

  const triggerTimerAlarmNow = () => {
    const st = useDashboardStore.getState();
    console.log('[ALARM-TRACE]', '3_ALARM_TRIGGER_ENTER', {
      caller: 'triggerTimerAlarmNow',
      enableAlarmSound: st.enableAlarmSound,
      isAlarmPlaying: st.isAlarmPlaying,
      isMuted: false,
      volume: st.alarmVolume ?? 1,
      selectedRingtone: st.alarmSound,
      isOverlayRoute: typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay'),
    });
    clearAlarmTimeout();
    alarmTriggeredDirectlyRef.current = true;
    st.setIsAlarmPlaying(true);

    if (st.enableAlarmSound) {
      void startAlarmLoop({
        soundUrl: st.alarmSound,
        volume: st.alarmVolume ?? 1,
        isOverlayWindow: false,
        source: 'timer',
      });
    }

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const opts = {
          body: 'Focus session ended.',
          icon: '/icon-192x192.png',
          vibrate: st.enableAlarmVibration ? [500, 500, 500, 500, 500] : undefined,
          silent: !st.enableAlarmSound,
          requireInteraction: true,
          tag: 'alarm-alert',
          renotify: true,
        } as NotificationOptions;
        if ('serviceWorker' in navigator) {
          void navigator.serviceWorker.ready.then((reg) => reg.showNotification(getAlarmTitle(), opts));
        } else {
          new Notification(getAlarmTitle(), opts);
        }
      } catch {}
    }

    alarmTimeoutRef.current = setTimeout(() => {
      alarmTimeoutRef.current = null;
      useDashboardStore.getState().setIsAlarmPlaying(false);
    }, (st.alarmDurationSecs || 60) * 1000);
  };

  const triggerTimerIntervalChimeNow = () => {
    const st = useDashboardStore.getState();
    console.log('[ALARM-TRACE]', '3_ALARM_TRIGGER_ENTER', {
      caller: 'triggerTimerIntervalChimeNow',
      enableAlarmSound: st.enableAlarmSound,
      isAlarmPlaying: st.isAlarmPlaying,
      isMuted: false,
      volume: st.alarmVolume ?? 1,
      selectedRingtone: st.alarmSound,
      isOverlayRoute: typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay'),
    });
    if (timerIntervalTimeoutRef.current) {
      clearTimeout(timerIntervalTimeoutRef.current);
      timerIntervalTimeoutRef.current = null;
    }
    st.setIsTimerIntervalRinging(true);
    if (st.enableAlarmSound) {
      void playIntervalChime({
        soundUrl: st.alarmSound,
        volume: st.alarmVolume ?? 1,
        durationMs: (st.taskIntervalRingSecs || 2) * 1000,
        isOverlayWindow: false,
        channel: 'timer',
      });
    }
    if (st.enableAlarmVibration && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate([300, 200, 300, 200, 300]);
      } catch {}
    }
    timerIntervalTimeoutRef.current = setTimeout(() => {
      timerIntervalTimeoutRef.current = null;
      useDashboardStore.getState().setIsTimerIntervalRinging(false);
      stopIntervalChime('timer');
    }, (st.taskIntervalRingSecs || 2) * 1000);
  };

  const triggerStopwatchIntervalChimeNow = () => {
    const st = useDashboardStore.getState();
    console.log('[ALARM-TRACE]', '3_ALARM_TRIGGER_ENTER', {
      caller: 'triggerStopwatchIntervalChimeNow',
      enableAlarmSound: st.enableAlarmSound,
      isAlarmPlaying: st.isAlarmPlaying,
      isMuted: false,
      volume: st.alarmVolume ?? 1,
      selectedRingtone: st.alarmSound,
      isOverlayRoute: typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay'),
    });
    if (swIntervalTimeoutRef.current) {
      clearTimeout(swIntervalTimeoutRef.current);
      swIntervalTimeoutRef.current = null;
    }
    st.setIsStopwatchIntervalRinging(true);
    if (st.enableAlarmSound) {
      void playIntervalChime({
        soundUrl: st.alarmSound,
        volume: st.alarmVolume ?? 1,
        durationMs: (st.taskIntervalRingSecs || 2) * 1000,
        isOverlayWindow: false,
        channel: 'stopwatch',
      });
    }
    if (st.enableAlarmVibration && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate([300, 200, 300, 200, 300]);
      } catch {}
    }
    swIntervalTimeoutRef.current = setTimeout(() => {
      swIntervalTimeoutRef.current = null;
      useDashboardStore.getState().setIsStopwatchIntervalRinging(false);
      stopIntervalChime('stopwatch');
    }, (st.taskIntervalRingSecs || 2) * 1000);
  };

  // Global audio unlock listeners & preloading selected sound once hydrated
  useEffect(() => {
    // Reset stale alarm/interval flags on mount so prior sessions never block future timers
    const bootSt = useDashboardStore.getState();
    if (bootSt.isAlarmPlaying) bootSt.setIsAlarmPlaying(false);
    if (bootSt.isTimerIntervalRinging) bootSt.setIsTimerIntervalRinging(false);
    if (bootSt.isStopwatchIntervalRinging) bootSt.setIsStopwatchIntervalRinging(false);

    attachGlobalAudioUnlockListeners();
    if (typeof window !== 'undefined') {
      (window as unknown as { skipTime?: (minsToSkip?: number) => void }).skipTime = (
        minsToSkip = 1,
      ) => {
        const st = useDashboardStore.getState();
        if (st.timerEndAt) {
          st.setTimerEndAt(st.timerEndAt - minsToSkip * 60 * 1000);
        }
      };
    }

    const onDeadmanAck = (ev: Event) => {
      const kind = (ev as CustomEvent<'timer' | 'stopwatch'>).detail;
      if (kind === 'timer') {
        if (timerDeadmanTimeoutRef.current) {
          clearTimeout(timerDeadmanTimeoutRef.current);
          timerDeadmanTimeoutRef.current = null;
        }
        timerDeadmanTriggeredAtRef.current = -1;
        const st = useDashboardStore.getState();
        st.setTimerDeadmanActive(false);
        st.setIsAlarmPlaying(false);
        stopAlarmPlayback('timer');
      } else if (kind === 'stopwatch') {
        if (swDeadmanTimeoutRef.current) {
          clearTimeout(swDeadmanTimeoutRef.current);
          swDeadmanTimeoutRef.current = null;
        }
        swDeadmanTriggeredAtRef.current = null;
        swDeadmanCyclesRef.current += 1;
        const st = useDashboardStore.getState();
        st.setStopwatchDeadmanActive(false);
        st.setIsStopwatchIntervalRinging(false);
        stopIntervalChime('stopwatch');
      }
    };

    const onTimerReset = () => {
      timerDeadmanTriggeredAtRef.current = null;
      if (timerDeadmanTimeoutRef.current) {
        clearTimeout(timerDeadmanTimeoutRef.current);
        timerDeadmanTimeoutRef.current = null;
      }
      timerAlertedChunksRef.current = 0;
      timerLastIntervalMinsRef.current = 0;
      timerLastIntervalEnabledRef.current = false;
      clearAlarmTimeout();
      if (timerIntervalTimeoutRef.current) {
        clearTimeout(timerIntervalTimeoutRef.current);
        timerIntervalTimeoutRef.current = null;
      }
    };

    const onStopwatchReset = () => {
      swDeadmanTriggeredAtRef.current = null;
      swDeadmanCyclesRef.current = 0;
      swAlertedChunksRef.current = 0;
      if (swDeadmanTimeoutRef.current) {
        clearTimeout(swDeadmanTimeoutRef.current);
        swDeadmanTimeoutRef.current = null;
      }
      if (swIntervalTimeoutRef.current) {
        clearTimeout(swIntervalTimeoutRef.current);
        swIntervalTimeoutRef.current = null;
      }
    };

    window.addEventListener('grindboard-deadman-ack', onDeadmanAck);
    window.addEventListener('grindboard-timer-reset', onTimerReset);
    window.addEventListener('grindboard-stopwatch-reset', onStopwatchReset);

    return () => {
      window.removeEventListener('grindboard-deadman-ack', onDeadmanAck);
      window.removeEventListener('grindboard-timer-reset', onTimerReset);
      window.removeEventListener('grindboard-stopwatch-reset', onStopwatchReset);
      clearAlarmTimeout();
      if (timerIntervalTimeoutRef.current) clearTimeout(timerIntervalTimeoutRef.current);
      if (timerDeadmanTimeoutRef.current) clearTimeout(timerDeadmanTimeoutRef.current);
      if (swIntervalTimeoutRef.current) clearTimeout(swIntervalTimeoutRef.current);
      if (swDeadmanTimeoutRef.current) clearTimeout(swDeadmanTimeoutRef.current);
    };
  }, []);

  // Preload selected alarm sound whenever user changes ringtone while idle
  useEffect(() => {
    if (enableAlarmSound) {
      unlockAlarmAudio(alarmSound);
    }
  }, [alarmSound, enableAlarmSound]);

  // Handle unhandled audio NotSupportedError rejections silently
  useEffect(() => {
    const handler = (e: PromiseRejectionEvent) => {
      const err = String(e.reason?.name || e.reason?.message || e.reason);
      if (err.includes('NotSupportedError') || err.includes('no supported sources')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('unhandledrejection', handler, { capture: true });
    return () => window.removeEventListener('unhandledrejection', handler, { capture: true });
  }, []);

  // Silence existing alarm only when Settings transitions from closed -> open
  useEffect(() => {
    const wasOpen = prevSettingsOpenRef.current;
    prevSettingsOpenRef.current = isSettingsOpen;
    if (!wasOpen && isSettingsOpen) {
      const st = useDashboardStore.getState();
      if (st.isAlarmPlaying) st.setIsAlarmPlaying(false);
      if (st.isTimerIntervalRinging) st.setIsTimerIntervalRinging(false);
      if (st.isStopwatchIntervalRinging) st.setIsStopwatchIntervalRinging(false);
      clearAlarmTimeout();
      stopAlarmPlayback('timer');
      stopIntervalChime();
    }
  }, [isSettingsOpen]);

  // Sleep/wake stale alarm cleanup
  useEffect(() => {
    const handleSleepWakeCleanup = () => {
      const st = useDashboardStore.getState();
      if (st.isAlarmPlaying && st.timerEndAt && Date.now() - st.timerEndAt > 15000) {
        st.setIsAlarmPlaying(false);
        clearAlarmTimeout();
        stopAlarmPlayback('timer');
        st.setIsTimerIntervalRinging(false);
        stopIntervalChime('timer');
      }
    };
    window.addEventListener('focus', handleSleepWakeCleanup);
    document.addEventListener('visibilitychange', handleSleepWakeCleanup);
    return () => {
      window.removeEventListener('focus', handleSleepWakeCleanup);
      document.removeEventListener('visibilitychange', handleSleepWakeCleanup);
    };
  }, []);

  // Reactive sync for external alarm/interval stops or live settings changes
  useEffect(() => {
    if (isAlarmPlaying && enableAlarmSound) {
      if (alarmTriggeredDirectlyRef.current) {
        alarmTriggeredDirectlyRef.current = false;
        return;
      }
      void startAlarmLoop({
        soundUrl: alarmSound,
        volume: alarmVolume ?? 1,
        isOverlayWindow: false,
        source: 'timer',
      });
    } else {
      alarmTriggeredDirectlyRef.current = false;
      clearAlarmTimeout();
      stopAlarmPlayback('timer');
      if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker.ready
          .then((reg) => reg.getNotifications({ tag: 'alarm-alert' } as NotificationOptions))
          .then((notifs) => notifs.forEach((n) => n.close()))
          .catch(() => {});
      }
    }
  }, [isAlarmPlaying, enableAlarmSound, alarmSound, alarmVolume]);

  useEffect(() => {
    if (!isTimerIntervalRinging) {
      if (timerIntervalTimeoutRef.current) {
        clearTimeout(timerIntervalTimeoutRef.current);
        timerIntervalTimeoutRef.current = null;
      }
      stopIntervalChime('timer');
    }
  }, [isTimerIntervalRinging]);

  useEffect(() => {
    if (!isStopwatchIntervalRinging && !stopwatchDeadmanActive) {
      if (swIntervalTimeoutRef.current) {
        clearTimeout(swIntervalTimeoutRef.current);
        swIntervalTimeoutRef.current = null;
      }
      stopIntervalChime('stopwatch');
    }
  }, [isStopwatchIntervalRinging, stopwatchDeadmanActive]);

  // Vibration loop while alarm is playing
  useEffect(() => {
    let vibe: ReturnType<typeof setInterval> | undefined;
    if (isAlarmPlaying && enableAlarmVibration && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate([500, 500, 500, 500, 500]);
        vibe = setInterval(() => {
          try {
            navigator.vibrate([500, 500, 500, 500, 500]);
          } catch {}
        }, 2500);
      } catch {}
    } else if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(0);
      } catch {}
    }
    return () => {
      if (vibe) clearInterval(vibe);
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(0);
        } catch {}
      }
    };
  }, [isAlarmPlaying, enableAlarmVibration]);

  // Handle store.timerTrigger (from TaskManager, GrindBot, OverlaySyncBridge, or Test 3s Timer)
  useEffect(() => {
    if (!timerTrigger) return;
    const st = useDashboardStore.getState();

    if (timerTrigger.seconds && timerTrigger.seconds > 0 && !timerTrigger.taskId) {
      timerAlertedChunksRef.current = 0;
      timerLastIntervalMinsRef.current = 0;
      timerLastIntervalEnabledRef.current = false;
      timerDeadmanTriggeredAtRef.current = null;
      timerLastTickRef.current = Date.now();
      startTimerSession(timerTrigger.seconds, { isTest: true });
    } else if (
      timerTrigger.taskId &&
      timerTrigger.taskId === st.activeTaskId &&
      st.timerPausedLeft !== null
    ) {
      if (st.enableAlarmSound) unlockAlarmAudio(st.alarmSound);
      st.setTimerEndAt(Date.now() + st.timerPausedLeft * 1000);
      st.setTimerPausedLeft(null);
      timerLastTickRef.current = Date.now();
      forcePushTimerState();
    } else {
      saveAndClearActiveTaskTimer();
      if (timerTrigger.taskId) {
        st.setActiveTask(timerTrigger.taskId, timerTrigger.taskTitle || null);
      }
      timerAlertedChunksRef.current = 0;
      timerLastIntervalMinsRef.current = 0;
      timerLastIntervalEnabledRef.current = false;
      timerDeadmanTriggeredAtRef.current = null;
      timerLastTickRef.current = Date.now();
      startTimerSession(timerTrigger.mins * 60, {
        isTask: !!timerTrigger.taskId,
        closeMobileDrawer: true,
      });
    }

    useDashboardStore.setState({ timerTrigger: null });
  }, [timerTrigger]);

  // Persistent Timer Tick (never unmounts when Top Pill / Timer UI closes or switches)
  useEffect(() => {
    if (!timerEndAt) return;
    if (!timerLastTickRef.current || Math.abs(Date.now() - timerLastTickRef.current) > 60000) {
      timerLastTickRef.current = Date.now();
    }
    timerAlertedChunksRef.current = useDashboardStore.getState().timerLastAlertedChunks || 0;

    const interval = setInterval(() => {
      const now = Date.now();
      const wasSleeping = now - (timerLastTickRef.current || now) > 60000;
      timerLastTickRef.current = now;

      const st = useDashboardStore.getState();
      if (!st.timerEndAt) {
        clearInterval(interval);
        return;
      }

      const remaining = Math.floor((st.timerEndAt - now) / 1000);
      const isOwner = st.timerDeviceId === getDeviceId();

      if (wasSleeping) {
        const actvMins = st.activeTaskId ? st.taskIntervalAlertMins : st.timerIntervalMins;
        if (actvMins > 0 && st.timerInitialMins) {
          timerAlertedChunksRef.current = Math.floor(
            Math.max(0, st.timerInitialMins * 60 - remaining) / (actvMins * 60),
          );
        }
      }

      // 3-Hour Deadman Switch
      if (st.timerInitialMins && isOwner && !timerDeadmanTriggeredAtRef.current) {
        const elapsedSecs = st.timerInitialMins * 60 - remaining;
        if (elapsedSecs >= DEADMAN_INTERVAL_SECS && remaining > 0) {
          timerDeadmanTriggeredAtRef.current = now;
          st.setTimerDeadmanActive(true);
          triggerTimerAlarmNow();

          timerDeadmanTimeoutRef.current = setTimeout(() => {
            const currentSt = useDashboardStore.getState();
            if (currentSt.timerInitialMins) {
              const maxRemaining = currentSt.timerInitialMins * 60 - DEADMAN_INTERVAL_SECS;
              processTimerChunks(maxRemaining, true);
            }
            currentSt.setTimerEndAt(null);
            currentSt.setTimerPausedLeft(null);
            currentSt.setTimerDeadmanActive(false);
            currentSt.setIsAlarmPlaying(false);
            timerDeadmanTriggeredAtRef.current = null;
            stopAlarmPlayback('timer');
          }, 5 * 60 * 1000);
          return;
        }
      }

      if (timerDeadmanTriggeredAtRef.current && timerDeadmanTriggeredAtRef.current !== -1) {
        return;
      }

      // 5-Minute Chunk Saving & Interval Alerts
      if (st.timerInitialMins) {
        if (isOwner && remaining >= 0) {
          processTimerChunks(remaining, false);
        }

        const elapsedSecs = st.timerInitialMins * 60 - remaining;
        if (remaining > 5 && !wasSleeping && elapsedSecs >= 0) {
          const isIntvActive = st.activeTaskId
            ? st.isTaskIntervalAlertEnabled && st.taskIntervalAlertMins > 0
            : st.isTimerIntervalEnabled && st.timerIntervalMins > 0;
          const intvMins = st.activeTaskId ? st.taskIntervalAlertMins : st.timerIntervalMins;

          if (isIntvActive) {
            const curChunk = Math.floor(elapsedSecs / (intvMins * 60));
            if (
              timerLastIntervalMinsRef.current !== intvMins ||
              timerLastIntervalEnabledRef.current !== isIntvActive
            ) {
              timerLastIntervalMinsRef.current = intvMins;
              timerLastIntervalEnabledRef.current = isIntvActive;
              timerAlertedChunksRef.current = curChunk;
            } else if (curChunk > timerAlertedChunksRef.current && curChunk > 0) {
              timerAlertedChunksRef.current = curChunk;
              console.log('[ALARM-TRACE]', '2_TICK_ZERO', {
                file: 'PersistentTimerAudioManager.tsx',
                kind: 'timer-interval',
                curChunk,
                remaining,
                isOwner,
                timerDeviceId: st.timerDeviceId,
                localDeviceId: getDeviceId(),
              });
              if (isOwner || !st.timerDeviceId) {
                st.setTimerLastAlertedChunks(curChunk);
                if (st.enableAlarmSound || st.enableAlarmVibration) {
                  triggerTimerIntervalChimeNow();
                }
              }
            }
          }
        }
      }

      // Timer Ends
      if (remaining <= 0) {
        clearInterval(interval);
        const currentSt = useDashboardStore.getState();
        const shouldRing = isOwner || !currentSt.timerDeviceId || currentSt.timerInitialMins === 0;
        console.log('[ALARM-TRACE]', '2_TICK_ZERO', {
          file: 'PersistentTimerAudioManager.tsx',
          kind: 'timer-finish',
          remaining,
          wasSleeping,
          endedRecently: currentSt.timerEndAt ? now - currentSt.timerEndAt < 120000 : false,
          isOwner,
          shouldRing,
          timerDeviceId: currentSt.timerDeviceId,
          localDeviceId: getDeviceId(),
          timerInitialMins: currentSt.timerInitialMins,
        });

        if (currentSt.timerInitialMins && currentSt.timerInitialMins > 0 && isOwner) {
          processTimerChunks(0, true);
          void fetchQuote().then((q) => currentSt.showQuotePopup(q));
        }

        const endedRecently = currentSt.timerEndAt ? now - currentSt.timerEndAt < 120000 : false;
        currentSt.setTimerEndAt(null);
        currentSt.setTimerPausedLeft(null);
        currentSt.setIsTimerIntervalRinging(false);
        if (timerIntervalTimeoutRef.current) {
          clearTimeout(timerIntervalTimeoutRef.current);
          timerIntervalTimeoutRef.current = null;
        }
        stopIntervalChime('timer');

        if (shouldRing && (!wasSleeping || endedRecently)) {
          triggerTimerAlarmNow();
        }
      }

      localStorage.setItem('timer_last_active', now.toString());
    }, 250);

    return () => clearInterval(interval);
  }, [timerEndAt, timerInitialMins, timerDeviceId]);

  // Cross-device timer sync (main dashboard only)
  useEffect(() => {
    if (!timerEndAt || !timerInitialMins) return;
    const isOwner = timerDeviceId === getDeviceId();

    const timerStartedAt = timerEndAt - timerInitialMins * 60 * 1000;
    const elapsedMs = Date.now() - timerStartedAt;
    const FIVE_MINS_MS = 5 * 60 * 1000;
    const initialDelay = Math.max(0, FIVE_MINS_MS - elapsedMs);

    let pollInterval: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      pollInterval = setInterval(async () => {
        const st = useDashboardStore.getState();
        if (!st.timerEndAt && st.timerPausedLeft === null) {
          if (pollInterval) clearInterval(pollInterval);
          return;
        }

        const status = await checkTimerStillActiveInDB('timer');
        if (status === 'stopped') {
          if (isOwner && st.timerEndAt && st.timerEndAt > Date.now()) {
            forcePushTimerState();
            return;
          }

          if (pollInterval) clearInterval(pollInterval);
          const currentSt = useDashboardStore.getState();
          if (currentSt.timerEndAt) {
            const remaining = Math.max(0, Math.floor((currentSt.timerEndAt - Date.now()) / 1000));
            processTimerChunks(remaining, true);
          }

          currentSt.setTimerEndAt(null);
          currentSt.setTimerPausedLeft(null);
          currentSt.clearTimerState();
          window.dispatchEvent(new CustomEvent('grindboard-timer-stopped-remotely'));
        }
      }, 60 * 1000);
    };

    const delayTimeout = setTimeout(startPolling, initialDelay);
    return () => {
      clearTimeout(delayTimeout);
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [timerEndAt, timerDeviceId, timerInitialMins]);

  // Stopwatch startup sleep-gap guard & tick
  useEffect(() => {
    if (!stopwatchStartTime) return;

    const nowInit = Date.now();
    const isOwnerInit = stopwatchDeviceId === getDeviceId();
    const elapsedInit = Math.max(0, Math.floor((nowInit - stopwatchStartTime) / 1000));

    const pauseStopwatchAtElapsed = (pauseElapsedSecs: number) => {
      const safeElapsed = Math.max(0, pauseElapsedSecs);
      const currentSt = useDashboardStore.getState();
      if (currentSt.stopwatchAddToStats && currentSt.stopwatchDeviceId === getDeviceId()) {
        processStopwatchChunks(safeElapsed, false);
      }
      swDeadmanCyclesRef.current = Math.floor(safeElapsed / DEADMAN_INTERVAL_SECS);
      currentSt.setStopwatchStartTime(null);
      if (safeElapsed > 0) {
        localStorage.setItem('stopwatch_paused_secs', safeElapsed.toString());
      } else {
        localStorage.removeItem('stopwatch_paused_secs');
      }
      localStorage.removeItem(STOPWATCH_LAST_TICK_KEY);
      forcePushTimerState();
    };

    if (isOwnerInit) {
      const rawLastTick =
        localStorage.getItem(STOPWATCH_LAST_TICK_KEY) ||
        localStorage.getItem('stopwatch_last_active');
      const lastTick = rawLastTick ? parseInt(rawLastTick, 10) : NaN;

      if (!isNaN(lastTick) && nowInit - lastTick > SLEEP_GAP_MS) {
        const realElapsed = Math.max(0, Math.floor((lastTick - stopwatchStartTime) / 1000));
        pauseStopwatchAtElapsed(realElapsed);
        return;
      }

      if (isNaN(lastTick) && elapsedInit > DEADMAN_INTERVAL_SECS) {
        const alreadySavedSecs = (useDashboardStore.getState().stopwatchLastSavedChunks || 0) * 5 * 60;
        pauseStopwatchAtElapsed(alreadySavedSecs);
        return;
      }

      localStorage.setItem(STOPWATCH_LAST_TICK_KEY, nowInit.toString());
    }

    swDeadmanCyclesRef.current = Math.floor(elapsedInit / DEADMAN_INTERVAL_SECS);
    if (isStopwatchIntervalEnabled && stopwatchIntervalMins > 0) {
      swAlertedChunksRef.current = Math.floor(elapsedInit / (stopwatchIntervalMins * 60));
    }
    swLastTickRef.current = nowInit;

    const recordHeartbeat = () => {
      if (useDashboardStore.getState().stopwatchDeviceId === getDeviceId()) {
        localStorage.setItem(STOPWATCH_LAST_TICK_KEY, Date.now().toString());
      }
    };
    window.addEventListener('beforeunload', recordHeartbeat);
    window.addEventListener('pagehide', recordHeartbeat);
    document.addEventListener('visibilitychange', recordHeartbeat);

    const interval = setInterval(() => {
      const now = Date.now();
      const prevTickTime = swLastTickRef.current || now;
      const tickGapMs = now - prevTickTime;
      const systemJustWoke = tickGapMs > 90000;
      swLastTickRef.current = now;

      const st = useDashboardStore.getState();
      if (!st.stopwatchStartTime) {
        clearInterval(interval);
        return;
      }

      const currentElapsed = Math.max(0, Math.floor((now - st.stopwatchStartTime) / 1000));
      const isOwner = st.stopwatchDeviceId === getDeviceId();

      if (isOwner && tickGapMs > SLEEP_GAP_MS) {
        const preSleepElapsed = Math.max(0, Math.floor((prevTickTime - st.stopwatchStartTime) / 1000));
        pauseStopwatchAtElapsed(preSleepElapsed);
        return;
      }

      if (isOwner && now - swLastHeartbeatWriteRef.current >= 10000) {
        swLastHeartbeatWriteRef.current = now;
        localStorage.setItem(STOPWATCH_LAST_TICK_KEY, now.toString());
      }

      if (systemJustWoke && st.isStopwatchIntervalEnabled && st.stopwatchIntervalMins > 0) {
        swAlertedChunksRef.current = Math.floor(currentElapsed / (st.stopwatchIntervalMins * 60));
      }

      const nextDeadmanSecs = (swDeadmanCyclesRef.current + 1) * DEADMAN_INTERVAL_SECS;

      if (st.stopwatchAddToStats && isOwner && currentElapsed >= nextDeadmanSecs) {
        if (currentElapsed > nextDeadmanSecs + 5 * 60) {
          processStopwatchChunks(nextDeadmanSecs, true);
          st.setStopwatchStartTime(null);
          st.setStopwatchDeviceId(null);
          st.setStopwatchDeadmanActive(false);
          st.setIsStopwatchIntervalRinging(false);
          swDeadmanTriggeredAtRef.current = null;
          localStorage.removeItem(STOPWATCH_LAST_TICK_KEY);
          stopIntervalChime('stopwatch');
          forcePushTimerState();
          return;
        }

        if (!swDeadmanTriggeredAtRef.current) {
          swDeadmanTriggeredAtRef.current = now;
          st.setStopwatchDeadmanActive(true);
          if (st.enableAlarmSound) {
            void playIntervalChime({
              soundUrl: st.alarmSound,
              volume: st.alarmVolume ?? 1,
              durationMs: (st.taskIntervalRingSecs || 2) * 1000,
              isOverlayWindow: false,
              channel: 'stopwatch',
            });
          }

          swDeadmanTimeoutRef.current = setTimeout(() => {
            const latest = useDashboardStore.getState();
            processStopwatchChunks(nextDeadmanSecs, true);
            latest.setStopwatchStartTime(null);
            latest.setStopwatchDeviceId(null);
            latest.setStopwatchDeadmanActive(false);
            latest.setIsStopwatchIntervalRinging(false);
            swDeadmanTriggeredAtRef.current = null;
            localStorage.removeItem(STOPWATCH_LAST_TICK_KEY);
            stopIntervalChime('stopwatch');
            forcePushTimerState();
          }, 5 * 60 * 1000);
        }
        return;
      }

      if (swDeadmanTriggeredAtRef.current) return;

      if (st.stopwatchAddToStats && isOwner) {
        processStopwatchChunks(currentElapsed, false);
      }

      if (
        st.isStopwatchIntervalEnabled &&
        st.stopwatchIntervalMins > 0 &&
        currentElapsed > 0 &&
        !systemJustWoke
      ) {
        const chunks = Math.floor(currentElapsed / (st.stopwatchIntervalMins * 60));
        if (chunks > swAlertedChunksRef.current) {
          swAlertedChunksRef.current = chunks;
          console.log('[ALARM-TRACE]', '2_TICK_ZERO', {
            file: 'PersistentTimerAudioManager.tsx',
            kind: 'stopwatch-interval',
            chunks,
            currentElapsed,
            isOwner,
            stopwatchDeviceId: st.stopwatchDeviceId,
            localDeviceId: getDeviceId(),
          });
          if ((isOwner || !st.stopwatchDeviceId) && (st.enableAlarmSound || st.enableAlarmVibration)) {
            triggerStopwatchIntervalChimeNow();
          }
        }
      }
    }, 250);

    return () => {
      clearInterval(interval);
      if (isOwnerInit && useDashboardStore.getState().stopwatchStartTime) {
        localStorage.setItem(STOPWATCH_LAST_TICK_KEY, Date.now().toString());
      }
      window.removeEventListener('beforeunload', recordHeartbeat);
      window.removeEventListener('pagehide', recordHeartbeat);
      document.removeEventListener('visibilitychange', recordHeartbeat);
    };
  }, [
    stopwatchStartTime,
    stopwatchDeviceId,
    stopwatchAddToStats,
    isStopwatchIntervalEnabled,
    stopwatchIntervalMins,
    taskIntervalRingSecs,
  ]);

  return null;
}
