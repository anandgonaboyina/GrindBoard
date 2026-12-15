'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  OVERLAY_BROADCAST_CHANNEL,
  isTauriDesktop,
  type OverlayCommand,
} from '@/lib/desktopOverlay';
import {
  enterIdleAlertState,
  markIdleActivity,
  readIdleState,
  squeezeIdleOverlay,
  syncNativeIdleOverlayWindow,
  useIdleState,
  writeIdleConfigSnapshot,
  writeIdleState,
  type IdleConfigSnapshot,
} from '@/lib/idleState';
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
  const prevFocusActiveRef = useRef<boolean>(false);
  const prevEnabledRef = useRef<boolean | null>(null);

  const getConfig = (): IdleConfigSnapshot => ({
    enabled: Boolean(idleOverlayEnabled),
    thresholdMins: Math.max(1, Math.min(180, Number(idleThresholdMins) || 15)),
    cooldownMins: Math.max(1, Math.min(120, Number(idleCooldownMins) || 5)),
    quoteSource: idleQuoteSource || 'both',
    useDefaultQuotes: useDefaultQuotes ?? true,
    customQuotes: customQuotes || [],
  });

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
        syncNativeIdleOverlayWindow(false);
      }
    }
    prevEnabledRef.current = cfg.enabled;
  }, [idleOverlayEnabled, idleThresholdMins, idleCooldownMins, idleQuoteSource, useDefaultQuotes, customQuotes]);

  // Reset idle state whenever focus timer or stopwatch runs or stops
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
        squeezeIdleOverlay(cfg.cooldownMins);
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
        }
        return;
      }

      if (focusRunning) {
        const current = readIdleState();
        if (current.phase !== 'active' || Date.now() - current.lastActiveAt > 1500) {
          markIdleActivity();
        }
        return;
      }

      const current = readIdleState();
      const now = Date.now();
      const thresholdMs = cfg.thresholdMins * 60 * 1000;

      if (current.phase === 'active') {
        if (now - current.lastActiveAt >= thresholdMs) {
          enterIdleAlertState(cfg);
        }
      } else if (current.phase === 'snoozed_cooldown') {
        if (current.cooldownUntil && now >= current.cooldownUntil) {
          // Cooldown finished and still idle -> re-trigger idle_alert with new quote & total idle duration
          enterIdleAlertState(cfg);
        }
      } else if (current.phase === 'idle_alert') {
        if (!current.quote) {
          writeIdleState({ ...current, updatedAt: now }, { syncNative: true });
        }
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [idleOverlayEnabled, idleThresholdMins, idleCooldownMins, idleQuoteSource, useDefaultQuotes, customQuotes]);

  // Web browser fallback portal when NOT running inside Tauri desktop shell
  if (typeof document === 'undefined' || isTauriDesktop()) {
    return null;
  }
  if (!idleOverlayEnabled || Boolean(timerEndAt || stopwatchStartTime) || idleState.phase !== 'idle_alert') {
    return null;
  }

  return createPortal(
    <IdleOverlayModal
      idleState={idleState}
      cooldownMins={Math.max(1, Number(idleCooldownMins) || 5)}
      onSqueeze={() => squeezeIdleOverlay(idleCooldownMins)}
      onStartFocus={() => {
        markIdleActivity();
        triggerTimer(25);
      }}
    />,
    document.body,
  );
}
