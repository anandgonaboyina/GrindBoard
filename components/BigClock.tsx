'use client';

import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import Timer from './Timer';
import Stopwatch from './Stopwatch';
import { useDashboardStore } from '@/store/dashboardStore';
import { getLocalDateString } from '@/utils/date';
import {
  Timer as TimerIcon,
  Clock,
  Flame,
  ChevronDown,
  VolumeX,
  Check,
  Lock,
  Unlock,
  RotateCcw,
  X,
} from 'lucide-react';
import { forceStopNativeTauriAudio, stopIntervalChime } from '@/lib/alarmAudio';
import { clearQuotePrompt } from '@/lib/idleState';
import {
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
  useDesktopOverlayVisibility,
  useIdleNudgeActive,
  useTopPillLayout,
  useWallpaperOccluded,
} from '@/lib/desktopOverlay';

export interface TopFloatingPillProps {
  isOverlayMode?: boolean;
  overlayTodayMins?: number;
  overlayTimerEndAt?: number | null;
  overlayTimerPausedLeft?: number | null;
  overlayStopwatchStartTime?: number | null;
  overlayStopwatchPausedSecs?: number;
  overlayAlarmPlaying?: boolean;
  overlayIntervalRinging?: boolean;
  overlayIntervalSpanMins?: number | null;
  onExpandChange?: (expanded: boolean) => void;
  onDragStateChange?: (dragging: boolean) => void;
  onDragPreviewChange?: (preview: { dx: number; y: number } | null) => void;
  workAreaWidthCss?: number;
  workAreaHeightCss?: number;
}

export function TopFloatingPill({
  isOverlayMode = false,
  overlayTodayMins,
  overlayTimerEndAt,
  overlayTimerPausedLeft,
  overlayStopwatchStartTime,
  overlayStopwatchPausedSecs = 0,
  overlayAlarmPlaying,
  overlayIntervalRinging,
  overlayIntervalSpanMins,
  onExpandChange,
  onDragStateChange,
  onDragPreviewChange,
  workAreaWidthCss,
  workAreaHeightCss,
}: TopFloatingPillProps) {
  const history = useDashboardStore((state) => state.history);
  const showTodayWork = useDashboardStore((state) => state.showTodayWork);
  const storeTimerEndAt = useDashboardStore((state) => state.timerEndAt);
  const storeTimerPausedLeft = useDashboardStore((state) => state.timerPausedLeft);
  const storeStopwatchStartTime = useDashboardStore((state) => state.stopwatchStartTime);
  const storeIsAlarmPlaying = useDashboardStore((state) => state.isAlarmPlaying);
  const storeIsTimerIntervalRinging = useDashboardStore((state) => state.isTimerIntervalRinging);
  const storeIsStopwatchIntervalRinging = useDashboardStore((state) => state.isStopwatchIntervalRinging);
  const storeActiveTaskId = useDashboardStore((state) => state.activeTaskId);
  const storeTimerIntervalMins = useDashboardStore((state) => state.timerIntervalMins);
  const storeStopwatchIntervalMins = useDashboardStore((state) => state.stopwatchIntervalMins);
  const isPanicHidden = useDashboardStore((state) => state.isPanicHidden);
  const baseHideConfig = useDashboardStore((state) => state.hideConfig);
  const mobileHideConfig = useDashboardStore((state) => state.mobileHideConfig);
  const isHidden = useDashboardStore((state) => state.isHidden);

  const { isOverlayActiveFor } = useDesktopOverlayVisibility();
  const isOccluded = useWallpaperOccluded();
  const isIdleNudgeActive = useIdleNudgeActive();
  const [pillLayout, setPillLayout] = useTopPillLayout();

  const [isMobile, setIsMobile] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const [time, setTime] = useState<Date | null>(null);
  const [activeTimerSecs, setActiveTimerSecs] = useState<number | null>(null);
  const [activeStopwatchSecs, setActiveStopwatchSecs] = useState<number | null>(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'timer' | 'stopwatch'>('timer');
  const [isDraggingPill, setIsDraggingPill] = useState(false);
  const [dragPreview, setDragPreview] = useState<{ dx: number; y: number } | null>(null);
  const [dodgeDx, setDodgeDx] = useState<number | null>(null);
  const dodgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRelockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pillContainerRef = useRef<HTMLDivElement>(null);

  const timerEndAt = isOverlayMode ? (overlayTimerEndAt ?? storeTimerEndAt) : storeTimerEndAt;
  const timerPausedLeft = isOverlayMode
    ? (overlayTimerPausedLeft ?? storeTimerPausedLeft)
    : storeTimerPausedLeft;
  const stopwatchStartTime = isOverlayMode
    ? (overlayStopwatchStartTime ?? storeStopwatchStartTime)
    : storeStopwatchStartTime;
  const effectiveAlarmPlaying = isOverlayMode
    ? Boolean(overlayAlarmPlaying ?? storeIsAlarmPlaying)
    : storeIsAlarmPlaying;
  const effectiveIntervalRinging = isOverlayMode
    ? Boolean(overlayIntervalRinging ?? (storeIsTimerIntervalRinging || storeIsStopwatchIntervalRinging))
    : Boolean(storeIsTimerIntervalRinging || storeIsStopwatchIntervalRinging);
  const effectiveIntervalSpanMins = isOverlayMode
    ? (overlayIntervalSpanMins ??
        (storeIsTimerIntervalRinging
          ? storeTimerIntervalMins || 5
          : storeStopwatchIntervalMins || 5))
    : storeIsTimerIntervalRinging
      ? storeTimerIntervalMins || 5
      : storeStopwatchIntervalMins || 5;
  void storeActiveTaskId;

  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    const updateViewport = () => {
      setIsMobile(media.matches);
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    };
    updateViewport();
    media.addEventListener('change', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      media.removeEventListener('change', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const timerEndAtRef = useRef(timerEndAt);
  const timerPausedLeftRef = useRef(timerPausedLeft);
  const stopwatchStartTimeRef = useRef(stopwatchStartTime);
  const stopwatchPausedRef = useRef(overlayStopwatchPausedSecs);

  useEffect(() => {
    timerEndAtRef.current = timerEndAt;
    timerPausedLeftRef.current = timerPausedLeft;
    stopwatchStartTimeRef.current = stopwatchStartTime;
    stopwatchPausedRef.current = overlayStopwatchPausedSecs;
  }, [timerEndAt, timerPausedLeft, stopwatchStartTime, overlayStopwatchPausedSecs]);

  useEffect(() => {
    setTime(new Date());
    if (isOccluded && !isOverlayMode) return;
    const minInterval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(minInterval);
  }, [isOccluded, isOverlayMode]);

  useEffect(() => {
    const updateActivePills = () => {
      const endAt = timerEndAtRef.current;
      const pausedLeft = timerPausedLeftRef.current;
      const stopStart = stopwatchStartTimeRef.current;
      const swPaused = stopwatchPausedRef.current;

      setActiveTimerSecs((prev) => {
        let next: number | null = null;
        if (endAt) {
          next = Math.max(0, Math.floor((endAt - Date.now()) / 1000));
        } else if (pausedLeft !== null) {
          next = pausedLeft;
        }
        return prev !== next ? next : prev;
      });

      setActiveStopwatchSecs((prev) => {
        let next: number | null = null;
        if (stopStart) {
          next = Math.max(0, Math.floor((Date.now() - stopStart) / 1000));
        } else if (isOverlayMode && swPaused > 0) {
          next = swPaused;
        }
        return prev !== next ? next : prev;
      });
    };

    updateActivePills();
    const activeInterval = setInterval(updateActivePills, 250);
    return () => clearInterval(activeInterval);
  }, [isOverlayMode, timerEndAt, timerPausedLeft, stopwatchStartTime, overlayStopwatchPausedSecs]);

  useEffect(() => {
    onExpandChange?.(isExpanded);
  }, [isExpanded, onExpandChange]);

  // Collapse on click-outside or Escape
  useEffect(() => {
    if (!isExpanded) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-pill-keep-open="true"]')) return;
      if (pillContainerRef.current && !pillContainerRef.current.contains(target)) {
        setIsExpanded(false);
      }
    };
    const handleOverlayOutside = () => setIsExpanded(false);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsExpanded(false);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('grindboard-overlay-outside-click', handleOverlayOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('grindboard-overlay-outside-click', handleOverlayOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  // Drag-to-move when unlocked
  const dragSessionRef = useRef<{
    pointerId: number;
    pointerType: string;
    startClientX: number;
    startClientY: number;
    startScreenX: number;
    startScreenY: number;
    origDx: number;
    origY: number;
  } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const wasDraggedRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const swipeStartX = useRef<number | null>(null);
  const wasSwiped = useRef<boolean>(false);

  const pillLayoutRef = useRef(pillLayout);
  const workAreaRef = useRef({ w: workAreaWidthCss, h: workAreaHeightCss });
  const onDragStateChangeRef = useRef(onDragStateChange);
  const onDragPreviewChangeRef = useRef(onDragPreviewChange);
  const setPillLayoutRef = useRef(setPillLayout);

  useEffect(() => {
    pillLayoutRef.current = pillLayout;
    workAreaRef.current = { w: workAreaWidthCss, h: workAreaHeightCss };
    onDragStateChangeRef.current = onDragStateChange;
    onDragPreviewChangeRef.current = onDragPreviewChange;
    setPillLayoutRef.current = setPillLayout;
  });

  const clampPillPos = (dx: number, y: number) => {
    const rawW =
      workAreaRef.current.w || (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const rawH =
      workAreaRef.current.h || (typeof window !== 'undefined' ? window.innerHeight : 720);
    const fallbackW =
      typeof window !== 'undefined' ? Math.max(320, window.screen?.availWidth || 1280) : 1280;
    const fallbackH =
      typeof window !== 'undefined' ? Math.max(240, window.screen?.availHeight || 720) : 720;
    const vw = rawW > 200 ? rawW : fallbackW;
    const vh = rawH > 200 ? rawH : fallbackH;
    const maxDx = Math.max(120, Math.floor(vw / 2) - 120);
    const maxY = Math.max(40, vh - 64);
    return {
      dx: Math.max(-maxDx, Math.min(maxDx, Math.round(dx))),
      y: Math.max(4, Math.min(maxY, Math.round(y))),
    };
  };

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (dodgeTimerRef.current) clearTimeout(dodgeTimerRef.current);
      if (autoRelockTimerRef.current) clearTimeout(autoRelockTimerRef.current);
      if (isOverlayMode) {
        onDragPreviewChangeRef.current?.(null);
        if (isTauriDesktop()) {
          void tauriInvoke('set_overlay_drag_lock', { locked: false });
        }
      }
    };
  }, [isOverlayMode]);

  // Auto-relock Focus Pill after 5s of inactivity while unlocked
  const resetAutoRelock = () => {
    if (autoRelockTimerRef.current) {
      clearTimeout(autoRelockTimerRef.current);
      autoRelockTimerRef.current = null;
    }
    if (pillLayoutRef.current.locked) return;
    autoRelockTimerRef.current = setTimeout(() => {
      autoRelockTimerRef.current = null;
      if (!dragSessionRef.current && !pillLayoutRef.current.locked) {
        setPillLayoutRef.current({ ...pillLayoutRef.current, locked: true });
      }
    }, 5000);
  };

  useEffect(() => {
    if (pillLayout.locked || isDraggingPill) {
      if (autoRelockTimerRef.current) {
        clearTimeout(autoRelockTimerRef.current);
        autoRelockTimerRef.current = null;
      }
      return;
    }
    resetAutoRelock();
    return () => {
      if (autoRelockTimerRef.current) {
        clearTimeout(autoRelockTimerRef.current);
        autoRelockTimerRef.current = null;
      }
    };
  }, [pillLayout.locked, pillLayout.dx, pillLayout.y, isDraggingPill]);

  const handlePillPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button[data-no-pill-drag="true"]')) return;

    const currentLayout = pillLayoutRef.current;
    if (currentLayout.locked || (isMobile && !isOverlayMode)) return;

    dragCleanupRef.current?.();
    wasDraggedRef.current = false;
    suppressNextClickRef.current = false;
    e.preventDefault();
    e.stopPropagation();

    const sess = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      origDx: currentLayout.dx,
      origY: currentLayout.y,
    };
    dragSessionRef.current = sess;

    const targetEl = e.currentTarget;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore if synthetic event */
    }

    if (isOverlayMode && isTauriDesktop()) {
      void tauriInvoke('set_overlay_drag_lock', { locked: true });
    }

    const computeDelta = (ev: { clientX: number; clientY: number; screenX: number; screenY: number }) => ({
      dx: isOverlayMode ? ev.screenX - sess.startScreenX : ev.clientX - sess.startClientX,
      dy: isOverlayMode ? ev.screenY - sess.startScreenY : ev.clientY - sess.startClientY,
    });

    const cleanup = () => {
      window.removeEventListener('pointermove', onWindowMove, true);
      window.removeEventListener('pointerup', onWindowUp, true);
      window.removeEventListener('pointercancel', onWindowUp, true);
      window.removeEventListener('mouseup', onWindowMouseUp, true);
      window.removeEventListener('blur', onWindowBlur);
      dragCleanupRef.current = null;
    };

    const finishDrag = (ev: { clientX: number; clientY: number; screenX: number; screenY: number }, commit: boolean) => {
      cleanup();
      dragSessionRef.current = null;

      try {
        if (targetEl.hasPointerCapture(sess.pointerId)) {
          targetEl.releasePointerCapture(sess.pointerId);
        }
      } catch {
        /* ignore */
      }

      const moved = wasDraggedRef.current;
      if (commit && moved) {
        const { dx, dy } = computeDelta(ev);
        const finalPos = clampPillPos(sess.origDx + dx, sess.origY + dy);
        setPillLayoutRef.current({ ...pillLayoutRef.current, dx: finalPos.dx, y: finalPos.y });
      }

      setDragPreview(null);
      onDragPreviewChangeRef.current?.(null);
      setIsDraggingPill(false);
      onDragStateChangeRef.current?.(false);

      if (isOverlayMode && isTauriDesktop()) {
        void tauriInvoke('set_overlay_drag_lock', { locked: false });
      }

      if (moved) {
        suppressNextClickRef.current = true;
        setTimeout(() => {
          wasDraggedRef.current = false;
          suppressNextClickRef.current = false;
        }, 300);
      } else {
        wasDraggedRef.current = false;
        suppressNextClickRef.current = false;
      }
    };

    const onWindowMove = (ev: PointerEvent) => {
      if (ev.pointerId !== sess.pointerId) return;
      if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) {
        finishDrag(ev, true);
        return;
      }
      const { dx, dy } = computeDelta(ev);
      if (!wasDraggedRef.current) {
        if (Math.hypot(dx, dy) < 5) return;
        wasDraggedRef.current = true;
        suppressNextClickRef.current = true;
        setIsDraggingPill(true);
        onDragStateChangeRef.current?.(true);
      }
      const clamped = clampPillPos(sess.origDx + dx, sess.origY + dy);
      setDragPreview(clamped);
      onDragPreviewChangeRef.current?.(clamped);
    };

    const onWindowUp = (ev: PointerEvent) => {
      if (ev.pointerId !== sess.pointerId) return;
      finishDrag(ev, ev.type !== 'pointercancel');
    };

    const onWindowMouseUp = (ev: MouseEvent) => {
      if (sess.pointerType !== 'mouse' || ev.button !== 0) return;
      finishDrag(ev, true);
    };

    const onWindowBlur = () => {
      finishDrag(
        {
          clientX: sess.startClientX,
          clientY: sess.startClientY,
          screenX: sess.startScreenX,
          screenY: sess.startScreenY,
        },
        false,
      );
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWindowMove, true);
    window.addEventListener('pointerup', onWindowUp, true);
    window.addEventListener('pointercancel', onWindowUp, true);
    window.addEventListener('mouseup', onWindowMouseUp, true);
    window.addEventListener('blur', onWindowBlur);
  };

  const handlePillTouchStart = (e: React.TouchEvent | React.MouseEvent) => {
    if (isOverlayMode || !pillLayout.locked) return;
    wasSwiped.current = false;
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    swipeStartX.current = clientX;
  };

  const handlePillTouchMove = (e: React.TouchEvent | React.MouseEvent) => {
    if (isOverlayMode || !pillLayout.locked || swipeStartX.current === null) return;
    if ('buttons' in e && e.buttons === 0) {
      swipeStartX.current = null;
      return;
    }
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    if (Math.abs(clientX - swipeStartX.current) > 10) {
      wasSwiped.current = true;
    }
  };

  const handlePillTouchEnd = (e: React.TouchEvent | React.MouseEvent) => {
    if (isOverlayMode || !pillLayout.locked || swipeStartX.current === null) return;
    const clientX = 'changedTouches' in e ? e.changedTouches[0].clientX : e.clientX;
    if (Math.abs(clientX - swipeStartX.current) > 50) {
      useDashboardStore.getState().setIsMobileCountdownsVisible(
        !useDashboardStore.getState().isMobileCountdownsVisible,
      );
    }
    swipeStartX.current = null;
  };

  // Hide desktop Top Pill while overlay Top Pill is active on screen
  if (!isOverlayMode && isOverlayActiveFor('topPill')) {
    return null;
  }

  const now = time || new Date();
  const today = getLocalDateString();
  const todayMins = isOverlayMode
    ? (overlayTodayMins ?? (history?.[today] || 0))
    : (history?.[today] || 0);
  const focusHours = Math.floor(todayMins / 60);
  const focusMins = todayMins % 60;
  const focusText = focusHours > 0 ? `${focusHours}h ${focusMins}m` : `${focusMins}m`;

  const eod = new Date(now);
  eod.setHours(23, 59, 59, 999);
  const msLeft = Math.max(0, eod.getTime() - now.getTime());
  const hrsLeft = Math.floor(msLeft / (1000 * 60 * 60));
  const minsLeft = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  const timeLeftText = `${hrsLeft}h ${minsLeft}m left`;

  const formatPillTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const hideConfig = isMobile ? mobileHideConfig : baseHideConfig;
  const idlePointingNow = isIdleNudgeActive && activeTimerSecs === null && activeStopwatchSecs === null;
  const focusPillVisible =
    isOverlayMode || idlePointingNow || (showTodayWork && (!isHidden || !hideConfig.todayFocusPill));
  const timerPillVisible = isOverlayMode || !isHidden || !hideConfig.timerPill;

  const availH = workAreaHeightCss || viewportSize.h;
  const activeDx = dodgeDx !== null ? dodgeDx : dragPreview ? dragPreview.dx : pillLayout.dx;
  const activeY = dragPreview ? dragPreview.y : pillLayout.y;
  const isCompactMobile = isMobile && !isOverlayMode;
  const vw = workAreaWidthCss || viewportSize.w;
  const safeExpandedMaxDx = Math.max(0, Math.floor(vw / 2) - 150);
  const effectiveDx = isCompactMobile
    ? 0
    : isExpanded
      ? Math.max(-safeExpandedMaxDx, Math.min(safeExpandedMaxDx, activeDx))
      : activeDx;
  const effectiveY = isCompactMobile
    ? 10
    : isExpanded
      ? Math.max(4, Math.min(activeY, Math.max(12, availH - 360)))
      : activeY;
  const hasMoved = !isCompactMobile && (pillLayout.dx !== 0 || pillLayout.y !== 10);
  const isHorizontallyOffCenter = !isCompactMobile && pillLayout.dx !== 0;

  const triggerSideDodge = () => {
    if (isCompactMobile) return;
    if (dodgeTimerRef.current) {
      clearTimeout(dodgeTimerRef.current);
      dodgeTimerRef.current = null;
    }
    // If already dodged, immediately return home
    if (dodgeDx !== null) {
      setDodgeDx(null);
      if (isOverlayMode) {
        onDragPreviewChangeRef.current?.(null);
      }
      return;
    }
    const maxEdgeDx = Math.max(140, Math.floor(vw / 2) - 190);
    // Near left -> dodge right; centered or near right -> dodge left
    const goRight = pillLayout.dx < -Math.round(vw * 0.12);
    const nextDx = goRight ? maxEdgeDx : -maxEdgeDx;
    setDodgeDx(nextDx);
    setIsExpanded(false);
    // In Tauri /overlay mode, app/overlay/page.tsx positions the pill via onDragPreviewChange
    if (isOverlayMode) {
      onDragPreviewChangeRef.current?.({ dx: nextDx, y: pillLayoutRef.current.y });
    }
    dodgeTimerRef.current = setTimeout(() => {
      dodgeTimerRef.current = null;
      setDodgeDx(null);
      if (isOverlayMode) {
        onDragPreviewChangeRef.current?.(null);
      }
    }, 5000);
  };

  const handleTogglePillDrawer = (e?: React.MouseEvent) => {
    if (wasDraggedRef.current || suppressNextClickRef.current) {
      e?.preventDefault();
      e?.stopPropagation();
      wasDraggedRef.current = false;
      suppressNextClickRef.current = false;
      return;
    }
    if (wasSwiped.current) {
      wasSwiped.current = false;
      return;
    }
    if (!isExpanded) {
      if (activeStopwatchSecs !== null && activeTimerSecs === null) {
        setDrawerTab('stopwatch');
      } else if (activeTimerSecs !== null) {
        setDrawerTab('timer');
      }
    }
    setIsExpanded((prev) => !prev);
  };

  const handleStopAlarm = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'STOP_ALARM' });
      if (isTauriDesktop()) {
        void tauriInvoke('stop_alarm_sound', { reason: 'overlay_stop_alarm' }).catch(() => {});
      }
    } else {
      useDashboardStore.getState().setIsAlarmPlaying(false);
    }
  };

  const handleContinueInterval = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'CONTINUE_INTERVAL_QUOTE' });
      if (!effectiveAlarmPlaying && isTauriDesktop()) {
        void tauriInvoke('stop_alarm_sound', { reason: 'overlay_stop_interval' }).catch(() => {});
      }
    } else {
      const st = useDashboardStore.getState();
      clearQuotePrompt('interval');
      st.setIsTimerIntervalRinging(false);
      st.setIsStopwatchIntervalRinging(false);
      stopIntervalChime();
      if (!st.isAlarmPlaying) {
        forceStopNativeTauriAudio('CONTINUE_INTERVAL_QUOTE');
      }
    }
  };

  const pillContent = (
    <div
      ref={pillContainerRef}
      data-overlay-interactive={isOverlayMode ? 'true' : undefined}
      className="flex flex-col items-center w-max max-w-[calc(100vw-12px)] pointer-events-auto select-none"
    >
      {/* Draggable Handle Wrapper (includes Drag Pill bar + Top Pill Bar, excludes expanded drawer) */}
      <div
        className="flex flex-col items-center max-w-full"
        style={{ touchAction: 'none', WebkitUserDrag: 'none' } as React.CSSProperties}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={handlePillPointerDown}
        onTouchStart={handlePillTouchStart}
        onTouchMove={handlePillTouchMove}
        onTouchEnd={handlePillTouchEnd}
        onMouseDown={handlePillTouchStart}
        onMouseMove={handlePillTouchMove}
        onMouseUp={handlePillTouchEnd}
        onMouseLeave={handlePillTouchEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          if (isCompactMobile) return;
          triggerSideDodge();
        }}
      >
        {/* Unlocked Move Bar Indicator (desktop/overlay only — auto-relocks in 5s) */}
        {!isCompactMobile && !pillLayout.locked && (
          <div
            onPointerDown={resetAutoRelock}
            className="mb-1 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[9.5px] font-black cursor-grab active:cursor-grabbing"
          >
            <span>Drag Pill</span>
            {isHorizontallyOffCenter && (
              <button
                type="button"
                data-no-pill-drag="true"
                onClick={(e) => {
                  e.stopPropagation();
                  setDodgeDx(null);
                  setPillLayout({ ...pillLayout, dx: 0, locked: false });
                  resetAutoRelock();
                }}
                className="px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/30 text-slate-950 cursor-pointer flex items-center gap-0.5"
                title="Center Horizontally (keep height)"
              >
                <span>H-Center</span>
              </button>
            )}
            {hasMoved && (
              <button
                type="button"
                data-no-pill-drag="true"
                onClick={(e) => {
                  e.stopPropagation();
                  setDodgeDx(null);
                  setPillLayout({ dx: 0, y: 10, locked: false });
                  resetAutoRelock();
                }}
                className="px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/30 text-slate-950 cursor-pointer flex items-center gap-0.5"
                title="Reset to Top Center (Default)"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Default</span>
              </button>
            )}
            <button
              type="button"
              data-no-pill-drag="true"
              onClick={(e) => {
                e.stopPropagation();
                setPillLayout({ ...pillLayout, locked: true });
              }}
              className="px-1.5 py-0.5 rounded bg-black text-amber-300 hover:bg-neutral-900 cursor-pointer flex items-center gap-0.5"
            >
              <Lock className="w-2.5 h-2.5" />
              <span>Lock</span>
            </button>
          </div>
        )}

        {/* Always-Visible Solid Opaque Black Top Floating Pill Bar */}
        <div className="flex flex-row items-center justify-center gap-1.5 md:gap-2 px-1 max-w-full">
        <div className={`${!isOverlayMode && isPanicHidden ? 'hidden' : 'flex'} items-center justify-center gap-1.5 relative max-w-full`}>
          {focusPillVisible && (
            <div
              data-tour="focus-pill"
              onClick={handleTogglePillDrawer}
              aria-expanded={isExpanded}
              title={
                pillLayout.locked
                  ? 'Click to toggle Timer & Stopwatch dropdown • Right-click to slide aside for 5s'
                  : 'Drag to reposition (auto-locks in 5s)'
              }
              className={`flex items-center gap-1.5 md:gap-2 text-[11px] md:text-[13px] px-3 sm:px-4 py-1.5 rounded-full bg-black text-white border pointer-events-auto shrink-0 max-w-full transition-all duration-200 active:scale-95 group ${
                !pillLayout.locked
                  ? 'cursor-grab active:cursor-grabbing ring-2 ring-dashed ring-amber-400 border-amber-300'
                  : effectiveAlarmPlaying
                    ? 'cursor-pointer border-red-500 ring-1 ring-red-500 animate-pulse'
                    : effectiveIntervalRinging
                      ? 'cursor-pointer border-sky-400 ring-1 ring-sky-400/70 animate-pulse'
                      : idlePointingNow
                      ? 'cursor-pointer border-amber-400 ring-1 ring-sky-400 animate-pulse'
                      : isExpanded
                        ? 'cursor-pointer border-sky-400/80'
                        : 'cursor-pointer border-white/20 hover:border-white/40'
              }`}
            >
              <div className="flex items-center justify-center bg-orange-500/20 w-5 h-5 md:w-6 md:h-6 rounded-full border border-orange-400/40 shrink-0">
                <Flame className="text-orange-400 w-3 h-3 md:w-3.5 md:h-3.5 shrink-0" />
              </div>
              <div className="flex items-center whitespace-nowrap">
                <span className="text-white/85">
                  Today: <span className="text-white font-bold ml-0.5">{focusText}</span>
                </span>
                <span className="text-white/30 mx-1.5 md:mx-2">|</span>
                <span className="text-white/85 font-medium">{timeLeftText}</span>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isExpanded ? 'rotate-180 text-sky-300' : 'text-white/70 group-hover:text-white'
                }`}
              />
            </div>
          )}

          {effectiveAlarmPlaying && (
            <button
              type="button"
              data-no-pill-drag="true"
              onClick={handleStopAlarm}
              className="px-2.5 py-1.5 rounded-full bg-red-600 hover:bg-red-500 text-white font-bold text-[11px] flex items-center gap-1 active:scale-95 transition-all cursor-pointer animate-pulse shrink-0"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          )}

          {timerPillVisible && !effectiveAlarmPlaying && (activeTimerSecs !== null || activeStopwatchSecs !== null) && (
            <div
              onClick={handleTogglePillDrawer}
              className={`relative flex items-center gap-1.5 text-[11px] md:text-sm font-bold tracking-wider bg-black border border-sky-400/50 px-2.5 py-1.5 rounded-full cursor-pointer pointer-events-auto active:scale-95 transition-all shrink-0 hover:border-sky-400 ${
                activeTimerSecs !== null ? 'text-timer-pill' : 'text-stopwatch-pill'
              }`}
            >
              {activeTimerSecs !== null ? (
                <TimerIcon className="w-3.5 h-3.5 md:w-4 md:h-4 icon-timer-pill animate-pulse" />
              ) : (
                <Clock className="w-3.5 h-3.5 md:w-4 md:h-4 icon-stopwatch-pill animate-pulse" />
              )}
              <span>
                {activeTimerSecs !== null
                  ? formatPillTime(activeTimerSecs)
                  : formatPillTime(activeStopwatchSecs!)}
              </span>
            </div>
          )}

          {!effectiveAlarmPlaying && effectiveIntervalRinging && (
            <button
              type="button"
              data-no-pill-drag="true"
              onClick={handleContinueInterval}
              title={`Acknowledge ${effectiveIntervalSpanMins}m interval span & silence chime`}
              className="px-2.5 py-1.5 rounded-full bg-sky-500 hover:bg-sky-400 text-white font-bold text-[11px] flex items-center gap-1 active:scale-95 transition-all cursor-pointer animate-pulse shrink-0 border border-sky-300/40 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.75} />
              <span>{effectiveIntervalSpanMins}m Span Done</span>
            </button>
          )}
        </div>
        </div>
      </div>

      {/* Snug High-Contrast Drop-Down (Centers Timer, Stopwatch & Session Track cleanly) */}
      <div
        className={`grid transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] origin-top ${
          isExpanded
            ? 'grid-rows-[1fr] opacity-100 mt-1.5 translate-y-0 scale-100 pointer-events-auto'
            : 'grid-rows-[0fr] opacity-0 mt-0 -translate-y-1.5 scale-[0.97] pointer-events-none'
        }`}
      >
        <div className="min-h-0 overflow-hidden flex justify-center">
          <div
            role="region"
            aria-label="Timer and Stopwatch Dropdown"
            style={{ maxHeight: `${Math.max(360, availH - effectiveY - 24)}px` }}
            className="w-fit min-w-[230px] max-w-[calc(100vw-12px)] rounded-2xl bg-[#09090b] text-white border border-white/25 ring-1 ring-black/80 overflow-hidden flex flex-col items-center box-border"
          >
            {/* Compact Tab & Action Bar */}
            <div className="w-full flex items-center justify-between gap-1 px-1.5 py-1 bg-[#111216] border-b border-white/15 shrink-0 min-w-0">
              <div
                role="tablist"
                aria-label="Select timer or stopwatch"
                className="flex-1 flex items-center gap-1 min-w-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'timer'}
                  data-no-pill-drag="true"
                  onClick={() => setDrawerTab('timer')}
                  className={`flex-1 h-7 px-2 rounded-lg text-[10.5px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                    drawerTab === 'timer'
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-400/60'
                      : 'text-neutral-300 hover:text-white border border-transparent'
                  }`}
                >
                  <TimerIcon className={`w-3 h-3 shrink-0 ${activeTimerSecs !== null ? 'text-sky-300' : ''}`} />
                  <span>Timer</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'stopwatch'}
                  data-no-pill-drag="true"
                  onClick={() => setDrawerTab('stopwatch')}
                  className={`flex-1 h-7 px-2 rounded-lg text-[10.5px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                    drawerTab === 'stopwatch'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/60'
                      : 'text-neutral-300 hover:text-white border border-transparent'
                  }`}
                >
                  <Clock className={`w-3 h-3 shrink-0 ${activeStopwatchSecs !== null ? 'text-emerald-300' : ''}`} />
                  <span>Stopwatch</span>
                </button>
              </div>

              {!isCompactMobile && (
                <>
                  <button
                    type="button"
                    data-no-pill-drag="true"
                    onClick={() => setPillLayout({ ...pillLayout, locked: !pillLayout.locked })}
                    title={pillLayout.locked ? 'Unlock & move Top Pill' : 'Lock Top Pill position'}
                    className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                      pillLayout.locked
                        ? 'text-neutral-300 hover:text-white hover:bg-white/10'
                        : 'bg-amber-400/25 text-amber-200'
                    }`}
                  >
                    {pillLayout.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  {hasMoved && (
                    <button
                      type="button"
                      data-no-pill-drag="true"
                      onClick={() => setPillLayout({ dx: 0, y: 10, locked: true })}
                      title="Reset Top Pill to top center"
                      className="w-6 h-6 rounded-lg text-neutral-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-all cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                data-no-pill-drag="true"
                onClick={() => setIsExpanded(false)}
                title="Close dropdown"
                aria-label="Close dropdown"
                className="w-6 h-6 rounded-lg text-neutral-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-all active:scale-90 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Centered Widget Stage (Guarantees Timer & Stopwatch sit centered inside dropdown) */}
            <div className="w-full min-w-0 min-h-0 overflow-y-auto overflow-x-hidden bg-[#09090b] flex flex-col items-center justify-center [&>*]:mx-auto [&>*]:max-w-full [&_.glass-panel]:!max-w-full [&_.glass-panel]:!bg-[#09090b] [&_.glass-panel]:!border-0 [&_.glass-panel]:!shadow-none [&_.glass-panel]:!rounded-none">
              {drawerTab === 'timer' ? (
                <Timer
                  isOverlayMode={isOverlayMode}
                  forceVisible={true}
                  overlayAlarmPlaying={effectiveAlarmPlaying}
                  onTimerStarted={() => setIsExpanded(false)}
                />
              ) : (
                <Stopwatch
                  isOverlayMode={isOverlayMode}
                  forceVisible={true}
                  onStopwatchStarted={() => setIsExpanded(false)}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (isOverlayMode) {
    return pillContent;
  }

  return typeof document !== 'undefined'
    ? createPortal(
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
          style={{
            left: '50%',
            top: `${effectiveY}px`,
            transform: `translateX(calc(-50% + ${effectiveDx}px))`,
          }}
          className={`no-drag fixed ${isExpanded ? 'z-[9800]' : 'z-[9600]'} flex flex-col items-center pointer-events-none ${
            isDraggingPill ? 'transition-none' : 'transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]'
          }`}
        >
          {pillContent}
        </div>,
        document.body,
      )
    : null;
}

export default function BigClock() {
  const [time, setTime] = useState<Date | null>(null);
  const isTimetableOpen = useDashboardStore((state) => state.isTimetableOpen);
  const is24HourClock = useDashboardStore((state) => state.is24HourClock);
  const showClock = useDashboardStore((state) => state.showClock);
  const clockScale = useDashboardStore((state) => state.clockScale || 1);
  const isPanicHidden = useDashboardStore((state) => state.isPanicHidden);
  const [isMobile, setIsMobile] = useState(false);

  const baseHideConfig = useDashboardStore((state) => state.hideConfig);
  const mobileHideConfig = useDashboardStore((state) => state.mobileHideConfig);
  const isHidden = useDashboardStore((state) => state.isHidden);
  const hideConfig = isMobile ? mobileHideConfig : baseHideConfig;
  const syncTodayFocus = useDashboardStore((state) => state.syncTodayFocus);
  const history = useDashboardStore((state) => state.history);
  const isOccluded = useWallpaperOccluded();

  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    setIsMobile(media.matches);
    const listener = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);

  useEffect(() => {
    setTime(new Date());
    if (isOccluded) return;
    const interval = setInterval(() => {
      setTime(new Date());
    }, 1000);
    return () => clearInterval(interval);
  }, [isOccluded]);

  const today = getLocalDateString();
  const todayMins = history[today] || 0;
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.pathname.startsWith('/overlay')) return;
    const poll = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void useDashboardStore.getState().syncTodayFocus();
    };
    const id = setInterval(poll, 30_000);
    return () => clearInterval(id);
  }, []);

  if (!time) {
    return (
      <div className="flex flex-col justify-center pointer-events-none opacity-0 items-center">
        <div className="text-[5rem] md:text-[12rem] font-bold leading-none tracking-tighter">00:00</div>
      </div>
    );
  }

  const rawHours = time.getHours();
  const displayHours = is24HourClock ? rawHours : (rawHours % 12 || 12);
  const hours = displayHours.toString().padStart(2, '0');
  const minutes = time.getMinutes().toString().padStart(2, '0');
  const seconds = time.getSeconds().toString().padStart(2, '0');
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const dayLabel = time.toLocaleDateString(undefined, { weekday: 'short' });
  const monthDayLabel = time.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  const clockVisible = showClock && (!isHidden || !hideConfig.clock);

  return (
    <div
      className="bgclock flex flex-col w-fit h-fit justify-center pointer-events-none transition-all duration-700 items-center select-none mt-6 md:mt-0"
      style={{ zoom: clockScale }}
    >
      {clockVisible && (
        <div
          data-tour="clock"
          className="flex flex-col items-center cursor-pointer pointer-events-auto group pr-2"
        >
          <div
            className={`${isTimetableOpen && !isMobile ? 'text-[3.5rem] md:text-[5rem]' : 'text-[5.5rem] md:text-[12rem]'} tabular-nums font-bold leading-none tracking-tighter transition-all duration-700 text-transparent bg-clip-text bg-gradient-to-b from-white/90 via-white/50 to-white/10 [-webkit-text-stroke:1px_rgba(255,255,255,0.5)] md:[-webkit-text-stroke:1.5px_rgba(255,255,255,0.5)] drop-shadow-[0_20px_30px_rgba(0,0,0,0.8)] md:drop-shadow-[0_30px_40px_rgba(0,0,0,0.8)] drop-shadow-[0_0_15px_rgba(255,255,255,0.2)] md:drop-shadow-[0_0_20px_rgba(255,255,255,0.2)] group-hover:from-white group-hover:to-white/40 pr-2`}
          >
            {hours}:{minutes}
          </div>
          <div
            className={`${isTimetableOpen && !isMobile ? 'text-lg md:text-2xl' : 'text-2xl md:text-5xl'} font-semibold tracking-widest uppercase mt-1 md:mt-2 transition-all duration-700 flex items-baseline`}
          >
            <span className="tabular-nums text-transparent bg-clip-text bg-gradient-to-b from-white/90 to-white/30 [-webkit-text-stroke:1px_rgba(255,255,255,0.4)] drop-shadow-[0_15px_20px_rgba(0,0,0,0.7)]">
              {seconds}
            </span>
            {!is24HourClock && (
              <span className="text-white/40 ml-1.5 md:ml-2 [-webkit-text-stroke:0px]">{ampm}</span>
            )}
          </div>
          <div
            className={`${isTimetableOpen && !isMobile ? 'text-[10px] md:text-xs mt-1' : 'text-[11px] md:text-sm mt-1.5 md:mt-2'} font-semibold uppercase tracking-[0.22em] text-white/65 group-hover:text-white/85 transition-colors drop-shadow-[0_8px_16px_rgba(0,0,0,0.85)] whitespace-nowrap`}
          >
            {dayLabel} <span className="text-white/35 mx-1">·</span> {monthDayLabel}
          </div>
        </div>
      )}
      <div className={isPanicHidden ? 'hidden' : 'block center pills fixed top-0 left-0 w-full flex justify-center items-center'}>
        <TopFloatingPill isOverlayMode={false} />
      </div>
    </div>
  );
}
