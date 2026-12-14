'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Trophy, CalendarDays, Sliders, Target, Sparkles, Calendar, Hourglass } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import type { GrindTarget } from '@/store/dashboardStore/types';
import {
  computeGrindBotMood,
  computeTodayRankFromLeaderboard,
  formatCountdownBrief,
  getClosestCountdowns,
  getDynamicSystemQuote,
  getLocalDateStr,
  getTargetRemainingToday,
  getUpcomingCalendarDeadlines,
  isTargetCompletedOn,
  isTargetScheduledForDate,
} from '@/lib/grindBotEngine';
import GrindBotAvatar from './GrindBotAvatar';
import { TodaySystemView, WeeklyPlannerView, ManageAndStyleView } from './GrindBotSystemViews';

export default function GrindBot() {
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
  } = useDashboardStore();

  const [isMobile, setIsMobile] = useState(false);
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

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth <= 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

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
    () => getUpcomingCalendarDeadlines(deadlines || [], todayKey, 2),
    [deadlines, todayKey]
  );

  const closestCountdowns = useMemo(
    () => getClosestCountdowns(countdowns || [], modalNowMs, 3),
    [countdowns, modalNowMs]
  );

  useEffect(() => {
    if (!isGrindBotOpen) return;
    setModalNowMs(Date.now());
    const t = setInterval(() => setModalNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isGrindBotOpen]);

  const currentHour = new Date().getHours();
  const mood = computeGrindBotMood({
    todayMins,
    dailyGoalMins: grindBotDailyFocusGoalMins || 240,
    pendingCount: pendingToday.length,
    hour: currentHour,
  });

  const dynamicQuote = useMemo(
    () =>
      getDynamicSystemQuote({
        hour: new Date().getHours(),
        todayMins,
        dailyGoalMins: grindBotDailyFocusGoalMins || 240,
        pendingCount: pendingToday.length,
        totalTodayCount: scheduledToday.length,
        todayRank,
      }),
    [todayMins, grindBotDailyFocusGoalMins, pendingToday.length, scheduledToday.length, todayRank]
  );

  // Rotate speech ticker through pending targets when collapsed
  useEffect(() => {
    if (isGrindBotOpen || pendingToday.length === 0) return;
    const id = setInterval(() => {
      setTickerIdx((prev) => (prev + 1) % pendingToday.length);
    }, 3600);
    return () => clearInterval(id);
  }, [isGrindBotOpen, pendingToday.length]);

  // Live Today Rank Check: triggers on mount & whenever todayMins updates
  useEffect(() => {
    if (!_hasHydrated) return;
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
    if (!_hasHydrated || hasAutoOpenedRef.current) return;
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
    if (!_hasHydrated || isGrindBotOpen || todayMins > 0 || pendingToday.length === 0) return;
    if (isDayStartModalOpen || isHidden || isPanicHidden) return;
    const nudgeTimer = setTimeout(() => {
      triggerFocusHoursPoint();
    }, 9000);
    return () => clearTimeout(nudgeTimer);
  }, [_hasHydrated, isGrindBotOpen, todayMins, pendingToday.length, isDayStartModalOpen, isHidden, isPanicHidden]);

  const activeHideConfig = isMobile ? mobileHideConfig : hideConfig;
  const hiddenInFocusMode = isHidden && (activeHideConfig?.grindBot ?? activeHideConfig?.manifestation ?? true);
  if (!showGrindBot || isPanicHidden || hiddenInFocusMode) return null;

  const handleStartFocus = (target: GrindTarget) => {
    const remaining = getTargetRemainingToday(target, todayKey);
    const launchMins = remaining > 0 ? remaining : Math.max(1, target.durationMins || 25);
    triggerTimer(launchMins, target.id, target.title);
    setIsGrindBotOpen(false);
  };

  const tickerItem = pendingToday[tickerIdx % Math.max(1, pendingToday.length)];
  const focusProgressPct = Math.min(100, Math.round((todayMins / (grindBotDailyFocusGoalMins || 240)) * 100));
  const hrsText = todayMins >= 60 ? `${Math.floor(todayMins / 60)}h ${todayMins % 60}m` : `${todayMins}m`;

  return (
    <>
      {/* 1. FLOATING COMPANION + SUBTEXT RANK PILL (Collapses back cleanly here) */}
      {!isGrindBotOpen && (
        <div
          ref={companionRef}
          data-tour="grindbot-toggle"
          style={
            pointDelta
              ? { transform: `translate(${pointDelta.x}px, ${pointDelta.y}px)` }
              : undefined
          }
          className={`fixed z-[92] sm:z-[45] flex flex-col items-center gap-1 transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isMobile
              ? `left-1 top-[calc(26vh-56px)] ${isCalendarOpen ? '-translate-x-[130%] opacity-0' : 'translate-x-0 opacity-100'}`
              : 'top-8 right-3'
          }`}
        >
          {/* Floating Live Speech / Ticker Pill */}
          {(pointDelta || tickerItem) && (
            <button
              type="button"
              onClick={() => setIsGrindBotOpen(true)}
              className="hidden sm:flex items-center gap-1.5 max-w-[210px] px-2.5 py-1 rounded-full bg-[#040d1e]/90 border border-sky-400/45 shadow-[0_0_16px_rgba(56,189,248,0.28)] text-[10px] font-bold text-sky-100 backdrop-blur-md hover:border-sky-300 transition-all cursor-pointer animate-in fade-in duration-300"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-ping shrink-0" />
              <span className="truncate">
                {pointDelta
                  ? todayMins === 0
                    ? '0m focused — start timer!'
                    : `${hrsText} focused today!`
                  : `${tickerItem?.title}`}
              </span>
            </button>
          )}

          {/* Companion Clickable Body */}
          <button
            type="button"
            onClick={() => setIsGrindBotOpen(true)}
            className="relative group cursor-pointer active:scale-95 transition-transform focus:outline-none"
            title="Open GrindBot System"
          >
            <GrindBotAvatar
              skin={grindBotSkin}
              mood={mood}
              size={isMobile ? 42 : 54}
              isPointing={Boolean(pointDelta)}
            />
            {pendingToday.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-sky-500 text-slate-950 text-[10px] font-black flex items-center justify-center border border-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.8)]">
                {pendingToday.length}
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

      {/* 2. SOLO LEVELING [ SYSTEM ] MORPHING QUEST OVERLAY (Animated Open & Close) */}
      {isModalMounted && (
        <div
          className={`fixed inset-0 z-[9990] flex items-center justify-center p-2.5 sm:p-5 bg-black/65 backdrop-blur-sm transition-opacity duration-250 ${
            isModalVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          onClick={() => setIsGrindBotOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ transformOrigin: isMobile ? 'left center' : 'top right' }}
            className={`relative w-full max-w-4xl rounded-2xl border border-sky-400/55 bg-[#040b1a]/95 text-white shadow-[0_0_60px_rgba(14,165,233,0.28)] overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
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

            <div className="relative z-10 p-3.5 sm:p-5 flex flex-col gap-3 max-h-[88dvh] overflow-y-auto custom-scrollbar">
              {/* SYSTEM HEADER */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-sky-400/20 pb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <GrindBotAvatar skin={grindBotSkin} mood={mood} size={46} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-black uppercase tracking-[0.22em] text-sky-400">
                        [ ! SYSTEM — GRINDBOT ! ]
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] font-black">
                        <Trophy className="w-3 h-3 text-amber-400" />
                        {todayRank !== null
                          ? `Today Rank #${todayRank} / ${totalRankedPlayers}`
                          : totalRankedPlayers > 0
                            ? `>1m to rank (${totalRankedPlayers} active)`
                            : 'No active ranks yet'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[11px] font-bold text-white/80">
                        Focus Today: <span className="text-sky-300 font-mono">{hrsText}</span> /{' '}
                        {((grindBotDailyFocusGoalMins || 240) / 60).toFixed(1)}h
                      </span>
                      <div className="w-24 sm:w-32 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-500"
                          style={{ width: `${focusProgressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsGrindBotOpen(false)}
                  aria-label="Close GrindBot"
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-white/75 hover:text-white cursor-pointer transition-all active:scale-95 shrink-0"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* HARDCODED CONTEXT-AWARE SYSTEM QUOTE BANNER */}
              <div className="rounded-xl border border-sky-400/25 bg-sky-950/30 px-3 py-2 flex items-center gap-2 text-xs text-sky-100 font-medium">
                <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="leading-snug">{dynamicQuote}</span>
              </div>

              {/* UPCOMING CALENDAR DEADLINES (NEXT 2) & CLOSEST COUNTDOWNS (TOP 3) */}
              {(upcomingDeadlines.length > 0 || closestCountdowns.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {upcomingDeadlines.length > 0 && (
                    <div className="rounded-xl border border-rose-400/25 bg-rose-950/20 px-3 py-2 flex flex-col gap-1.5">
                      <span className="text-[9.5px] font-black uppercase tracking-widest text-rose-300 flex items-center gap-1.5">
                        <Calendar className="w-3 h-3 text-rose-400" /> Next Calendar Deadlines
                      </span>
                      <div className="flex flex-col gap-1">
                        {upcomingDeadlines.map((d) => (
                          <div key={d.id} className="flex items-center justify-between gap-2 text-[11px] bg-black/35 border border-white/10 rounded-lg px-2 py-1">
                            <span className="text-white/90 font-semibold truncate">{d.text}</span>
                            <span className={`text-[9.5px] font-mono font-bold shrink-0 px-1.5 py-0.5 rounded ${
                              d.daysLeft === 0
                                ? 'bg-red-500/25 text-red-300'
                                : d.daysLeft === 1
                                  ? 'bg-amber-500/20 text-amber-200'
                                  : 'bg-white/10 text-white/70'
                            }`}>
                              {d.daysLeft === 0 ? 'Today' : d.daysLeft === 1 ? 'Tomorrow' : `${d.daysLeft}d left`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {closestCountdowns.length > 0 && (
                    <div className="rounded-xl border border-cyan-400/25 bg-cyan-950/20 px-3 py-2 flex flex-col gap-1.5">
                      <span className="text-[9.5px] font-black uppercase tracking-widest text-cyan-300 flex items-center gap-1.5">
                        <Hourglass className="w-3 h-3 text-cyan-400" /> Closest Countdowns (Top {closestCountdowns.length})
                      </span>
                      <div className="flex flex-col gap-1">
                        {closestCountdowns.map((c, idx) => (
                          <div
                            key={c.id}
                            className={`flex items-center justify-between gap-2 text-[11px] rounded-lg px-2 py-1 border ${
                              idx === 0
                                ? 'bg-cyan-500/15 border-cyan-400/45 text-white'
                                : 'bg-black/35 border-white/10 text-white/80'
                            }`}
                          >
                            <span className="font-semibold truncate flex items-center gap-1.5">
                              {idx === 0 && (
                                <span className="text-[8px] font-black uppercase px-1 py-0.2 rounded bg-cyan-400 text-slate-950">
                                  Next
                                </span>
                              )}
                              {c.title || 'Target'}
                            </span>
                            <span className={`text-[9.5px] font-mono font-bold shrink-0 ${
                              c.remainingMs <= 0 ? 'text-emerald-300' : idx === 0 ? 'text-cyan-300' : 'text-white/65'
                            }`}>
                              {formatCountdownBrief(c.remainingMs)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TABS */}
              <div className="flex items-center gap-1.5 bg-black/40 p-1 rounded-xl border border-white/10 w-fit">
                {([
                  { id: 'today', label: `Today (${pendingToday.length})`, icon: Target },
                  { id: 'weekly', label: 'Weekly (Mon–Sun)', icon: CalendarDays },
                  { id: 'manage', label: 'Manage & Style', icon: Sliders },
                ] as const).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? 'bg-sky-500 text-slate-950 shadow-[0_0_15px_rgba(56,189,248,0.4)]'
                          : 'text-white/65 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* ACTIVE TAB CONTENT */}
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
              {activeTab === 'manage' && <ManageAndStyleView />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
