'use client';

import { useEffect, useState } from 'react';

export type OverlayWidgetKey = 'topPill' | 'companion' | 'quickToggles';

export interface OverlayWidgetsConfig {
  topPill: boolean;
  companion: boolean;
  quickToggles: boolean;
}

export interface OverlayInteractiveRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayDashboardSnapshot {
  timerEndAt: number | null;
  timerPausedLeft: number | null;
  timerInitialMins: number | null;
  stopwatchStartTime: number | null;
  stopwatchPausedSecs: number;
  isAlarmPlaying: boolean;
  isIntervalRinging: boolean;
  todayMins: number;
  isHidden: boolean;
  isPanicHidden: boolean;
  grindBotSkin: string;
  grindBotDailyFocusGoalMins: number;
  pendingTargetsCount: number;
  updatedAt: number;
}

export type OverlayCommand =
  | { type: 'OVERLAY_CONFIG_UPDATED'; config: OverlayWidgetsConfig }
  | { type: 'DASHBOARD_SNAPSHOT'; snapshot: OverlayDashboardSnapshot }
  | { type: 'PLAIN_DESKTOP_CHANGED'; plainDesktop: boolean }
  | { type: 'REQUEST_SNAPSHOT' }
  | { type: 'STOP_ALARM' }
  | { type: 'TOGGLE_TIMER_PAUSE' }
  | { type: 'START_QUICK_TIMER'; mins: number }
  | { type: 'START_CUSTOM_TIMER'; seconds: number }
  | { type: 'STOP_TIMER' }
  | { type: 'TOGGLE_TIMER_INTERVAL' }
  | { type: 'SET_TIMER_INTERVAL_MINS'; mins: number }
  | { type: 'TOGGLE_STOPWATCH' }
  | { type: 'START_STOPWATCH'; addToStats: boolean }
  | { type: 'PAUSE_STOPWATCH' }
  | { type: 'STOP_STOPWATCH'; saveToStats: boolean }
  | { type: 'TOGGLE_STOPWATCH_INTERVAL' }
  | { type: 'SET_STOPWATCH_INTERVAL_MINS'; mins: number }
  | { type: 'TOGGLE_HIDE' }
  | { type: 'TOGGLE_PANIC' }
  | { type: 'NEXT_WALLPAPER' }
  | { type: 'OPEN_SETTINGS' }
  | { type: 'OPEN_GRINDBOT' }
  | { type: 'OPEN_NOTES' }
  | { type: 'OPEN_PLANS' }
  | { type: 'STORE_REHYDRATE'; target: 'dashboard' | 'notes' };

export const OVERLAY_WIDGETS_STORAGE_KEY = 'grindboard_overlay_widgets';
export const OVERLAY_SNAPSHOT_STORAGE_KEY = 'grindboard_overlay_snapshot';
export const OVERLAY_PLAIN_DESKTOP_KEY = 'grindboard_overlay_plain_desktop';
export const OVERLAY_BROADCAST_CHANNEL = 'grindboard-overlay-sync';

export const DEFAULT_OVERLAY_WIDGETS: OverlayWidgetsConfig = {
  topPill: false,
  companion: false,
  quickToggles: false,
};

export function normalizeOverlayWidgetsConfig(raw: unknown): OverlayWidgetsConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OVERLAY_WIDGETS };
  const obj = raw as Record<string, unknown>;
  return {
    topPill: Boolean(obj.topPill),
    companion: Boolean(obj.companion),
    quickToggles: Boolean(obj.quickToggles),
  };
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

export async function tauriInvoke<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke?: <R>(c: string, a?: Record<string, unknown>) => Promise<R> } };
    __TAURI_INTERNALS__?: { invoke?: <R>(c: string, a?: Record<string, unknown>) => Promise<R> };
  };
  const invoker = w.__TAURI__?.core?.invoke || w.__TAURI_INTERNALS__?.invoke;
  if (!invoker) return null;
  try {
    return await invoker<T>(cmd, args);
  } catch (err) {
    console.warn(`Tauri invoke('${cmd}') failed:`, err);
    return null;
  }
}

export async function tauriListen<T = unknown>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (typeof window === 'undefined') return () => {};
  const w = window as unknown as {
    __TAURI__?: {
      event?: {
        listen?: <P>(
          ev: string,
          cb: (e: { payload: P }) => void,
        ) => Promise<() => void>;
      };
    };
  };
  const listener = w.__TAURI__?.event?.listen;
  if (!listener) return () => {};
  try {
    return await listener<T>(eventName, (event) => handler(event.payload));
  } catch {
    return () => {};
  }
}

export async function tauriStartDraggingCurrentWindow(): Promise<void> {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    __TAURI__?: { window?: { getCurrentWindow?: () => { startDragging?: () => Promise<void> } } };
  };
  try {
    const cur = w.__TAURI__?.window?.getCurrentWindow?.();
    if (cur?.startDragging) {
      await cur.startDragging();
      return;
    }
  } catch {}
  await tauriInvoke('plugin:window|start_dragging');
}

export function readOverlayWidgetsConfig(): OverlayWidgetsConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_OVERLAY_WIDGETS };
  try {
    const raw = localStorage.getItem(OVERLAY_WIDGETS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OVERLAY_WIDGETS };
    return normalizeOverlayWidgetsConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OVERLAY_WIDGETS };
  }
}

export function readPlainDesktopMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(OVERLAY_PLAIN_DESKTOP_KEY) === '1';
  } catch {
    return false;
  }
}

export function writePlainDesktopMode(plainDesktop: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(OVERLAY_PLAIN_DESKTOP_KEY, plainDesktop ? '1' : '0');
  } catch {}
  window.dispatchEvent(
    new CustomEvent('grindboard-plain-desktop', { detail: plainDesktop }),
  );
  broadcastOverlayMessage({ type: 'PLAIN_DESKTOP_CHANGED', plainDesktop });
}

export function broadcastOverlayMessage(msg: OverlayCommand): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL);
    ch.postMessage(msg);
    ch.close();
  } catch {}
}

export async function saveOverlayWidgetsConfig(
  config: OverlayWidgetsConfig,
  options: { syncRust?: boolean } = {},
): Promise<OverlayWidgetsConfig> {
  const normalized = normalizeOverlayWidgetsConfig(config);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(OVERLAY_WIDGETS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastOverlayMessage({ type: 'OVERLAY_CONFIG_UPDATED', config: normalized });
    window.dispatchEvent(new CustomEvent('grindboard-overlay-config', { detail: normalized }));
  }
  if (options.syncRust !== false && isTauriDesktop()) {
    await tauriInvoke('set_overlay_widgets', { config: normalized });
  }
  return normalized;
}

export function readOverlaySnapshot(): OverlayDashboardSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(OVERLAY_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as OverlayDashboardSnapshot;
  } catch {
    return null;
  }
}

export function writeOverlaySnapshot(snapshot: OverlayDashboardSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(OVERLAY_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {}
  broadcastOverlayMessage({ type: 'DASHBOARD_SNAPSHOT', snapshot });
}

export function subscribeWallpaperOccluded(
  onChange: (occluded: boolean) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<boolean>).detail;
    onChange(Boolean(detail));
  };
  window.addEventListener('grindboard-wallpaper-occluded', onCustom);

  let unlistenTauri: (() => void) | null = null;
  let cancelled = false;
  if (isTauriDesktop()) {
    void tauriListen<boolean>('wallpaper-occluded', (occluded) => {
      if (!cancelled) onChange(Boolean(occluded));
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenTauri = fn;
    });
  }

  return () => {
    cancelled = true;
    window.removeEventListener('grindboard-wallpaper-occluded', onCustom);
    if (unlistenTauri) unlistenTauri();
  };
}

/**
 * Tracks whether each overlay widget is currently taking over on screen.
 * When a widget is enabled in Tauri desktop AND the user is NOT viewing the plain desktop,
 * the corresponding desktop-wallpaper copy hides to eliminate duplicates.
 */
export function useDesktopOverlayVisibility(): {
  isDesktop: boolean;
  overlayWidgets: OverlayWidgetsConfig;
  plainDesktop: boolean;
  isOverlayActiveFor: (key: OverlayWidgetKey) => boolean;
} {
  const [isDesktop, setIsDesktop] = useState(false);
  const [overlayWidgets, setOverlayWidgets] = useState<OverlayWidgetsConfig>(DEFAULT_OVERLAY_WIDGETS);
  const [plainDesktop, setPlainDesktop] = useState(false);

  useEffect(() => {
    const desktop = isTauriDesktop();
    setIsDesktop(desktop);
    if (!desktop) return;

    setOverlayWidgets(readOverlayWidgetsConfig());
    setPlainDesktop(readPlainDesktopMode());

    const onConfig = (ev: Event) => {
      const detail = (ev as CustomEvent<OverlayWidgetsConfig>).detail;
      if (detail) setOverlayWidgets(normalizeOverlayWidgetsConfig(detail));
    };
    const onPlain = (ev: Event) => {
      setPlainDesktop(Boolean((ev as CustomEvent<boolean>).detail));
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === OVERLAY_WIDGETS_STORAGE_KEY && ev.newValue) {
        try {
          setOverlayWidgets(normalizeOverlayWidgetsConfig(JSON.parse(ev.newValue)));
        } catch {}
      } else if (ev.key === OVERLAY_PLAIN_DESKTOP_KEY) {
        setPlainDesktop(ev.newValue === '1');
      }
    };

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'OVERLAY_CONFIG_UPDATED') {
          setOverlayWidgets(normalizeOverlayWidgetsConfig(msg.config));
        } else if (msg?.type === 'PLAIN_DESKTOP_CHANGED') {
          setPlainDesktop(Boolean(msg.plainDesktop));
        }
      };
    }

    window.addEventListener('grindboard-overlay-config', onConfig);
    window.addEventListener('grindboard-plain-desktop', onPlain);
    window.addEventListener('storage', onStorage);

    let unlistenPlainTauri: (() => void) | null = null;
    let cancelled = false;
    void tauriListen<boolean>('overlay-desktop-mode', (isPlain) => {
      if (!cancelled) {
        setPlainDesktop(Boolean(isPlain));
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPlainTauri = fn;
    });

    return () => {
      cancelled = true;
      window.removeEventListener('grindboard-overlay-config', onConfig);
      window.removeEventListener('grindboard-plain-desktop', onPlain);
      window.removeEventListener('storage', onStorage);
      channel?.close();
      if (unlistenPlainTauri) unlistenPlainTauri();
    };
  }, []);

  const isOverlayActiveFor = (key: OverlayWidgetKey) =>
    isDesktop && overlayWidgets[key] && !plainDesktop;

  return { isDesktop, overlayWidgets, plainDesktop, isOverlayActiveFor };
}

export function useWallpaperOccluded(): boolean {
  const [occluded, setOccluded] = useState(false);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    return subscribeWallpaperOccluded(setOccluded);
  }, []);

  return occluded;
}
