'use client';

import { useEffect, useState } from 'react';

export type OverlayWidgetKey = 'topPill' | 'companion';

export interface OverlayWidgetsConfig {
  topPill: boolean;
  companion: boolean;
  quickToggles?: boolean;
}

export interface OverlayInteractiveRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopPillLayout {
  /** Horizontal offset (CSS px) from top-center of viewport/work-area. 0 = dead center. */
  dx: number;
  /** Top position (CSS px). Default 10. */
  y: number;
  locked: boolean;
}

export interface CompanionOverlayLayout {
  /** Screen-space CSS px from work-area left. null = default bottom-right. */
  x: number | null;
  /** Screen-space CSS px from work-area top. null = default bottom-right. */
  y: number | null;
  locked: boolean;
}

export interface OverlayDashboardSnapshot {
  timerEndAt: number | null;
  timerPausedLeft: number | null;
  timerInitialMins: number | null;
  stopwatchStartTime: number | null;
  stopwatchPausedSecs: number;
  isAlarmPlaying: boolean;
  isIntervalRinging: boolean;
  intervalSpanMins?: number | null;
  todayMins: number;
  isHidden: boolean;
  isPanicHidden: boolean;
  grindBotSkin: string;
  grindBotDailyFocusGoalMins: number;
  pendingTargetsCount: number;
  updatedAt: number;
}

export type SharedSettingsTab =
  | 'preferences'
  | 'companion'
  | 'data'
  | 'about'
  | 'focus'
  | 'sound'
  | 'credits'
  | 'connect'
  | 'update'
  | 'wallpaper'
  | 'quotes'
  | 'manifestation';

export type SharedConnectTab = 'profile' | 'friends' | 'leaderboard' | 'groups';

export interface SharedOverlayModalsState {
  isNotesOpen: boolean;
  isPlansOpen: boolean;
  isSettingsOpen: boolean;
  settingsActiveTab?: SharedSettingsTab;
  connectInitialTab?: SharedConnectTab;
  isStatsOpen: boolean;
  viewingFriend: any;
  isTasksModalOpen: boolean;
  isTimetableModalOpen: boolean;
  isLeaderboardModalOpen: boolean;
  isNewsOpen: boolean;
}

export type OverlayCommand =
  | { type: 'OVERLAY_CONFIG_UPDATED'; config: OverlayWidgetsConfig }
  | { type: 'DASHBOARD_SNAPSHOT'; snapshot: OverlayDashboardSnapshot }
  | { type: 'PLAIN_DESKTOP_CHANGED'; plainDesktop: boolean }
  | { type: 'DASHBOARD_READY_CHANGED'; ready: boolean }
  | { type: 'TOP_PILL_LAYOUT_UPDATED'; layout: TopPillLayout }
  | { type: 'COMPANION_LAYOUT_UPDATED'; layout: CompanionOverlayLayout }
  | { type: 'REQUEST_SNAPSHOT' }
  | { type: 'STOP_ALARM' }
  | { type: 'TOGGLE_TIMER_PAUSE' }
  | { type: 'START_QUICK_TIMER'; mins: number }
  | { type: 'START_CUSTOM_TIMER'; seconds: number }
  | { type: 'START_TASK_TIMER'; mins: number; taskId?: string; taskTitle?: string }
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
  | { type: 'OPEN_STATS' }
  | { type: 'OPEN_LEADERBOARD' }
  | { type: 'OPEN_NEWS' }
  | { type: 'OPEN_APP_TIME_MODAL' }
  | { type: 'ENTER_SLEEP_MODE' }
  | { type: 'DASHBOARD_CLOUD_SYNC_REQUEST' }
  | { type: 'IDLE_NUDGE_CHANGED'; active: boolean; cooldownUntil?: number; lastFocusAt?: number }
  | { type: 'IDLE_STATE_UPDATED'; snapshot: any }
  | { type: 'QUOTE_PROMPT_UPDATED'; prompt: any }
  | { type: 'CONTINUE_INTERVAL_QUOTE'; channel?: 'timer' | 'stopwatch' }
  | { type: 'SET_ALARM_VOLUME'; volume: number }
  | { type: 'SQUEEZE_IDLE_OVERLAY'; mins?: number; ts?: number }
  | { type: 'IDLE_SQUEEZE_ANIM'; ts: number }
  | { type: 'IDLE_START_FOCUS'; mins?: number }
  | { type: 'SHARED_MODALS_SYNC'; state: SharedOverlayModalsState; sender: 'main' | 'overlay' }
  | { type: 'STORE_REHYDRATE'; target: 'dashboard' | 'notes' | 'tasks' | 'timetable' }
  | { type: 'SIGN_OUT_REDIRECT'; redirectPath: string };

export const SHARED_MODALS_STATE_KEY = 'grindboard_shared_overlay_modals_v1';

export const OVERLAY_WIDGETS_STORAGE_KEY = 'grindboard_overlay_widgets';
export const OVERLAY_SNAPSHOT_STORAGE_KEY = 'grindboard_overlay_snapshot';
export const OVERLAY_PLAIN_DESKTOP_KEY = 'grindboard_overlay_plain_desktop';
export const OVERLAY_DASHBOARD_READY_KEY = 'grindboard_dashboard_ready';
export const TOP_PILL_LAYOUT_STORAGE_KEY = 'grindboard_top_pill_layout_v1';
export const COMPANION_OVERLAY_LAYOUT_STORAGE_KEY = 'grindboard_companion_overlay_layout_v2';
export const IDLE_LAST_FOCUS_AT_KEY = 'grindboard_last_focus_active_at';
export const IDLE_NUDGE_COOLDOWN_UNTIL_KEY = 'grindboard_nudge_cooldown_until';
export const IDLE_NUDGE_ACTIVE_KEY = 'grindboard_idle_nudge_active';
export const IDLE_NUDGE_COOLDOWN_MS = 5 * 60 * 1000;
export const OVERLAY_BROADCAST_CHANNEL = 'grindboard-overlay-sync';
export const APP_LOCAL_SESSION_ID_KEY = 'grindboard_app_local_session_v1';
export const SESSION_ROADMAP_NOTE_KEY = 'grindboard_session_roadmap_note_v1';
export const PENDING_ROADMAP_RESTORE_NOTE_KEY = 'grindboard_pending_restore_roadmap_note_v1';

export function startFreshAppLocalSession(): string {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(APP_LOCAL_SESSION_ID_KEY, id);
      localStorage.setItem(APP_LOCAL_SESSION_ID_KEY, id);
      localStorage.removeItem(SESSION_ROADMAP_NOTE_KEY);
      localStorage.removeItem(PENDING_ROADMAP_RESTORE_NOTE_KEY);
      localStorage.removeItem(SHARED_MODALS_STATE_KEY);
      localStorage.removeItem('grindboard_quote_prompt_v1');
      localStorage.removeItem('grindboard_notes_window_rect_dock');
      localStorage.removeItem('grindboard_roadmap_notes_window_rect_dock');
    } catch {}
  }
  return id;
}

export function pickSharedOverlayModalsState(state: Record<string, any>): SharedOverlayModalsState {
  return {
    isNotesOpen: Boolean(state.isNotesOpen),
    isPlansOpen: Boolean(state.isPlansOpen),
    isSettingsOpen: Boolean(state.isSettingsOpen),
    settingsActiveTab: state.settingsActiveTab || 'preferences',
    connectInitialTab: state.connectInitialTab,
    isStatsOpen: Boolean(state.isStatsOpen),
    viewingFriend: state.viewingFriend ?? null,
    isTasksModalOpen: Boolean(state.isTasksModalOpen),
    isTimetableModalOpen: Boolean(state.isTimetableModalOpen),
    isLeaderboardModalOpen: Boolean(state.isLeaderboardModalOpen),
    isNewsOpen: Boolean(state.isNewsOpen),
  };
}

export function hasAnySharedOverlayModalOpen(s: SharedOverlayModalsState): boolean {
  return Boolean(
    s.isNotesOpen ||
      s.isPlansOpen ||
      s.isSettingsOpen ||
      s.isStatsOpen ||
      s.isTasksModalOpen ||
      s.isTimetableModalOpen ||
      s.isLeaderboardModalOpen ||
      s.isNewsOpen,
  );
}

export function sharedModalsEqual(a: SharedOverlayModalsState, b: SharedOverlayModalsState): boolean {
  return (
    a.isNotesOpen === b.isNotesOpen &&
    a.isPlansOpen === b.isPlansOpen &&
    a.isSettingsOpen === b.isSettingsOpen &&
    a.settingsActiveTab === b.settingsActiveTab &&
    a.connectInitialTab === b.connectInitialTab &&
    a.isStatsOpen === b.isStatsOpen &&
    (a.viewingFriend?.username || a.viewingFriend?.id || null) ===
      (b.viewingFriend?.username || b.viewingFriend?.id || null) &&
    a.isTasksModalOpen === b.isTasksModalOpen &&
    a.isTimetableModalOpen === b.isTimetableModalOpen &&
    a.isLeaderboardModalOpen === b.isLeaderboardModalOpen &&
    a.isNewsOpen === b.isNewsOpen
  );
}

export function readSharedOverlayModalsState(): SharedOverlayModalsState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SHARED_MODALS_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SharedOverlayModalsState>;
    return pickSharedOverlayModalsState(parsed as Record<string, any>);
  } catch {
    return null;
  }
}

export function writeSharedOverlayModalsState(
  state: SharedOverlayModalsState,
  sender: 'main' | 'overlay',
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SHARED_MODALS_STATE_KEY, JSON.stringify(state));
  } catch {}
  broadcastOverlayMessage({ type: 'SHARED_MODALS_SYNC', state, sender });
}

export function getAppLocalSessionId(): string {
  if (typeof window === 'undefined') return 'ssr';
  try {
    const existing = localStorage.getItem(APP_LOCAL_SESSION_ID_KEY) || sessionStorage.getItem(APP_LOCAL_SESSION_ID_KEY);
    if (existing) return existing;
    return startFreshAppLocalSession();
  } catch {
    return 'default-session';
  }
}

export function saveSessionRoadmapNote(roadmapId: string, nodeId: string): void {
  if (typeof window === 'undefined' || !roadmapId || !nodeId) return;
  try {
    const sessionId = getAppLocalSessionId();
    localStorage.setItem(
      SESSION_ROADMAP_NOTE_KEY,
      JSON.stringify({ sessionId, roadmapId, nodeId, updatedAt: Date.now() }),
    );
  } catch {}
}

export function readSessionRoadmapNote(): { roadmapId: string; nodeId: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const sessionId = getAppLocalSessionId();
    const raw = localStorage.getItem(SESSION_ROADMAP_NOTE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { sessionId?: string; roadmapId?: string; nodeId?: string };
    if (parsed.sessionId === sessionId && parsed.roadmapId && parsed.nodeId) {
      return { roadmapId: parsed.roadmapId, nodeId: parsed.nodeId };
    }
  } catch {}
  return null;
}

export function markOpenRoadmapSessionNoteIfAvailable(): void {
  if (typeof window === 'undefined') return;
  try {
    const saved = readSessionRoadmapNote();
    if (saved) {
      localStorage.setItem(PENDING_ROADMAP_RESTORE_NOTE_KEY, '1');
    } else {
      localStorage.removeItem(PENDING_ROADMAP_RESTORE_NOTE_KEY);
    }
  } catch {}
}

export const DEFAULT_OVERLAY_WIDGETS: OverlayWidgetsConfig = {
  topPill: false,
  companion: false,
};

export const DEFAULT_TOP_PILL_LAYOUT: TopPillLayout = {
  dx: 0,
  y: 10,
  locked: true,
};

export const DEFAULT_COMPANION_OVERLAY_LAYOUT: CompanionOverlayLayout = {
  x: null,
  y: null,
  locked: false,
};

export function normalizeOverlayWidgetsConfig(raw: unknown): OverlayWidgetsConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_OVERLAY_WIDGETS };
  const obj = raw as Record<string, unknown>;
  return {
    topPill: Boolean(obj.topPill),
    companion: Boolean(obj.companion),
  };
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

/** True only inside external desktop wallpaper hosts like Lively Wallpaper (never Tauri .exe or normal browser/PWA). */
export function isLivelyWallpaperHost(): boolean {
  if (typeof window === 'undefined' || isTauriDesktop()) return false;
  const w = window as unknown as {
    chrome?: { webview?: unknown };
    livelyPropertyListener?: unknown;
  };
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return Boolean(
    w.chrome?.webview !== undefined ||
      w.livelyPropertyListener !== undefined ||
      ua.includes('Lively') ||
      /\bwv\b/.test(ua),
  );
}

export function useIsLivelyWallpaper(): boolean {
  const [isLively, setIsLively] = useState(false);
  useEffect(() => {
    setIsLively(isLivelyWallpaperHost());
  }, []);
  return isLively;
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
    await tauriInvoke('set_overlay_widgets', {
      config: { ...normalized, quickToggles: false },
    });
  }
  return normalized;
}

export function readTopPillLayout(): TopPillLayout {
  if (typeof window === 'undefined') return { ...DEFAULT_TOP_PILL_LAYOUT };
  try {
    const raw = localStorage.getItem(TOP_PILL_LAYOUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TOP_PILL_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<TopPillLayout>;
    return {
      dx: typeof parsed.dx === 'number' && Number.isFinite(parsed.dx) ? parsed.dx : 0,
      y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : 10,
      locked: typeof parsed.locked === 'boolean' ? parsed.locked : true,
    };
  } catch {
    return { ...DEFAULT_TOP_PILL_LAYOUT };
  }
}

export function saveTopPillLayout(layout: TopPillLayout): TopPillLayout {
  const clean: TopPillLayout = {
    dx: Math.round(Number(layout.dx) || 0),
    y: Math.max(4, Math.round(Number(layout.y) || 10)),
    locked: Boolean(layout.locked),
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(TOP_PILL_LAYOUT_STORAGE_KEY, JSON.stringify(clean));
    } catch {}
    window.dispatchEvent(new CustomEvent('grindboard-top-pill-layout', { detail: clean }));
    broadcastOverlayMessage({ type: 'TOP_PILL_LAYOUT_UPDATED', layout: clean });
  }
  return clean;
}

export function useTopPillLayout(): [TopPillLayout, (next: TopPillLayout) => void] {
  const [layout, setLayout] = useState<TopPillLayout>(DEFAULT_TOP_PILL_LAYOUT);

  useEffect(() => {
    setLayout(readTopPillLayout());

    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<TopPillLayout>).detail;
      if (detail) setLayout(detail);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === TOP_PILL_LAYOUT_STORAGE_KEY) {
        setLayout(readTopPillLayout());
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'TOP_PILL_LAYOUT_UPDATED' && msg.layout) {
          setLayout(msg.layout);
        }
      };
    }

    window.addEventListener('grindboard-top-pill-layout', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('grindboard-top-pill-layout', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  const update = (next: TopPillLayout) => {
    const clean = saveTopPillLayout(next);
    setLayout(clean);
  };

  return [layout, update];
}

export function readCompanionOverlayLayout(): CompanionOverlayLayout {
  if (typeof window === 'undefined') return { ...DEFAULT_COMPANION_OVERLAY_LAYOUT };
  try {
    const raw = localStorage.getItem(COMPANION_OVERLAY_LAYOUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COMPANION_OVERLAY_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<CompanionOverlayLayout>;
    return {
      x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : null,
      y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : null,
      locked: false,
    };
  } catch {
    return { ...DEFAULT_COMPANION_OVERLAY_LAYOUT };
  }
}

export function resolveCompanionScreenPos(
  layout: CompanionOverlayLayout,
  viewCssW: number,
  viewCssH: number,
): { x: number; y: number; isCustom: boolean } {
  const safeW = Math.max(320, viewCssW);
  const safeH = Math.max(240, viewCssH);
  const defX = Math.max(12, safeW - 152);
  const defY = 24;
  const maxX = Math.max(12, safeW - 120);
  const maxY = Math.max(80, safeH - 130);
  const hasX = typeof layout.x === 'number' && Number.isFinite(layout.x);
  const hasY = typeof layout.y === 'number' && Number.isFinite(layout.y);
  return {
    x: hasX ? Math.round(Math.max(4, Math.min(maxX, layout.x as number))) : defX,
    y: hasY ? Math.round(Math.max(4, Math.min(maxY, layout.y as number))) : defY,
    isCustom: hasX || hasY,
  };
}

export function saveCompanionOverlayLayout(
  layout: CompanionOverlayLayout,
): CompanionOverlayLayout {
  const clean: CompanionOverlayLayout = {
    x: typeof layout.x === 'number' && Number.isFinite(layout.x) ? Math.round(layout.x) : null,
    y: typeof layout.y === 'number' && Number.isFinite(layout.y) ? Math.round(layout.y) : null,
    locked: false,
  };
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(COMPANION_OVERLAY_LAYOUT_STORAGE_KEY, JSON.stringify(clean));
    } catch {}
    window.dispatchEvent(new CustomEvent('grindboard-companion-overlay-layout', { detail: clean }));
    broadcastOverlayMessage({ type: 'COMPANION_LAYOUT_UPDATED', layout: clean });
  }
  return clean;
}

export function useCompanionOverlayLayout(): [
  CompanionOverlayLayout,
  (next: CompanionOverlayLayout) => void,
] {
  const [layout, setLayout] = useState<CompanionOverlayLayout>(DEFAULT_COMPANION_OVERLAY_LAYOUT);

  useEffect(() => {
    setLayout(readCompanionOverlayLayout());

    const onCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<CompanionOverlayLayout>).detail;
      if (detail) setLayout(detail);
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === COMPANION_OVERLAY_LAYOUT_STORAGE_KEY) {
        setLayout(readCompanionOverlayLayout());
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'COMPANION_LAYOUT_UPDATED' && msg.layout) {
          setLayout(msg.layout);
        }
      };
    }

    window.addEventListener('grindboard-companion-overlay-layout', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('grindboard-companion-overlay-layout', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  const update = (next: CompanionOverlayLayout) => {
    const clean = saveCompanionOverlayLayout(next);
    setLayout(clean);
  };

  return [layout, update];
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
    isDesktop && Boolean(overlayWidgets[key]) && !plainDesktop;

  return { isDesktop, overlayWidgets, plainDesktop, isOverlayActiveFor };
}

export function readIdleLastFocusAt(): number {
  if (typeof window === 'undefined') return Date.now();
  try {
    const raw = localStorage.getItem(IDLE_LAST_FOCUS_AT_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    const now = Date.now();
    localStorage.setItem(IDLE_LAST_FOCUS_AT_KEY, String(now));
    return now;
  } catch {
    return Date.now();
  }
}

export function writeIdleLastFocusAt(ts: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(IDLE_LAST_FOCUS_AT_KEY, String(ts));
  } catch {}
}

export function readIdleNudgeCooldownUntil(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(IDLE_NUDGE_COOLDOWN_UNTIL_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export function setIdleNudgeActiveState(active: boolean, cooldownUntil?: number): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(IDLE_NUDGE_ACTIVE_KEY, active ? '1' : '0');
    if (typeof cooldownUntil === 'number') {
      localStorage.setItem(IDLE_NUDGE_COOLDOWN_UNTIL_KEY, String(cooldownUntil));
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('grindboard-idle-nudge', { detail: active }));
  broadcastOverlayMessage({
    type: 'IDLE_NUDGE_CHANGED',
    active,
    cooldownUntil,
  });
}

export function triggerIdleNudgeCooldown(ms: number = IDLE_NUDGE_COOLDOWN_MS): number {
  const until = Date.now() + ms;
  setIdleNudgeActiveState(false, until);
  return until;
}

export function useIdleNudgeActive(): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    try {
      setActive(localStorage.getItem(IDLE_NUDGE_ACTIVE_KEY) === '1');
    } catch {}

    const onCustom = (ev: Event) => {
      setActive(Boolean((ev as CustomEvent<boolean>).detail));
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === IDLE_NUDGE_ACTIVE_KEY) {
        setActive(ev.newValue === '1');
      }
    };
    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'IDLE_NUDGE_CHANGED') {
          setActive(Boolean(msg.active));
        }
      };
    }

    window.addEventListener('grindboard-idle-nudge', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('grindboard-idle-nudge', onCustom);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  return active;
}

export function useWallpaperOccluded(): boolean {
  const [occluded, setOccluded] = useState(false);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    return subscribeWallpaperOccluded(setOccluded);
  }, []);

  return occluded;
}
