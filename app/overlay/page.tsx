'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { getLocalDateString } from '@/utils/date';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  DEFAULT_OVERLAY_WIDGETS,
  OVERLAY_BROADCAST_CHANNEL,
  OVERLAY_SNAPSHOT_STORAGE_KEY,
  OVERLAY_WIDGETS_STORAGE_KEY,
  OverlayCommand,
  OverlayDashboardSnapshot,
  OverlayInteractiveRect,
  OverlayWidgetKey,
  OverlayWidgetsConfig,
  broadcastOverlayMessage,
  isTauriDesktop,
  normalizeOverlayWidgetsConfig,
  readOverlaySnapshot,
  readOverlayWidgetsConfig,
  tauriInvoke,
} from '@/lib/desktopOverlay';

const DynamicTopFloatingPill = dynamic(
  () => import('@/components/BigClock').then((m) => m.TopFloatingPill),
  { ssr: false },
);

const DynamicGrindBot = dynamic(() => import('@/components/GrindBot'), {
  ssr: false,
});

const DynamicQuickToggles = dynamic(
  () => import('@/components/overlay/QuickTogglesOverlayWidget'),
  { ssr: false },
);

const OVERLAY_POSITIONS_KEY = 'grindboard_overlay_screen_positions_v2';

interface WidgetAnchorPos {
  x: number; // CSS px relative to primary work-area left
  y: number; // CSS px relative to primary work-area top
}

type SavedOverlayPositions = Record<OverlayWidgetKey, WidgetAnchorPos>;

function getDefaultPositions(workCssW: number, workCssH: number): SavedOverlayPositions {
  return {
    topPill: { x: Math.max(12, Math.round((workCssW - 320) / 2)), y: 10 },
    quickToggles: { x: Math.max(12, workCssW - 248), y: 12 },
    companion: { x: Math.max(12, workCssW - 180), y: Math.max(80, workCssH - 210) },
  };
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
  const [positions, setPositions] = useState<SavedOverlayPositions>(() =>
    getDefaultPositions(1920, 1040),
  );
  const [windowOriginCss, setWindowOriginCss] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPillExpanded, setIsPillExpanded] = useState(false);
  const [isCompanionPopoverOpen, setIsCompanionPopoverOpen] = useState(false);
  const [draggingKey, setDraggingKey] = useState<OverlayWidgetKey | null>(null);

  const topPillRef = useRef<HTMLDivElement>(null);
  const togglesRef = useRef<HTMLDivElement>(null);
  const companionRef = useRef<HTMLDivElement>(null);
  const shrinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevExpandedAnyRef = useRef(false);

  const dragSessionRef = useRef<{
    key: OverlayWidgetKey;
    startScreenX: number;
    startScreenY: number;
    origX: number;
    origY: number;
  } | null>(null);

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

    const loadBoundsAndPositions = async () => {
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
      const cssW = Math.round(wa.w / dpr);
      const cssH = Math.round(wa.h / dpr);
      const defaults = getDefaultPositions(cssW, cssH);
      try {
        const savedRaw = localStorage.getItem(OVERLAY_POSITIONS_KEY);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw) as Partial<SavedOverlayPositions>;
          setPositions({
            topPill: parsed.topPill || defaults.topPill,
            quickToggles: parsed.quickToggles || defaults.quickToggles,
            companion: parsed.companion || defaults.companion,
          });
          return;
        }
      } catch {}
      setPositions(defaults);
    };

    void loadBoundsAndPositions();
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
        void useDashboardStore.persist.rehydrate();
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
        } else if (msg?.type === 'STORE_REHYDRATE' && msg.target === 'dashboard') {
          void useDashboardStore.persist.rehydrate();
        }
      };
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  const syncLayoutToTauri = useCallback(() => {
    if (!isTauriDesktop()) return;
    const dpr = window.devicePixelRatio || 1;
    const workCssW = Math.max(320, Math.round(workAreaPhys.w / dpr));
    const workCssH = Math.max(240, Math.round(workAreaPhys.h / dpr));
    const pad = 10;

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

      const absCssX = windowOriginCss.x + rect.left;
      const absCssY = windowOriginCss.y + rect.top;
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

    // During drag, expand overlay window to full work area so widgets glide freely without edge clipping
    if (draggingKey) {
      setWindowOriginCss({ x: 0, y: 0 });
      void tauriInvoke('update_overlay_layout', {
        x: workAreaPhys.x,
        y: workAreaPhys.y,
        width: workAreaPhys.w,
        height: workAreaPhys.h,
        rects: interactiveRects,
      });
      return;
    }

    if (!Number.isFinite(minCssX)) {
      return;
    }

    const nextWinOriginCss = { x: minCssX, y: minCssY };
    const nextWinPhysX = workAreaPhys.x + Math.round(minCssX * dpr);
    const nextWinPhysY = workAreaPhys.y + Math.round(minCssY * dpr);
    const nextWinPhysW = Math.max(1, Math.round((maxCssX - minCssX) * dpr));
    const nextWinPhysH = Math.max(1, Math.round((maxCssY - minCssY) * dpr));

    setWindowOriginCss((prev) =>
      prev.x === nextWinOriginCss.x && prev.y === nextWinOriginCss.y ? prev : nextWinOriginCss,
    );

    void tauriInvoke('update_overlay_layout', {
      x: nextWinPhysX,
      y: nextWinPhysY,
      width: nextWinPhysW,
      height: nextWinPhysH,
      rects: interactiveRects,
    });
  }, [draggingKey, windowOriginCss.x, windowOriginCss.y, workAreaPhys]);

  // Schedule layout measurement & resize immediately on expand, and slightly after collapse animation
  useEffect(() => {
    if (shrinkTimerRef.current) {
      clearTimeout(shrinkTimerRef.current);
      shrinkTimerRef.current = null;
    }
    const expandedAny = isPillExpanded || isCompanionPopoverOpen;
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
    positions,
    isPillExpanded,
    isCompanionPopoverOpen,
    draggingKey,
    snapshot.isAlarmPlaying,
    snapshot.timerEndAt,
    snapshot.stopwatchStartTime,
    syncLayoutToTauri,
  ]);

  // Observe widget & popover resizes (and DOM mutations when popovers mount/unmount)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => syncLayoutToTauri());
    };
    const resizeObs = new ResizeObserver(scheduleSync);
    const observeAll = () => {
      resizeObs.disconnect();
      document
        .querySelectorAll<HTMLElement>('[data-overlay-interactive="true"]')
        .forEach((el) => resizeObs.observe(el));
    };
    observeAll();
    const mutObs = new MutationObserver(() => {
      observeAll();
      scheduleSync();
    });
    mutObs.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      resizeObs.disconnect();
      mutObs.disconnect();
    };
  }, [config, syncLayoutToTauri]);

  // Smooth screen-space dragging for any overlay widget
  const startWidgetDrag = (key: OverlayWidgetKey) => (e: React.PointerEvent) => {
    e.preventDefault();
    setDraggingKey(key);
    dragSessionRef.current = {
      key,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      origX: positions[key].x,
      origY: positions[key].y,
    };
  };

  useEffect(() => {
    if (!draggingKey) return;
    const dpr = window.devicePixelRatio || 1;
    const maxCssW = Math.max(320, Math.round(workAreaPhys.w / dpr) - 60);
    const maxCssH = Math.max(240, Math.round(workAreaPhys.h / dpr) - 60);

    const onMove = (e: PointerEvent) => {
      const sess = dragSessionRef.current;
      if (!sess) return;
      const dx = e.screenX - sess.startScreenX;
      const dy = e.screenY - sess.startScreenY;
      const nextX = Math.max(4, Math.min(maxCssW, Math.round(sess.origX + dx)));
      const nextY = Math.max(4, Math.min(maxCssH, Math.round(sess.origY + dy)));
      setPositions((prev) => ({
        ...prev,
        [sess.key]: { x: nextX, y: nextY },
      }));
    };

    const onUp = () => {
      dragSessionRef.current = null;
      setDraggingKey(null);
      setPositions((latest) => {
        try {
          localStorage.setItem(OVERLAY_POSITIONS_KEY, JSON.stringify(latest));
        } catch {}
        return latest;
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingKey, workAreaPhys.h, workAreaPhys.w]);

  const activeOrigin = draggingKey ? { x: 0, y: 0 } : windowOriginCss;

  return (
    <main className="relative w-screen h-screen bg-transparent overflow-hidden pointer-events-none">
      {config.topPill && (
        <div
          ref={topPillRef}
          style={{
            left: positions.topPill.x - activeOrigin.x,
            top: positions.topPill.y - activeOrigin.y,
          }}
          className="fixed z-30 pointer-events-auto"
        >
          <DynamicTopFloatingPill
            isOverlayMode={true}
            overlayTodayMins={snapshot.todayMins}
            overlayTimerEndAt={snapshot.timerEndAt}
            overlayTimerPausedLeft={snapshot.timerPausedLeft}
            overlayStopwatchStartTime={snapshot.stopwatchStartTime}
            overlayStopwatchPausedSecs={snapshot.stopwatchPausedSecs}
            overlayAlarmPlaying={snapshot.isAlarmPlaying}
            onDragHandlePointerDown={startWidgetDrag('topPill')}
            onExpandChange={setIsPillExpanded}
          />
        </div>
      )}

      {config.quickToggles && (
        <div
          ref={togglesRef}
          style={{
            left: positions.quickToggles.x - activeOrigin.x,
            top: positions.quickToggles.y - activeOrigin.y,
          }}
          className="fixed z-20 pointer-events-auto"
        >
          <DynamicQuickToggles
            snapshot={snapshot}
            onDragHandlePointerDown={startWidgetDrag('quickToggles')}
          />
        </div>
      )}

      {config.companion && (
        <div
          ref={companionRef}
          style={{
            left: positions.companion.x - activeOrigin.x,
            top: positions.companion.y - activeOrigin.y,
          }}
          className="fixed z-30 pointer-events-auto"
        >
          <DynamicGrindBot
            isOverlayMode={true}
            overlaySkin={snapshot.grindBotSkin}
            overlayTodayMins={snapshot.todayMins}
            overlayDailyGoalMins={snapshot.grindBotDailyFocusGoalMins}
            overlayPendingCount={snapshot.pendingTargetsCount}
            overlayAlarmPlaying={snapshot.isAlarmPlaying}
            onDragHandlePointerDown={startWidgetDrag('companion')}
            onPopoverChange={setIsCompanionPopoverOpen}
          />
        </div>
      )}
    </main>
  );
}
