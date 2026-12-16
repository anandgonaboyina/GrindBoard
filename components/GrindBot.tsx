'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { X, Trophy, CalendarDays, Sliders, Target, Sparkles, Calendar, Hourglass, Palette } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';
import type { GrindTarget } from '@/store/dashboardStore/types';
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
  formatDurationHrsMin,
  getClosestCountdowns,
  getDynamicSystemQuote,
  getLocalDateStr,
  getTargetRemainingToday,
  getUpcomingCalendarDeadlines,
  isTargetCompletedOn,
  isTargetScheduledForDate,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import GrindBotRadialMenu from './GrindBotRadialMenu';
import { getCompanionMeta } from '@/lib/grindBotCharacters';
import ScrollableWithArrows from './ScrollableWithArrows';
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
    grindBotAutoOpen,
    grindBotDailyFocusGoalMins,
    grindTargets,
    deadlines,
    countdowns,
    history,
    dailyTimes,
    timerEndAt,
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
    grindBotLocked,
    setGrindBotLocked,
    grindBotDesktopSize,
    grindBotMobileSize,
    idleOverlayEnabled,
    idleCooldownMins,
    toggleHide,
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
  const [radialMenuState, setRadialMenuState] = useState<{
    centerX: number;
    centerY: number;
    shiftX: number;
  } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const wasDraggedRef = useRef(false);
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

  // Classify targets due today
  const { scheduledToday, pendingToday, completedToday } = useMemo(() => {
    const scheduled = (grindTargets || []).filter((t) => isTargetScheduledForDate(t, todayKey));
    const completed = scheduled.filter((t) => isTargetCompletedOn(t, todayKey));
    const pending = scheduled
      .filter((t) => !isTargetCompletedOn(t, todayKey))
      .sort((a, b) => (b.priority === 'high' ? 1 : 0) - (a.priority === 'high' ? 1 : 0));
    return { scheduledToday: scheduled, pendingToday: pending, completedToday: completed };
  }, [grindTargets, todayKey]);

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

  const companionSpeechLine = companionMeta.moodLines[mood];
  const systemStatusLine = useMemo(
    () =>
      getDynamicSystemQuote({
        hour: new Date().getHours(),
        todayMins: effectiveTodayMins,
        dailyGoalMins: effectiveDailyGoalMins,
        pendingCount: effectivePendingCount,
        totalTodayCount: scheduledToday.length,
        todayRank,
      }),
    [effectiveTodayMins, effectiveDailyGoalMins, effectivePendingCount, scheduledToday.length, todayRank],
  );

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
    const closeMenu = () => setRadialMenuState(null);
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
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (questModalCardRef.current?.contains(target)) return;
      if (target.closest('[data-portal-modal="true"]') || target.closest('[data-companion-trigger="true"]')) {
        return;
      }
      setEffectiveGrindBotOpen(false);
    };
    const onOverlayOutsideClick = () => {
      setIsHeroPickerOpen(false);
      setIsSystemSettingsOpen(false);
      setEffectiveGrindBotOpen(false);
    };
    const onWindowBlur = () => {
      if (isHeroPickerOpen || isSystemSettingsOpen) return;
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
        const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
        if (!token) return;
        const offset = new Date().getTimezoneOffset();
        const res = await fetch(`/api/leaderboard?offset=${offset}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) return;
        const json = await res.json();
        if (Array.isArray(json.leaderboard)) {
          const { rank, total } = computeTodayRankFromLeaderboard(json.leaderboard, todayMins);
          if (rank !== null) {
            setTodayRank(rank);
            setTotalRankedPlayers(total);
            localStorage.setItem('grindboard_cached_today_rank', String(rank));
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

    const originX = isOverlayMode ? (overlayOriginCss?.x ?? 0) : 0;
    const originY = isOverlayMode ? (overlayOriginCss?.y ?? 0) : 0;
    const focusEl = document.querySelector('[data-tour="focus-pill"]');
    // Position Companion near the top-right of the Focus Pill, staying well clear of center idle modal
    let targetX = Math.min(viewW - 140, Math.round(viewW / 2) + 210);
    let targetY = 12;

    if (focusEl) {
      const pillRect = focusEl.getBoundingClientRect();
      if (pillRect.width > 0 && pillRect.height > 0) {
        targetX = Math.max(12, Math.min(viewW - 140, Math.round(originX + pillRect.right + 26)));
        targetY = Math.max(8, Math.min(Math.round(viewH * 0.24), Math.round(originY + pillRect.top - 2)));
      }
    }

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

  if (!isOverlayMode && (!showGrindBot || isPanicHidden || hiddenInFocusMode)) return null;

  const effectiveLocked = companionOverlayLayout.locked;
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
    const viewW = isOverlayMode
      ? (overlayWorkAreaCss?.width || 1920)
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1020;
    const viewH = isOverlayMode
      ? (overlayWorkAreaCss?.height || 1040)
      : typeof window !== 'undefined'
        ? window.innerHeight
        : 840;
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
    longPressTriggeredRef.current = false;
    wasDraggedRef.current = false;

    const nudgeX = pointDelta?.x ?? 0;
    const nudgeY = pointDelta?.y ?? 0;
    const rect = companionRef.current?.getBoundingClientRect();
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      startElemX:
        (isOverlayMode
          ? (overlayAnchorPos?.x ?? (companionOverlayLayout.x ?? (rect ? rect.left : 0)))
          : resolvedDesktopPos.x) + nudgeX,
      startElemY:
        (isOverlayMode
          ? (overlayAnchorPos?.y ?? (companionOverlayLayout.y ?? (rect ? rect.top : 0)))
          : resolvedDesktopPos.y) + nudgeY,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore if synthetic event */
    }

    // Support touch long-press only when touch-tapped; desktop mouse uses right-click for menu so direct drag is instant
    if (e.pointerType === 'touch') {
      longPressTimerRef.current = setTimeout(() => {
        if (!wasDraggedRef.current) {
          longPressTriggeredRef.current = true;
          openRadialMenuNow();
        }
      }, 420);
    }
  };

  const handleCompanionPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    const dx = isOverlayMode ? e.screenX - sess.startScreenX : e.clientX - sess.startClientX;
    const dy = isOverlayMode ? e.screenY - sess.startScreenY : e.clientY - sess.startClientY;
    const dist = Math.hypot(dx, dy);

    if (!isMobile && !effectiveLocked && !longPressTriggeredRef.current) {
      if (dist > 4) {
        clearLongPressTimer();
        if (!wasDraggedRef.current && isOverlayMode) {
          onDragActiveChange?.(true);
        }
        // Dragging the companion aside during idle_alert squeezes & snoozes the idle overlay
        if (idlePointingRef.current || pointDelta || (effectiveIdleConfig.enabled && idleState.phase === 'idle_alert')) {
          triggerCompanionSqueeze();
        }
        wasDraggedRef.current = true;
        const clamped = clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy);
        if (isOverlayMode) {
          updateCompanionOverlayLayout({ ...companionOverlayLayout, x: clamped.x, y: clamped.y });
        } else {
          setDragPreviewPos(clamped);
        }
      }
    } else if (dist > 10) {
      clearLongPressTimer();
    }
  };

  const handleCompanionPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    clearLongPressTimer();
    if (wasDraggedRef.current && !isMobile && !effectiveLocked) {
      const sess = dragSessionRef.current;
      if (sess) {
        const dx = isOverlayMode ? e.screenX - sess.startScreenX : e.clientX - sess.startClientX;
        const dy = isOverlayMode ? e.screenY - sess.startScreenY : e.clientY - sess.startClientY;
        const finalPos = clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy);
        updateCompanionOverlayLayout({ ...companionOverlayLayout, x: finalPos.x, y: finalPos.y });
      }
      setDragPreviewPos(null);
    }
    if (isOverlayMode) {
      onDragActiveChange?.(false);
    }
    dragSessionRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
  };

  const triggerEffectiveTimer = (mins: number, targetId?: string, targetTitle?: string) => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'START_QUICK_TIMER', mins });
    } else {
      triggerTimer(mins, targetId, targetTitle);
    }
  };

  const handleStartFocus = (target: GrindTarget) => {
    const remaining = getTargetRemainingToday(target, todayKey);
    const launchMins = remaining > 0 ? remaining : Math.max(1, target.durationMins || 25);
    triggerEffectiveTimer(launchMins, target.id, target.title);
    setEffectiveGrindBotOpen(false);
  };

  const tickerItem = pendingToday[tickerIdx % Math.max(1, pendingToday.length)];
  const focusProgressPct = Math.min(100, Math.round((effectiveTodayMins / effectiveDailyGoalMins) * 100));
  const hrsText = effectiveTodayMins >= 60 ? `${Math.floor(effectiveTodayMins / 60)}h ${effectiveTodayMins % 60}m` : `${effectiveTodayMins}m`;

  const effectiveDesktopPos = !isMobile && !isOverlayMode
    ? dragPreviewPos || resolvedDesktopPos
    : null;

  const transformParts: string[] = [];
  if (pointDelta) transformParts.push(`translate(${pointDelta.x}px, ${pointDelta.y}px)`);
  if (radialMenuState?.shiftX) transformParts.push(`translateX(${radialMenuState.shiftX}px)`);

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
          style={{
            ...(Object.keys(wrapperStyle).length > 0 ? wrapperStyle : {}),
            background: 'transparent',
          }}
          className={`${isOverlayMode ? 'relative pointer-events-auto select-none w-fit h-fit bg-transparent' : 'fixed bg-transparent'} flex flex-col items-center gap-1.5 ${
            radialMenuState ? 'z-[9985]' : isOverlayMode ? 'z-30' : 'z-[92] sm:z-[45]'
          } ${
            dragPreviewPos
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
            onPointerDown={handleCompanionPointerDown}
            onPointerMove={handleCompanionPointerMove}
            onPointerUp={handleCompanionPointerUp}
            onPointerCancel={handleCompanionPointerUp}
            onContextMenu={(e) => {
              e.preventDefault();
              openRadialMenuNow();
            }}
            onClick={() => {
              if (longPressTriggeredRef.current || wasDraggedRef.current) {
                longPressTriggeredRef.current = false;
                wasDraggedRef.current = false;
                return;
              }
              if (effectiveIdleConfig.enabled && idleState.phase === 'idle_alert') {
                triggerCompanionSqueeze();
                return;
              }
              setEffectiveGrindBotOpen(true);
            }}
            style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', background: 'transparent' }}
            className={`relative group active:scale-95 transition-transform focus:outline-none touch-none select-none bg-transparent border-0 p-0 appearance-none ${
              !isMobile && !effectiveLocked
                ? 'cursor-grab active:cursor-grabbing'
                : 'cursor-pointer'
            }`}
            title={
              effectiveIdleConfig.enabled && idleState.phase === 'idle_alert'
                ? `Click or drag to squeeze & snooze idle alert (${effectiveIdleConfig.cooldownMins}m)`
                : !isMobile && !effectiveLocked
                  ? 'Drag to move • Click for System • Right-click for Menu'
                  : 'Click for System • Right-click for Notes, Tasks, Timetable, Stats, Settings & Lock'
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
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 hover:bg-sky-950/90 border border-sky-400/35 text-[9.5px] sm:text-[10px] font-extrabold text-sky-200 shadow-md backdrop-blur-md cursor-pointer transition-colors"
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

      {/* 1B. SMART EDGE-AWARE RADIAL QUICK WHEEL (Long-press / Right-click) */}
      {!effectiveGrindBotOpen && radialMenuState && (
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
          onToggleDesktopLock={() => {
            if (!isMobile) {
              updateCompanionOverlayLayout({ ...companionOverlayLayout, locked: !effectiveLocked });
            }
          }}
          onToggleRoadmapNotes={() => {
            const st = useDashboardStore.getState();
            if (st.isPlansOpen) {
              useDashboardStore.setState({ isPlansOpen: false });
            } else {
              markOpenRoadmapSessionNoteIfAvailable();
              useDashboardStore.setState({ isPlansOpen: true });
            }
          }}
        />
      )}

      {/* 2. UNIFIED [ SYSTEM ] QUESTS OVERVIEW MODAL (Desktop + Overlay share one crisp design; transparent outside area) */}
      {isModalMounted && (
        <div
          className={`fixed inset-0 z-[9990] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 lg:p-6 transition-opacity duration-250 ${
            isModalVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="w-full max-w-[1160px] flex flex-col items-center justify-center gap-2.5 sm:gap-3.5 pointer-events-none">
            {/* TRANSPARENT TOP CALLOUT (Two cleanly separated lines outside the modal card) */}
            <div
              data-overlay-visual={isOverlayMode ? 'true' : undefined}
              className={`w-full max-w-3xl px-3 flex flex-col items-center text-center gap-1 bg-transparent pointer-events-none select-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isModalVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-3'
              }`}
            >
              <p className="inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold text-sky-100 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="text-sky-300 font-extrabold">{companionMeta.name}:</span>
                <span>&ldquo;{companionSpeechLine}&rdquo;</span>
              </p>
              <p className="text-[11px] sm:text-xs font-medium text-slate-200/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
                {systemStatusLine}
              </p>
            </div>

            {/* UNIFIED STAGE: BIG LEFT COMPANION OUTSIDE CARD (Desktop md+) + MAIN QUESTS CARD */}
            <div className="w-full flex items-center justify-center gap-4 lg:gap-7 pointer-events-none">
              {/* BIG LEFT COMPANION (Outside Modal Card — hidden on mobile due to limited width) */}
              <div
                data-overlay-visual={isOverlayMode ? 'true' : undefined}
                className={`hidden md:flex flex-col items-center justify-center shrink-0 w-[180px] lg:w-[215px] bg-transparent pointer-events-none select-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isModalVisible ? 'opacity-100 translate-x-0 scale-100' : 'opacity-0 -translate-x-8 scale-90'
                }`}
              >
                <div className="relative flex items-center justify-center drop-shadow-[0_18px_36px_rgba(14,165,233,0.35)]">
                  <GrindBotAvatar skin={activeSkin} mood={mood} size={190} showEmote={true} />
                </div>
                <div className="mt-2 flex flex-col items-center gap-1 text-center bg-transparent">
                  <span className="text-sm font-extrabold tracking-wide text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
                    {companionMeta.name}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-950/75 border border-amber-400/40 text-amber-200 text-[10.5px] font-bold shadow-md">
                    <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                    {todayRank !== null
                      ? `Rank #${todayRank} / ${totalRankedPlayers}`
                      : totalRankedPlayers > 0
                        ? `>1m (${totalRankedPlayers} active)`
                        : 'No active ranks'}
                  </span>
                </div>
              </div>

              {/* MAIN SYSTEM QUESTS CARD (Only this card captures clicks & stays interactive) */}
              <div
                ref={questModalCardRef}
                data-overlay-interactive={isOverlayMode ? 'true' : undefined}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Quests System Overview"
                className={`pointer-events-auto relative flex-1 min-w-0 w-full max-w-[900px] h-[84dvh] max-h-[740px] rounded-2xl border border-sky-400/35 bg-[#060d1f]/95 backdrop-blur-xl text-white shadow-[0_24px_80px_rgba(0,0,0,0.78)] overflow-hidden flex flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isModalVisible
                    ? 'opacity-100 scale-100 translate-y-0'
                    : 'opacity-0 scale-95 translate-y-3'
                }`}
              >
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.1),transparent_55%)] pointer-events-none" />
                <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-sky-400/80 to-transparent" />

                <div className="relative z-10 p-3 sm:p-4 lg:p-5 flex flex-col gap-3 flex-1 min-h-0">
                  {/* CRISP HEADER */}
                  <div className="flex items-center justify-between gap-2.5 border-b border-white/10 pb-3 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {/* Mobile-only compact avatar button (big companion outside is desktop-only) */}
                      <button
                        type="button"
                        onClick={() => setIsHeroPickerOpen(true)}
                        className="md:hidden shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform focus:outline-none"
                        title="Change Companion Hero"
                      >
                        <GrindBotAvatar skin={activeSkin} mood={mood} size={42} showEmote={false} />
                      </button>

                      <div className="min-w-0 flex flex-col gap-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs sm:text-sm font-black uppercase tracking-[0.16em] text-sky-400">
                            Quests Overview
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsHeroPickerOpen(true)}
                            className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[10.5px] font-semibold text-slate-300 hover:text-white cursor-pointer transition-colors"
                            title="Switch Companion Hero"
                          >
                            <Palette className="w-3 h-3 text-sky-400" />
                            <span>Hero</span>
                          </button>
                          <span className="md:hidden inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] font-bold">
                            <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                            {todayRank !== null ? `#${todayRank}` : `${totalRankedPlayers} active`}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate">
                          {pendingToday.length} pending quest{pendingToday.length === 1 ? '' : 's'} today · {todayOrTomorrowDeadlines.length} urgent deadline{todayOrTomorrowDeadlines.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Desktop inline tabs */}
                      <div className="hidden lg:flex items-center gap-1 bg-slate-950/75 p-1 rounded-xl border border-white/10">
                        {([
                          { id: 'today', label: `Today (${pendingToday.length})`, icon: Target },
                          { id: 'weekly', label: 'Weekly', icon: CalendarDays },
                          { id: 'manage', label: 'Manage & Style', icon: Sliders },
                        ] as const).map((tab) => {
                          const Icon = tab.icon;
                          const active = activeTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setActiveTab(tab.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                                active
                                  ? 'bg-sky-500 text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                                  : 'text-slate-300 hover:text-white hover:bg-white/5'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                              <span>{tab.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setEffectiveGrindBotOpen(false)}
                        aria-label="Close Quests Overview"
                        className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 hover:text-white cursor-pointer transition-all active:scale-95 shrink-0"
                        title="Close"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* FOCUS TODAY PROGRESS STRIP */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 bg-slate-900/75 border border-white/10 rounded-xl px-3 py-2 shrink-0">
                    <div className="flex items-center justify-between sm:justify-start gap-2 shrink-0">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                        Focus Today
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-black font-mono text-white">
                          {hrsText} <span className="text-slate-400 font-semibold">/ {formatDurationHrsMin(grindBotDailyFocusGoalMins || 240)}</span>
                        </span>
                        <span className="text-[10.5px] font-black px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/35 text-sky-200 font-mono">
                          {focusProgressPct}%
                        </span>
                      </div>
                    </div>
                    <div className="flex-1 h-2 rounded-full bg-slate-800 border border-white/5 overflow-hidden p-[1px]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 shadow-[0_0_12px_rgba(56,189,248,0.5)] transition-all duration-500"
                        style={{ width: `${focusProgressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* MOBILE & TABLET (< lg): COMPACT TODAY/TOMORROW DEADLINES + NEAREST 2 COUNTDOWNS + TABS */}
                  <div className="flex flex-col gap-2 lg:hidden shrink-0">
                    {activeTab === 'today' && (todayOrTomorrowDeadlines.length > 0 || closestCountdowns.length > 0) && (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl border border-rose-400/25 bg-rose-950/20 px-2.5 py-2 flex flex-col gap-1 min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1 shrink-0">
                            <Calendar className="w-3 h-3 text-rose-400 shrink-0" /> Today &amp; Tomorrow
                          </span>
                          {todayOrTomorrowDeadlines.length === 0 ? (
                            <span className="text-[10.5px] text-slate-400 italic">None due soon</span>
                          ) : (
                            <div className="flex flex-col gap-1 max-h-[60px] overflow-y-auto custom-scrollbar pr-0.5">
                              {todayOrTomorrowDeadlines.map((d) => (
                                <div key={d.id} className="flex items-center justify-between gap-1 text-[10.5px] bg-slate-950/55 rounded px-1.5 py-0.5">
                                  <span className="text-slate-100 font-medium truncate">{d.text}</span>
                                  <span className={`text-[9.5px] font-mono font-bold shrink-0 ${d.daysLeft === 0 ? 'text-rose-300' : 'text-amber-300'}`}>
                                    {d.daysLeft === 0 ? 'Today' : 'Tomorrow'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-cyan-400/25 bg-cyan-950/20 px-2.5 py-2 flex flex-col gap-1 min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1 shrink-0">
                            <Hourglass className="w-3 h-3 text-cyan-400 shrink-0" /> Nearest Countdowns
                          </span>
                          {closestCountdowns.length === 0 ? (
                            <span className="text-[10.5px] text-slate-400 italic">None active</span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {closestCountdowns.map((c, idx) => (
                                <div key={c.id} className="flex items-center justify-between gap-1 text-[10.5px] bg-slate-950/55 rounded px-1.5 py-0.5">
                                  <span className="text-slate-100 font-medium truncate">{c.title || 'Target'}</span>
                                  <span className={`text-[9.5px] font-mono font-bold shrink-0 ${idx === 0 ? 'text-cyan-300' : 'text-slate-300'}`}>
                                    {formatCountdownBrief(c.remainingMs)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1.5 bg-slate-950/75 p-1 rounded-xl border border-white/10">
                      {([
                        { id: 'today', label: `Today (${pendingToday.length})`, icon: Target },
                        { id: 'weekly', label: 'Weekly', icon: CalendarDays },
                        { id: 'manage', label: 'Manage & Style', icon: Sliders },
                      ] as const).map((tab) => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                              active
                                ? 'bg-sky-500 text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* MAIN CONTENT AREA */}
                  <div className="flex flex-col lg:flex-row gap-3.5 flex-1 min-h-0">
                    {/* DESKTOP LEFT RAIL FOR TODAY TAB ONLY: TODAY/TOMORROW DEADLINES + NEAREST 2 COUNTDOWNS */}
                    {activeTab === 'today' && (
                      <div className="hidden lg:flex flex-col w-[265px] xl:w-[285px] shrink-0 h-full min-h-0">
                        <ScrollableWithArrows className="pr-1">
                          <div className="flex flex-col gap-3 pb-2">
                            <div className="rounded-xl border border-rose-400/25 bg-rose-950/15 p-3 flex flex-col gap-2">
                              <div className="flex items-center justify-between border-b border-rose-400/15 pb-1.5">
                                <span className="text-[10.5px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                                  <Calendar className="w-3.5 h-3.5 text-rose-400" /> Today &amp; Tomorrow
                                </span>
                                <span className="text-[10px] font-mono text-rose-200/80">
                                  {todayOrTomorrowDeadlines.length}
                                </span>
                              </div>
                              {todayOrTomorrowDeadlines.length === 0 ? (
                                <p className="text-[11px] text-slate-400 italic py-1.5">
                                  No deadlines due today or tomorrow.
                                </p>
                              ) : (
                                <div className="flex flex-col gap-1.5">
                                  {todayOrTomorrowDeadlines.map((d) => (
                                    <div key={d.id} className="flex items-start justify-between gap-2 text-xs bg-slate-950/60 border border-white/10 rounded-lg px-2.5 py-2">
                                      <span className="text-slate-100 font-medium break-words whitespace-pre-wrap leading-snug">{d.text}</span>
                                      <span className={`text-[10px] font-mono font-bold shrink-0 px-1.5 py-0.5 rounded mt-0.5 ${
                                        d.daysLeft === 0
                                          ? 'bg-rose-500/25 text-rose-200'
                                          : 'bg-amber-500/20 text-amber-200'
                                      }`}>
                                        {d.daysLeft === 0 ? 'Today' : 'Tomorrow'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="rounded-xl border border-cyan-400/25 bg-cyan-950/15 p-3 flex flex-col gap-2">
                              <div className="flex items-center justify-between border-b border-cyan-400/15 pb-1.5">
                                <span className="text-[10.5px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                                  <Hourglass className="w-3.5 h-3.5 text-cyan-400" /> Nearest Countdowns
                                </span>
                                <span className="text-[10px] font-mono text-cyan-200/80">
                                  {closestCountdowns.length}
                                </span>
                              </div>
                              {closestCountdowns.length === 0 ? (
                                <p className="text-[11px] text-slate-400 italic py-1.5">
                                  No active countdown targets set.
                                </p>
                              ) : (
                                <div className="flex flex-col gap-1.5">
                                  {closestCountdowns.map((c, idx) => (
                                    <div
                                      key={c.id}
                                      className={`flex items-start justify-between gap-2 text-xs rounded-lg px-2.5 py-2 border ${
                                        idx === 0
                                          ? 'bg-cyan-500/15 border-cyan-400/45 text-white shadow-[0_0_12px_rgba(34,211,238,0.12)]'
                                          : 'bg-slate-950/60 border-white/10 text-slate-200'
                                      }`}
                                    >
                                      <span className="font-medium break-words whitespace-pre-wrap leading-snug flex items-start gap-1.5 min-w-0">
                                        {idx === 0 && (
                                          <span className="text-[8.5px] font-black uppercase px-1.5 py-0.5 rounded bg-cyan-400 text-slate-950 shrink-0 mt-0.5">
                                            Next
                                          </span>
                                        )}
                                        <span className="break-words whitespace-pre-wrap">{c.title || 'Target'}</span>
                                      </span>
                                      <span className={`text-[10.5px] font-mono font-bold shrink-0 mt-0.5 ${
                                        c.remainingMs <= 0 ? 'text-emerald-300' : idx === 0 ? 'text-cyan-300' : 'text-slate-300'
                                      }`}>
                                        {formatCountdownBrief(c.remainingMs)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </ScrollableWithArrows>
                      </div>
                    )}

                    {/* RIGHT MAIN WORKSPACE */}
                    <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col">
                      {activeTab === 'today' && (
                        <TodaySystemView
                          todayKey={todayKey}
                          pendingToday={pendingToday}
                          completedToday={completedToday}
                          spotlightId={spotlightId}
                          onSelectSpotlight={(id) => setSpotlightId(id)}
                          onStartFocus={handleStartFocus}
                        />
                      )}
                      {activeTab === 'weekly' && <WeeklyPlannerView todayKey={todayKey} />}
                      {activeTab === 'manage' && (
                        <ManageAndStyleView
                          todayKey={todayKey}
                          onStartFocus={handleStartFocus}
                          onOpenHeroPicker={() => setIsHeroPickerOpen(true)}
                          onOpenSettings={() => setIsSystemSettingsOpen(true)}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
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
