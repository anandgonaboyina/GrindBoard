'use client';

import { useEffect, useState } from 'react';
import {
  OVERLAY_BROADCAST_CHANNEL,
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
  type OverlayCommand,
} from '@/lib/desktopOverlay';
import { pickIdleOverlayQuote, type IdleQuoteSource, type Quote } from '@/utils/quoteEngine';

export type IdlePhase = 'active' | 'idle_alert' | 'snoozed_cooldown';

export interface IdleStateSnapshot {
  phase: IdlePhase;
  lastActiveAt: number;
  alertStartedAt: number | null;
  cooldownUntil: number | null;
  quote: Quote | null;
  updatedAt: number;
}

export interface IdleConfigSnapshot {
  enabled: boolean;
  thresholdMins: number;
  cooldownMins: number;
  quoteSource: IdleQuoteSource;
  useDefaultQuotes: boolean;
  customQuotes: Quote[];
}

export const IDLE_STATE_STORAGE_KEY = 'grindboard_idle_state_v1';
export const IDLE_CONFIG_STORAGE_KEY = 'grindboard_idle_config_v1';
export const IDLE_SQUEEZE_EVENT_KEY = 'grindboard_idle_squeeze_v1';
export const IDLE_LAST_FOCUS_AT_KEY = 'grindboard_last_focus_active_at';

function getDefaultIdleState(): IdleStateSnapshot {
  const now = Date.now();
  return {
    phase: 'active',
    lastActiveAt: now,
    alertStartedAt: null,
    cooldownUntil: null,
    quote: null,
    updatedAt: now,
  };
}

export function readIdleConfigSnapshot(): IdleConfigSnapshot {
  if (typeof window === 'undefined') {
    return {
      enabled: false,
      thresholdMins: 15,
      cooldownMins: 5,
      quoteSource: 'both',
      useDefaultQuotes: true,
      customQuotes: [],
    };
  }
  try {
    const raw = localStorage.getItem(IDLE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<IdleConfigSnapshot>;
      return {
        enabled: Boolean(parsed.enabled),
        thresholdMins: Math.max(1, Math.min(180, Number(parsed.thresholdMins) || 15)),
        cooldownMins: Math.max(1, Math.min(120, Number(parsed.cooldownMins) || 5)),
        quoteSource:
          parsed.quoteSource === 'custom' || parsed.quoteSource === 'default' || parsed.quoteSource === 'both'
            ? parsed.quoteSource
            : 'both',
        useDefaultQuotes: parsed.useDefaultQuotes ?? true,
        customQuotes: Array.isArray(parsed.customQuotes) ? parsed.customQuotes : [],
      };
    }
  } catch {}
  return {
    enabled: false,
    thresholdMins: 15,
    cooldownMins: 5,
    quoteSource: 'both',
    useDefaultQuotes: true,
    customQuotes: [],
  };
}

export function writeIdleConfigSnapshot(cfg: IdleConfigSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(IDLE_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {}
}

export function readIdleState(): IdleStateSnapshot {
  if (typeof window === 'undefined') return getDefaultIdleState();
  try {
    const raw = localStorage.getItem(IDLE_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<IdleStateSnapshot>;
      const phase: IdlePhase =
        parsed.phase === 'idle_alert' || parsed.phase === 'snoozed_cooldown'
          ? parsed.phase
          : 'active';
      const now = Date.now();
      return {
        phase,
        lastActiveAt:
          typeof parsed.lastActiveAt === 'number' && Number.isFinite(parsed.lastActiveAt) && parsed.lastActiveAt > 0
            ? parsed.lastActiveAt
            : now,
        alertStartedAt: typeof parsed.alertStartedAt === 'number' ? parsed.alertStartedAt : null,
        cooldownUntil: typeof parsed.cooldownUntil === 'number' ? parsed.cooldownUntil : null,
        quote:
          parsed.quote && typeof parsed.quote.text === 'string'
            ? { text: parsed.quote.text, author: parsed.quote.author || 'Unknown' }
            : null,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : now,
      };
    }
    const legacyLastFocus = Number(localStorage.getItem(IDLE_LAST_FOCUS_AT_KEY) || '0');
    const now = Date.now();
    const initial: IdleStateSnapshot = {
      phase: 'active',
      lastActiveAt: Number.isFinite(legacyLastFocus) && legacyLastFocus > 0 ? legacyLastFocus : now,
      alertStartedAt: null,
      cooldownUntil: null,
      quote: null,
      updatedAt: now,
    };
    localStorage.setItem(IDLE_STATE_STORAGE_KEY, JSON.stringify(initial));
    return initial;
  } catch {
    return getDefaultIdleState();
  }
}

function isPrimaryDashboardWindow(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname;
  return !p.startsWith('/overlay') && !p.startsWith('/idle-overlay');
}

export function syncNativeIdleOverlayWindow(shouldShow: boolean): void {
  if (typeof window === 'undefined' || !isTauriDesktop()) return;
  if (shouldShow) {
    void tauriInvoke('show_idle_overlay');
  } else {
    void tauriInvoke('hide_idle_overlay');
  }
}

export function writeIdleState(
  next: IdleStateSnapshot,
  opts: { broadcast?: boolean; syncNative?: boolean } = {},
): void {
  if (typeof window === 'undefined') return;
  const { broadcast = true, syncNative = isPrimaryDashboardWindow() } = opts;
  try {
    localStorage.setItem(IDLE_STATE_STORAGE_KEY, JSON.stringify(next));
    localStorage.setItem(IDLE_LAST_FOCUS_AT_KEY, String(next.lastActiveAt));
  } catch {}
  window.dispatchEvent(new CustomEvent<IdleStateSnapshot>('grindboard-idle-state', { detail: next }));
  if (broadcast) {
    broadcastOverlayMessage({ type: 'IDLE_STATE_UPDATED', snapshot: next });
  }
  if (syncNative) {
    const cfg = readIdleConfigSnapshot();
    syncNativeIdleOverlayWindow(cfg.enabled && next.phase === 'idle_alert');
  }
}

/** Resets idle state back to `active` (called on focus start, focus log, quest/task completion, or enabling). */
export function markIdleActivity(): IdleStateSnapshot {
  const now = Date.now();
  const next: IdleStateSnapshot = {
    phase: 'active',
    lastActiveAt: now,
    alertStartedAt: null,
    cooldownUntil: null,
    quote: null,
    updatedAt: now,
  };
  writeIdleState(next, { syncNative: true });
  return next;
}

/** Transitions into `idle_alert` while preserving `lastActiveAt` so total idle span ticks accurately. */
export function enterIdleAlertState(cfg?: IdleConfigSnapshot): IdleStateSnapshot {
  const current = readIdleState();
  const effectiveCfg = cfg ?? readIdleConfigSnapshot();
  const now = Date.now();
  const quote = pickIdleOverlayQuote({
    source: effectiveCfg.quoteSource,
    customQuotes: effectiveCfg.customQuotes,
    useDefaultQuotes: effectiveCfg.useDefaultQuotes,
  });
  const next: IdleStateSnapshot = {
    phase: 'idle_alert',
    lastActiveAt: current.lastActiveAt || now,
    alertStartedAt: now,
    cooldownUntil: null,
    quote,
    updatedAt: now,
  };
  writeIdleState(next, { syncNative: true });
  return next;
}

export function emitCompanionSqueezeAnimation(): void {
  if (typeof window === 'undefined') return;
  const ts = Date.now();
  try {
    localStorage.setItem(IDLE_SQUEEZE_EVENT_KEY, String(ts));
  } catch {}
  window.dispatchEvent(new CustomEvent<number>('grindboard-idle-squeeze', { detail: ts }));
  broadcastOverlayMessage({ type: 'IDLE_SQUEEZE_ANIM', ts });
}

/** Snoozes the idle overlay for `cooldownMins` and animates Companion squeeze. */
export function squeezeIdleOverlay(cooldownMinsOverride?: number): IdleStateSnapshot {
  const current = readIdleState();
  const cfg = readIdleConfigSnapshot();
  const safeCooldownMins = Math.max(1, Math.min(120, Number(cooldownMinsOverride ?? cfg.cooldownMins) || 5));
  const now = Date.now();
  const next: IdleStateSnapshot = {
    phase: 'snoozed_cooldown',
    lastActiveAt: current.lastActiveAt || now,
    alertStartedAt: null,
    cooldownUntil: now + safeCooldownMins * 60 * 1000,
    quote: current.quote,
    updatedAt: now,
  };
  emitCompanionSqueezeAnimation();
  writeIdleState(next, { syncNative: true });
  return next;
}

export function formatIdleDuration(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}h ${pad(mins)}m ${pad(secs)}s`;
  }
  return `${mins}m ${pad(secs)}s`;
}

export function formatCooldownMMSS(ms: number): string {
  const totalSecs = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** Subscribes reactively to cross-window idle state snapshots. */
export function useIdleState(): IdleStateSnapshot {
  const [state, setState] = useState<IdleStateSnapshot>(() => readIdleState());

  useEffect(() => {
    setState(readIdleState());

    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<IdleStateSnapshot>).detail;
      if (detail) setState(detail);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === IDLE_STATE_STORAGE_KEY && ev.newValue) {
        try {
          setState(JSON.parse(ev.newValue) as IdleStateSnapshot);
        } catch {}
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'IDLE_STATE_UPDATED' && msg.snapshot) {
          setState(msg.snapshot as IdleStateSnapshot);
        }
      };
    }

    window.addEventListener('grindboard-idle-state', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('grindboard-idle-state', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  return state;
}

/** Triggers a ~580ms spring squeeze animation flag on Companion across windows. */
export function useIdleSqueezeAnim(): boolean {
  const [squeezing, setSqueezing] = useState(false);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const trigger = () => {
      setSqueezing(true);
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        setSqueezing(false);
        timeoutId = null;
      }, 580);
    };

    const onCustom = () => trigger();
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === IDLE_SQUEEZE_EVENT_KEY && ev.newValue) {
        trigger();
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'IDLE_SQUEEZE_ANIM' || msg?.type === 'SQUEEZE_IDLE_OVERLAY') {
          trigger();
        }
      };
    }

    window.addEventListener('grindboard-idle-squeeze', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      window.removeEventListener('grindboard-idle-squeeze', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  return squeezing;
}
