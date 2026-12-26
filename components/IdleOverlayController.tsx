'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  OVERLAY_BROADCAST_CHANNEL,
  isTauriDesktop,
  tauriInvoke,
  type OverlayCommand,
} from '@/lib/desktopOverlay';
import {
  clearQuotePrompt,
  enterIdleAlertState,
  markIdleActivity,
  readIdleState,
  squeezeIdleOverlay,
  syncNativeIdleOverlayWindow,
  useIdleState,
  useQuotePrompt,
  writeIdleConfigSnapshot,
  writeIdleState,
  type IdleConfigSnapshot,
} from '@/lib/idleState';
import { stopAlarmPlayback, stopIntervalChime } from '@/lib/alarmAudio';
import IdleOverlayModal from './IdleOverlayModal';

export default function IdleOverlayController() {
  const idleOverlayEnabled = useDashboardStore((s) => s.idleOverlayEnabled);
  const idleThresholdMins = useDashboardStore((s) => s.idleThresholdMins);
  const idleCooldownMins = useDashboardStore((s) => s.idleCooldownMins);
  const idleQuoteSource = useDashboardStore((s) => s.idleQuoteSource);
  const useDefaultQuotes = useDashboardStore((s) => s.useDefaultQuotes);
  const customQuotes = useDashboardStore((s) => s.customQuotes);
  const timerEndAt = useDashboardStore((s) => s.timerEndAt);
  const stopwatchStartTime = useDashboardStore((s) => s.stopwatchStartTime);
  const triggerTimer = useDashboardStore((s) => s.triggerTimer);

  const idleState = useIdleState();
  const quotePrompt = useQuotePrompt();
  const prevFocusActiveRef = useRef<boolean>(false);
  const prevEnabledRef = useRef<boolean | null>(null);

  const getConfig = (): IdleConfigSnapshot => {
    return {
      enabled: Boolean(idleOverlayEnabled),
      thresholdMins: Math.max(1, Math.min(180, Number(idleThresholdMins) || 15)),
      cooldownMins: Math.max(1, Math.min(120, Number(idleCooldownMins) || 5)),
      displayDurationSecs: 0,
      quoteSource: idleQuoteSource || 'both',
      useDefaultQuotes: useDefaultQuotes ?? true,
      customQuotes: customQuotes || [],
    };
  };

  // Persist current idle configuration so /overlay and /idle-overlay always read latest values
  useEffect(() => {
    const cfg = getConfig();
    writeIdleConfigSnapshot(cfg);

    if (prevEnabledRef.current === false && cfg.enabled) {
      markIdleActivity();
    } else if (!cfg.enabled) {
      const current = readIdleState();
      if (current.phase !== 'active') {
        markIdleActivity();
      } else {
        syncNativeIdleOverlayWindow(quotePrompt !== null);
      }
    }
    prevEnabledRef.current = cfg.enabled;
  }, [
    idleOverlayEnabled,
    idleThresholdMins,
    idleCooldownMins,
    idleQuoteSource,
    useDefaultQuotes,
    customQuotes,
    quotePrompt,
  ]);

  // Reset awayFromFocusStartedAt only when focus actively starts/runs or stops
  useEffect(() => {
    const focusRunning = Boolean(timerEndAt || stopwatchStartTime);
    if (focusRunning) {
      prevFocusActiveRef.current = true;
      markIdleActivity();
    } else if (prevFocusActiveRef.current) {
      prevFocusActiveRef.current = false;
      markIdleActivity();
    }
  }, [timerEndAt, stopwatchStartTime]);

  // Listen for actions triggered from /overlay or /idle-overlay standalone windows
  useEffect(() => {
    const ch =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (!ch) return;

    ch.onmessage = (ev) => {
      const msg = ev.data as OverlayCommand;
      if (!msg) return;
      if (msg.type === 'SQUEEZE_IDLE_OVERLAY') {
        const cfg = getConfig();
        squeezeIdleOverlay(msg.mins ?? cfg.cooldownMins);
      } else if (msg.type === 'IDLE_START_FOCUS') {
        markIdleActivity();
        triggerTimer(Math.max(1, msg.mins || 25));
      }
    };
    return () => ch.close();
  }, [idleCooldownMins, triggerTimer]);

  // Wall-clock 1-second state machine tick (single source of truth in primary window)
  useEffect(() => {
    const tick = () => {
      const cfg = getConfig();
      const st = useDashboardStore.getState();
      const focusRunning = Boolean(st.timerEndAt || st.stopwatchStartTime);

      if (!cfg.enabled) {
        if (readIdleState().phase !== 'active') {
          markIdleActivity();
        } else if (isTauriDesktop() && !useDashboardStore.getState().isAlarmPlaying && !quotePrompt) {
          syncNativeIdleOverlayWindow(false);
        }
        return;
      }

      if (focusRunning) {
        const current = readIdleState();
        if (current.phase !== 'active' || Date.now() - current.awayFromFocusStartedAt > 1500) {
          markIdleActivity();
        } else if (isTauriDesktop() && !quotePrompt) {
          syncNativeIdleOverlayWindow(false);
        }
        return;
      }

      const current = readIdleState();
      const now = Date.now();
      const thresholdMs = cfg.thresholdMins * 60 * 1000;
      const awayTs = current.awayFromFocusStartedAt || current.lastActiveAt || now;

      if (current.phase === 'active') {
        const triggerAt = current.nextIntervalAt ?? awayTs + thresholdMs;
        if (now >= triggerAt) {
          enterIdleAlertState(cfg);
        } else if (isTauriDesktop() && !quotePrompt) {
          syncNativeIdleOverlayWindow(false);
        }
      } else if (current.phase === 'snoozed_cooldown') {
        if (current.cooldownUntil && now >= current.cooldownUntil) {
          // Cooldown finished and still idle -> re-trigger with updated cumulative awayFromFocusStartedAt + new quote
          enterIdleAlertState(cfg);
        } else if (isTauriDesktop() && !quotePrompt) {
          syncNativeIdleOverlayWindow(false);
        }
      } else if (current.phase === 'idle_alert') {
        // Stays open and keeps counting until user squeezes/skips or starts focus
        if (!current.quote) {
          writeIdleState({ ...current, updatedAt: now }, { syncNative: true });
        }
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [
    idleOverlayEnabled,
    idleThresholdMins,
    idleCooldownMins,
    idleQuoteSource,
    useDefaultQuotes,
    customQuotes,
  ]);

  // Mirror quote pool (custom + source + useDefault) to native Tauri sleep screen config
  useEffect(() => {
    if (!isTauriDesktop()) return;
    try {
      const raw = localStorage.getItem('grindboard_startup_lock_prefs_v1');
      const parsed = raw ? (JSON.parse(raw) as { quotesEnabled?: boolean; quotePosition?: string }) : {};
      const cleaned = (customQuotes || [])
        .filter((q) => q && typeof q.text === 'string' && q.text.trim().length > 0)
        .slice(0, 200)
        .map((q) => ({ text: q.text.trim(), author: (q.author || 'Unknown').trim() }));
      void tauriInvoke('sync_lock_screen_prefs', {
        quotesEnabled: Boolean(parsed.quotesEnabled),
        quotePosition: parsed.quotePosition === 'top' || parsed.quotePosition === 'center' ? parsed.quotePosition : 'bottom',
        quoteSource: idleQuoteSource || 'both',
        useDefaultQuotes: useDefaultQuotes ?? true,
        customQuotes: cleaned,
      }).catch(() => {});
    } catch {}
  }, [idleQuoteSource, useDefaultQuotes, customQuotes]);

  const handleStopTimerAlarm = () => {
    clearQuotePrompt('timer_complete');
    const st = useDashboardStore.getState();
    st.setIsAlarmPlaying(false);
    stopAlarmPlayback('timer');
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.getNotifications({ tag: 'alarm-alert' } as NotificationOptions))
        .then((notifs) => notifs.forEach((n) => n.close()))
        .catch(() => {});
    }
  };

  const handleContinueInterval = () => {
    const ch = quotePrompt?.channel;
    clearQuotePrompt('interval');
    const st = useDashboardStore.getState();
    if (!ch || ch === 'timer') {
      st.setIsTimerIntervalRinging(false);
      stopIntervalChime('timer');
    }
    if (!ch || ch === 'stopwatch') {
      st.setIsStopwatchIntervalRinging(false);
      stopIntervalChime('stopwatch');
    }
  };

  const showIdleNow =
    Boolean(idleOverlayEnabled) &&
    !Boolean(timerEndAt || stopwatchStartTime) &&
    idleState.phase === 'idle_alert';

  // Web browser fallback portal when NOT running inside Tauri desktop shell
  if (typeof document === 'undefined' || isTauriDesktop()) {
    return null;
  }
  if (!quotePrompt && !showIdleNow) {
    return null;
  }

  return createPortal(
    <IdleOverlayModal
      idleState={idleState}
      quotePrompt={quotePrompt}
      cooldownMins={Math.max(1, Number(idleCooldownMins) || 5)}
      onSqueeze={(mins) => squeezeIdleOverlay(mins ?? idleCooldownMins)}
      onStartFocus={() => {
        markIdleActivity();
        triggerTimer(25);
      }}
      onStopTimerAlarm={handleStopTimerAlarm}
      onContinueInterval={handleContinueInterval}
    />,
    document.body,
  );
}
