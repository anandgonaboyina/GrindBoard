'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { getLocalDateString } from '@/utils/date';
import { useDashboardStore } from '@/store/dashboardStore';
import { rehydrateDashboardFromLocalOnly } from '@/store/dashboardStore/sync';
import { ensureGlobalFilePickerListeners, isFilePickerActive } from '@/lib/filePickerGuard';
import {
  DEFAULT_OVERLAY_WIDGETS,
  OVERLAY_BROADCAST_CHANNEL,
  OVERLAY_DASHBOARD_READY_KEY,
  OVERLAY_SNAPSHOT_STORAGE_KEY,
  OVERLAY_WIDGETS_STORAGE_KEY,
  OverlayCommand,
  OverlayDashboardSnapshot,
  OverlayInteractiveRect,
  OverlayWidgetsConfig,
  SHARED_MODALS_STATE_KEY,
  SharedOverlayModalsState,
  broadcastOverlayMessage,
  hasAnySharedOverlayModalOpen,
  isTauriDesktop,
  normalizeOverlayWidgetsConfig,
  pickSharedOverlayModalsState,
  readOverlaySnapshot,
  readOverlayWidgetsConfig,
  readSharedOverlayModalsState,
  resolveCompanionScreenPos,
  sharedModalsEqual,
  tauriInvoke,
  useCompanionOverlayLayout,
  useDesktopOverlayVisibility,
  useTopPillLayout,
  writeSharedOverlayModalsState,
} from '@/lib/desktopOverlay';

const DynamicTopFloatingPill = dynamic(
  () => import('@/components/BigClock').then((m) => m.TopFloatingPill),
  { ssr: false },
);

const DynamicGrindBot = dynamic(() => import('@/components/GrindBot'), {
  ssr: false,
});

const DynamicOverlayFullModals = dynamic(
  () => import('@/components/overlay/OverlayFullModals'),
  { ssr: false },
);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function readInitialSnapshotFromDashboardStorage(): OverlayDashboardSnapshot {
  const existing = readOverlaySnapshot();
  if (existing) return existing;

  let st: Record<string, any> = {};
  if (typeof window !== 'undefined') {
    try {
      const persisted = localStorage.getItem('dashboard-storage');
      if (persisted) {
        const parsed = JSON.parse(persisted);
        st = parsed?.state || parsed || {};
      }
    } catch {}
  }

  const today = getLocalDateString();
  const pausedSw =
    typeof window !== 'undefined'
      ? parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0
      : 0;

  return {
    timerEndAt: st.timerEndAt ?? null,
    timerPausedLeft: st.timerPausedLeft ?? null,
    timerInitialMins: st.timerInitialMins ?? null,
    stopwatchStartTime: st.stopwatchStartTime ?? null,
    stopwatchPausedSecs: pausedSw,
    isAlarmPlaying: false,
    isIntervalRinging: false,
    todayMins: st.history?.[today] || 0,
    isHidden: Boolean(st.isHidden),
    isPanicHidden: Boolean(st.isPanicHidden),
    grindBotSkin: st.grindBotSkin || 'orb',
    grindBotDailyFocusGoalMins: st.grindBotDailyFocusGoalMins || 240,
    pendingTargetsCount: 0,
    updatedAt: Date.now(),
  };
}

function readIsDashboardAuthorizedReady(): boolean {
  if (typeof window === 'undefined') return false;
  const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
  if (!token || token === 'null') return false;
  return localStorage.getItem(OVERLAY_DASHBOARD_READY_KEY) === '1';
}

export default function OverlayPage() {
  const [isDashboardReady, setIsDashboardReady] = useState(false);
  const [config, setConfig] = useState<OverlayWidgetsConfig>(DEFAULT_OVERLAY_WIDGETS);
  const [snapshot, setSnapshot] = useState<OverlayDashboardSnapshot>(
    readInitialSnapshotFromDashboardStorage,
  );
  const [workAreaPhys, setWorkAreaPhys] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  }>({ x: 0, y: 0, w: 1920, h: 1040 });
  const [windowOriginCss, setWindowOriginCss] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [topPillLayout] = useTopPillLayout();
  const [companionLayout] = useCompanionOverlayLayout();
  const [pillDragPreview, setPillDragPreview] = useState<{ dx: number; y: number } | null>(null);
  const [isPillDragging, setIsPillDragging] = useState(false);
  const [isCompanionDragging, setIsCompanionDragging] = useState(false);
  const [isPillExpanded, setIsPillExpanded] = useState(false);
  const [isCompanionFullscreen, setIsCompanionFullscreen] = useState(false);
  const [isCompanionRadialMenuOpen, setIsCompanionRadialMenuOpen] = useState(false);

  const isTasksModalOpen = useDashboardStore((s) => s.isTasksModalOpen);
  const setIsTasksModalOpen = useDashboardStore((s) => s.setIsTasksModalOpen);
  const isTimetableModalOpen = useDashboardStore((s) => s.isTimetableModalOpen);
  const setIsTimetableModalOpen = useDashboardStore((s) => s.setIsTimetableModalOpen);
  const isLeaderboardModalOpen = useDashboardStore((s) => s.isLeaderboardModalOpen);
  const setIsLeaderboardModalOpen = useDashboardStore((s) => s.setIsLeaderboardModalOpen);
  const isNotesOpen = useDashboardStore((s) => s.isNotesOpen);
  const isPlansOpen = useDashboardStore((s) => s.isPlansOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);
  const isNewsOpen = useDashboardStore((s) => s.isNewsOpen);
  const { plainDesktop } = useDesktopOverlayVisibility();

  const lastSyncedModalsRef = useRef<SharedOverlayModalsState>(
    pickSharedOverlayModalsState(useDashboardStore.getState()),
  );

  const shrinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevExpandedAnyRef = useRef(false);
  const lastSentLayoutSigRef = useRef<string>('');
  const isNotesInteractingRef = useRef(false);
  const isIdleSlidingRef = useRef(false);
  const idleSlideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFocusStateRef = useRef<boolean | null>(null);
  const blurCheckRafRef = useRef<number | null>(null);

  // Ensure completely transparent html/body with zero scrollbars
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
      document.body.style.overflow = 'hidden';
      document.body.style.margin = '0';
    }

    setConfig(readOverlayWidgetsConfig());
    setSnapshot(readInitialSnapshotFromDashboardStorage());

    const loadBounds = async () => {
      const dpr = window.devicePixelRatio || 1;
      let wa = {
        x: 0,
        y: 0,
        w: Math.round(window.screen.availWidth * dpr),
        h: Math.round(window.screen.availHeight * dpr),
      };
      if (isTauriDesktop()) {
        const rustCfg = await tauriInvoke<OverlayWidgetsConfig>('get_overlay_widgets');
        if (rustCfg) setConfig(normalizeOverlayWidgetsConfig(rustCfg));
        const bounds = await tauriInvoke<[number, number, number, number]>(
          'get_primary_work_area_bounds',
        );
        if (Array.isArray(bounds) && bounds.length === 4) {
          wa = { x: bounds[0], y: bounds[1], w: bounds[2], h: bounds[3] };
        }
      }
      setWorkAreaPhys(wa);
    };

    ensureGlobalFilePickerListeners();
    setIsDashboardReady(readIsDashboardAuthorizedReady());
    void loadBounds();
    broadcastOverlayMessage({ type: 'REQUEST_SNAPSHOT' });

    const applyRemoteModals = (remote: SharedOverlayModalsState) => {
      const prevSettingsOpen = Boolean(lastSyncedModalsRef.current?.isSettingsOpen);
      lastSyncedModalsRef.current = remote;
      const patch: Record<string, any> = {
        isNotesOpen: remote.isNotesOpen,
        isPlansOpen: remote.isPlansOpen,
        isStatsOpen: remote.isStatsOpen,
        isSettingsOpen: remote.isSettingsOpen,
        isTasksModalOpen: remote.isTasksModalOpen,
        isTimetableModalOpen: remote.isTimetableModalOpen,
        isLeaderboardModalOpen: remote.isLeaderboardModalOpen,
        isNewsOpen: remote.isNewsOpen,
        viewingFriend: remote.viewingFriend,
      };
      // Only adopt remote settingsActiveTab when opening Settings from the other window — never yank back an active tab switch!
      if (!prevSettingsOpen && remote.isSettingsOpen && remote.settingsActiveTab) {
        patch.settingsActiveTab = remote.settingsActiveTab;
        patch.connectInitialTab = remote.connectInitialTab;
      }
      useDashboardStore.setState(patch);
      if (remote.isNotesOpen) {
        void import('@/store/noteStore').then((m) => m.useNoteStore.persist.rehydrate());
      }
      if (remote.isTasksModalOpen) {
        void import('@/store/taskStore').then((m) => m.useTaskStore.persist.rehydrate());
      }
      if (remote.isTimetableModalOpen) {
        void import('@/store/timetableStore').then((m) => m.useTimetableStore.persist.rehydrate());
      }
    };

    const initialShared = readSharedOverlayModalsState();
    if (initialShared) {
      applyRemoteModals(initialShared);
    }

    const unsubModals = useDashboardStore.subscribe((state) => {
      const next = pickSharedOverlayModalsState(state);
      if (sharedModalsEqual(lastSyncedModalsRef.current, next)) return;
      lastSyncedModalsRef.current = next;
      writeSharedOverlayModalsState(next, 'overlay');
      if (isTauriDesktop()) {
        // Plain static HWND_TOPMOST overlay hosts Focus Pill, Companion, Notes & RoadmapNotes cleanly
        void tauriInvoke('set_overlay_modals_open', { open: hasAnySharedOverlayModalOpen(next) });
      }
    });

    const onStorage = (e: StorageEvent) => {
      if (e.key === OVERLAY_DASHBOARD_READY_KEY || e.key === 'dashboard_sync_token' || e.key === 'token') {
        setIsDashboardReady(readIsDashboardAuthorizedReady());
      } else if (e.key === SHARED_MODALS_STATE_KEY) {
        const remote = readSharedOverlayModalsState();
        if (remote && !sharedModalsEqual(lastSyncedModalsRef.current, remote)) {
          applyRemoteModals(remote);
        }
      } else if (e.key === OVERLAY_WIDGETS_STORAGE_KEY && e.newValue) {
        try {
          setConfig(normalizeOverlayWidgetsConfig(JSON.parse(e.newValue)));
        } catch {}
      } else if (e.key === OVERLAY_SNAPSHOT_STORAGE_KEY && e.newValue) {
        try {
          setSnapshot(JSON.parse(e.newValue));
        } catch {}
      } else if (e.key === 'dashboard-storage') {
        void rehydrateDashboardFromLocalOnly();
      } else if (e.key === 'notes-storage') {
        void import('@/store/noteStore').then((m) => m.useNoteStore.persist.rehydrate());
      } else if (e.key === 'tasks-storage') {
        void import('@/store/taskStore').then((m) => m.useTaskStore.persist.rehydrate());
      } else if (e.key === 'timetable-storage') {
        void import('@/store/timetableStore').then((m) => m.useTimetableStore.persist.rehydrate());
      }
    };
    window.addEventListener('storage', onStorage);

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'DASHBOARD_READY_CHANGED') {
          setIsDashboardReady(Boolean(msg.ready) && readIsDashboardAuthorizedReady());
        } else if (msg?.type === 'DASHBOARD_SNAPSHOT') {
          setSnapshot(msg.snapshot);
        } else if (msg?.type === 'OVERLAY_CONFIG_UPDATED') {
          setConfig(normalizeOverlayWidgetsConfig(msg.config));
        } else if (msg?.type === 'SHARED_MODALS_SYNC') {
          if (msg.sender !== 'overlay') {
            applyRemoteModals(msg.state);
          }
        } else if (msg?.type === 'STORE_REHYDRATE') {
          if (msg.target === 'notes') {
            void import('@/store/noteStore').then((m) => m.useNoteStore.persist.rehydrate());
          } else if (msg.target === 'tasks') {
            void import('@/store/taskStore').then((m) => m.useTaskStore.persist.rehydrate());
          } else if (msg.target === 'timetable') {
            void import('@/store/timetableStore').then((m) => m.useTimetableStore.persist.rehydrate());
          } else {
            void rehydrateDashboardFromLocalOnly();
          }
        }
      };
    }

    return () => {
      unsubModals();
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  // Pre-warm Notes chunk in background so opening Notes from Companion feels instant
  useEffect(() => {
    const t = setTimeout(() => {
      void import('@/components/NotesManager');
    }, 1200);
    return () => clearTimeout(t);
  }, []);

  const isAnyDragging = isPillDragging || isCompanionDragging;
  const isAnyFullModalOpen =
    isCompanionFullscreen ||
    isPlansOpen ||
    isStatsOpen ||
    isSettingsOpen ||
    isNewsOpen ||
    isTasksModalOpen ||
    isTimetableModalOpen ||
    isLeaderboardModalOpen;
  const isFloatingNotesOnly = isNotesOpen && !isAnyFullModalOpen;
  const isScrollableDialogOpen =
    isNotesOpen ||
    isPlansOpen ||
    isStatsOpen ||
    isSettingsOpen ||
    isNewsOpen ||
    isTasksModalOpen ||
    isTimetableModalOpen ||
    isLeaderboardModalOpen;

  const syncLayoutToTauri = useCallback(() => {
    if (!isTauriDesktop()) return;
    const dpr = window.devicePixelRatio || 1;
    const workCssW = Math.max(320, Math.round(workAreaPhys.w / dpr));
    const workCssH = Math.max(240, Math.round(workAreaPhys.h / dpr));
    const pad = 16;

    const emitLayoutIfChanged = (
      x: number,
      y: number,
      width: number,
      height: number,
      rects: OverlayInteractiveRect[],
      visualRects: OverlayInteractiveRect[] = rects,
    ) => {
      const sig = `${x},${y},${width},${height}|${rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';')}|V:${visualRects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';')}`;
      if (sig === lastSentLayoutSigRef.current) return;
      lastSentLayoutSigRef.current = sig;
      void tauriInvoke('update_overlay_layout', {
        x,
        y,
        width,
        height,
        rects,
        visual_rects: visualRects,
      });
    };

    if (!isDashboardReady) {
      emitLayoutIfChanged(workAreaPhys.x, workAreaPhys.y, 1, 1, [], []);
      return;
    }

    const useFullSpan =
      isAnyFullModalOpen ||
      isAnyDragging ||
      !topPillLayout.locked ||
      isIdleSlidingRef.current ||
      isPillExpanded ||
      isCompanionRadialMenuOpen ||
      isFloatingNotesOnly ||
      isNotesInteractingRef.current;
    const originOffsetX = useFullSpan ? 0 : windowOriginCss.x;
    const originOffsetY = useFullSpan ? 0 : windowOriginCss.y;

    const toPhysRects = (els: HTMLElement[], expandPad: number) => {
      const out: OverlayInteractiveRect[] = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const absCssX = originOffsetX + rect.left;
        const absCssY = originOffsetY + rect.top;
        const left = Math.max(0, Math.floor(absCssX - expandPad));
        const top = Math.max(0, Math.floor(absCssY - expandPad));
        const right = Math.min(workCssW, Math.ceil(absCssX + rect.width + expandPad));
        const bottom = Math.min(workCssH, Math.ceil(absCssY + rect.height + expandPad));
        if (right > left && bottom > top) {
          minX = Math.min(minX, left);
          minY = Math.min(minY, top);
          maxX = Math.max(maxX, right);
          maxY = Math.max(maxY, bottom);
          out.push({
            x: workAreaPhys.x + Math.round(left * dpr),
            y: workAreaPhys.y + Math.round(top * dpr),
            width: Math.round((right - left) * dpr),
            height: Math.round((bottom - top) * dpr),
          });
        }
      }
      return { out, minX, minY, maxX, maxY };
    };

    const interactiveEls = Array.from(
      document.querySelectorAll<HTMLElement>('[data-overlay-interactive="true"]'),
    );
    const visualOnlyEls = Array.from(
      document.querySelectorAll<HTMLElement>('[data-overlay-visual="true"]'),
    );

    const { out: interactiveRects, minX, minY, maxX, maxY } = toPhysRects(interactiveEls, pad);
    const { out: visualExtraRects } = toPhysRects(visualOnlyEls, 12);
    const visualRects = [...interactiveRects, ...visualExtraRects];

    // While actively dragging/resizing Notes or dragging Companion/Pill or sliding for Idle Quote, keep Win32 SetWindowRgn unclipped so no child gets sliced mid-motion
    if (isNotesInteractingRef.current || isAnyDragging || isIdleSlidingRef.current) {
      const fullRect = {
        x: workAreaPhys.x,
        y: workAreaPhys.y,
        width: workAreaPhys.w,
        height: workAreaPhys.h,
      };
      setWindowOriginCss((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      emitLayoutIfChanged(
        workAreaPhys.x,
        workAreaPhys.y,
        workAreaPhys.w,
        workAreaPhys.h,
        isNotesInteractingRef.current || isAnyDragging ? [fullRect] : interactiveRects,
        [fullRect],
      );
      return;
    }

    // During drag, radial menu, modals, or idle floating Notes, span transparent HWND across work area while clipping hit-test/region strictly to active cards
    if (useFullSpan) {
      setWindowOriginCss((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      emitLayoutIfChanged(
        workAreaPhys.x,
        workAreaPhys.y,
        workAreaPhys.w,
        workAreaPhys.h,
        interactiveRects,
        visualRects,
      );
      return;
    }

    if (!Number.isFinite(minX)) {
      emitLayoutIfChanged(workAreaPhys.x, workAreaPhys.y, 1, 1, [], []);
      return;
    }

    // When only Top Pill is enabled (no Companion), size overlay tightly around the pill so it never spans full screen
    const useTightOrigin = config.topPill && !config.companion;
    const nextOriginX = useTightOrigin ? minX : 0;
    const nextOriginY = useTightOrigin ? minY : 0;
    if (windowOriginCss.x !== nextOriginX || windowOriginCss.y !== nextOriginY) {
      setWindowOriginCss({ x: nextOriginX, y: nextOriginY });
    }

    const nextWinPhysX = workAreaPhys.x + Math.round(nextOriginX * dpr);
    const nextWinPhysY = workAreaPhys.y + Math.round(nextOriginY * dpr);
    const nextWinPhysW = Math.max(1, Math.min(workAreaPhys.w, Math.round((maxX - nextOriginX) * dpr)));
    const nextWinPhysH = Math.max(1, Math.min(workAreaPhys.h, Math.round((maxY - nextOriginY) * dpr)));

    emitLayoutIfChanged(nextWinPhysX, nextWinPhysY, nextWinPhysW, nextWinPhysH, interactiveRects, visualRects);
  }, [config.companion, config.topPill, isAnyDragging, isAnyFullModalOpen, isCompanionRadialMenuOpen, isDashboardReady, isFloatingNotesOnly, isPillExpanded, topPillLayout.locked, windowOriginCss.x, windowOriginCss.y, workAreaPhys]);

  const syncOverlayFocusable = useCallback((focusable: boolean) => {
    if (!isTauriDesktop()) return;
    if (lastFocusStateRef.current === focusable) return;
    lastFocusStateRef.current = focusable;
    void tauriInvoke('set_overlay_focusable', { focusable });
  }, []);

  // Allow keyboard / wheel / Escape inside full overlay modals, restore WS_EX_NOACTIVATE on close
  useEffect(() => {
    if (!isTauriDesktop()) return;
    if (isScrollableDialogOpen) {
      syncOverlayFocusable(true);
    } else if (!isAnyFullModalOpen && !isPillExpanded && !isEditableElement(document.activeElement)) {
      syncOverlayFocusable(false);
    }
  }, [isScrollableDialogOpen, isAnyFullModalOpen, isPillExpanded, syncOverlayFocusable]);

  // Schedule layout measurement & resize immediately on expand, and slightly after collapse animation
  useEffect(() => {
    if (shrinkTimerRef.current) {
      clearTimeout(shrinkTimerRef.current);
      shrinkTimerRef.current = null;
    }
    const expandedAny = isPillExpanded || isAnyFullModalOpen;
    const wasExpanded = prevExpandedAnyRef.current;
    prevExpandedAnyRef.current = expandedAny;

    const raf = requestAnimationFrame(() => syncLayoutToTauri());
    const expandTimers: ReturnType<typeof setTimeout>[] = [];

    if (expandedAny && !wasExpanded) {
      expandTimers.push(setTimeout(() => syncLayoutToTauri(), 160));
      expandTimers.push(setTimeout(() => syncLayoutToTauri(), 340));
    }

    if (wasExpanded && !expandedAny) {
      shrinkTimerRef.current = setTimeout(() => {
        syncLayoutToTauri();
      }, 320);
    }

    return () => {
      cancelAnimationFrame(raf);
      expandTimers.forEach(clearTimeout);
      if (shrinkTimerRef.current) clearTimeout(shrinkTimerRef.current);
    };
  }, [
    config,
    topPillLayout,
    companionLayout,
    pillDragPreview,
    isPillExpanded,
    isAnyFullModalOpen,
    isCompanionRadialMenuOpen,
    isFloatingNotesOnly,
    isAnyDragging,
    syncLayoutToTauri,
  ]);

  // Observe widget & popover resizes (and element mount/unmount transitions, ignoring 1s text ticks)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => syncLayoutToTauri());
    };
    const resizeObs = new ResizeObserver(scheduleSync);
    const observeAll = () => {
      const els = document.querySelectorAll<HTMLElement>(
        '[data-overlay-interactive="true"], [data-overlay-visual="true"]',
      );
      resizeObs.disconnect();
      els.forEach((el) => resizeObs.observe(el));
    };
    observeAll();
    const hasElementNodes = (list: NodeList) => {
      for (let i = 0; i < list.length; i++) {
        if (list[i].nodeType === 1) return true;
      }
      return false;
    };
    const mutObs = new MutationObserver((mutations) => {
      const hasAddedOrRemovedElements = mutations.some(
        (m) => hasElementNodes(m.addedNodes) || hasElementNodes(m.removedNodes),
      );
      if (!hasAddedOrRemovedElements) return;
      observeAll();
      scheduleSync();
    });
    mutObs.observe(document.body, { childList: true, subtree: true });
    const onNotesDragState = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
      isNotesInteractingRef.current = active;
      scheduleSync();
    };
    const onOutsideClick = () => {
      if (isFilePickerActive()) return;
      // Close all Companion menus/modals and Top Pill drawer except floating Notes when clicking outside onto background/other apps
      setIsPillExpanded(false);
      setIsCompanionRadialMenuOpen(false);
      useDashboardStore.setState((s) =>
        s.isGrindBotOpen ||
        s.isStatsOpen ||
        s.isSettingsOpen ||
        s.isNewsOpen ||
        s.isTasksModalOpen ||
        s.isTimetableModalOpen ||
        s.isLeaderboardModalOpen
          ? {
              isGrindBotOpen: false,
              isStatsOpen: false,
              isSettingsOpen: false,
              isNewsOpen: false,
              isTasksModalOpen: false,
              isTimetableModalOpen: false,
              isLeaderboardModalOpen: false,
              viewingFriend: null,
            }
          : s,
      );
    };
    const onRectsDirty = () => {
      lastSentLayoutSigRef.current = '';
      scheduleSync();
    };
    const onDragSafetyReset = () => {
      isNotesInteractingRef.current = false;
      isIdleSlidingRef.current = false;
      setIsPillDragging(false);
      setIsCompanionDragging(false);
      if (isTauriDesktop()) {
        void tauriInvoke('set_overlay_drag_lock', { locked: false });
      }
      scheduleSync();
    };
    window.addEventListener('grindboard-overlay-rects-dirty', onRectsDirty);
    window.addEventListener('grindboard-notes-drag-state', onNotesDragState);
    window.addEventListener('grindboard-overlay-outside-click', onOutsideClick);
    window.addEventListener('blur', onDragSafetyReset);
    return () => {
      cancelAnimationFrame(frame);
      resizeObs.disconnect();
      mutObs.disconnect();
      window.removeEventListener('grindboard-overlay-rects-dirty', onRectsDirty);
      window.removeEventListener('grindboard-notes-drag-state', onNotesDragState);
      window.removeEventListener('grindboard-overlay-outside-click', onOutsideClick);
      window.removeEventListener('blur', onDragSafetyReset);
    };
  }, [config, plainDesktop, syncLayoutToTauri]);

  // Force fresh layout emission whenever returning from plain desktop back to other apps
  useEffect(() => {
    if (!plainDesktop) {
      lastSentLayoutSigRef.current = '';
      const raf = requestAnimationFrame(() => syncLayoutToTauri());
      return () => cancelAnimationFrame(raf);
    }
  }, [plainDesktop, syncLayoutToTauri]);

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const workCssW = Math.max(320, Math.round(workAreaPhys.w / dpr));
  const workCssH = Math.max(240, Math.round(workAreaPhys.h / dpr));
  const activeOrigin =
    isAnyFullModalOpen || isAnyDragging || !topPillLayout.locked || isPillExpanded || isCompanionRadialMenuOpen || isFloatingNotesOnly
      ? { x: 0, y: 0 }
      : windowOriginCss;

  const activePillDx = pillDragPreview ? pillDragPreview.dx : topPillLayout.dx;
  const activePillY = pillDragPreview ? pillDragPreview.y : topPillLayout.y;

  const { x: compX, y: compY } = resolveCompanionScreenPos(companionLayout, workCssW, workCssH);

  if (!isDashboardReady) return null;

  return (
    <main
      onFocusCapture={(e) => {
        if (!isTauriDesktop()) return;
        if (blurCheckRafRef.current !== null) {
          cancelAnimationFrame(blurCheckRafRef.current);
          blurCheckRafRef.current = null;
        }
        if (isEditableElement(e.target)) {
          syncOverlayFocusable(true);
        }
      }}
      onBlurCapture={() => {
        if (!isTauriDesktop() || isScrollableDialogOpen || isFilePickerActive()) return;
        if (blurCheckRafRef.current !== null) cancelAnimationFrame(blurCheckRafRef.current);
        blurCheckRafRef.current = requestAnimationFrame(() => {
          blurCheckRafRef.current = null;
          if (isScrollableDialogOpen || isFilePickerActive()) return;
          const active = document.activeElement;
          const hasModal = Boolean(document.querySelector('[data-portal-modal="true"]'));
          if (!isEditableElement(active) && !hasModal) {
            syncOverlayFocusable(false);
          }
        });
      }}
      className="relative w-screen h-screen bg-transparent overflow-hidden pointer-events-none"
    >
      {config.topPill && !plainDesktop && (!snapshot.isPanicHidden && (!snapshot.isHidden || snapshot.isAlarmPlaying)) && (
        <div
          style={{
            left: Math.round(workCssW / 2) + activePillDx - activeOrigin.x,
            top: activePillY - activeOrigin.y,
            transform: 'translateX(-50%)',
          }}
          className={`fixed ${isPillExpanded ? 'z-[9800]' : 'z-[9600]'} pointer-events-none`}
        >
          <DynamicTopFloatingPill
            isOverlayMode={true}
            overlayTodayMins={snapshot.todayMins}
            overlayTimerEndAt={snapshot.timerEndAt}
            overlayTimerPausedLeft={snapshot.timerPausedLeft}
            overlayStopwatchStartTime={snapshot.stopwatchStartTime}
            overlayStopwatchPausedSecs={snapshot.stopwatchPausedSecs}
            overlayAlarmPlaying={snapshot.isAlarmPlaying}
            overlayIntervalRinging={snapshot.isIntervalRinging}
            overlayIntervalSpanMins={snapshot.intervalSpanMins ?? null}
            onExpandChange={setIsPillExpanded}
            onDragStateChange={setIsPillDragging}
            onDragPreviewChange={setPillDragPreview}
            workAreaWidthCss={workCssW}
            workAreaHeightCss={workCssH}
          />
        </div>
      )}

      {config.companion && !plainDesktop && !snapshot.isPanicHidden && !snapshot.isHidden && (
        <div
          style={{
            left: compX - activeOrigin.x,
            top: compY - activeOrigin.y,
          }}
          className={`fixed ${
            isCompanionDragging
              ? 'z-[9850]'
              : isAnyFullModalOpen
                ? 'z-40'
                : isCompanionRadialMenuOpen
                  ? 'z-[9985]'
                  : 'z-[9700]'
          } pointer-events-none`}
        >
          <DynamicGrindBot
            isOverlayMode={true}
            overlaySkin={snapshot.grindBotSkin}
            overlayTodayMins={snapshot.todayMins}
            overlayDailyGoalMins={snapshot.grindBotDailyFocusGoalMins}
            overlayPendingCount={snapshot.pendingTargetsCount}
            overlayAlarmPlaying={snapshot.isAlarmPlaying}
            overlayTimerEndAt={snapshot.timerEndAt}
            overlayStopwatchStartTime={snapshot.stopwatchStartTime}
            overlayAnchorPos={{ x: compX, y: compY }}
            overlayOriginCss={activeOrigin}
            overlayWorkAreaCss={{ width: workCssW, height: workCssH }}
            onFullscreenOverlayChange={setIsCompanionFullscreen}
            onRadialMenuOpenChange={setIsCompanionRadialMenuOpen}
            onDragActiveChange={setIsCompanionDragging}
            onIdlePointChanged={() => {
              isIdleSlidingRef.current = true;
              if (idleSlideTimerRef.current) clearTimeout(idleSlideTimerRef.current);
              syncLayoutToTauri();
              idleSlideTimerRef.current = setTimeout(() => {
                isIdleSlidingRef.current = false;
                syncLayoutToTauri();
              }, 600);
            }}
            onOpenNotes={() => {
              void import('@/store/noteStore').then((m) => m.useNoteStore.persist.rehydrate());
              useDashboardStore.setState((s) => ({ isNotesOpen: !s.isNotesOpen }));
            }}
            onOpenTasks={() => {
              void import('@/store/taskStore').then((m) => m.useTaskStore.persist.rehydrate());
              setIsTasksModalOpen(true);
            }}
            onOpenTimetable={() => {
              void import('@/store/timetableStore').then((m) => m.useTimetableStore.persist.rehydrate());
              setIsTimetableModalOpen(true);
            }}
            onOpenStats={() => {
              void rehydrateDashboardFromLocalOnly();
              useDashboardStore.setState({ isStatsOpen: true, viewingFriend: null });
            }}
            onOpenLeaderboard={() => {
              setIsLeaderboardModalOpen(true);
            }}
            onOpenSettings={() => {
              void rehydrateDashboardFromLocalOnly();
              useDashboardStore.setState({
                isSettingsOpen: true,
                settingsActiveTab: 'preferences',
                connectInitialTab: undefined,
              });
            }}
          />
        </div>
      )}

      {!snapshot.isPanicHidden && !snapshot.isHidden && (isScrollableDialogOpen || isNotesOpen || isPlansOpen || isStatsOpen || isSettingsOpen || isNewsOpen) && (
        <DynamicOverlayFullModals
          isTasksOpen={isTasksModalOpen}
          onCloseTasks={() => {
            setIsTasksModalOpen(false);
            broadcastOverlayMessage({ type: 'STORE_REHYDRATE', target: 'tasks' });
          }}
          isTimetableOpen={isTimetableModalOpen}
          onCloseTimetable={() => {
            setIsTimetableModalOpen(false);
            broadcastOverlayMessage({ type: 'STORE_REHYDRATE', target: 'timetable' });
          }}
          isLeaderboardOpen={isLeaderboardModalOpen}
          onCloseLeaderboard={() => setIsLeaderboardModalOpen(false)}
        />
      )}
    </main>
  );
}
