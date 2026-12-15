'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { getLocalDateString } from '@/utils/date';
import { useDashboardStore } from '@/store/dashboardStore';
import { rehydrateDashboardFromLocalOnly } from '@/store/dashboardStore/sync';
import {
  DEFAULT_OVERLAY_WIDGETS,
  OVERLAY_BROADCAST_CHANNEL,
  OVERLAY_SNAPSHOT_STORAGE_KEY,
  OVERLAY_WIDGETS_STORAGE_KEY,
  OverlayCommand,
  OverlayDashboardSnapshot,
  OverlayInteractiveRect,
  OverlayWidgetsConfig,
  broadcastOverlayMessage,
  isTauriDesktop,
  normalizeOverlayWidgetsConfig,
  readOverlaySnapshot,
  readOverlayWidgetsConfig,
  resolveCompanionScreenPos,
  tauriInvoke,
  useCompanionOverlayLayout,
  useTopPillLayout,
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

export default function OverlayPage() {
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
  const [isTasksModalOpen, setIsTasksModalOpen] = useState(false);
  const [isTimetableModalOpen, setIsTimetableModalOpen] = useState(false);
  const [isLeaderboardModalOpen, setIsLeaderboardModalOpen] = useState(false);

  const isNotesOpen = useDashboardStore((s) => s.isNotesOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);

  const shrinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevExpandedAnyRef = useRef(false);
  const lastSentLayoutSigRef = useRef<string>('');
  const isNotesInteractingRef = useRef(false);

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

    void loadBounds();
    broadcastOverlayMessage({ type: 'REQUEST_SNAPSHOT' });

    const onStorage = (e: StorageEvent) => {
      if (e.key === OVERLAY_WIDGETS_STORAGE_KEY && e.newValue) {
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
        if (msg?.type === 'DASHBOARD_SNAPSHOT') {
          setSnapshot(msg.snapshot);
        } else if (msg?.type === 'OVERLAY_CONFIG_UPDATED') {
          setConfig(normalizeOverlayWidgetsConfig(msg.config));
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
    isStatsOpen ||
    isSettingsOpen ||
    isTasksModalOpen ||
    isTimetableModalOpen ||
    isLeaderboardModalOpen;
  const isFloatingNotesOnly = isNotesOpen && !isAnyFullModalOpen;
  const isScrollableDialogOpen =
    isNotesOpen ||
    isStatsOpen ||
    isSettingsOpen ||
    isTasksModalOpen ||
    isTimetableModalOpen ||
    isLeaderboardModalOpen;

  const syncLayoutToTauri = useCallback(() => {
    if (!isTauriDesktop()) return;
    const dpr = window.devicePixelRatio || 1;
    const workCssW = Math.max(320, Math.round(workAreaPhys.w / dpr));
    const workCssH = Math.max(240, Math.round(workAreaPhys.h / dpr));
    const pad = 10;

    const emitLayoutIfChanged = (
      x: number,
      y: number,
      width: number,
      height: number,
      rects: OverlayInteractiveRect[],
    ) => {
      const sig = `${x},${y},${width},${height}|${rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';')}`;
      if (sig === lastSentLayoutSigRef.current) return;
      lastSentLayoutSigRef.current = sig;
      void tauriInvoke('update_overlay_layout', { x, y, width, height, rects });
    };

    if (isAnyFullModalOpen) {
      const modalCssW = Math.min(1040, Math.round(workCssW * 0.92));
      const modalCssH = Math.min(860, Math.round(workCssH * 0.88));
      const modalCssX = Math.max(0, Math.round((workCssW - modalCssW) / 2));
      const modalCssY = Math.max(0, Math.round((workCssH - modalCssH) / 2));
      const modalPhysX = workAreaPhys.x + Math.round(modalCssX * dpr);
      const modalPhysY = workAreaPhys.y + Math.round(modalCssY * dpr);
      const modalPhysW = Math.max(320, Math.round(modalCssW * dpr));
      const modalPhysH = Math.max(240, Math.round(modalCssH * dpr));
      setWindowOriginCss((prev) =>
        prev.x === modalCssX && prev.y === modalCssY ? prev : { x: modalCssX, y: modalCssY },
      );
      emitLayoutIfChanged(modalPhysX, modalPhysY, modalPhysW, modalPhysH, [
        {
          x: modalPhysX,
          y: modalPhysY,
          width: modalPhysW,
          height: modalPhysH,
        },
      ]);
      return;
    }

    const useFullSpan =
      isAnyDragging || isCompanionRadialMenuOpen || isFloatingNotesOnly || isNotesInteractingRef.current;
    const originOffsetX = useFullSpan ? 0 : windowOriginCss.x;
    const originOffsetY = useFullSpan ? 0 : windowOriginCss.y;

    const interactiveEls = Array.from(
      document.querySelectorAll<HTMLElement>('[data-overlay-interactive="true"]'),
    );

    const interactiveRects: OverlayInteractiveRect[] = [];
    let minCssX = Infinity;
    let minCssY = Infinity;
    let maxCssX = -Infinity;
    let maxCssY = -Infinity;

    for (const el of interactiveEls) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const absCssX = originOffsetX + rect.left;
      const absCssY = originOffsetY + rect.top;
      const left = Math.max(0, Math.floor(absCssX - pad));
      const top = Math.max(0, Math.floor(absCssY - pad));
      const right = Math.min(workCssW, Math.ceil(absCssX + rect.width + pad));
      const bottom = Math.min(workCssH, Math.ceil(absCssY + rect.height + pad));

      if (right > left && bottom > top) {
        minCssX = Math.min(minCssX, left);
        minCssY = Math.min(minCssY, top);
        maxCssX = Math.max(maxCssX, right);
        maxCssY = Math.max(maxCssY, bottom);

        interactiveRects.push({
          x: workAreaPhys.x + Math.round(left * dpr),
          y: workAreaPhys.y + Math.round(top * dpr),
          width: Math.round((right - left) * dpr),
          height: Math.round((bottom - top) * dpr),
        });
      }
    }

    // While actively dragging/resizing floating Notes, allow pointer capture across full work area
    if (isNotesInteractingRef.current) {
      setWindowOriginCss((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      emitLayoutIfChanged(workAreaPhys.x, workAreaPhys.y, workAreaPhys.w, workAreaPhys.h, [
        {
          x: workAreaPhys.x,
          y: workAreaPhys.y,
          width: workAreaPhys.w,
          height: workAreaPhys.h,
        },
      ]);
      return;
    }

    // During drag, radial menu, or idle floating Notes, span transparent HWND across work area with ONLY widget rects clickable
    if (useFullSpan) {
      setWindowOriginCss((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      emitLayoutIfChanged(workAreaPhys.x, workAreaPhys.y, workAreaPhys.w, workAreaPhys.h, interactiveRects);
      return;
    }

    if (!Number.isFinite(minCssX)) {
      return;
    }

    // When only Top Pill is enabled (no Companion), size overlay tightly around the pill so it never spans full screen
    const useTightOrigin = config.topPill && !config.companion;
    const nextOriginX = useTightOrigin ? minCssX : 0;
    const nextOriginY = useTightOrigin ? minCssY : 0;
    if (windowOriginCss.x !== nextOriginX || windowOriginCss.y !== nextOriginY) {
      setWindowOriginCss({ x: nextOriginX, y: nextOriginY });
    }

    const nextWinPhysX = workAreaPhys.x + Math.round(nextOriginX * dpr);
    const nextWinPhysY = workAreaPhys.y + Math.round(nextOriginY * dpr);
    const nextWinPhysW = Math.max(1, Math.min(workAreaPhys.w, Math.round((maxCssX - nextOriginX) * dpr)));
    const nextWinPhysH = Math.max(1, Math.min(workAreaPhys.h, Math.round((maxCssY - nextOriginY) * dpr)));

    emitLayoutIfChanged(nextWinPhysX, nextWinPhysY, nextWinPhysW, nextWinPhysH, interactiveRects);
  }, [config.companion, config.topPill, isAnyDragging, isAnyFullModalOpen, isCompanionRadialMenuOpen, isFloatingNotesOnly, windowOriginCss.x, windowOriginCss.y, workAreaPhys]);

  // Allow keyboard / wheel / Escape inside full overlay modals, restore WS_EX_NOACTIVATE on close
  useEffect(() => {
    if (!isTauriDesktop()) return;
    if (isScrollableDialogOpen) {
      void tauriInvoke('set_overlay_focusable', { focusable: true });
    } else if (!isAnyFullModalOpen && !isPillExpanded) {
      void tauriInvoke('set_overlay_focusable', { focusable: false });
    }
  }, [isScrollableDialogOpen, isAnyFullModalOpen, isPillExpanded]);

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

    if (wasExpanded && !expandedAny) {
      shrinkTimerRef.current = setTimeout(() => {
        syncLayoutToTauri();
      }, 320);
    }

    return () => {
      cancelAnimationFrame(raf);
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

  // Observe widget & popover resizes (only when interactive elements mount/unmount or change size)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    let lastCount = -1;
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => syncLayoutToTauri());
    };
    const resizeObs = new ResizeObserver(scheduleSync);
    const observeAll = () => {
      const els = document.querySelectorAll<HTMLElement>('[data-overlay-interactive="true"]');
      resizeObs.disconnect();
      els.forEach((el) => resizeObs.observe(el));
      return els.length;
    };
    lastCount = observeAll();
    const mutObs = new MutationObserver((mutations) => {
      // Skip pure text/attribute mutations inside existing nodes (e.g., 1s timer ticks)
      const hasAddedOrRemovedElements = mutations.some(
        (m) => m.addedNodes.length > 0 || m.removedNodes.length > 0,
      );
      if (!hasAddedOrRemovedElements) return;
      const nextCount = observeAll();
      if (nextCount !== lastCount) {
        lastCount = nextCount;
        scheduleSync();
      }
    });
    mutObs.observe(document.body, { childList: true, subtree: true });
    const onNotesDragState = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
      isNotesInteractingRef.current = active;
      scheduleSync();
    };
    window.addEventListener('grindboard-overlay-rects-dirty', scheduleSync);
    window.addEventListener('grindboard-notes-drag-state', onNotesDragState);
    return () => {
      cancelAnimationFrame(frame);
      resizeObs.disconnect();
      mutObs.disconnect();
      window.removeEventListener('grindboard-overlay-rects-dirty', scheduleSync);
      window.removeEventListener('grindboard-notes-drag-state', onNotesDragState);
    };
  }, [config, syncLayoutToTauri]);

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const workCssW = Math.max(320, Math.round(workAreaPhys.w / dpr));
  const workCssH = Math.max(240, Math.round(workAreaPhys.h / dpr));
  const activeOrigin = isAnyDragging || isCompanionRadialMenuOpen || isFloatingNotesOnly ? { x: 0, y: 0 } : windowOriginCss;

  const activePillDx = pillDragPreview ? pillDragPreview.dx : topPillLayout.dx;
  const activePillY = pillDragPreview ? pillDragPreview.y : topPillLayout.y;

  const { x: compX, y: compY } = resolveCompanionScreenPos(companionLayout, workCssW, workCssH);

  return (
    <main
      onFocusCapture={(e) => {
        if (isTauriDesktop() && isEditableElement(e.target)) {
          void tauriInvoke('set_overlay_focusable', { focusable: true });
        }
      }}
      onBlurCapture={(e) => {
        if (!isTauriDesktop() || isScrollableDialogOpen) return;
        if (isEditableElement(e.target) && !isEditableElement(e.relatedTarget)) {
          void tauriInvoke('set_overlay_focusable', { focusable: false });
        }
      }}
      className="relative w-screen h-screen bg-transparent overflow-hidden pointer-events-none"
    >
      {config.topPill && !isAnyFullModalOpen && (
        <div
          style={{
            left: Math.round(workCssW / 2) + activePillDx - activeOrigin.x,
            top: activePillY - activeOrigin.y,
            transform: 'translateX(-50%)',
          }}
          className="fixed z-30 pointer-events-none"
        >
          <DynamicTopFloatingPill
            isOverlayMode={true}
            overlayTodayMins={snapshot.todayMins}
            overlayTimerEndAt={snapshot.timerEndAt}
            overlayTimerPausedLeft={snapshot.timerPausedLeft}
            overlayStopwatchStartTime={snapshot.stopwatchStartTime}
            overlayStopwatchPausedSecs={snapshot.stopwatchPausedSecs}
            overlayAlarmPlaying={snapshot.isAlarmPlaying}
            onExpandChange={setIsPillExpanded}
            onDragStateChange={setIsPillDragging}
            onDragPreviewChange={setPillDragPreview}
            workAreaWidthCss={workCssW}
            workAreaHeightCss={workCssH}
          />
        </div>
      )}

      {config.companion && (
        <div
          style={{
            left: compX - activeOrigin.x,
            top: compY - activeOrigin.y,
          }}
          className={`fixed ${isAnyFullModalOpen ? 'z-40' : 'z-30'} pointer-events-none`}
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
              syncLayoutToTauri();
              setTimeout(() => syncLayoutToTauri(), 540);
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

      {(isScrollableDialogOpen || isNotesOpen || isStatsOpen || isSettingsOpen) && (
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
