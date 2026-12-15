'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { X, Trophy, CalendarDays, Sliders, Target, Sparkles, Calendar, Hourglass, Lock, Unlock, StickyNote, Map as MapIcon, GripVertical } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';
import type { GrindTarget } from '@/store/dashboardStore/types';
import {
  broadcastOverlayMessage,
  useDesktopOverlayVisibility,
  useWallpaperOccluded,
} from '@/lib/desktopOverlay';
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
import { TodaySystemView, WeeklyPlannerView, ManageAndStyleView, CompanionPickerModal, GrindBotSettingsModal } from './GrindBotSystemViews';

const DynamicCompanionQuickPanels = dynamic(() => import('./overlay/CompanionQuickPanels'), {
  ssr: false,
});

export interface GrindBotProps {
  isOverlayMode?: boolean;
  overlaySkin?: string;
  overlayTodayMins?: number;
  overlayDailyGoalMins?: number;
  overlayPendingCount?: number;
  overlayAlarmPlaying?: boolean;
  onDragHandlePointerDown?: (e: React.PointerEvent) => void;
  onPopoverChange?: (isOpen: boolean) => void;
}

export default function GrindBot({
  isOverlayMode = false,
  overlaySkin,
  overlayTodayMins,
  overlayDailyGoalMins,
  overlayPendingCount,
  overlayAlarmPlaying = false,
  onDragHandlePointerDown,
  onPopoverChange,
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
    isDayStartModalOpen,
    isTourOpen,
    isSettingsOpen,
    isHidden,
    isPanicHidden,
    hideConfig,
    mobileHideConfig,
    isCalendarOpen,
    triggerTimer,
    grindBotDesktopPos,
    setGrindBotDesktopPos,
    grindBotLocked,
    setGrindBotLocked,
    grindBotDesktopSize,
    grindBotMobileSize,
    toggleHide,
  } = useDashboardStore();

  const isMobile = useIsMobile(769);
  const { isOverlayActiveFor } = useDesktopOverlayVisibility();
  const isOccluded = useWallpaperOccluded();
  const [activeQuickPanel, setActiveQuickPanel] = useState<'notes' | 'roadmap' | null>(null);
  const [popoverOpenBelow, setPopoverOpenBelow] = useState(false);
  const [popoverAlignLeft, setPopoverAlignLeft] = useState(false);
  const overlayRootRef = useRef<HTMLDivElement>(null);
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
    startElemX: number;
    startElemY: number;
  } | null>(null);

  // Smooth animated open and close transitions
  useEffect(() => {
    if (isGrindBotOpen) {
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
  }, [isGrindBotOpen, isModalMounted]);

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

  const closestCountdowns = useMemo(
    () => getClosestCountdowns(countdowns || [], modalNowMs, 5),
    [countdowns, modalNowMs]
  );

  useEffect(() => {
    if (!isGrindBotOpen) return;
    setModalNowMs(Date.now());
    const t = setInterval(() => setModalNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isGrindBotOpen]);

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

  const dynamicQuote = useMemo(() => {
    const sysLine = getDynamicSystemQuote({
      hour: new Date().getHours(),
      todayMins: effectiveTodayMins,
      dailyGoalMins: effectiveDailyGoalMins,
      pendingCount: effectivePendingCount,
      totalTodayCount: scheduledToday.length,
      todayRank,
    });
    const charLine = companionMeta.moodLines[mood];
    return `${companionMeta.badgeIcon} ${companionMeta.name}: "${charLine}" • ${sysLine}`;
  }, [companionMeta, mood, effectiveTodayMins, effectiveDailyGoalMins, effectivePendingCount, scheduledToday.length, todayRank]);

  // Rotate speech ticker through pending targets when collapsed
  useEffect(() => {
    if (isGrindBotOpen || pendingToday.length === 0 || (isOccluded && !isOverlayMode)) return;
    const id = setInterval(() => {
      setTickerIdx((prev) => (prev + 1) % pendingToday.length);
    }, 3600);
    return () => clearInterval(id);
  }, [isGrindBotOpen, pendingToday.length, isOccluded, isOverlayMode]);

  // Overlay quick-panel popover collapse on click-outside / Escape & layout callback
  useEffect(() => {
    if (!isOverlayMode) return;
    onPopoverChange?.(Boolean(activeQuickPanel));
  }, [isOverlayMode, activeQuickPanel, onPopoverChange]);

  useEffect(() => {
    if (!isOverlayMode || !activeQuickPanel) return;
    const onPointerDown = (e: PointerEvent) => {
      if (overlayRootRef.current && !overlayRootRef.current.contains(e.target as Node)) {
        setActiveQuickPanel(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveQuickPanel(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOverlayMode, activeQuickPanel]);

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

  // Pointing helper: glides companion temporarily toward [data-tour="focus-pill"] and glides back
  const triggerFocusHoursPoint = () => {
    if (typeof document === 'undefined' || !companionRef.current) return;
    const focusEl = document.querySelector('[data-tour="focus-pill"]');
    if (!focusEl) return;

    const botRect = companionRef.current.getBoundingClientRect();
    const pillRect = focusEl.getBoundingClientRect();

    // Target just below-right of the Focus Pill so we don't block clicking it
    const targetX = pillRect.right + 14;
    const targetY = pillRect.top + 4;
    const dx = Math.max(-window.innerWidth + 120, Math.min(window.innerWidth - 120, targetX - botRect.left));
    const dy = Math.max(-botRect.top + 8, Math.min(window.innerHeight - 120, targetY - botRect.top));

    setPointDelta({ x: dx, y: dy });
    setTimeout(() => {
      setPointDelta(null);
    }, 3600);
  };

  // Gently nudge/point toward Focus Hours once after wake-up if 0m focused today & collapsed
  useEffect(() => {
    if (isOverlayMode || !_hasHydrated || isGrindBotOpen || todayMins > 0 || pendingToday.length === 0) return;
    if (isDayStartModalOpen || isHidden || isPanicHidden) return;
    const nudgeTimer = setTimeout(() => {
      triggerFocusHoursPoint();
    }, 9000);
    return () => clearTimeout(nudgeTimer);
  }, [isOverlayMode, _hasHydrated, isGrindBotOpen, todayMins, pendingToday.length, isDayStartModalOpen, isHidden, isPanicHidden]);

  const activeHideConfig = isMobile ? mobileHideConfig : hideConfig;
  const hiddenInFocusMode = isHidden && (activeHideConfig?.grindBot ?? activeHideConfig?.manifestation ?? true);
  const hiddenByOverlay = !isOverlayMode && isOverlayActiveFor('companion');
  if (!isOverlayMode && (!showGrindBot || isPanicHidden || hiddenInFocusMode)) return null;

  const activeDesktopPx = Math.max(56, Math.min(150, Number(grindBotDesktopSize) || 96));
  const activeMobilePx = Math.max(48, Math.min(120, Number(grindBotMobileSize) || 76));

  const clampDesktopPos = (x: number, y: number) => {
    const padX = Math.max(116, activeDesktopPx + 24);
    const padY = Math.max(140, activeDesktopPx + 48);
    const maxW = typeof window !== 'undefined' ? Math.max(120, window.innerWidth - padX) : 900;
    const maxH = typeof window !== 'undefined' ? Math.max(140, window.innerHeight - padY) : 700;
    return {
      x: Math.round(Math.max(12, Math.min(maxW, x))),
      y: Math.round(Math.max(12, Math.min(maxH, y))),
    };
  };

  const openRadialMenuNow = () => {
    if (!companionRef.current || typeof window === 'undefined') return;
    const rect = companionRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const wheelR = isMobile ? 102 : 112;
    const ratioX = cx / vw;

    let wheelCenterX = cx;
    let shiftX = 0;

    if (isMobile || ratioX < 0.34) {
      // Left edge: open wheel on the right side
      wheelCenterX = Math.min(vw - wheelR - 10, cx + (isMobile ? 116 : 134));
    } else if (ratioX > 0.66) {
      // Right edge: open wheel on the left side
      wheelCenterX = Math.max(wheelR + 10, cx - 134);
    } else {
      // Middle zone: replace companion's center with menu and glide companion smoothly beside it
      wheelCenterX = Math.max(wheelR + 10, Math.min(vw - wheelR - 10, cx));
      const preferredShift = ratioX >= 0.5 ? 124 : -124;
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

    const rect = companionRef.current?.getBoundingClientRect();
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startElemX: rect ? rect.left : 0,
      startElemY: rect ? rect.top : 0,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore if synthetic event */
    }

    longPressTimerRef.current = setTimeout(() => {
      if (!wasDraggedRef.current) {
        longPressTriggeredRef.current = true;
        openRadialMenuNow();
      }
    }, 420);
  };

  const handleCompanionPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    const dx = e.clientX - sess.startClientX;
    const dy = e.clientY - sess.startClientY;
    const dist = Math.hypot(dx, dy);

    if (!isMobile && !grindBotLocked && !longPressTriggeredRef.current) {
      if (dist > 6) {
        clearLongPressTimer();
        wasDraggedRef.current = true;
        setDragPreviewPos(clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy));
      }
    } else if (dist > 10) {
      clearLongPressTimer();
    }
  };

  const handleCompanionPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    clearLongPressTimer();
    if (wasDraggedRef.current && !isMobile && !grindBotLocked) {
      const sess = dragSessionRef.current;
      if (sess) {
        const dx = e.clientX - sess.startClientX;
        const dy = e.clientY - sess.startClientY;
        const finalPos = clampDesktopPos(sess.startElemX + dx, sess.startElemY + dy);
        setGrindBotDesktopPos(finalPos);
      }
      setDragPreviewPos(null);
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

  const handleStartFocus = (target: GrindTarget) => {
    const remaining = getTargetRemainingToday(target, todayKey);
    const launchMins = remaining > 0 ? remaining : Math.max(1, target.durationMins || 25);
    triggerTimer(launchMins, target.id, target.title);
    setIsGrindBotOpen(false);
  };

  const tickerItem = pendingToday[tickerIdx % Math.max(1, pendingToday.length)];
  const focusProgressPct = Math.min(100, Math.round((effectiveTodayMins / effectiveDailyGoalMins) * 100));
  const hrsText = effectiveTodayMins >= 60 ? `${Math.floor(effectiveTodayMins / 60)}h ${effectiveTodayMins % 60}m` : `${effectiveTodayMins}m`;

  const effectiveDesktopPos = !isMobile && !isOverlayMode
    ? dragPreviewPos || (grindBotDesktopPos ? clampDesktopPos(grindBotDesktopPos.x, grindBotDesktopPos.y) : null)
    : null;

  const transformParts: string[] = [];
  if (pointDelta) transformParts.push(`translate(${pointDelta.x}px, ${pointDelta.y}px)`);
  if (radialMenuState?.shiftX) transformParts.push(`translateX(${radialMenuState.shiftX}px)`);

  const wrapperStyle: React.CSSProperties = {
    ...(effectiveDesktopPos ? { left: effectiveDesktopPos.x, top: effectiveDesktopPos.y } : {}),
    ...(transformParts.length > 0 ? { transform: transformParts.join(' ') } : {}),
  };

  if (isOverlayMode) {
    const toggleQuickPanel = (target: 'notes' | 'roadmap') => {
      setActiveQuickPanel((prev) => {
        const next = prev === target ? null : target;
        if (next && overlayRootRef.current) {
          const rect = overlayRootRef.current.getBoundingClientRect();
          // Approximate screen position from viewport/window coords
          const approxScreenY = (typeof window !== 'undefined' ? window.screenY : 0) + rect.top;
          const approxScreenX = (typeof window !== 'undefined' ? window.screenX : 0) + rect.right;
          setPopoverOpenBelow(approxScreenY < 340);
          setPopoverAlignLeft(approxScreenX < 340);
        }
        return next;
      });
    };

    return (
      <div
        ref={overlayRootRef}
        className="relative flex flex-col items-end gap-1.5 pointer-events-auto select-none"
      >
        {/* Smooth Inline Quick-Access Popover (Notebook / Roadmap) */}
        {activeQuickPanel && (
          <div
            data-overlay-interactive="true"
            className={`absolute z-40 ${
              popoverOpenBelow ? 'top-full mt-2' : 'bottom-full mb-2'
            } ${popoverAlignLeft ? 'left-0' : 'right-0'}`}
          >
            <DynamicCompanionQuickPanels
              panel={activeQuickPanel}
              onClose={() => setActiveQuickPanel(null)}
            />
          </div>
        )}

        <div data-overlay-interactive="true" className="flex flex-col items-center gap-1.5">
          {/* Drag Handle + Compact Shortcut Triggers Row */}
          <div className="flex items-center gap-1 bg-black/75 border border-white/15 backdrop-blur-xl rounded-full px-2 py-1 shadow-lg">
            {onDragHandlePointerDown && (
              <span
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onDragHandlePointerDown(e);
                }}
                title="Drag Companion"
                className="cursor-grab active:cursor-grabbing text-white/45 hover:text-white/90 pr-0.5 flex items-center"
              >
                <GripVertical className="w-3 h-3" />
              </span>
            )}
            <button
              type="button"
              onClick={() => toggleQuickPanel('notes')}
              title="Quick Notebook"
              className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                activeQuickPanel === 'notes'
                  ? 'bg-yellow-400/25 border border-yellow-400/50 text-yellow-200'
                  : 'bg-white/5 hover:bg-white/15 border border-transparent text-white/80 hover:text-white'
              }`}
            >
              <StickyNote className="w-3 h-3 text-yellow-300" />
              <span>Notes</span>
            </button>
            <button
              type="button"
              onClick={() => toggleQuickPanel('roadmap')}
              title="Quick Roadmap"
              className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                activeQuickPanel === 'roadmap'
                  ? 'bg-indigo-500/30 border border-indigo-400/55 text-indigo-100'
                  : 'bg-white/5 hover:bg-white/15 border border-transparent text-white/80 hover:text-white'
              }`}
            >
              <MapIcon className="w-3 h-3 text-indigo-300" />
              <span>Roadmap</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => broadcastOverlayMessage({ type: 'OPEN_GRINDBOT' })}
            title={`Toggle ${companionMeta.name} System on Desktop`}
            className="relative group active:scale-95 transition-transform focus:outline-none cursor-pointer"
          >
            <GrindBotAvatar skin={companionMeta.id} mood={mood} size={104} showEmote={true} />
            {effectivePendingCount > 0 && (
              <span className="absolute -top-1 -right-1 z-30 min-w-[20px] h-[20px] px-1 rounded-full bg-sky-500 text-slate-950 text-[10px] font-black flex items-center justify-center border border-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.85)]">
                {effectivePendingCount}
              </span>
            )}
          </button>

          <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/80 border border-sky-400/35 text-[10px] font-extrabold text-sky-200 shadow-md backdrop-blur-md">
            <Trophy className="w-2.5 h-2.5 text-amber-400 shrink-0" />
            <span>
              {todayRank !== null
                ? `Rank #${todayRank}${totalRankedPlayers > 0 ? `/${totalRankedPlayers}` : ''} • ${hrsText}`
                : hrsText}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* 1. FLOATING COMPANION + SUBTEXT RANK PILL (Hidden on desktop while overlay copy is active) */}
      {!isGrindBotOpen && !hiddenByOverlay && (
        <div
          ref={companionRef}
          data-tour="grindbot-toggle"
          style={Object.keys(wrapperStyle).length > 0 ? wrapperStyle : undefined}
          className={`fixed flex flex-col items-center gap-1.5 ${
            radialMenuState ? 'z-[9985]' : 'z-[92] sm:z-[45]'
          } ${
            dragPreviewPos
              ? 'transition-none select-none'
              : 'transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]'
          } ${
            isMobile
              ? `left-1.5 top-[min(6vh,calc(100dvh-185px))] ${isCalendarOpen ? '-translate-x-[135%] opacity-0' : 'translate-x-0 opacity-100'}`
              : effectiveDesktopPos
                ? ''
                : 'top-6 right-4'
          }`}
        >
          {/* Desktop Move-Mode Quick Lock Chip */}
          {!isMobile && !grindBotLocked && (
            <button
              type="button"
              onClick={() => setGrindBotLocked(true)}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/90 hover:bg-amber-400 text-slate-950 text-[9.5px] font-black shadow-[0_0_12px_rgba(245,158,11,0.75)] cursor-pointer transition-all animate-pulse"
              title="Drag companion anywhere, then click to Lock position"
            >
              <Unlock className="w-2.5 h-2.5" />
              <span>Drag • Lock</span>
            </button>
          )}

          {/* Floating Live Speech / Ticker Pill */}
          {(pointDelta || tickerItem) && grindBotLocked && (
            <button
              type="button"
              onClick={() => setIsGrindBotOpen(true)}
              style={{
                borderColor: `${companionMeta.accentHex}77`,
                boxShadow: `0 0 16px ${companionMeta.glowRgba}`,
              }}
              className="hidden sm:flex items-center gap-1.5 max-w-[230px] px-2.5 py-1 rounded-full bg-[#040d1e]/90 border text-[10px] font-bold text-sky-100 backdrop-blur-md hover:brightness-110 transition-all cursor-pointer animate-in fade-in duration-300"
            >
              <span className="shrink-0 text-[10px] leading-none">{companionMeta.badgeIcon}</span>
              <span className="truncate">
                {pointDelta
                  ? todayMins === 0
                    ? `${companionMeta.tickerPrefix} 0m focused — start timer!`
                    : `${hrsText} focused today!`
                  : `${companionMeta.tickerPrefix}: ${tickerItem?.title}`}
              </span>
            </button>
          )}

          {/* Companion Clickable Body (Short press: System | Long press: Radial Wheel | Unlocked Desktop: Drag) */}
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
              setIsGrindBotOpen(true);
            }}
            style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
            className={`relative group active:scale-95 transition-transform focus:outline-none touch-none select-none ${
              !isMobile && !grindBotLocked
                ? 'cursor-grab active:cursor-grabbing ring-2 ring-dashed ring-amber-400/75 rounded-full p-1'
                : 'cursor-pointer'
            }`}
            title={!isMobile && !grindBotLocked ? 'Drag to reposition • Click to open' : 'Click to open • Hold (or right-click) for Quick Wheel'}
          >
            <GrindBotAvatar
              skin={grindBotSkin}
              mood={mood}
              size={isMobile ? activeMobilePx : activeDesktopPx}
              isPointing={Boolean(pointDelta)}
            />
            {pendingToday.length > 0 && (
              <span className="absolute -top-1 -right-1 z-30 min-w-[20px] h-[20px] px-1 rounded-full bg-sky-500 text-slate-950 text-[10px] font-black flex items-center justify-center border border-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.85)]">
                {pendingToday.length}
              </span>
            )}
            {!isMobile && !grindBotLocked && (
              <span className="absolute -top-1 -left-1 z-30 p-1 rounded-full bg-amber-400 text-slate-950 shadow-md">
                <Lock className="w-2.5 h-2.5" />
              </span>
            )}
          </button>

          {/* Nice Subtext Directly Down To Companion Body: Live Today's GrindBoard Rank */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              useDashboardStore.setState({
                isSettingsOpen: true,
                settingsActiveTab: 'connect',
                connectInitialTab: 'leaderboard',
              });
            }}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 hover:bg-sky-950/90 border border-sky-400/35 text-[9.5px] sm:text-[10px] font-extrabold text-sky-200 shadow-md backdrop-blur-md cursor-pointer transition-colors"
            title="Live GrindBoard Rank Today (updates with focus minutes)"
          >
            <Trophy className="w-2.5 h-2.5 text-amber-400 shrink-0" />
            <span>
              {todayRank !== null
                ? `Rank #${todayRank}/${totalRankedPlayers}`
                : totalRankedPlayers > 0
                  ? `${hrsText} • ${totalRankedPlayers} active`
                  : hrsText}
            </span>
          </button>
        </div>
      )}

      {/* 1B. SMART EDGE-AWARE RADIAL QUICK WHEEL (Long-press / Right-click) */}
      {!isGrindBotOpen && radialMenuState && (
        <GrindBotRadialMenu
          centerX={radialMenuState.centerX}
          centerY={radialMenuState.centerY}
          accentHex={companionMeta.accentHex}
          glowRgba={companionMeta.glowRgba}
          isMobile={isMobile}
          isHiddenMode={isHidden}
          isDesktopLocked={grindBotLocked}
          hasCustomDesktopPos={Boolean(grindBotDesktopPos)}
          hasPendingFocus={pendingToday.length > 0}
          onClose={() => setRadialMenuState(null)}
          onStartFocus={() => {
            if (pendingToday.length > 0) {
              handleStartFocus(pendingToday[0]);
            } else {
              triggerTimer(25);
            }
          }}
          onOpenSystem={() => {
            setActiveTab('today');
            setIsGrindBotOpen(true);
          }}
          onOpenSkins={() => setIsHeroPickerOpen(true)}
          onOpenRanks={() => {
            useDashboardStore.setState({
              isSettingsOpen: true,
              settingsActiveTab: 'connect',
              connectInitialTab: 'leaderboard',
            });
          }}
          onOpenStats={() => useDashboardStore.setState({ isStatsOpen: true })}
          onToggleFocusMode={() => toggleHide()}
          onToggleDesktopLock={() => {
            if (!isMobile) setGrindBotLocked(!grindBotLocked);
          }}
          onResetDesktopPos={() => {
            if (!isMobile) {
              setGrindBotDesktopPos(null);
              setGrindBotLocked(true);
            }
          }}
        />
      )}

      {/* 2. SOLO LEVELING [ SYSTEM ] MORPHING QUEST OVERLAY (Quote Outside Top + Desktop Sectioned Split + Mobile Fit) */}
      {isModalMounted && (
        <div
          className={`fixed inset-0 z-[9990] flex flex-col items-center justify-center gap-2 sm:gap-2.5 p-2 sm:p-4 bg-black/70 backdrop-blur-sm transition-opacity duration-250 ${
            isModalVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          onClick={() => setIsGrindBotOpen(false)}
        >
          {/* OUTSIDE TOP SYSTEM NOTIFICATION QUOTE BANNER */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-6xl rounded-xl border border-sky-400/55 bg-[#051026]/95 px-3 py-1.5 sm:px-4 sm:py-2 shadow-[0_0_28px_rgba(56,189,248,0.28)] flex items-center justify-center gap-2 text-center shrink-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isModalVisible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 -translate-y-4 scale-95'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-400 shrink-0 animate-pulse" />
            <span className="text-[10.5px] sm:text-xs md:text-sm font-bold text-sky-100 tracking-wide leading-snug line-clamp-2 sm:line-clamp-none">
              {dynamicQuote}
            </span>
          </div>

          {/* MAIN SYSTEM MODAL CARD */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ transformOrigin: isMobile ? 'left center' : 'top right' }}
            className={`relative w-full max-w-6xl h-[86dvh] lg:h-[82dvh] rounded-2xl border border-sky-400/55 bg-[#040b1a]/95 text-white shadow-[0_0_60px_rgba(14,165,233,0.28)] overflow-hidden flex flex-col transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isModalVisible
                ? 'opacity-100 scale-100 translate-x-0 translate-y-0'
                : isMobile
                  ? 'opacity-0 scale-75 -translate-x-10'
                  : 'opacity-0 scale-75 translate-x-10 -translate-y-8'
            }`}
          >
            {/* Subtle Holo Scanline Aura */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.12),transparent_55%)] pointer-events-none" />
            <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-sky-400 to-transparent opacity-80" />

            <div className="relative z-10 p-3 sm:p-4 flex flex-col gap-2.5 flex-1 min-h-0">
              {/* SYSTEM HEADER + DESKTOP TABS + PINNED TOP-RIGHT CLOSE X */}
              <div className="flex flex-nowrap items-start lg:items-center justify-between gap-2.5 border-b border-sky-400/20 pb-2.5 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setIsHeroPickerOpen(true)}
                    className="relative group shrink-0 cursor-pointer hover:scale-105 active:scale-95 transition-transform focus:outline-none"
                    title="Change Companion Hero"
                  >
                    <GrindBotAvatar skin={grindBotSkin} mood={mood} size={isMobile ? 46 : 62} />
                  </button>
                  <div className="min-w-0 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1 sm:gap-2">
                    <span className="text-[11px] sm:text-xs font-black uppercase tracking-[0.14em] sm:tracking-[0.2em] text-sky-400 truncate">
                      [ SYSTEM — {companionMeta.name.toUpperCase()} ]
                    </span>
                    <span className="inline-flex items-center gap-1 w-fit px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] font-black">
                      <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                      {todayRank !== null
                        ? `Rank #${todayRank} / ${totalRankedPlayers}`
                        : totalRankedPlayers > 0
                          ? `>1m (${totalRankedPlayers} active)`
                          : 'No active ranks'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Desktop inline tabs (lg+ matches sidebar layout seamlessly) */}
                  <div className="hidden lg:flex items-center gap-1 bg-black/45 p-1 rounded-xl border border-white/10">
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
                              : 'text-white/65 hover:text-white hover:bg-white/5'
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
                    onClick={() => setIsGrindBotOpen(false)}
                    aria-label="Close GrindBot"
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white/90 hover:text-white cursor-pointer transition-all active:scale-95 shrink-0"
                    title="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* FOCUS TODAY PROGRESS BAR */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 bg-black/45 border border-sky-400/25 rounded-xl px-3 py-2 shrink-0">
                <div className="flex items-center justify-between sm:justify-start gap-2 shrink-0">
                  <span className="text-[10.5px] sm:text-xs font-black uppercase tracking-wider text-sky-300">
                    Focus Today
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-black font-mono text-white">
                      {hrsText} <span className="text-white/45 font-bold">/ {formatDurationHrsMin(grindBotDailyFocusGoalMins || 240)}</span>
                    </span>
                    <span className="text-[10.5px] sm:text-xs font-black px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-200 font-mono">
                      {focusProgressPct}%
                    </span>
                  </div>
                </div>
                <div className="flex-1 h-2.5 sm:h-3 rounded-full bg-white/10 border border-white/10 overflow-hidden shadow-inner p-[1px]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 shadow-[0_0_16px_rgba(56,189,248,0.65)] transition-all duration-500"
                    style={{ width: `${focusProgressPct}%` }}
                  />
                </div>
              </div>

              {/* MOBILE & TABLET (< lg): ALWAYS-VISIBLE DEADLINES + COUNTDOWNS/TIMERS STRIP + NAVIGATION TABS */}
              <div className="flex flex-col gap-2 lg:hidden shrink-0">
                {(upcomingDeadlines.length > 0 || closestCountdowns.length > 0) && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="rounded-xl border border-rose-400/25 bg-rose-950/25 px-2 py-1.5 flex flex-col gap-1 min-w-0 h-[84px]">
                      <span className="text-[9px] font-black uppercase tracking-wider text-rose-300 flex items-center gap-1 shrink-0">
                        <Calendar className="w-3 h-3 text-rose-400 shrink-0" /> Deadlines ({upcomingDeadlines.length})
                      </span>
                      <ScrollableWithArrows className="pr-1">
                        {upcomingDeadlines.length === 0 ? (
                          <span className="text-[10px] text-white/45 italic">None upcoming</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {upcomingDeadlines.map((d) => (
                              <div key={d.id} className="flex items-start justify-between gap-1 text-[10px] bg-black/35 rounded px-1.5 py-0.5">
                                <span className="text-white/90 font-semibold break-words whitespace-pre-wrap leading-tight">{d.text}</span>
                                <span className="text-[9px] font-mono text-rose-200 shrink-0 ml-1">
                                  {d.daysLeft === 0 ? 'Today' : d.daysLeft === 1 ? '1d' : `${d.daysLeft}d`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </ScrollableWithArrows>
                    </div>

                    <div className="rounded-xl border border-cyan-400/25 bg-cyan-950/25 px-2 py-1.5 flex flex-col gap-1 min-w-0 h-[84px]">
                      <span className="text-[9px] font-black uppercase tracking-wider text-cyan-300 flex items-center gap-1 shrink-0">
                        <Hourglass className="w-3 h-3 text-cyan-400 shrink-0" /> Timers ({closestCountdowns.length})
                      </span>
                      <ScrollableWithArrows className="pr-1">
                        {closestCountdowns.length === 0 ? (
                          <span className="text-[10px] text-white/45 italic">None set</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {closestCountdowns.map((c, idx) => (
                              <div key={c.id} className="flex items-start justify-between gap-1 text-[10px] bg-black/35 rounded px-1.5 py-0.5">
                                <span className="text-white/90 font-semibold break-words whitespace-pre-wrap leading-tight">{c.title || 'Target'}</span>
                                <span className={`text-[9px] font-mono shrink-0 ml-1 ${idx === 0 ? 'text-cyan-300 font-bold' : 'text-white/65'}`}>
                                  {formatCountdownBrief(c.remainingMs)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </ScrollableWithArrows>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5 bg-black/45 p-1 rounded-xl border border-white/10">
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
                            : 'text-white/70 hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* MAIN CONTENT AREA (Flex layout instead of auto-row grid so min-h-0 scroll containers never collapse) */}
              <div className="flex flex-col lg:flex-row gap-3.5 flex-1 min-h-0">
                {/* DESKTOP LEFT RAIL (lg+) */}
                <div className="hidden lg:flex flex-col w-[290px] xl:w-[310px] shrink-0 h-full min-h-0">
                  <ScrollableWithArrows className="pr-1.5">
                    <div className="flex flex-col gap-2.5 pb-2">
                      <div className="rounded-xl border border-rose-400/30 bg-rose-950/20 p-3 flex flex-col gap-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-rose-300 flex items-center gap-1.5 border-b border-rose-400/15 pb-1.5">
                          <Calendar className="w-3.5 h-3.5 text-rose-400" /> Next Calendar Deadlines ({upcomingDeadlines.length})
                        </span>
                        {upcomingDeadlines.length === 0 ? (
                          <p className="text-[11px] text-white/45 italic py-2">
                            No upcoming calendar deadlines. Add deadlines from the Calendar widget.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {upcomingDeadlines.map((d) => (
                              <div key={d.id} className="flex items-start justify-between gap-2 text-xs bg-black/40 border border-white/10 rounded-lg px-2.5 py-2">
                                <span className="text-white/90 font-semibold break-words whitespace-pre-wrap leading-snug">{d.text}</span>
                                <span className={`text-[10px] font-mono font-bold shrink-0 px-1.5 py-0.5 rounded mt-0.5 ${
                                  d.daysLeft === 0
                                    ? 'bg-red-500/25 text-red-300'
                                    : d.daysLeft === 1
                                      ? 'bg-amber-500/20 text-amber-200'
                                      : 'bg-white/10 text-white/75'
                                }`}>
                                  {d.daysLeft === 0 ? 'Today' : d.daysLeft === 1 ? 'Tomorrow' : `${d.daysLeft}d left`}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-cyan-400/30 bg-cyan-950/20 p-3 flex flex-col gap-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300 flex items-center gap-1.5 border-b border-cyan-400/15 pb-1.5">
                          <Hourglass className="w-3.5 h-3.5 text-cyan-400" /> Closest Countdowns ({closestCountdowns.length})
                        </span>
                        {closestCountdowns.length === 0 ? (
                          <p className="text-[11px] text-white/45 italic py-2">
                            No active countdown targets set.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {closestCountdowns.map((c, idx) => (
                              <div
                                key={c.id}
                                className={`flex items-start justify-between gap-2 text-xs rounded-lg px-2.5 py-2 border ${
                                  idx === 0
                                    ? 'bg-cyan-500/15 border-cyan-400/50 text-white shadow-[0_0_12px_rgba(34,211,238,0.15)]'
                                    : 'bg-black/40 border-white/10 text-white/80'
                                }`}
                              >
                                <span className="font-semibold break-words whitespace-pre-wrap leading-snug flex items-start gap-1.5 min-w-0">
                                  {idx === 0 && (
                                    <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-cyan-400 text-slate-950 shrink-0 mt-0.5">
                                      Next
                                    </span>
                                  )}
                                  <span className="break-words whitespace-pre-wrap">{c.title || 'Target'}</span>
                                </span>
                                <span className={`text-[10px] font-mono font-bold shrink-0 mt-0.5 ${
                                  c.remainingMs <= 0 ? 'text-emerald-300' : idx === 0 ? 'text-cyan-300' : 'text-white/65'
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
      )}

      {/* Companion Selector Overlay Modal & Companion Settings Overlay Modal */}
      <CompanionPickerModal isOpen={isHeroPickerOpen} onClose={() => setIsHeroPickerOpen(false)} />
      <GrindBotSettingsModal isOpen={isSystemSettingsOpen} onClose={() => setIsSystemSettingsOpen(false)} />
    </>
  );
}
