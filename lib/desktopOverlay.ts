'use client';

export type OverlayWidgetKey = 'topPill' | 'companion' | 'quickToggles';

export interface OverlayWidgetsConfig {
  topPill: boolean;
  companion: boolean;
  quickToggles: boolean;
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
  | { type: 'REQUEST_SNAPSHOT' }
  | { type: 'STOP_ALARM' }
  | { type: 'TOGGLE_TIMER_PAUSE' }
  | { type: 'START_QUICK_TIMER'; mins: number }
  | { type: 'STOP_TIMER' }
  | { type: 'TOGGLE_STOPWATCH' }
  | { type: 'TOGGLE_HIDE' }
  | { type: 'TOGGLE_PANIC' }
  | { type: 'NEXT_WALLPAPER' }
  | { type: 'OPEN_SETTINGS' }
  | { type: 'OPEN_GRINDBOT' };

export const OVERLAY_WIDGETS_STORAGE_KEY = 'grindboard_overlay_widgets';
export const OVERLAY_SNAPSHOT_STORAGE_KEY = 'grindboard_overlay_snapshot';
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
