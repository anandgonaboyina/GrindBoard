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
export type QuotePromptKind = 'timer_complete' | 'interval';

export interface QuotePromptSnapshot {
  kind: QuotePromptKind;
  headline: string;
  subtitle: string;
  channel?: 'timer' | 'stopwatch';
  /** True when the user muted timer alarm sound (shown on Timer Finished modal only). */
  soundMuted?: boolean;
  /** Completed timer duration in minutes (e.g., 1, 25, 85). */
  completedMins?: number;
  quote: Quote;
  startedAt: number;
}

export interface IdleStateSnapshot {
  phase: IdlePhase;
  /** Wall-clock timestamp when focus stopped / user became away from focus. Preserved across squeezes. */
  awayFromFocusStartedAt: number;
  /** Alias kept in sync with `awayFromFocusStartedAt`. */
  lastActiveAt: number;
  /** Optional wall-clock timestamp for the next interval popup when auto-hidden after display duration. */
  nextIntervalAt: number | null;
  alertStartedAt: number | null;
  cooldownUntil: number | null;
  quote: Quote | null;
  updatedAt: number;
}

export interface IdleConfigSnapshot {
  enabled: boolean;
  thresholdMins: number;
  cooldownMins: number;
  displayDurationSecs: number;
  quoteSource: IdleQuoteSource;
  useDefaultQuotes: boolean;
  customQuotes: Quote[];
}

export const IDLE_STATE_STORAGE_KEY = 'grindboard_idle_state_v1';
export const IDLE_CONFIG_STORAGE_KEY = 'grindboard_idle_config_v1';
export const IDLE_SQUEEZE_EVENT_KEY = 'grindboard_idle_squeeze_v1';
export const IDLE_LAST_FOCUS_AT_KEY = 'grindboard_last_focus_active_at';
export const QUOTE_PROMPT_STORAGE_KEY = 'grindboard_quote_prompt_v1';

function getDefaultIdleState(): IdleStateSnapshot {
  const now = Date.now();
  return {
    phase: 'active',
    awayFromFocusStartedAt: now,
    lastActiveAt: now,
    nextIntervalAt: null,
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
      displayDurationSecs: 0,
      quoteSource: 'both',
      useDefaultQuotes: true,
      customQuotes: [],
    };
  }
  try {
    const raw = localStorage.getItem(IDLE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<IdleConfigSnapshot>;
      const rawDisplay = Math.round(Number(parsed.displayDurationSecs) || 0);
      return {
        enabled: Boolean(parsed.enabled),
        thresholdMins: Math.max(1, Math.min(180, Number(parsed.thresholdMins) || 15)),
        cooldownMins: Math.max(1, Math.min(120, Number(parsed.cooldownMins) || 5)),
        displayDurationSecs: rawDisplay <= 0 ? 0 : Math.min(600, Math.max(5, rawDisplay)),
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
    displayDurationSecs: 0,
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
      const awayTs =
        typeof parsed.awayFromFocusStartedAt === 'number' &&
        Number.isFinite(parsed.awayFromFocusStartedAt) &&
        parsed.awayFromFocusStartedAt > 0
          ? parsed.awayFromFocusStartedAt
          : typeof parsed.lastActiveAt === 'number' &&
              Number.isFinite(parsed.lastActiveAt) &&
              parsed.lastActiveAt > 0
            ? parsed.lastActiveAt
            : now;
      return {
        phase,
        awayFromFocusStartedAt: awayTs,
        lastActiveAt: awayTs,
        nextIntervalAt: typeof parsed.nextIntervalAt === 'number' ? parsed.nextIntervalAt : null,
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
    const awayTs = Number.isFinite(legacyLastFocus) && legacyLastFocus > 0 ? legacyLastFocus : now;
    const initial: IdleStateSnapshot = {
      phase: 'active',
      awayFromFocusStartedAt: awayTs,
      lastActiveAt: awayTs,
      nextIntervalAt: null,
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
  return !p.startsWith('/overlay') && !p.startsWith('/idle-overlay') && !p.startsWith('/notes');
}

let lastSyncedNativeIdleVisible: boolean | null = null;

export function syncNativeIdleOverlayWindow(shouldShow: boolean, force = false): void {
  if (typeof window === 'undefined' || !isTauriDesktop()) return;
  // Never skip hide_idle_overlay because another WebView window may have opened it
  // and left this window's module-local cache stale.
  if (shouldShow && !force && lastSyncedNativeIdleVisible === true) return;
  lastSyncedNativeIdleVisible = shouldShow;
  if (shouldShow) {
    void tauriInvoke('show_idle_overlay');
  } else {
    void tauriInvoke('hide_idle_overlay').catch(() => {
      setTimeout(() => {
        void tauriInvoke('hide_idle_overlay').catch(() => {});
      }, 150);
    });
  }
}

export function readQuotePrompt(): QuotePromptSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(QUOTE_PROMPT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QuotePromptSnapshot>;
    if ((parsed.kind !== 'timer_complete' && parsed.kind !== 'interval') || !parsed.quote?.text) {
      return null;
    }
    const startedAt = typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) ? parsed.startedAt : 0;
    // Discard stale prompts left over from a previous session so startup never pops a stray timer-complete modal.
    if (startedAt <= 0 || Date.now() - startedAt > 2 * 60 * 1000) {
      try { localStorage.removeItem(QUOTE_PROMPT_STORAGE_KEY); } catch {}
      return null;
    }
    return {
      kind: parsed.kind,
      headline: String(parsed.headline || (parsed.kind === 'timer_complete' ? 'SESSION COMPLETE' : 'INTERVAL CHECK')),
      subtitle: String(parsed.subtitle || ''),
      channel: parsed.channel,
      soundMuted: parsed.soundMuted === true,
      completedMins: typeof parsed.completedMins === 'number' ? parsed.completedMins : undefined,
      quote: {
        text: String(parsed.quote.text),
        author: String(parsed.quote.author || 'Unknown'),
      },
      startedAt,
    };
  } catch {
    return null;
  }
}

export function shouldShowNativeIdleOrQuoteWindow(): boolean {
  if (readQuotePrompt() !== null) return true;
  const cfg = readIdleConfigSnapshot();
  return cfg.enabled && readIdleState().phase === 'idle_alert';
}

export function showQuotePrompt(
  params: Omit<QuotePromptSnapshot, 'quote' | 'startedAt'> & { quote?: Quote },
): QuotePromptSnapshot {
  const cfg = readIdleConfigSnapshot();
  const quote =
    params.quote ||
    pickIdleOverlayQuote({
      source: cfg.quoteSource,
      customQuotes: cfg.customQuotes,
      useDefaultQuotes: cfg.useDefaultQuotes,
    });
  const next: QuotePromptSnapshot = {
    kind: params.kind,
    headline: params.headline,
    subtitle: params.subtitle,
    channel: params.channel,
    soundMuted: params.soundMuted,
    completedMins: params.completedMins,
    quote,
    startedAt: Date.now(),
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(QUOTE_PROMPT_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    window.dispatchEvent(new CustomEvent<QuotePromptSnapshot | null>('grindboard-quote-prompt', { detail: next }));
    broadcastOverlayMessage({ type: 'QUOTE_PROMPT_UPDATED', prompt: next });
    if (isPrimaryDashboardWindow()) {
      syncNativeIdleOverlayWindow(true);
    }
  }
  return next;
}

export function clearQuotePrompt(
  kindFilter?: QuotePromptKind,
  channelFilter?: 'timer' | 'stopwatch',
): void {
  if (typeof window === 'undefined') return;
  const current = readQuotePrompt();
  if (!current) {
    if (isPrimaryDashboardWindow()) {
      syncNativeIdleOverlayWindow(shouldShowNativeIdleOrQuoteWindow());
    }
    return;
  }
  if (kindFilter && current.kind !== kindFilter) return;
  if (channelFilter && current.channel && current.channel !== channelFilter) return;
  try {
    localStorage.removeItem(QUOTE_PROMPT_STORAGE_KEY);
  } catch {}
  window.dispatchEvent(new CustomEvent<QuotePromptSnapshot | null>('grindboard-quote-prompt', { detail: null }));
  broadcastOverlayMessage({ type: 'QUOTE_PROMPT_UPDATED', prompt: null });
  if (isPrimaryDashboardWindow()) {
    syncNativeIdleOverlayWindow(shouldShowNativeIdleOrQuoteWindow());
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
    localStorage.setItem(IDLE_LAST_FOCUS_AT_KEY, String(next.awayFromFocusStartedAt));
  } catch {}
  window.dispatchEvent(new CustomEvent<IdleStateSnapshot>('grindboard-idle-state', { detail: next }));
  if (broadcast) {
    broadcastOverlayMessage({ type: 'IDLE_STATE_UPDATED', snapshot: next });
  }
  if (syncNative) {
    syncNativeIdleOverlayWindow(readQuotePrompt() !== null || (readIdleConfigSnapshot().enabled && next.phase === 'idle_alert'));
  }
}

/** Resets `awayFromFocusStartedAt` ONLY when user starts focus, logs a session, or completes a quest/task. */
export function markIdleActivity(): IdleStateSnapshot {
  const now = Date.now();
  const next: IdleStateSnapshot = {
    phase: 'active',
    awayFromFocusStartedAt: now,
    lastActiveAt: now,
    nextIntervalAt: null,
    alertStartedAt: null,
    cooldownUntil: null,
    quote: null,
    updatedAt: now,
  };
  writeIdleState(next, { syncNative: true });
  return next;
}

/** Transitions into `idle_alert` while preserving `awayFromFocusStartedAt` for cumulative elapsed time. */
export function enterIdleAlertState(cfg?: IdleConfigSnapshot): IdleStateSnapshot {
  const current = readIdleState();
  const effectiveCfg = cfg ?? readIdleConfigSnapshot();
  const now = Date.now();
  const awayTs = current.awayFromFocusStartedAt || current.lastActiveAt || now;
  const quote = pickIdleOverlayQuote({
    source: effectiveCfg.quoteSource,
    customQuotes: effectiveCfg.customQuotes,
    useDefaultQuotes: effectiveCfg.useDefaultQuotes,
  });
  const next: IdleStateSnapshot = {
    phase: 'idle_alert',
    awayFromFocusStartedAt: awayTs,
    lastActiveAt: awayTs,
    nextIntervalAt: null,
    alertStartedAt: now,
    cooldownUntil: null,
    quote,
    updatedAt: now,
  };
  writeIdleState(next, { syncNative: true });
  return next;
}

/** Auto-hides the quote overlay after `displayDurationSecs` without resetting `awayFromFocusStartedAt`. */
export function dismissIdleAlertUntilNextInterval(thresholdMinsOverride?: number): IdleStateSnapshot {
  const current = readIdleState();
  const cfg = readIdleConfigSnapshot();
  const safeMins = Math.max(1, Math.min(180, Number(thresholdMinsOverride ?? cfg.thresholdMins) || 15));
  const now = Date.now();
  const awayTs = current.awayFromFocusStartedAt || current.lastActiveAt || now;
  const next: IdleStateSnapshot = {
    phase: 'active',
    awayFromFocusStartedAt: awayTs,
    lastActiveAt: awayTs,
    nextIntervalAt: now + safeMins * 60 * 1000,
    alertStartedAt: null,
    cooldownUntil: null,
    quote: null,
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

/** Snoozes the idle overlay for `cooldownMins` (up to 24h) while strictly preserving `awayFromFocusStartedAt`. */
export function squeezeIdleOverlay(cooldownMinsOverride?: number): IdleStateSnapshot {
  const current = readIdleState();
  const cfg = readIdleConfigSnapshot();
  const safeCooldownMins = Math.max(1, Math.min(1440, Number(cooldownMinsOverride ?? cfg.cooldownMins) || 5));
  const now = Date.now();
  const awayTs = current.awayFromFocusStartedAt || current.lastActiveAt || now;
  const next: IdleStateSnapshot = {
    phase: 'snoozed_cooldown',
    awayFromFocusStartedAt: awayTs,
    lastActiveAt: awayTs,
    nextIntervalAt: null,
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

/** Subscribes reactively to timer-complete / interval motivational quote prompt snapshots. */
export function useQuotePrompt(): QuotePromptSnapshot | null {
  const [prompt, setPrompt] = useState<QuotePromptSnapshot | null>(() => readQuotePrompt());

  useEffect(() => {
    setPrompt(readQuotePrompt());

    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<QuotePromptSnapshot | null>).detail;
      setPrompt(detail ?? null);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === QUOTE_PROMPT_STORAGE_KEY) {
        setPrompt(readQuotePrompt());
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'QUOTE_PROMPT_UPDATED') {
          setPrompt((msg.prompt as QuotePromptSnapshot | null) ?? null);
        }
      };
    }

    window.addEventListener('grindboard-quote-prompt', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('grindboard-quote-prompt', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  return prompt;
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
