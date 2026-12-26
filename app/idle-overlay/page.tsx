'use client';

import React, { useEffect, useState } from 'react';
import IdleOverlayModal from '@/components/IdleOverlayModal';
import { broadcastOverlayMessage, isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import {
  clearQuotePrompt,
  markIdleActivity,
  readIdleConfigSnapshot,
  shouldShowNativeIdleOrQuoteWindow,
  squeezeIdleOverlay,
  useIdleState,
  useQuotePrompt,
} from '@/lib/idleState';

export default function IdleOverlayRoutePage() {
  const [mounted, setMounted] = useState(false);
  const idleState = useIdleState();
  const quotePrompt = useQuotePrompt();
  const [cooldownMins, setCooldownMins] = useState<number>(5);

  useEffect(() => {
    setMounted(true);
    document.documentElement.classList.add('tauri-overlay-transparent');
    document.body.classList.add('tauri-overlay-transparent');
    setCooldownMins(readIdleConfigSnapshot().cooldownMins || 5);

    let raf = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (isTauriDesktop() && shouldShowNativeIdleOrQuoteWindow()) {
      raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          void tauriInvoke('reveal_idle_overlay').catch(() => {
            retryTimer = setTimeout(() => {
              void tauriInvoke('reveal_idle_overlay').catch(() => {});
            }, 250);
          });
        });
      });
    }

    const onStorage = () => {
      setCooldownMins(readIdleConfigSnapshot().cooldownMins || 5);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('storage', onStorage);
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  const hideNativeWithRetry = () => {
    if (!isTauriDesktop()) return;
    void tauriInvoke('hide_idle_overlay').catch(() => {});
    setTimeout(() => {
      if (!shouldShowNativeIdleOrQuoteWindow()) {
        void tauriInvoke('hide_idle_overlay').catch(() => {});
      }
    }, 150);
    setTimeout(() => {
      if (!shouldShowNativeIdleOrQuoteWindow()) {
        void tauriInvoke('hide_idle_overlay').catch(() => {});
      }
    }, 450);
  };

  // Self-heal: if neither an idle alert nor a quote prompt is active, never remain visible in Tauri.
  useEffect(() => {
    if (!mounted || !isTauriDesktop()) return;
    if (!shouldShowNativeIdleOrQuoteWindow()) {
      hideNativeWithRetry();
    }
  }, [mounted, idleState.phase, idleState.updatedAt, quotePrompt]);

  if (!mounted || (isTauriDesktop() && !shouldShowNativeIdleOrQuoteWindow())) {
    return <div className="w-screen h-screen bg-transparent" />;
  }

  const handleSqueeze = (customMins?: number) => {
    const cfg = readIdleConfigSnapshot();
    const mins = customMins ?? cfg.cooldownMins;
    squeezeIdleOverlay(mins);
    broadcastOverlayMessage({ type: 'SQUEEZE_IDLE_OVERLAY', mins, ts: Date.now() });
    hideNativeWithRetry();
  };

  const handleStartFocus = () => {
    markIdleActivity();
    broadcastOverlayMessage({ type: 'IDLE_START_FOCUS', mins: 25 });
    hideNativeWithRetry();
  };

  const handleStopTimerAlarm = () => {
    clearQuotePrompt('timer_complete');
    broadcastOverlayMessage({ type: 'STOP_ALARM' });
    hideNativeWithRetry();
  };

  const handleContinueInterval = () => {
    const ch = quotePrompt?.channel;
    clearQuotePrompt('interval');
    broadcastOverlayMessage({ type: 'CONTINUE_INTERVAL_QUOTE', channel: ch });
    hideNativeWithRetry();
  };

  return (
    <IdleOverlayModal
      idleState={idleState}
      quotePrompt={quotePrompt}
      cooldownMins={cooldownMins}
      isStandaloneWindow
      onSqueeze={handleSqueeze}
      onStartFocus={handleStartFocus}
      onStopTimerAlarm={handleStopTimerAlarm}
      onContinueInterval={handleContinueInterval}
    />
  );
}
