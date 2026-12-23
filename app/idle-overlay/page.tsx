'use client';

import React, { useEffect, useState } from 'react';
import IdleOverlayModal from '@/components/IdleOverlayModal';
import { broadcastOverlayMessage, isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import {
  clearQuotePrompt,
  markIdleActivity,
  readIdleConfigSnapshot,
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
    if (isTauriDesktop()) {
      raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          void tauriInvoke('reveal_idle_overlay');
        });
      });
    }

    const onStorage = () => {
      setCooldownMins(readIdleConfigSnapshot().cooldownMins || 5);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('storage', onStorage);
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  if (!mounted) {
    return <div className="w-screen h-screen bg-transparent" />;
  }

  const handleSqueeze = (customMins?: number) => {
    const cfg = readIdleConfigSnapshot();
    squeezeIdleOverlay(customMins ?? cfg.cooldownMins);
    broadcastOverlayMessage({ type: 'SQUEEZE_IDLE_OVERLAY', ts: Date.now() });
    if (isTauriDesktop()) {
      void tauriInvoke('hide_idle_overlay');
    }
  };

  const handleStartFocus = () => {
    markIdleActivity();
    broadcastOverlayMessage({ type: 'IDLE_START_FOCUS', mins: 25 });
    if (isTauriDesktop()) {
      void tauriInvoke('hide_idle_overlay');
    }
  };

  const handleStopTimerAlarm = () => {
    clearQuotePrompt('timer_complete');
    broadcastOverlayMessage({ type: 'STOP_ALARM' });
    if (isTauriDesktop()) {
      void tauriInvoke('hide_idle_overlay');
    }
  };

  const handleContinueInterval = () => {
    const ch = quotePrompt?.channel;
    clearQuotePrompt('interval');
    broadcastOverlayMessage({ type: 'CONTINUE_INTERVAL_QUOTE', channel: ch });
    if (isTauriDesktop()) {
      void tauriInvoke('hide_idle_overlay');
    }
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
