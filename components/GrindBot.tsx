'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { X, Trophy, CalendarDays, Sliders, Target, Calendar, Hourglass, Palette } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';
import type { GrindTarget } from '@/store/dashboardStore/types';
import { dedupJsonFetch } from '@/lib/dedupFetch';
import {
  broadcastOverlayMessage,
  isTauriDesktop,
  markOpenRoadmapSessionNoteIfAvailable,
  resolveCompanionScreenPos,
  setIdleNudgeActiveState,
  tauriInvoke,
  useCompanionOverlayLayout,
  useDesktopOverlayVisibility,
  useWallpaperOccluded,
} from '@/lib/desktopOverlay';
import { isDemoSessionActive } from '@/lib/demoSession';
import { isFilePickerActive } from '@/lib/filePickerGuard';
import {
  formatCooldownMMSS,
  readIdleConfigSnapshot,
  squeezeIdleOverlay,
  useIdleSqueezeAnim,
  useIdleState,
} from '@/lib/idleState';
import {
  computeGrindBotMood,
  computeTodayRankFromLeaderboard,
  formatCountdownBrief,
  getClosestCountdowns,
  getLocalDateStr,
  getLiveTargetUnsavedMins,
  getTargetRemainingToday,
  getUpcomingCalendarDeadlines,
  isTargetCompletedOn,
  isTargetScheduledForDate,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import GrindBotRadialMenu from './GrindBotRadialMenu';
import { getCompanionMeta } from '@/lib/grindBotCharacters';
const HeaderDayCountdown = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.HeaderDayCountdown),
  { ssr: false },
);
const TodaySystemView = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.TodaySystemView),
  { ssr: false },
);
const WeeklyPlannerView = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.WeeklyPlannerView),
  { ssr: false },
);
const ManageAndStyleView = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.ManageAndStyleView),
  { ssr: false },
);
const CompanionPickerModal = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.CompanionPickerModal),
  { ssr: false },
);
const GrindBotSettingsModal = dynamic(
  () => import('./GrindBotSystemViews').then((m) => m.GrindBotSettingsModal),
  { ssr: false },
);
const DynamicOverlayFullModals = dynamic(() => import('./overlay/OverlayFullModals'), {
  ssr: false,
});

export interface GrindBotProps {
  isOverlayMode?: boolean;
  overlaySkin?: string;
  overlayTodayMins?: number;
  overlayDailyGoalMins?: number;
  overlayPendingCount?: number;
  overlayAlarmPlaying?: boolean;
  overlayTimerEndAt?: number | null;
  overlayStopwatchStartTime?: number | null;
  overlayAnchorPos?: { x: number; y: number };
  overlayOriginCss?: { x: number; y: number };
  overlayWorkAreaCss?: { width: number; height: number };
  onFullscreenOverlayChange?: (isOpen: boolean) => void;
  onRadialMenuOpenChange?: (isOpen: boolean) => void;
  onDragActiveChange?: (dragging: boolean) => void;
  onIdlePointChanged?: () => void;
  onOpenNotes?: () => void;
  onOpenTasks?: () => void;
  onOpenTimetable?: () => void;
  onOpenStats?: () => void;
  onOpenLeaderboard?: () => void;
  onOpenSettings?: () => void;
}

export default function GrindBot({
  isOverlayMode = false,
  overlaySkin,
  overlayTodayMins,
  overlayDailyGoalMins,
  overlayPendingCount,
  overlayAlarmPlaying = false,
  overlayTimerEndAt,
  overlayStopwatchStartTime,
  overlayAnchorPos,
  overlayOriginCss,
  overlayWorkAreaCss,
  onFullscreenOverlayChange,
  onRadialMenuOpenChange,
  onDragActiveChange,
  onIdlePointChanged,
  onOpenNotes,
  onOpenTasks,
  onOpenTimetable,
  onOpenStats,
  onOpenLeaderboard,
  onOpenSettings,
}: GrindBotProps = {}) {
  const {
    _hasHydrated,
    showGrindBot,
    isGrindBotOpen,
    setIsGrindBotOpen,
    grindBotSkin,
    grindBotClickMode,
    grindBotAutoOpen,
    grindBotDailyFocusGoalMins,
    grindTargets,
    deadlines,
    countdowns,
    history,
    dailyTimes,
    activeTaskId,
    timerInitialMins,
    timerEndAt,
    timerPausedLeft,
    timerLastSavedChunks,
    stopwatchStartTime,
    isDayStartModalOpen,
    isTourOpen,
    isSettingsOpen,
    isHidden,
    isPanicHidden,
    hideConfig,
    mobileHideConfig,
    isCalendarOpen,
    isPlansOpen,
    triggerTimer,
    grindBotDesktopPos,
    setGrindBotDesktopPos,
    grindBotDesktopSize,
    grindBotMobileSize,
    idleOverlayEnabled,
    idleCooldownMins,
    toggleHide,
    isDemoMode,
  } = useDashboardStore();

  const rawIsMobile = useIsMobile(769);
  const isMobile = isOverlayMode ? false : rawIsMobile;
  const { isOverlayActiveFor } = useDesktopOverlayVisibility();
  const isOccluded = useWallpaperOccluded();
  const [companionOverlayLayout, updateCompanionOverlayLayout] = useCompanionOverlayLayout();
  const [overlaySystemOpen, setOverlaySystemOpen] = useState(false);
  const [desktopTasksOpen, setDesktopTasksOpen] = useState(false);
  const [desktopTimetableOpen, setDesktopTimetableOpen] = useState(false);
  const [desktopLeaderboardOpen, setDesktopLeaderboardOpen] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() =>
    typeof window !== 'undefined'
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 1920, h: 1080 },
  );

  useEffect(() => {
    if (isOverlayMode || typeof window === 'undefined') return;
    const onResize = () => setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isOverlayMode]);

  const effectiveGrindBotOpen = isOverlayMode ? overlaySystemOpen : isGrindBotOpen;
  const setEffectiveGrindBotOpen = useCallback(
    (open: boolean) => {
      if (isOverlayMode) {
        setOverlaySystemOpen(open);
      } else {
        setIsGrindBotOpen(open);
      }
    },
    [isOverlayMode, setIsGrindBotOpen],
  );
  const [activeTab, setActiveTab] = useState<'today' | 'weekly' | 'manage'>('today');
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [tickerIdx, setTickerIdx] = useState(0);
  const [todayRank, setTodayRank] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const cached = localStorage.getItem('grindboard_cached_today_rank');
    return cached ? parseInt(cached, 10) : null;
  });
  const [totalRankedPlayers, setTotalRankedPlayers] = useState<number>(0);
  const [modalNowMs, setModalNowMs] = useState<number>(() => Date.now());

  // Move-and-point choreography state toward Today's Focus pill
  const companionRef = useRef<HTMLDivElement>(null);
  const questModalCardRef = useRef<HTMLDivElement>(null);
  const [pointDelta, setPointDelta] = useState<{ x: number; y: number } | null>(null);
  const hasAutoOpenedRef = useRef(false);
  const [isModalMounted, setIsModalMounted] = useState(false);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [isHeroPickerOpen, setIsHeroPickerOpen] = useState(false);
  const [isSystemSettingsOpen, setIsSystemSettingsOpen] = useState(false);

  // Desktop custom drag + long-press radial menu state (mobile always stays at fixed default spot)
  const [dragPreviewPos, setDragPreviewPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingCompanion, setIsDraggingCompanion] = useState(false);
  const [radialMenuState, setRadialMenuState] = useState<{
    centerX: number;
    centerY: number;
    shiftX: number;
  } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const didDragRef = useRef(false);
  const suppressNextClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startScreenX: number;
    startScreenY: number;
    startElemX: number;
    startElemY: number;
  } | null>(null);

  // Smooth animated open and close transitions
  useEffect(() => {
    if (effectiveGrindBotOpen) {
      if (isOverlayMode) {
        void useDashboardStore.persist.rehydrate();
      }
      setIsModalMounted(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setIsModalVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else if (isModalMounted) {
      setIsModalVisible(false);
      const t = setTimeout(() => setIsModalMounted(false), 260);
      return () => clearTimeout(t);
    }
  }, [effectiveGrindBotOpen, isModalMounted, isOverlayMode]);

  const todayKey = getLocalDateStr(0);
  const todayMins = history?.[todayKey] || 0;

  const activeTimerSnapshot = useMemo(
    () => ({
      activeTaskId: activeTaskId ?? null,
      timerInitialMins: timerInitialMins ?? null,
      timerEndAt: isOverlayMode ? (overlayTimerEndAt ?? timerEndAt ?? null) : (timerEndAt ?? null),
      timerPausedLeft: timerPausedLeft ?? null,
      timerLastSavedChunks: timerLastSavedChunks ?? 0,
    }),
    [activeTaskId, timerInitialMins, isOverlayMode, overlayTimerEndAt, timerEndAt, timerPausedLeft, timerLastSavedChunks],
  );

  // Classify targets due today (includes live unsaved minutes on active task timer so there is zero 5m lag)
  const { pendingToday, completedToday, todayFocusLeftMins } = useMemo(() => {
    const scheduled = (grindTargets || []).filter((t) => isTargetScheduledForDate(t, todayKey));
    const completed = scheduled.filter((t) => isTargetCompletedOn(t, todayKey));
    const pending = scheduled
      .filter((t) => !isTargetCompletedOn(t, todayKey))
      .sort((a, b) => (b.priority === 'high' ? 1 : 0) - (a.priority === 'high' ? 1 : 0));
    const focusLeft = pending.reduce((sum, t) => {
      const liveExtra = getLiveTargetUnsavedMins(t.id, activeTimerSnapshot, modalNowMs);
      return sum + getTargetRemainingToday(t, todayKey, liveExtra);
    }, 0);
    return { pendingToday: pending, completedToday: completed, todayFocusLeftMins: focusLeft };
  }, [grindTargets, todayKey, activeTimerSnapshot, modalNowMs]);

  const upcomingDeadlines = useMemo(
    () => getUpcomingCalendarDeadlines(deadlines || [], todayKey, 15),
    [deadlines, todayKey]
  );

  const todayOrTomorrowDeadlines = useMemo(
    () => upcomingDeadlines.filter((d) => d.daysLeft === 0 || d.daysLeft === 1),
    [upcomingDeadlines]
  );

  const closestCountdowns = useMemo(
    () => getClosestCountdowns(countdowns || [], modalNowMs, 2),
    [countdowns, modalNowMs]
  );

  useEffect(() => {
    if (!effectiveGrindBotOpen) return;
    setModalNowMs(Date.now());
    const t = setInterval(() => setModalNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [effectiveGrindBotOpen]);

  const activeSkin = isOverlayMode ? (overlaySkin || grindBotSkin) : grindBotSkin;
  const companionMeta = useMemo(() => getCompanionMeta(activeSkin), [activeSkin]);

  const effectiveTodayMins = isOverlayMode ? (overlayTodayMins ?? todayMins) : todayMins;
  const effectiveDailyGoalMins = isOverlayMode
    ? (overlayDailyGoalMins ?? grindBotDailyFocusGoalMins ?? 240)
    : (grindBotDailyFocusGoalMins || 240);
  const effectivePendingCount = isOverlayMode
    ? (overlayPendingCount ?? pendingToday.length)
    : pendingToday.length;

  const currentHour = new Date().getHours();
  const mood = isOverlayMode && overlayAlarmPlaying
    ? 'urgent'
    : computeGrindBotMood({
        todayMins: effectiveTodayMins,
        dailyGoalMins: effectiveDailyGoalMins,
        pendingCount: effectivePendingCount,
        hour: currentHour,
      });

  // Rotate speech ticker through pending targets when collapsed
  useEffect(() => {
    if (effectiveGrindBotOpen || pendingToday.length === 0 || (isOccluded && !isOverlayMode)) return;
    const id = setInterval(() => {
      setTickerIdx((prev) => (prev + 1) % pendingToday.length);
    }, 3600);
    return () => clearInterval(id);
  }, [effectiveGrindBotOpen, pendingToday.length, isOccluded, isOverlayMode]);

  // Overlay fullscreen modal vs floating radial menu state notifications
  useEffect(() => {
    if (!isOverlayMode) return;
    onFullscreenOverlayChange?.(
      Boolean(isModalMounted || isHeroPickerOpen || isSystemSettingsOpen),
    );
  }, [
    isOverlayMode,
    isModalMounted,
    isHeroPickerOpen,
    isSystemSettingsOpen,
    onFullscreenOverlayChange,
  ]);

  useEffect(() => {
    if (!isOverlayMode) return;
    const isMenuOpen = Boolean(radialMenuState);
    onRadialMenuOpenChange?.(isMenuOpen);
    if (!isMenuOpen) return;
    const closeMenu = () => {
      if (isFilePickerActive()) return;
      setRadialMenuState(null);
    };
    window.addEventListener('blur', closeMenu);
    window.addEventListener('grindboard-overlay-outside-click', closeMenu);
    return () => {
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('grindboard-overlay-outside-click', closeMenu);
    };
  }, [isOverlayMode, radialMenuState, onRadialMenuOpenChange]);

  // Close radial menu and Quests Overview modal when clicking outside (allows background to remain interactive)
  useEffect(() => {
    if (!radialMenuState) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      if (isFilePickerActive()) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-radial-menu="true"]') || target.closest('[data-companion-trigger="true"]')) {
        return;
      }
      setRadialMenuState(null);
    };
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [radialMenuState]);

  useEffect(() => {
    if (!isModalMounted) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      if (isFilePickerActive()) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (questModalCardRef.current?.contains(target)) return;
      if (target.closest('[data-portal-modal="true"]') || target.closest('[data-companion-trigger="true"]')) {
        return;
      }
      setEffectiveGrindBotOpen(false);
    };
    const onOverlayOutsideClick = () => {
      if (isFilePickerActive()) return;
      setIsHeroPickerOpen(false);
      setIsSystemSettingsOpen(false);
      setEffectiveGrindBotOpen(false);
    };
    const onWindowBlur = () => {
      if (isFilePickerActive() || isHeroPickerOpen || isSystemSettingsOpen) return;
      setEffectiveGrindBotOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    window.addEventListener('grindboard-overlay-outside-click', onOverlayOutsideClick);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDownOutside, true);
      window.removeEventListener('grindboard-overlay-outside-click', onOverlayOutsideClick);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isModalMounted, isHeroPickerOpen, isSystemSettingsOpen, setEffectiveGrindBotOpen]);

  // Live Today Rank Check: triggers on mount & whenever todayMins updates (desktop main window only)
  useEffect(() => {
    if (isOverlayMode || !_hasHydrated) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const timer = setTimeout(async () => {
      try {
        const inDemo = isDemoSessionActive();
        const token = !inDemo ? (localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token')) : null;
        if (!token && !inDemo) return;
        const offset = new Date().getTimezoneOffset();
        const json = await dedupJsonFetch(
          `api:leaderboard:${offset}:${inDemo ? 'demo' : 'auth'}`,
          async () => {
            const res = await fetch(`/api/leaderboard?offset=${offset}`, {
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
              cache: 'no-store',
            });
            if (!res.ok) return null;
            return res.json();
          },
          15_000,
        );
        if (!json) return;
        if (Array.isArray(json.leaderboard)) {
          const rows = inDemo
            ? [...json.leaderboard.filter((u: any) => !u.isMe), { id: 'demo-visitor-me', isMe: true, todayFocused: todayMins }]
            : json.leaderboard;
          const { rank, total } = computeTodayRankFromLeaderboard(rows, todayMins);
          if (rank !== null) {
            setTodayRank(rank);
            setTotalRankedPlayers(total);
            if (!inDemo) {
              localStorage.setItem('grindboard_cached_today_rank', String(rank));
            }
          }
        }
      } catch {
        /* ignore offline/transient errors */
      }
    }, 900);

    return () => clearTimeout(timer);
  }, [_hasHydrated, todayMins]);

  // Auto-open strictly AFTER DayStartModal settles/closes
  useEffect(() => {
    if (isOverlayMode || !_hasHydrated || hasAutoOpenedRef.current) return;
    if (grindBotAutoOpen === 'off') {
      hasAutoOpenedRef.current = true;
      return;
    }
    if (isDayStartModalOpen || isTourOpen || isSettingsOpen) return;

    // Wait until wake-up modal has either logged today or been explicitly snoozed/dismissed
    const hasLoggedWakeup =
      Boolean(dailyTimes?.[todayKey]?.wakeupTime) ||
      (typeof window !== 'undefined' &&
        (localStorage.getItem('grindboard_wakeup_date') === todayKey ||
          localStorage.getItem('grindboard_wakeup_offline_dismissed_date') === todayKey ||
          parseInt(localStorage.getItem('wakeup_snooze_until') || '0', 10) > Date.now()));

    if (!hasLoggedWakeup) return;

    const shouldOpen =
      grindBotAutoOpen === 'always' ||
      (grindBotAutoOpen === 'pending' && pendingToday.length > 0);

    if (!shouldOpen) {
      hasAutoOpenedRef.current = true;
      return;
    }

    const openTimer = setTimeout(() => {
      const latest = useDashboardStore.getState();
      if (latest.isDayStartModalOpen || latest.isTourOpen || latest.isSettingsOpen) return;
      hasAutoOpenedRef.current = true;
      setIsGrindBotOpen(true);
    }, 550);

    return () => clearTimeout(openTimer);
  }, [
    _hasHydrated,
    grindBotAutoOpen,
    isDayStartModalOpen,
    isTourOpen,
    isSettingsOpen,
    dailyTimes,
    todayKey,
    pendingToday.length,
    setIsGrindBotOpen,
  ]);

  const [isIdlePointing, setIsIdlePointing] = useState(false);
  const idlePointingRef = useRef(false);
  const onIdlePointChangedRef = useRef(onIdlePointChanged);
  onIdlePointChangedRef.current = onIdlePointChanged;

  const idleState = useIdleState();
  const isSqueezeAnimating = useIdleSqueezeAnim();
  const [cooldownNow, setCooldownNow] = useState<number>(() => Date.now());

  const effectiveIdleConfig = useMemo(() => {
    const snap = readIdleConfigSnapshot();
    if (isOverlayMode) return snap;
    return {
      ...snap,
      enabled: Boolean(idleOverlayEnabled),
      cooldownMins: Math.max(1, Number(idleCooldownMins) || snap.cooldownMins || 5),
    };
  }, [isOverlayMode, idleOverlayEnabled, idleCooldownMins, idleState.updatedAt]);

  const effectiveTimerEndAt = isOverlayMode ? (overlayTimerEndAt ?? timerEndAt) : timerEndAt;
  const effectiveStopwatchStartTime = isOverlayMode
    ? (overlayStopwatchStartTime ?? stopwatchStartTime)
    : stopwatchStartTime;
  const isFocusRunning = Boolean(effectiveTimerEndAt || effectiveStopwatchStartTime);

  const isSnoozedCooldown =
    effectiveIdleConfig.enabled &&
    !isFocusRunning &&
    idleState.phase === 'snoozed_cooldown' &&
    Boolean(idleState.cooldownUntil && idleState.cooldownUntil > cooldownNow);

  useEffect(() => {
    if (!effectiveIdleConfig.enabled || idleState.phase !== 'snoozed_cooldown' || isFocusRunning) {
      return;
    }
    setCooldownNow(Date.now());
    const id = setInterval(() => setCooldownNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [effectiveIdleConfig.enabled, idleState.phase, idleState.cooldownUntil, isFocusRunning]);

  const triggerCompanionSqueeze = useCallback(() => {
    const mins = effectiveIdleConfig.cooldownMins || 5;
    squeezeIdleOverlay(mins);
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'SQUEEZE_IDLE_OVERLAY', ts: Date.now() });
    }
    idlePointingRef.current = false;
    setIsIdlePointing(false);
    setPointDelta(null);
    setIdleNudgeActiveState(false);
    onIdlePointChangedRef.current?.();
  }, [effectiveIdleConfig.cooldownMins, isOverlayMode]);

  const computeIdlePointDelta = useCallback((): { x: number; y: number } | null => {
    if (typeof document === 'undefined' || !companionRef.current) return null;
    const viewW = isOverlayMode ? (overlayWorkAreaCss?.width || 1920) : window.innerWidth;
    const viewH = isOverlayMode ? (overlayWorkAreaCss?.height || 1040) : window.innerHeight;
    const anchor = isOverlayMode
      ? (overlayAnchorPos ?? resolveCompanionScreenPos(companionOverlayLayout, viewW, viewH))
      : resolveCompanionScreenPos(companionOverlayLayout, viewW, viewH);

    const desktopPx = Math.max(56, Math.min(150, Number(grindBotDesktopSize) || 96));
    const compRect = companionRef.current.getBoundingClientRect();
    const compW = Math.max(156, desktopPx + 24, Math.ceil(compRect.width || 0));
    const compH = Math.max(desktopPx + 42, Math.ceil(compRect.height || 0));

    const originX = isOverlayMode ? (overlayOriginCss?.x ?? 0) : 0;
    const originY = isOverlayMode ? (overlayOriginCss?.y ?? 0) : 0;
    const focusEl = document.querySelector('[data-tour="focus-pill"]');

    let targetX = Math.max(16, Math.min(viewW - compW - 16, Math.round(viewW / 2) + 210));
    let targetY = 16;

    if (focusEl) {
      const pillRect = focusEl.getBoundingClientRect();
      if (pillRect.width > 0 && pillRect.height > 0) {
        const pillLeft = originX + pillRect.left;
        const pillRight = originX + pillRect.right;
        const pillTop = originY + pillRect.top;
        const pillBottom = originY + pillRect.bottom;
        const gap = 22;

        if (pillRight + gap + compW <= viewW - 16) {
          targetX = Math.round(pillRight + gap);
          targetY = Math.max(16, Math.min(Math.round(viewH * 0.24), viewH - compH - 16, Math.round(pillTop)));
        } else if (pillLeft - gap - compW >= 16) {
          targetX = Math.round(pillLeft - gap - compW);
          targetY = Math.max(16, Math.min(Math.round(viewH * 0.24), viewH - compH - 16, Math.round(pillTop)));
        } else {
          targetX = Math.max(16, Math.min(viewW - compW - 16, Math.round((pillLeft + pillRight) / 2 - compW / 2)));
          targetY = Math.max(16, Math.min(viewH - compH - 16, Math.round(pillBottom + 14)));
        }
      }
    }

    targetX = Math.max(16, Math.min(viewW - compW - 16, targetX));
    targetY = Math.max(16, Math.min(viewH - compH - 16, targetY));

    return {
      x: Math.round(targetX - anchor.x),
      y: Math.round(targetY - anchor.y),
    };
  }, [
    isOverlayMode,
    overlayWorkAreaCss?.width,
    overlayWorkAreaCss?.height,
    overlayAnchorPos,
    overlayOriginCss?.x,
    overlayOriginCss?.y,
    companionOverlayLayout,
    grindBotDesktopSize,
  ]);

  // Synchronize Companion visual idle nudge state from unified idleState snapshot
  useEffect(() => {
    if (!_hasHydrated && !isOverlayMode) return;
    if (typeof window === 'undefined') return;

    const clearNudge = () => {
      if (idlePointingRef.current) {
        idlePointingRef.current = false;
        setIsIdlePointing(false);
        setPointDelta(null);
        setIdleNudgeActiveState(false);
        onIdlePointChangedRef.current?.();
      }
    };

    const activeHide = isMobile ? mobileHideConfig : hideConfig;
    const hiddenDesktop = !isOverlayMode && isHidden && (activeHide?.grindBot ?? activeHide?.manifestation ?? true);
    const hiddenOverlayComp = !isOverlayMode && isOverlayActiveFor('companion');

    if (
      !effectiveIdleConfig.enabled ||
      isFocusRunning ||
      idleState.phase !== 'idle_alert' ||
      (!isOverlayMode && (!showGrindBot || isPanicHidden || hiddenDesktop || hiddenOverlayComp)) ||
      effectiveGrindBotOpen ||
      Boolean(radialMenuState) ||
      Boolean(dragPreviewPos)
    ) {
      clearNudge();
      return;
    }

    const delta = computeIdlePointDelta();
    if (delta) {
      setPointDelta((prev) =>
        prev && prev.x === delta.x && prev.y === delta.y ? prev : delta,
      );
      if (!idlePointingRef.current) {
        idlePointingRef.current = true;
        setIsIdlePointing(true);
        setIdleNudgeActiveState(true);
        onIdlePointChangedRef.current?.();
      }
    }
  }, [
    _hasHydrated,
    isOverlayMode,
    effectiveIdleConfig.enabled,
    isFocusRunning,
    idleState.phase,
    idleState.updatedAt,
    showGrindBot,
    isPanicHidden,
    isHidden,
    isMobile,
    mobileHideConfig,
    hideConfig,
    isOverlayActiveFor,
    effectiveGrindBotOpen,
    radialMenuState,
    dragPreviewPos,
    computeIdlePointDelta,
  ]);

  const activeHideConfig = isMobile ? mobileHideConfig : hideConfig;
  const hiddenInFocusMode = isHidden && (activeHideConfig?.grindBot ?? activeHideConfig?.manifestation ?? true);
  const hiddenByOverlay = !isOverlayMode && isOverlayActiveFor('companion');
  const isDesktopCompanionVisible =
    !isOverlayMode && showGrindBot && !isPanicHidden && !hiddenInFocusMode && !effectiveGrindBotOpen && !hiddenByOverlay;

  // Report desktop companion bounds to Tauri so right-clicking the companion opens its wheel while empty desktop still shows Windows Explorer's menu
  useEffect(() => {
    if (isOverlayMode || !isTauriDesktop()) return;

    const sendClear = () => {
      void tauriInvoke('set_desktop_companion_rect', { x: 0, y: 0, width: 0, height: 0 });
    };

    if (!isDesktopCompanionVisible) {
      sendClear();
      return;
    }

    const syncRect = () => {
      const el = companionRef.current;
      if (!el) {
        sendClear();
        return;
      }
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (r.width <= 0 || r.height <= 0) {
        sendClear();
        return;
      }
      void tauriInvoke('set_desktop_companion_rect', {
        x: Math.round(r.left * dpr),
        y: Math.round(r.top * dpr),
        width: Math.round(r.width * dpr),
        height: Math.round(r.height * dpr),
      });
    };

    const raf = requestAnimationFrame(syncRect);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncRect) : null;
    if (ro && companionRef.current) ro.observe(companionRef.current);
    window.addEventListener('resize', syncRect);

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', syncRect);
      sendClear();
    };
  }, [
    isOverlayMode,
    isDesktopCompanionVisible,
    companionOverlayLayout,
    dragPreviewPos,
    grindBotDesktopSize,
    grindBotMobileSize,
    radialMenuState,
    pointDelta,
  ]);

  useEffect(() => {
    if (!isDraggingCompanion) return;
    const cancelDragOnBlur = () => {
      dragCleanupRef.current?.();
      dragSessionRef.current = null;
      setDragPreviewPos(null);
      setIsDraggingCompanion(false);
      didDragRef.current = false;
      suppressNextClickRef.current = false;
      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING = false;
      }
      if (isOverlayMode) {
        onDragActiveChange?.(false);
        if (isTauriDesktop()) {
          void tauriInvoke('set_overlay_drag_lock', { locked: false });
        }
      }
    };
    window.addEventListener('blur', cancelDragOnBlur);
    return () => window.removeEventListener('blur', cancelDragOnBlur);
  }, [isDraggingCompanion, isOverlayMode, onDragActiveChange]);

useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING = false;
      }
    };
  }, []);

useEffect(() => {
    if (!isDraggingCompanion) return;
    const cancelDragOnBlur = () => {
      dragCleanupRef.current?.();
      dragSessionRef.current = null;
      setDragPreviewPos(null);
      setIsDraggingCompanion(false);
      didDragRef.current = false;
      suppressNextClickRef.current = false;
      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING = false;
      }
      if (isOverlayMode) {
        if (isTauriDesktop()) {
          void tauriInvoke('set_overlay_drag_lock', { locked: false });
        }
        onDragActiveChange?.(false);
      }
    };
    window.addEventListener('blur', cancelDragOnBlur);
    return () => window.removeEventListener('blur', cancelDragOnBlur);
  }, [isDraggingCompanion, isOverlayMode, onDragActiveChange]);



  if (!isOverlayMode && (!showGrindBot || isPanicHidden || hiddenInFocusMode)) return null;

  const effectiveLocked = false;
  const activeDesktopPx = Math.max(56, Math.min(150, Number(grindBotDesktopSize) || 96));
  const activeMobilePx = Math.max(48, Math.min(120, Number(grindBotMobileSize) || 76));

  const resolvedDesktopPos = resolveCompanionScreenPos(
    companionOverlayLayout,
    viewportSize.w,
    viewportSize.h,
  );

  const clampDesktopPos = (x: number, y: number) => {
    const padX = Math.max(116, activeDesktopPx + 24);
    const padY = Math.max(140, activeDesktopPx + 48);
    const rawOverlayW = overlayWorkAreaCss?.width || 0;
    const rawOverlayH = overlayWorkAreaCss?.height || 0;
    const rawWinW = typeof window !== 'undefined' ? window.innerWidth : 0;
    const rawWinH = typeof window !== 'undefined' ? window.innerHeight : 0;
    const fallbackW = typeof window !== 'undefined' ? Math.max(320, window.screen?.availWidth || 1920) : 1920;
    const fallbackH = typeof window !== 'undefined' ? Math.max(240, window.screen?.availHeight || 1040) : 1040;
    const viewW = isOverlayMode
      ? Math.max(320, rawOverlayW > 200 ? rawOverlayW : fallbackW)
      : Math.max(320, rawWinW > 200 ? rawWinW : fallbackW);
    const viewH = isOverlayMode
      ? Math.max(240, rawOverlayH > 200 ? rawOverlayH : fallbackH)
      : Math.max(240, rawWinH > 200 ? rawWinH : fallbackH);
    const maxW = Math.max(120, viewW - padX);
    const maxH = Math.max(140, viewH - padY);
    return {
      x: Math.round(Math.max(8, Math.min(maxW, x))),
      y: Math.round(Math.max(8, Math.min(maxH, y))),
    };
  };

  const openRadialMenuNow = () => {
    if (!companionRef.current || typeof window === 'undefined') return;
    const rect = companionRef.current.getBoundingClientRect();
    const originX = isOverlayMode ? (overlayOriginCss?.x ?? 0) : 0;
    const originY = isOverlayMode ? (overlayOriginCss?.y ?? 0) : 0;
    const cx = originX + rect.left + rect.width / 2;
    const cy = originY + rect.top + rect.height / 2;
    const vw = isOverlayMode ? (overlayWorkAreaCss?.width || 1920) : window.innerWidth;
    const vh = isOverlayMode ? (overlayWorkAreaCss?.height || 1040) : window.innerHeight;
    // Wheel diameter reaches ~116px radius when 7-8 items are shown; companion half-width is ~52px.
    // Offset >= 178px prevents radial menu items from overlapping the companion avatar or rank pill.
    const wheelR = isMobile ? 102 : 118;
    const clearOffset = isMobile ? 132 : 178;
    const ratioX = cx / vw;

    let wheelCenterX = cx;
    let shiftX = 0;

    if (isMobile || ratioX < 0.34) {
      wheelCenterX = Math.min(vw - wheelR - 10, cx + clearOffset);
    } else if (ratioX > 0.66) {
      wheelCenterX = Math.max(wheelR + 10, cx - clearOffset);
    } else {
      wheelCenterX = Math.max(wheelR + 10, Math.min(vw - wheelR - 10, cx));
      const preferredShift = ratioX >= 0.5 ? clearOffset : -clearOffset;
      const shiftedX = cx + preferredShift;
      shiftX = shiftedX < 64 || shiftedX > vw - 64 ? -preferredShift : preferredShift;
    }

    const wheelCenterY = Math.max(wheelR + 14, Math.min(vh - wheelR - 14, cy));
    setRadialMenuState({ centerX: wheelCenterX, centerY: wheelCenterY, shiftX });
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleCompanionPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearLongPressTimer();
    dragCleanupRef.current?.();
    longPressTriggeredRef.current = false;
    didDragRef.current = false;

    const nudgeX = pointDelta?.x ?? 0;
    const nudgeY = pointDelta?.y ?? 0;
    const rect = companionRef.current?.getBoundingClientRect();
    const anchorX = isOverlayMode
      ? (overlayAnchorPos?.x ?? (companionOverlayLayout.x ?? (rect ? rect.left : 0)))
      : (demoDefaultDesktopPos ?? resolvedDesktopPos).x;
    const anchorY = isOverlayMode
      ? (overlayAnchorPos?.y ?? (companionOverlayLayout.y ?? (rect ? rect.top : 0)))
      : (demoDefaultDesktopPos ?? resolvedDesktopPos).y;

    const sess = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      startElemX: anchorX + nudgeX,
      startElemY: anchorY + nudgeY,
    };
    dragSessionRef.current = sess;

    const targetEl = e.currentTarget;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore if synthetic event */
    }

    if (!isMobile) {
      e.preventDefault();
      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING = true;
      }
      if (isOverlayMode && isTauriDesktop()) {
        void tauriInvoke('set_overlay_drag_lock', { locked: true });
      }
    }

    // Support touch long-press only when touch-tapped; desktop mouse uses right-click for menu so direct drag is instant
    if (e.pointerType === 'touch') {
      longPressTimerRef.current = setTimeout(() => {
        if (!didDragRef.current) {
          longPressTriggeredRef.current = true;
          openRadialMenuNow();
        }
      }, 420);
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowUp);
      dragCleanupRef.current = null;
    };

    const onWindowMove = (ev: PointerEvent) => {
      if (ev.pointerId !== sess.pointerId) return;
      const dx = isOverlayMode ? ev.screenX - sess.startScreenX : ev.clientX - sess.startClientX;
      const dy = isOverlayMode ? ev.screenY - sess.startScreenY : ev.clientY - sess.startClientY;
      const dist = Math.hypot(dx, dy);

      if (!isMobile && !effectiveLocked && !longPressTriggeredRef.current) {
        if (dist >= 6) {
          clearLongPressTimer();
          if (!didDragRef.current) {
            didDragRef.current = true;
            suppressNextClickRef.current = true;
            setIsDraggingCompanion(true);
            if (isOverlayMode) {
              onDragActiveChange?.(true);
            }
          }
          // Dragging the companion aside during idle_alert squeezes & snoozes the idle overlay
          if (idlePointingRef.current || pointDelta || (effectiveIdleConfig.enabled && idleState.phase === 'idle_alert')) {
            triggerCompanionSqueeze();
          }
          const clamped = clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy);
          setDragPreviewPos(clamped);
        }
      } else if (dist > 10) {
        clearLongPressTimer();
      }
    };

    const onWindowUp = (ev: PointerEvent) => {
      if (ev.pointerId !== sess.pointerId) return;
      clearLongPressTimer();
      cleanup();

      const wasDragged = didDragRef.current;
      if (wasDragged && !isMobile && !effectiveLocked) {
        const dx = isOverlayMode ? ev.screenX - sess.startScreenX : ev.clientX - sess.startClientX;
        const dy = isOverlayMode ? ev.screenY - sess.startScreenY : ev.clientY - sess.startClientY;
        const finalPos = clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy);
        updateCompanionOverlayLayout({ ...companionOverlayLayout, x: finalPos.x, y: finalPos.y, locked: false });
        setGrindBotDesktopPos({ x: finalPos.x, y: finalPos.y });
        setDragPreviewPos(null);
      }

      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).__GRINDBOARD_COMPANION_DRAGGING = false;
      }
      if (isOverlayMode && isTauriDesktop()) {
        void tauriInvoke('set_overlay_drag_lock', { locked: false });
        onDragActiveChange?.(false);
      }
      setIsDraggingCompanion(false);
      dragSessionRef.current = null;

      try {
        if (targetEl.hasPointerCapture(ev.pointerId)) {
          targetEl.releasePointerCapture(ev.pointerId);
        }
      } catch {
        /* ignore */
      }

      if (wasDragged) {
        suppressNextClickRef.current = true;
        setTimeout(() => {
          didDragRef.current = false;
          suppressNextClickRef.current = false;
          longPressTriggeredRef.current = false;
        }, 300);
      } else {
        didDragRef.current = false;
        suppressNextClickRef.current = false;
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowUp);
  };

  

  
  const triggerEffectiveTimer = (mins: number, targetId?: string, targetTitle?: string) => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'START_QUICK_TIMER', mins });
    } else {
      triggerTimer(mins, targetId, targetTitle);
    }
  };

  const handleStartFocus = (target: GrindTarget) => {
    const liveExtra = getLiveTargetUnsavedMins(target.id, activeTimerSnapshot, Date.now());
    const remaining = getTargetRemainingToday(target, todayKey, liveExtra);
    const launchMins = remaining > 0 ? remaining : Math.max(1, target.durationMins || 25);
    triggerEffectiveTimer(launchMins, target.id, target.title);
    setEffectiveGrindBotOpen(false);
  };

  const tickerItem = pendingToday[tickerIdx % Math.max(1, pendingToday.length)];
  const hrsText = effectiveTodayMins >= 60 ? `${Math.floor(effectiveTodayMins / 60)}h ${effectiveTodayMins % 60}m` : `${effectiveTodayMins}m`;

  const demoDefaultDesktopPos =
    !isMobile && !isOverlayMode && isDemoMode && !resolvedDesktopPos.isCustom
      ? { x: 72, y: 14 }
      : null;

  const effectiveDesktopPos = !isMobile && !isOverlayMode
    ? dragPreviewPos || demoDefaultDesktopPos || resolvedDesktopPos
    : null;

  const overlayDragOffset =
    isOverlayMode && dragPreviewPos
      ? {
          x: Math.round(dragPreviewPos.x - (overlayAnchorPos?.x ?? resolvedDesktopPos.x)),
          y: Math.round(dragPreviewPos.y - (overlayAnchorPos?.y ?? resolvedDesktopPos.y)),
        }
      : null;

  const transformParts: string[] = [];
  if (overlayDragOffset) {
    transformParts.push(`translate(${overlayDragOffset.x}px, ${overlayDragOffset.y}px)`);
  } else {
    if (pointDelta) transformParts.push(`translate(${pointDelta.x}px, ${pointDelta.y}px)`);
    if (radialMenuState?.shiftX) transformParts.push(`translateX(${radialMenuState.shiftX}px)`);
  }

  const wrapperStyle: React.CSSProperties = {
    ...(effectiveDesktopPos ? { left: effectiveDesktopPos.x, top: effectiveDesktopPos.y } : {}),
    ...(transformParts.length > 0 ? { transform: transformParts.join(' ') } : {}),
  };

  const hasCustomPos = resolvedDesktopPos.isCustom;

  return (
    <>
      {/* 1. FLOATING COMPANION + SUBTEXT RANK PILL (Hidden on desktop while overlay copy is active) */}
      {!effectiveGrindBotOpen && !hiddenByOverlay && (
        <div
          ref={companionRef}
          data-companion-trigger="true"
          data-tour={isOverlayMode ? undefined : 'grindbot-toggle'}
          data-overlay-interactive={isOverlayMode ? 'true' : undefined}
          onTransitionEnd={(e) => {
            if (isOverlayMode && e.target === e.currentTarget && e.propertyName === 'transform') {
              onIdlePointChangedRef.current?.();
            }
          }}
          style={{
            ...(Object.keys(wrapperStyle).length > 0 ? wrapperStyle : {}),
            background: 'transparent',
            touchAction: 'none',
            WebkitUserDrag: 'none',
          } as React.CSSProperties}
          draggable={false}
          className={`${isOverlayMode ? 'relative pointer-events-auto select-none w-fit h-fit bg-transparent' : 'fixed bg-transparent'} flex flex-col items-center gap-1.5 ${
            isDraggingCompanion ? 'z-[9850]' : radialMenuState ? 'z-[9985]' : 'z-[9700]'
          } ${
            isDraggingCompanion || dragPreviewPos || (isOverlayMode && !pointDelta && !radialMenuState?.shiftX)
              ? 'transition-none select-none'
              : 'transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]'
          } ${
            isOverlayMode
              ? ''
              : isMobile
                ? `left-1.5 top-[min(6vh,calc(100dvh-185px))] ${isCalendarOpen ? '-translate-x-[135%] opacity-0' : 'translate-x-0 opacity-100'}`
                : ''
          }`}
        >
          {/* Idle Alert Squeeze Pill or Snoozed Cooldown Countdown Pill */}
          {isIdlePointing ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                triggerCompanionSqueeze();
              }}
              className="px-2.5 py-0.5 rounded-full bg-amber-400/95 hover:bg-amber-300 text-slate-950 text-[9.5px] font-black shadow-[0_0_16px_rgba(251,191,36,0.6)] flex items-center gap-1 cursor-pointer transition-all animate-bounce whitespace-nowrap"
              title={`Click to squeeze & snooze for ${effectiveIdleConfig.cooldownMins}m`}
            >
              <span>Idle &middot; Squeeze ({effectiveIdleConfig.cooldownMins}m)</span>
            </button>
          ) : isSnoozedCooldown && idleState.cooldownUntil ? (
            <span
              className="px-2.5 py-0.5 rounded-full bg-slate-900/90 border border-sky-400/40 text-sky-200 text-[9.5px] font-bold font-mono tabular-nums shadow-[0_0_12px_rgba(56,189,248,0.25)] whitespace-nowrap"
              title="Idle overlay snoozed"
            >
              Snoozed &middot; {formatCooldownMMSS(idleState.cooldownUntil - cooldownNow)}
            </span>
          ) : null}
          {/* Companion Clickable Body (Click: System or Squeeze | Right-click: Menu | Unlocked: Direct Drag) */}
          <button
            type="button"
            draggable={false}
            onPointerDown={handleCompanionPointerDown}
            onContextMenu={(e) => {
              e.preventDefault();
              if (longPressTriggeredRef.current || didDragRef.current || suppressNextClickRef.current) {
                e.stopPropagation();
                return;
              }
              if ((grindBotClickMode ?? 'default') === 'swapped') {
                openRadialMenuNow();
              } else {
                setEffectiveGrindBotOpen(true);
              }
            }}
            onClick={(e) => {
              if (longPressTriggeredRef.current || didDragRef.current || suppressNextClickRef.current) {
                e.preventDefault();
                e.stopPropagation();
                longPressTriggeredRef.current = false;
                didDragRef.current = false;
                suppressNextClickRef.current = false;
                return;
              }
              if (effectiveIdleConfig.enabled && idleState.phase === 'idle_alert') {
                triggerCompanionSqueeze();
                return;
              }
              if ((grindBotClickMode ?? 'default') === 'swapped') {
                setEffectiveGrindBotOpen(true);
              } else {
                openRadialMenuNow();
              }
            }}
            style={{
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              WebkitUserDrag: 'none',
              touchAction: 'none',
              background: 'transparent',
            } as React.CSSProperties}
            className={`relative group active:scale-95 transition-transform focus:outline-none touch-none select-none bg-transparent border-0 p-0 appearance-none ${
              !isMobile && !effectiveLocked
                ? 'cursor-grab active:cursor-grabbing'
                : 'cursor-pointer'
            }`}
            title={
              effectiveIdleConfig.enabled && idleState.phase === 'idle_alert'
                ? `Click or drag to squeeze & snooze idle alert (${effectiveIdleConfig.cooldownMins}m)`
                : !isMobile
                  ? (grindBotClickMode ?? 'default') === 'swapped'
                    ? 'Drag to move • Click for System • Right-click for Menu'
                    : 'Drag to move • Click for Menu • Right-click for System'
                  : 'Click for System • Long-press for Menu'
            }
          >
            <div
              className={`transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
                isSqueezeAnimating ? 'scale-x-[1.18] scale-y-[0.84]' : 'scale-100'
              }`}
            >
              <GrindBotAvatar
                skin={activeSkin}
                mood={mood}
                size={isMobile ? activeMobilePx : activeDesktopPx}
                isPointing={Boolean(pointDelta)}
                showEmote={isOverlayMode}
              />
            </div>
            {effectivePendingCount > 0 && (
              <span className="absolute -top-1 -right-1 z-30 min-w-[20px] h-[20px] px-1 rounded-full bg-sky-500 text-slate-950 text-[10px] font-black flex items-center justify-center border border-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.85)]">
                {effectivePendingCount}
              </span>
            )}
          </button>

          {/* Nice Subtext Directly Down To Companion Body: Live Today's GrindBoard Rank (opens Leaderboard modal directly) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isOverlayMode) {
                onOpenLeaderboard?.();
              } else if (isTauriDesktop()) {
                useDashboardStore.getState().setIsLeaderboardModalOpen(true);
              } else {
                setDesktopLeaderboardOpen(true);
              }
            }}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full border text-[9.5px] sm:text-[10px] font-extrabold text-sky-200 cursor-pointer transition-colors ${
              isOverlayMode
                ? 'bg-black/92 border-sky-400/45 hover:bg-sky-950'
                : 'bg-black/75 hover:bg-sky-950/90 border-sky-400/35 shadow-md backdrop-blur-md'
            }`}
            title="Live GrindBoard Rank Today — Click to open Leaderboard"
          >
            <Trophy className="w-2.5 h-2.5 text-amber-400 shrink-0" />
            <span>
              {todayRank !== null
                ? `Rank #${todayRank}${totalRankedPlayers > 0 ? `/${totalRankedPlayers}` : ''}`
                : totalRankedPlayers > 0
                  ? `${hrsText} • ${totalRankedPlayers} active`
                  : hrsText}
            </span>
          </button>
        </div>
      )}

      {/* 1B. SMART EDGE-AWARE RADIAL QUICK WHEEL (Long-press / Right-click, portaled to document.body) */}
      {!effectiveGrindBotOpen && radialMenuState && typeof document !== 'undefined' && createPortal(
        <GrindBotRadialMenu
          centerX={radialMenuState.centerX}
          centerY={radialMenuState.centerY}
          accentHex={companionMeta.accentHex}
          glowRgba={companionMeta.glowRgba}
          isMobile={isMobile}
          isOverlayMode={isOverlayMode}
          isHiddenMode={isHidden}
          isDesktopLocked={effectiveLocked}
          isPlansOpen={isPlansOpen}
          hasPendingFocus={pendingToday.length > 0}
          isTauriRuntime={isTauriDesktop()}
          onSleep={() => {
            if (isOverlayMode) {
              broadcastOverlayMessage({ type: 'ENTER_SLEEP_MODE' });
              if (isTauriDesktop()) {
                void tauriInvoke('set_sleep_power_save', { active: true }).catch(() => {});
              }
            } else {
              window.dispatchEvent(new CustomEvent('grindboard-enter-sleep'));
            }
          }}
          onClose={() => setRadialMenuState(null)}
          onStartFocus={() => {
            if (pendingToday.length > 0) {
              handleStartFocus(pendingToday[0]);
            } else {
              triggerEffectiveTimer(25);
            }
          }}
          onOpenSystem={() => {
            setActiveTab('today');
            setEffectiveGrindBotOpen(true);
          }}
          onOpenNotes={
            isOverlayMode
              ? onOpenNotes
              : () => useDashboardStore.getState().toggleNotes()
          }
          onOpenTasks={
            isOverlayMode
              ? onOpenTasks
              : () => {
                  if (isTauriDesktop()) {
                    useDashboardStore.getState().setIsTasksModalOpen(true);
                  } else {
                    setDesktopTasksOpen(true);
                  }
                }
          }
          onOpenTimetable={
            isOverlayMode
              ? onOpenTimetable
              : () => {
                  if (isTauriDesktop()) {
                    useDashboardStore.getState().setIsTimetableModalOpen(true);
                  } else {
                    setDesktopTimetableOpen(true);
                  }
                }
          }
          onOpenSettings={
            isOverlayMode
              ? onOpenSettings
              : () =>
                  useDashboardStore.setState({
                    isSettingsOpen: true,
                    settingsActiveTab: 'preferences',
                    connectInitialTab: undefined,
                  })
          }
          onOpenSkins={() => setIsHeroPickerOpen(true)}
          onOpenRanks={() => {
            if (isOverlayMode) {
              onOpenLeaderboard?.();
            } else if (isTauriDesktop()) {
              useDashboardStore.getState().setIsLeaderboardModalOpen(true);
            } else {
              setDesktopLeaderboardOpen(true);
            }
          }}
          onOpenStats={() => {
            if (isOverlayMode) {
              onOpenStats?.();
            } else {
              useDashboardStore.setState({ isStatsOpen: true, viewingFriend: null });
            }
          }}
          onToggleFocusMode={() => toggleHide()}
          onToggleRoadmapNotes={() => {
            const st = useDashboardStore.getState();
            if (st.isPlansOpen) {
              useDashboardStore.setState({ isPlansOpen: false });
            } else {
              markOpenRoadmapSessionNoteIfAvailable();
              useDashboardStore.setState({ isPlansOpen: true });
            }
          }}
        />,
        document.body
      )}

      {/* 2. UNIFIED [ SYSTEM ] QUESTS OVERVIEW MODAL (Portaled to document.body; transparent outside area) */}
      {isModalMounted && typeof document !== 'undefined' && createPortal(
        <div
          className={`fixed inset-0 z-[9990] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 lg:p-6 transition-opacity duration-250 ${
            isModalVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="w-full max-w-[1160px] flex items-center justify-center gap-4 lg:gap-7 pointer-events-none">
            {/* BIG LEFT COMPANION (Outside Modal Card — hidden on mobile) */}
            <div
              data-overlay-visual={isOverlayMode ? 'true' : undefined}
              className={`hidden md:flex flex-col items-center justify-center shrink-0 w-[170px] lg:w-[200px] bg-transparent pointer-events-none select-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isModalVisible ? 'opacity-100 translate-x-0 scale-100' : 'opacity-0 -translate-x-6 scale-95'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <GrindBotAvatar skin={activeSkin} mood={mood} size={172} showEmote={true} />
              </div>
              <span className="mt-2 text-xs font-semibold tracking-wide text-slate-300">
                {companionMeta.name}
              </span>
            </div>

            {/* MAIN SYSTEM QUESTS CARD (Only this card captures clicks & stays interactive) */}
            <div
              ref={questModalCardRef}
              data-overlay-interactive={isOverlayMode ? 'true' : undefined}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Quests System Overview"
              className={`pointer-events-auto relative flex-1 min-w-0 w-full max-w-[920px] h-[88dvh] sm:h-[84dvh] max-h-[750px] rounded-2xl sm:rounded-3xl border border-slate-800 ring-1 ring-white/10 bg-[#060b16]/98 text-white overflow-hidden flex flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isModalVisible
                  ? 'opacity-100 scale-100 translate-y-0'
                  : 'opacity-0 scale-95 translate-y-3'
              }`}
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.08),transparent_60%)] pointer-events-none" />

              <div className="relative z-10 flex flex-col flex-1 min-h-0">
                {/* COMPACT SINGLE-LINE HEADER */}
                <header className="px-4 sm:px-6 py-3.5 border-b border-slate-800/80 shrink-0">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => setIsHeroPickerOpen(true)}
                        className="md:hidden shrink-0 cursor-pointer active:scale-95 transition-transform focus:outline-none"
                        title="Change Companion Hero"
                      >
                        <GrindBotAvatar skin={activeSkin} mood={mood} size={34} showEmote={false} />
                      </button>
                      <h2 className="text-base sm:text-lg font-bold tracking-tight text-white truncate">
                        Quests
                      </h2>
                    </div>

                    {/* Desktop/tablet single-line tab control */}
                    <div
                      role="tablist"
                      aria-label="Quests views"
                      className="hidden sm:inline-flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800"
                    >
                      {([
                        { id: 'today', label: `Today (${pendingToday.length})`, icon: Target },
                        { id: 'weekly', label: 'Week', icon: CalendarDays },
                        { id: 'manage', label: 'Manage', icon: Sliders },
                      ] as const).map((tab) => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setActiveTab(tab.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                              active
                                ? 'bg-sky-400 text-slate-950 font-bold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsHeroPickerOpen(true)}
                        className="hidden md:inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-300 hover:text-white cursor-pointer transition-colors"
                        title="Switch Companion Hero"
                      >
                        <Palette className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                        <span>Hero</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setEffectiveGrindBotOpen(false)}
                        aria-label="Close Quests Overview"
                        className="min-w-[36px] min-h-[36px] p-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                        title="Close"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile single-line 3-col tabs (< sm) */}
                  <div
                    role="tablist"
                    aria-label="Quests views"
                    className="grid grid-cols-3 gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 mt-2.5 sm:hidden"
                  >
                    {([
                      { id: 'today', label: `Today (${pendingToday.length})`, icon: Target },
                      { id: 'weekly', label: 'Week', icon: CalendarDays },
                      { id: 'manage', label: 'Manage', icon: Sliders },
                    ] as const).map((tab) => {
                      const Icon = tab.icon;
                      const active = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setActiveTab(tab.id)}
                          className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                            active
                              ? 'bg-sky-400 text-slate-950 font-bold'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </header>

                {/* INTEGRATED TIME LEFT TODAY + FOCUS STRIP */}
                <HeaderDayCountdown
                  variant="strip"
                  openCount={pendingToday.length}
                  focusLeftMins={todayFocusLeftMins}
                  todayMins={effectiveTodayMins}
                  dailyGoalMins={effectiveDailyGoalMins}
                />

                {/* URGENT DEADLINES & COUNTDOWNS (Only rendered when non-empty on Today tab) */}
                {activeTab === 'today' &&
                  (todayOrTomorrowDeadlines.length > 0 || closestCountdowns.length > 0) && (
                    <div className="border-b border-slate-800/70 bg-slate-900/20 px-4 sm:px-6 py-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs shrink-0">
                      {todayOrTomorrowDeadlines.slice(0, 3).map((d) => (
                        <span key={d.id} className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
                          <Calendar
                            className={`w-3.5 h-3.5 shrink-0 ${
                              d.daysLeft === 0 ? 'text-rose-400' : 'text-amber-400'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="text-slate-200 font-medium truncate max-w-[180px] sm:max-w-[240px]">
                            {d.text}
                          </span>
                          <span
                            className={`font-mono font-semibold shrink-0 ${
                              d.daysLeft === 0 ? 'text-rose-400' : 'text-amber-300'
                            }`}
                          >
                            {d.daysLeft === 0 ? 'Today' : 'Tomorrow'}
                          </span>
                        </span>
                      ))}
                      {closestCountdowns.map((c) => (
                        <span key={c.id} className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
                          <Hourglass className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                          <span className="text-slate-300 truncate max-w-[160px]">
                            {c.title || 'Target'}
                          </span>
                          <span
                            className={`font-mono font-semibold tabular-nums shrink-0 ${
                              c.remainingMs <= 0 ? 'text-emerald-400' : 'text-sky-300'
                            }`}
                          >
                            {formatCountdownBrief(c.remainingMs)}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                {/* MAIN WORKSPACE */}
                <div className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 lg:p-6 overflow-hidden">
                  {activeTab === 'today' && (
                    <TodaySystemView
                      todayKey={todayKey}
                      pendingToday={pendingToday}
                      completedToday={completedToday}
                      spotlightId={spotlightId}
                      onSelectSpotlight={(id) => setSpotlightId(id)}
                      onStartFocus={handleStartFocus}
                      activeTimerSnapshot={activeTimerSnapshot}
                      nowMs={modalNowMs}
                      hideCountdown
                    />
                  )}
                  {activeTab === 'weekly' && <WeeklyPlannerView todayKey={todayKey} />}
                  {activeTab === 'manage' && (
                    <ManageAndStyleView
                      todayKey={todayKey}
                      onStartFocus={handleStartFocus}
                      activeTimerSnapshot={activeTimerSnapshot}
                      nowMs={modalNowMs}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Companion Selector Overlay Modal & Companion Settings Overlay Modal */}
      {isHeroPickerOpen && (
        <CompanionPickerModal isOpen={isHeroPickerOpen} onClose={() => setIsHeroPickerOpen(false)} />
      )}
      {isSystemSettingsOpen && (
        <GrindBotSettingsModal isOpen={isSystemSettingsOpen} onClose={() => setIsSystemSettingsOpen(false)} />
      )}
      {/* Unified Companion Tasks / Timetable / Leaderboard Modals when invoked from Desktop Companion */}
      {!isOverlayMode && (desktopTasksOpen || desktopTimetableOpen || desktopLeaderboardOpen) && (
        <DynamicOverlayFullModals
          isTasksOpen={desktopTasksOpen}
          onCloseTasks={() => setDesktopTasksOpen(false)}
          isTimetableOpen={desktopTimetableOpen}
          onCloseTimetable={() => setDesktopTimetableOpen(false)}
          isLeaderboardOpen={desktopLeaderboardOpen}
          onCloseLeaderboard={() => setDesktopLeaderboardOpen(false)}
          suppressGlobalModals={true}
        />
      )}
    </>
  );
}
