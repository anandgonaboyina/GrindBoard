'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  X,
  Flame,
  BarChart2,
  Menu,
  CalendarDays,
  Activity,
  Ghost,
  Trophy,
  Users,
} from 'lucide-react';
import { getLocalDateString } from '@/utils/date';
import ScrollableWithArrows from '../ScrollableWithArrows';
import Timetable from '../Timetable';

// Imported Sub-components
import WeekdayBlueprint from '../stats/WeekdayBlueprint';
import SmoothnessGauge from '../stats/SmoothnessGauge';
import PerformanceSidebar from '../stats/PerformanceSidebar';
import FocusHeatmap from '../stats/FocusHeatmap';
import TimelineArchive from '../stats/TimelineArchive';
import { useIsMobile } from '@/hooks';
import { useBillingStore } from '@/store/billingStore';
import { isDemoSessionActive } from '@/lib/demoSession';

export default function StatsModal() {
  const myHistory = useDashboardStore((s) => s.history);
  const myDailyTimes = useDashboardStore((s) => s.dailyTimes);
  const {
    isStatsOpen,
    toggleStats,
    viewingFriend,
    setViewingFriend,
    theme,
    isDemoMode,
  } = useDashboardStore();
  const syncTodayFocus = useDashboardStore((state) => state.syncTodayFocus);
  const billingPlans = useBillingStore((s) => s.plans);
  const effectivePlan = useBillingStore((s) => s.userEntitlement.effectivePlan);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);

  const activeTierConfig = useMemo(
    () => billingPlans.find((p) => p.planId === effectivePlan) || billingPlans[0],
    [billingPlans, effectivePlan],
  );
  const analyticsDaysLimit =
    isDemoMode || isDemoSessionActive() ? -1 : activeTierConfig?.analyticsHistoryDays ?? 30;

  const modalCardRef = useRef<HTMLDivElement>(null);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');
  const [showFriendTimetable, setShowFriendTimetable] = useState(false);
  const [deepThresholdHrs, setDeepThresholdHrs] = useState(3);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const rawHistory = viewingFriend ? viewingFriend.stats?.history || {} : myHistory;
  const rawDailyTimes = viewingFriend ? viewingFriend.stats?.dailyTimes || {} : myDailyTimes;

  const { history, dailyTimes, hasClampedOlderHistory } = useMemo(() => {
    if (viewingFriend || analyticsDaysLimit === -1 || analyticsDaysLimit <= 0) {
      return { history: rawHistory, dailyTimes: rawDailyTimes, hasClampedOlderHistory: false };
    }
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - analyticsDaysLimit);
    const offset = cutoff.getTimezoneOffset();
    const cutoffStr = new Date(cutoff.getTime() - offset * 60 * 1000).toISOString().split('T')[0];

    let clamped = false;
    const filteredHistory: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawHistory || {})) {
      if (k >= cutoffStr) filteredHistory[k] = Number(v) || 0;
      else clamped = true;
    }
    const filteredDaily: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawDailyTimes || {})) {
      if (k >= cutoffStr) filteredDaily[k] = v;
      else clamped = true;
    }
    return { history: filteredHistory, dailyTimes: filteredDaily, hasClampedOlderHistory: clamped };
  }, [rawHistory, rawDailyTimes, viewingFriend, analyticsDaysLimit]);
  const isMobileView = useIsMobile();

  useEffect(() => {
    if (theme === 'auto') {
      setResolvedTheme(new Date().getHours() >= 6 && new Date().getHours() < 18 ? 'light' : 'dark');
    } else {
      setResolvedTheme(theme as 'light' | 'dark');
    }
  }, [theme]);

  useEffect(() => {
    if (isStatsOpen && !viewingFriend) {
      syncTodayFocus();
    }
  }, [isStatsOpen, viewingFriend, syncTodayFocus]);

  useEffect(() => {
    if (!isStatsOpen) {
      setIsMobileDrawerOpen(false);
    }
  }, [isStatsOpen]);

  const isLight = resolvedTheme === 'light';

  const handleClose = () => {
    setIsMobileDrawerOpen(false);
    const wasViewingFriend = !!viewingFriend;
    const shouldReturn =
      wasViewingFriend ||
      (typeof window !== 'undefined' && sessionStorage.getItem('returnToConnect') === 'true');
    if (viewingFriend) setViewingFriend(null);

    if (shouldReturn) {
      if (typeof window !== 'undefined') sessionStorage.removeItem('returnToConnect');
      if (wasViewingFriend) useDashboardStore.getState().setConnectInitialTab('friends');
      const store = useDashboardStore.getState();
      if (!store.isSettingsOpen) store.toggleSettings();
      store.setSettingsActiveTab('connect');
    }
    toggleStats();
  };

  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;

  useEffect(() => {
    if (!isStatsOpen || showFriendTimetable) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (modalCardRef.current?.contains(target)) return;
      if (target.closest('[data-portal-modal="true"]') || target.closest('[data-companion-trigger="true"]')) {
        return;
      }
      handleCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [isStatsOpen, showFriendTimetable]);

  const scrollToSection = (sectionId: string) => {
    setIsMobileDrawerOpen(false);
    requestAnimationFrame(() => {
      const target = document.getElementById(sectionId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  // --- MEGA DATA CALCULATOR ---
  const stats = useMemo(() => {
    const dates = Object.keys(history).sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
    const todayStr = getLocalDateString();
    const todayObj = new Date();

    const getLocalStr = (d: Date) => {
      const offset = d.getTimezoneOffset();
      return new Date(d.getTime() - offset * 60 * 1000).toISOString().split('T')[0];
    };

    const yesterdayObj = new Date(todayObj);
    yesterdayObj.setDate(yesterdayObj.getDate() - 1);
    const yesterdayStr = getLocalStr(yesterdayObj);

    const todayMins = (history[todayStr] as number) || 0;
    const yesterdayMins = (history[yesterdayStr] as number) || 0;

    const currentDayOfMonth = todayObj.getDate();
    let thisMonthSoFar = 0;
    let lastMonthToSameDay = 0;
    const prevMonthObj = new Date(todayObj.getFullYear(), todayObj.getMonth() - 1, 1);
    const daysInLastMonth = new Date(prevMonthObj.getFullYear(), prevMonthObj.getMonth() + 1, 0).getDate();
    const targetLastMonthDay = Math.min(currentDayOfMonth, daysInLastMonth);

    for (let day = 1; day <= currentDayOfMonth; day++) {
      thisMonthSoFar += (history[getLocalStr(new Date(todayObj.getFullYear(), todayObj.getMonth(), day))] as number) || 0;
    }
    for (let day = 1; day <= targetLastMonthDay; day++) {
      lastMonthToSameDay += (history[getLocalStr(new Date(prevMonthObj.getFullYear(), prevMonthObj.getMonth(), day))] as number) || 0;
    }

    let thisWeekSoFar = 0;
    let lastWeekToSameDay = 0;
    const currentDayOfWeek = todayObj.getDay() === 0 ? 7 : todayObj.getDay();
    for (let i = 0; i < currentDayOfWeek; i++) {
      const d1 = new Date(todayObj);
      d1.setDate(todayObj.getDate() - i);
      const d2 = new Date(todayObj);
      d2.setDate(todayObj.getDate() - i - 7);
      thisWeekSoFar += (history[getLocalStr(d1)] as number) || 0;
      lastWeekToSameDay += (history[getLocalStr(d2)] as number) || 0;
    }

    let bestDayMins = 0;
    let bestDayDate = '';
    let best7DaySum = 0;
    let best7DayEnd = '';
    let maxStreak = 0;
    let tempStreak = 0;
    let daysOver1h = 0;
    let daysOverDeep = 0;

    const datesAsc = [...dates].reverse();
    for (let i = 0; i < datesAsc.length; i++) {
      const dStr = datesAsc[i];
      const mins = history[dStr] as number;
      if (mins > bestDayMins) {
        bestDayMins = mins;
        bestDayDate = dStr;
      }
      if (mins >= 60) {
        if (i > 0 && Math.round((new Date(dStr).getTime() - new Date(datesAsc[i - 1]).getTime()) / 86400000) === 1) {
          tempStreak++;
        } else {
          tempStreak = 1;
        }
        if (tempStreak > maxStreak) maxStreak = tempStreak;
      } else {
        tempStreak = 0;
      }
    }

    if (datesAsc.length > 0) {
      const firstDate = new Date(datesAsc[0]);
      for (let d = new Date(firstDate); d <= todayObj; d.setDate(d.getDate() + 1)) {
        let windowSum = 0;
        for (let i = 0; i < 7; i++) {
          const checkDate = new Date(d);
          checkDate.setDate(d.getDate() - i);
          windowSum += (history[getLocalStr(checkDate)] as number) || 0;
        }
        if (windowSum > best7DaySum) {
          best7DaySum = windowSum;
          best7DayEnd = getLocalStr(d);
        }
      }
    }

    for (let i = 0; i < 30; i++) {
      const checkDate = new Date(todayObj);
      checkDate.setDate(todayObj.getDate() - i);
      const mins = (history[getLocalStr(checkDate)] as number) || 0;
      if (mins >= 60) daysOver1h++;
      if (mins >= deepThresholdHrs * 60) daysOverDeep++;
    }

    const heatmapMonths = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(todayObj.getFullYear(), todayObj.getMonth() - i, 1);
      const year = d.getFullYear();
      const month = d.getMonth();
      const monthName = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      const firstDayOfWeek = new Date(year, month, 1).getDay();

      const gridDays = [];
      for (let pad = 0; pad < firstDayOfWeek; pad++) gridDays.push(null);
      for (let day = 1; day <= daysInMonth; day++) {
        const currentDate = new Date(year, month, day);
        if (currentDate > todayObj) {
          gridDays.push(null);
        } else {
          const dateStr = getLocalStr(currentDate);
          gridDays.push({ dateStr, mins: (history[dateStr] as number) || 0 });
        }
      }
      heatmapMonths.push({ monthName, gridDays });
    }

    const monthlyData = dates.reduce((acc, date) => {
      const d = new Date(date);
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthName = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
      if (!acc[monthKey]) acc[monthKey] = { name: monthName, total: 0, days: [] };
      acc[monthKey].total += history[date] || 0;
      acc[monthKey].days.push(date);
      return acc;
    }, {} as Record<string, { name: string; total: number; days: string[] }>);

    let currentStreak = 0;
    const streakCheckDate = new Date(todayObj);
    streakCheckDate.setHours(0, 0, 0, 0);
    let activeDate = streakCheckDate;
    if (!history[getLocalStr(streakCheckDate)] || history[getLocalStr(streakCheckDate)] < 60) {
      activeDate = new Date(streakCheckDate);
      activeDate.setDate(activeDate.getDate() - 1);
    }
    while (history[getLocalStr(activeDate)] && history[getLocalStr(activeDate)] >= 60) {
      currentStreak++;
      activeDate.setDate(activeDate.getDate() - 1);
    }
    if (currentStreak > maxStreak) maxStreak = currentStreak;

    return {
      todayMins,
      yesterdayMins,
      thisWeekSoFar,
      lastWeekToSameDay,
      thisMonthSoFar,
      lastMonthToSameDay,
      bestDayMins,
      bestDayDate,
      best7DaySum,
      best7DayEnd,
      currentStreak,
      consistency1h: Math.round((daysOver1h / 30) * 100),
      consistencyDeep: Math.round((daysOverDeep / 30) * 100),
      heatmapMonths,
      monthlyData,
    };
  }, [history, deepThresholdHrs]);

  const formatMins = (mins: number) => {
    const isNegative = mins < 0;
    const absMins = Math.abs(mins);
    if (absMins < 60) return `${isNegative ? '-' : ''}${absMins}m`;
    const h = Math.floor(absMins / 60);
    const m = absMins % 60;
    const formattedTime = m > 0 ? `${h}h ${m}m` : `${h}h`;
    return isNegative ? `-${formattedTime}` : formattedTime;
  };

  const formatDate = (dateStr: string) =>
    !dateStr ? '' : new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
  const formatDisplayDate = (dateStr: string) =>
    !dateStr ? '' : new Date(dateStr).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  if (!isStatsOpen) return null;

  const SidebarElements = (
    <div id="stats-section-overview" className="flex flex-col gap-2">
      <PerformanceSidebar
        stats={stats}
        isLight={isLight}
        formatMins={formatMins}
        formatDate={formatDate}
        deepThresholdHrs={deepThresholdHrs}
        setDeepThresholdHrs={setDeepThresholdHrs}
        viewingFriend={viewingFriend}
        setShowFriendTimetable={setShowFriendTimetable}
        handleClose={handleClose}
      />
      <div className="px-2.5 md:px-3 pb-3">
        <SmoothnessGauge history={history} isLight={isLight} formatMins={formatMins} />
      </div>
    </div>
  );

  const MainAreaElements = (
    <div className="flex flex-col gap-3 p-3 sm:p-4">
      {!viewingFriend && analyticsDaysLimit > 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
            isLight
              ? 'bg-sky-50 border-sky-200 text-slate-700'
              : 'bg-sky-500/10 border-sky-500/30 text-slate-200'
          }`}
        >
          <span>
            Showing last <strong className="tabular-nums">{analyticsDaysLimit} days</strong>
            {hasClampedOlderHistory ? ' (older sessions stored safely)' : ''} on{' '}
            <span className="uppercase font-bold text-sky-400">{effectivePlan}</span>.
          </span>
          <button
            type="button"
            onClick={() => openUpgradeModal('plus')}
            className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px] transition-colors cursor-pointer"
          >
            Unlock Extended History
          </button>
        </div>
      )}
      <section id="stats-section-blueprint" className="flex justify-center w-full scroll-mt-3">
        <WeekdayBlueprint
          history={history}
          isLight={isLight}
          formatMins={formatMins}
          ownerName={viewingFriend?.username || null}
        />
      </section>

      <section id="stats-section-heatmap" className="scroll-mt-3">
        <FocusHeatmap
          heatmapMonths={stats.heatmapMonths}
          history={history}
          isLight={isLight}
          formatMins={formatMins}
          formatDisplayDate={formatDisplayDate}
        />
      </section>

      <section id="stats-section-archive" className="scroll-mt-3">
        <TimelineArchive
          monthlyData={stats.monthlyData}
          dailyTimes={dailyTimes}
          history={history}
          isLight={isLight}
          formatMins={formatMins}
          formatDisplayDate={formatDisplayDate}
        />
      </section>
    </div>
  );

  const renderMobileDrawerContent = () => (
    <div className="flex flex-col h-full">
      <div
        className={`p-3.5 border-b flex items-center justify-between shrink-0 ${
          isLight ? 'bg-slate-100 border-slate-200 text-slate-900' : 'bg-[#0f172a] border-slate-800 text-white'
        }`}
      >
        <div className="flex items-center gap-2">
          <BarChart2 className="w-4 h-4 text-blue-500" />
          <span className="text-xs font-black uppercase tracking-wider">Analytics Menu</span>
        </div>
        <button
          type="button"
          onClick={() => setIsMobileDrawerOpen(false)}
          aria-label="Close analytics menu"
          className={`p-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            isLight ? 'text-slate-600 hover:bg-slate-200' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-1.5 custom-scrollbar">
        <span
          className={`px-2 py-1 text-[10px] font-black uppercase tracking-widest ${
            isLight ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Jump to Section
        </span>

        <button
          type="button"
          onClick={() => scrollToSection('stats-section-overview')}
          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
            isLight
              ? 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
              : 'text-slate-200 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Ghost className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>Ghost Pace &amp; Rhythm</span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('stats-section-blueprint')}
          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
            isLight
              ? 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
              : 'text-slate-200 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Activity className="w-4 h-4 text-blue-400 shrink-0" />
          <span>Weekly Averages</span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('stats-section-heatmap')}
          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
            isLight
              ? 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
              : 'text-slate-200 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Flame className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Focus Heatmap</span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('stats-section-archive')}
          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
            isLight
              ? 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
              : 'text-slate-200 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <CalendarDays className="w-4 h-4 text-orange-400 shrink-0" />
          <span>Timeline Archive</span>
        </button>

        {!viewingFriend && (
          <>
            <div className={`my-2 border-t ${isLight ? 'border-slate-200' : 'border-slate-800'}`} />
            <span
              className={`px-2 py-1 text-[10px] font-black uppercase tracking-widest ${
                isLight ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              Social &amp; Ranks
            </span>

            <button
              type="button"
              onClick={() => {
                setIsMobileDrawerOpen(false);
                handleClose();
                const store = useDashboardStore.getState();
                if (!store.isSettingsOpen) store.toggleSettings();
                store.setConnectInitialTab('leaderboard');
                store.setSettingsActiveTab('connect');
              }}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
                isLight
                  ? 'text-purple-700 bg-purple-50/70 hover:bg-purple-100'
                  : 'text-purple-300 bg-purple-500/10 hover:bg-purple-500/20'
              }`}
            >
              <Trophy className="w-4 h-4 shrink-0" />
              <span>Leaderboard Ranks</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsMobileDrawerOpen(false);
                handleClose();
                const store = useDashboardStore.getState();
                if (!store.isSettingsOpen) store.toggleSettings();
                store.setConnectInitialTab('friends');
                store.setSettingsActiveTab('connect');
              }}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${
                isLight
                  ? 'text-emerald-700 bg-emerald-50/70 hover:bg-emerald-100'
                  : 'text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Friends &amp; Rivals</span>
            </button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={viewingFriend ? `${viewingFriend.username}'s Daily Rival` : 'Your Daily Rival'}
      className="fixed inset-0 z-[9999] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
    >
      <div
        ref={modalCardRef}
        data-overlay-interactive="true"
        className={`pointer-events-auto relative w-full max-w-6xl h-[85vh] md:h-[88vh] rounded-2xl md:rounded-3xl shadow-[0_24px_70px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col border transition-colors ${
          isLight
            ? 'bg-slate-50 border-slate-200 text-slate-900'
            : 'bg-[#0f172a] border-slate-700/80 text-slate-100'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Accent Bar */}
        <div
          className={`h-1 w-full shrink-0 bg-gradient-to-r ${
            isLight
              ? 'from-blue-500 via-indigo-500 to-purple-500'
              : 'from-cyan-400 via-blue-500 to-purple-500'
          }`}
        />

        {/* Header */}
        <div
          className={`flex-none px-3 sm:px-5 py-2.5 sm:py-3 flex justify-between items-center gap-2 border-b shrink-0 z-30 ${
            isLight
              ? 'bg-white border-slate-200 text-slate-900'
              : 'bg-[#0f172a]/95 border-slate-800 text-white'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Mobile Hamburger Menu Button */}
            <button
              type="button"
              onClick={() => setIsMobileDrawerOpen((prev) => !prev)}
              aria-label="Toggle analytics navigation menu"
              className={`md:hidden p-2 rounded-xl transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200'
              }`}
            >
              <Menu className="w-4 h-4" />
            </button>

            <span
              className={`hidden sm:inline-block shrink-0 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md ${
                isLight ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
              }`}
            >
              Stats
            </span>

            <h2 className="text-sm sm:text-base md:text-lg font-black tracking-tight flex items-center gap-2 truncate">
              <BarChart2 className="text-blue-500 w-4 h-4 md:w-5 md:h-5 shrink-0" />
              <span className="truncate">
                {viewingFriend ? `${viewingFriend.username}'s Daily Rival` : 'Your Daily Rival'}
              </span>
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {stats.currentStreak >= 0 && (
              <div
                className={`px-2 py-1 rounded-xl flex items-center gap-1.5 shadow-sm border ${
                  isLight
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                }`}
              >
                <Flame className="w-3.5 h-3.5 text-orange-500 animate-pulse shrink-0" />
                <span className="text-[11px] sm:text-xs font-extrabold tracking-tight whitespace-nowrap">
                  Streak: {stats.currentStreak}d
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={handleClose}
              aria-label="Close stats modal"
              className={`p-2 rounded-xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
        </div>

        {/* Mobile Slide-Over Drawer Scoped to Modal Card Height */}
        {isMobileDrawerOpen && (
          <div className="md:hidden absolute inset-0 z-40 flex">
            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
              onClick={() => setIsMobileDrawerOpen(false)}
            />
            <nav
              aria-label="Stats sections"
              className={`relative z-10 w-64 max-w-[82%] h-full flex flex-col border-r shadow-2xl animate-in slide-in-from-left duration-200 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#090e17] border-slate-800'
              }`}
            >
              {renderMobileDrawerContent()}
            </nav>
          </div>
        )}

        {/* Body Layout */}
        {isMobileView ? (
          /* --- MOBILE LAYOUT: Full Scroll --- */
          <div className="flex md:hidden flex-1 relative z-10 min-h-0 flex-col overflow-hidden">
            <ScrollableWithArrows className="h-full w-full pb-10 custom-scrollbar overflow-y-auto">
              <div
                className={`flex flex-col border-b ${
                  isLight ? 'bg-slate-100/70 border-slate-200' : 'bg-[#090e17]/60 border-slate-800'
                }`}
              >
                {SidebarElements}
              </div>
              {MainAreaElements}
            </ScrollableWithArrows>
          </div>
        ) : (
          /* --- DESKTOP LAYOUT: Split Pane Layout --- */
          <div className="hidden md:flex flex-1 relative z-10 min-h-0 flex-row overflow-hidden">
            {/* Left Sidebar Fixed Scroll */}
            <aside
              aria-label="Performance summary"
              className={`w-72 lg:w-80 border-r flex flex-col shrink-0 overflow-y-auto custom-scrollbar ${
                isLight ? 'bg-slate-100/70 border-slate-200' : 'bg-[#090e17]/70 border-slate-800'
              }`}
            >
              {SidebarElements}
            </aside>

            {/* Right Main Area with Arrows */}
            <main className="flex-1 relative flex flex-col overflow-hidden min-h-0">
              <ScrollableWithArrows className="h-full w-full pb-10">
                {MainAreaElements}
              </ScrollableWithArrows>
            </main>
          </div>
        )}
      </div>

      {/* FRIEND TIMETABLE OVERLAY */}
      {showFriendTimetable && viewingFriend && (
        <div
          role="dialog"
          aria-modal="true"
          data-portal-modal="true"
          aria-label={`${viewingFriend.username}'s Timetable`}
          className="fixed inset-0 z-[10005] flex flex-col items-center justify-center p-2 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in"
          onClick={() => setShowFriendTimetable(false)}
        >
          <div
            data-overlay-interactive="true"
            className="w-full max-w-4xl relative animate-in zoom-in-95"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowFriendTimetable(false)}
              aria-label="Close friend timetable"
              className={`mb-2 ml-auto flex p-2 rounded-xl transition-colors border shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                isLight
                  ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
            <Timetable />
          </div>
        </div>
      )}
    </div>
  );
}