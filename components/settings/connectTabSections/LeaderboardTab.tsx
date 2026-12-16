'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Trophy, Info, RefreshCw, WifiOff, Clock, ShieldAlert, Flame, Search, Sparkles, X } from 'lucide-react';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';
import { getLocalDateString } from '@/utils/date';
import { LeaderboardInfo } from '@/components/modals/info/LeaderboardInfo';
import GrindBotAvatar from '@/components/GrindBotAvatar';
import { getCompanionMeta } from '@/lib/grindBotCharacters';
import { computeLeaderboardMood, type GrindBotMood } from '@/lib/grindBotEngine';
import { isDemoSessionActive } from '@/lib/demoSession';
import { useBillingStore } from '@/store/billingStore';

const TIER_WEIGHT: Record<string, number> = {
  pro: 3,
  plus: 2,
  free: 1,
};

interface LeaderboardTabProps {
  setSelectedImageOverlay: (overlay: any) => void;
  isActive?: boolean;
}

interface RoutineTimelineProps {
  wakeupTime?: string;
  workStartedTime?: string;
  bedTime?: string;
}

function RoutineTimeline({ wakeupTime, workStartedTime, bedTime }: RoutineTimelineProps) {
  const wakeText = wakeupTime
    ? new Date(wakeupTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
  const startText = workStartedTime
    ? new Date(workStartedTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  const activeInfo = bedTime
    ? (() => {
        const d = new Date(bedTime);
        const today = new Date();
        const isToday =
          d.getDate() === today.getDate() &&
          d.getMonth() === today.getMonth() &&
          d.getFullYear() === today.getFullYear();

        if (isToday) {
          return {
            label: 'Active',
            value: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          };
        }
        return {
          label: 'Last Active',
          value: d.toLocaleDateString([], { month: 'short', day: 'numeric' }),
        };
      })()
    : null;

  const nodes = [
    wakeText
      ? {
          key: 'wake',
          label: 'Wake',
          value: wakeText,
          boxClass: 'bg-blue-500/15 border-blue-500/35',
          labelClass: 'text-blue-300/90',
          valClass: 'text-blue-100',
          stroke: '#60a5fa',
        }
      : null,
    startText
      ? {
          key: 'start',
          label: 'Start',
          value: startText,
          boxClass: 'bg-orange-500/15 border-orange-500/35',
          labelClass: 'text-orange-300/90',
          valClass: 'text-orange-100',
          stroke: '#fb923c',
        }
      : null,
    activeInfo
      ? {
          key: 'active',
          label: activeInfo.label,
          value: activeInfo.value,
          boxClass: 'bg-indigo-500/15 border-indigo-500/35',
          labelClass: 'text-indigo-300/90',
          valClass: 'text-indigo-100',
          stroke: '#818cf8',
        }
      : null,
  ].filter(Boolean) as Array<{
    key: string;
    label: string;
    value: string;
    boxClass: string;
    labelClass: string;
    valClass: string;
    stroke: string;
  }>;

  if (nodes.length === 0) return null;

  const renderBadge = (n: (typeof nodes)[number], extraClass = '') => (
    <div
      key={n.key}
      className={`flex items-center justify-center gap-1 border px-2 py-0.5 sm:px-2 sm:py-1 rounded-md shrink-0 ${n.boxClass} ${extraClass}`}
    >
      <span className={`text-[9px] sm:text-[10.5px] font-semibold leading-none ${n.labelClass}`}>
        {n.label}:
      </span>
      <span className={`text-[9.5px] sm:text-[11.5px] font-extrabold leading-none whitespace-nowrap ${n.valClass}`}>
        {n.value}
      </span>
    </div>
  );

  const renderHorizontalArrow = (id: string, fromColor: string, toColor: string) => (
    <svg
      key={id}
      className="w-4 sm:w-5 h-3 shrink-0"
      viewBox="0 0 20 12"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="6" x2="20" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={fromColor} />
          <stop offset="100%" stopColor={toColor} />
        </linearGradient>
      </defs>
      <line x1="0" y1="6" x2="14" y2="6" stroke={`url(#${id})`} strokeWidth="1.75" strokeLinecap="round" />
      <polygon points="13,2.5 20,6 13,9.5" fill={toColor} />
    </svg>
  );

  const hasAllThree = Boolean(wakeText && startText && activeInfo);

  return (
    <>
      {/* DESKTOP: Single Horizontal Line with Pointing Arrows */}
      <div className="hidden sm:flex items-center gap-1 shrink-0">
        {nodes.map((node, idx) => (
          <React.Fragment key={node.key}>
            {renderBadge(node)}
            {idx < nodes.length - 1 &&
              renderHorizontalArrow(
                `desk-arrow-${node.key}-${nodes[idx + 1].key}`,
                node.stroke,
                nodes[idx + 1].stroke
              )}
          </React.Fragment>
        ))}
      </div>

      {/* MOBILE: Snake Zig-Zag Grid (Wake -> Start on top, Active / Last Active centered below) */}
      <div className="flex sm:hidden flex-col items-center shrink-0">
        {hasAllThree ? (
          <div className="flex flex-col items-center">
            {/* Top Row: Wake ──▶ Start */}
            <div className="flex items-center justify-center gap-0.5">
              {renderBadge(nodes[0])}
              {renderHorizontalArrow('mob-wake-start', nodes[0].stroke, nodes[1].stroke)}
              {renderBadge(nodes[1])}
            </div>

            {/* Snake Zig-Zag Connector: Drops from Start (right), cuts left to center, points down onto Active */}
            <svg
              className="w-[176px] h-[15px] overflow-visible"
              viewBox="0 0 176 15"
              fill="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="mob-snake-grad" x1="136" y1="0" x2="88" y2="15" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#fb923c" />
                  <stop offset="100%" stopColor="#818cf8" />
                </linearGradient>
              </defs>
              <path
                d="M 136 0 L 136 6.5 L 88 6.5 L 88 11.5"
                stroke="url(#mob-snake-grad)"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polygon points="84.5,11 91.5,11 88,15.5" fill="#818cf8" />
            </svg>

            {/* Bottom Row: Active / Last Active Centered Below Both */}
            <div className="flex justify-center">
              {renderBadge(nodes[2])}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {nodes.map((node, idx) => (
              <React.Fragment key={node.key}>
                {renderBadge(node)}
                {idx < nodes.length - 1 &&
                  renderHorizontalArrow(
                    `mob-pair-${node.key}-${nodes[idx + 1].key}`,
                    node.stroke,
                    nodes[idx + 1].stroke
                  )}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default React.memo(function LeaderboardTab({ setSelectedImageOverlay, isActive = false }: LeaderboardTabProps) {
  const {
    hideYouInLeaderboard,
    theme,
    grindBotSkin: myGrindBotSkin,
    isDemoMode,
    demoDisplayName,
    history: storeHistory,
    dailyTimes: storeDailyTimes,
    timerEndAt,
    stopwatchStartTime,
  } = useDashboardStore();
  const myEffectivePlan = useBillingStore((s) => s.userEntitlement.effectivePlan);
  const myCustomCompanionUrl = useBillingStore((s) => s.userEntitlement.customCompanionUrl);
  const isMobileViewport = useIsMobile(640);
  const [leaderboardData, setLeaderboardData] = useState<any[]>([]);
  const [leaderboardFilter, setLeaderboardFilter] = useState<'today' | 'week' | 'month'>('today');
  const [leaderboardPeriod, setLeaderboardPeriod] = useState<'current' | 'previous'>('current');
  const [leaderboardSortMode, setLeaderboardSortMode] = useState<'rank' | 'tier_active'>('rank');
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardSearch, setLeaderboardSearch] = useState('');
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [selectedCompanionOverlay, setSelectedCompanionOverlay] = useState<{
    skin: string;
    mood: GrindBotMood;
    displayName: string;
    rank: number;
    focusMins: number;
    profilePicture?: string | null;
  } | null>(null);
  const [showCompanionSlot, setShowCompanionSlot] = useState(true);
  const syncTodayFocus = useDashboardStore((state) => state.syncTodayFocus);

  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');

  useEffect(() => {
    if (theme === 'auto') {
      setResolvedTheme(new Date().getHours() >= 6 && new Date().getHours() < 18 ? 'light' : 'dark');
    } else setResolvedTheme(theme as 'light' | 'dark');
  }, [theme]);
  const isLight = resolvedTheme === 'light';

  useEffect(() => {
    if (isActive) {
      fetchLeaderboard();
      syncTodayFocus();
    }
  }, [isActive]);

  // Smoothly alternate each player's slot between Profile Picture & Animated Companion
  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(() => {
      setShowCompanionSlot((prev) => !prev);
    }, 3800);
    return () => clearInterval(interval);
  }, [isActive]);

  const fetchLeaderboard = async () => {
    setLeaderboardLoading(true);
    try {
      const inDemo = isDemoMode || isDemoSessionActive();
      const token = !inDemo ? localStorage.getItem('dashboard_sync_token') : null;
      const offset = new Date().getTimezoneOffset();
      const res = await fetch(`/api/leaderboard?offset=${offset}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      const data = await res.json();
      if (res.ok && data.leaderboard) {
        setLeaderboardData(data.leaderboard);
      }
    } catch (e) {} finally {
      setLeaderboardLoading(false);
    }
  };

  const mergedLeaderboardData = useMemo(() => {
    const inDemo = isDemoMode || isDemoSessionActive();
    if (!inDemo) return leaderboardData;

    const history = storeHistory || {};
    const dailyTimes = storeDailyTimes || {};
    const todayStr = getLocalDateString();
    const yDate = new Date();
    yDate.setDate(yDate.getDate() - 1);
    const yesterdayStr = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;

    const nowDate = new Date();
    const year = nowDate.getFullYear();
    const month = nowDate.getMonth();
    const day = nowDate.getDay();
    const dateNum = nowDate.getDate();

    const currentDow = day === 0 ? 7 : day;
    const monday = new Date(year, month, dateNum - currentDow + 1);
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    let thisWeekFocused = 0;
    let lastWeekFocused = 0;
    for (let i = 0; i < 7; i++) {
      const dThis = new Date(monday);
      dThis.setDate(monday.getDate() + i);
      thisWeekFocused += history[fmt(dThis)] || 0;

      const dLast = new Date(monday);
      dLast.setDate(monday.getDate() - 7 + i);
      lastWeekFocused += history[fmt(dLast)] || 0;
    }

    let thisMonthFocused = 0;
    let lastMonthFocused = 0;
    const daysInThisMonth = new Date(year, month + 1, 0).getDate();
    for (let i = 1; i <= daysInThisMonth; i++) {
      thisMonthFocused += history[fmt(new Date(year, month, i))] || 0;
    }
    const daysInPrevMonth = new Date(year, month, 0).getDate();
    for (let i = 1; i <= daysInPrevMonth; i++) {
      lastMonthFocused += history[fmt(new Date(year, month - 1, i))] || 0;
    }

    let maxStreak = 0;
    let tempStreak = 0;
    const sortedDates = Object.keys(history).sort();
    for (let i = 0; i < sortedDates.length; i++) {
      const dStr = sortedDates[i];
      if ((history[dStr] || 0) >= 60) {
        if (i > 0) {
          const prevDate = new Date(sortedDates[i - 1]);
          const currDate = new Date(dStr);
          const diffDays = Math.round((currDate.getTime() - prevDate.getTime()) / 86400000);
          tempStreak = diffDays === 1 ? tempStreak + 1 : 1;
        } else {
          tempStreak = 1;
        }
        if (tempStreak > maxStreak) maxStreak = tempStreak;
      } else {
        tempStreak = 0;
      }
    }

    let currentStreak = 0;
    const checkDate = new Date();
    if ((history[todayStr] || 0) < 60) {
      checkDate.setDate(checkDate.getDate() - 1);
    }
    while ((history[fmt(checkDate)] || 0) >= 60) {
      currentStreak++;
      checkDate.setDate(checkDate.getDate() - 1);
    }
    if (currentStreak > maxStreak) maxStreak = currentStreak;

    const todayDaily = dailyTimes[todayStr] || {};
    const isActivelyGrinding = Boolean(timerEndAt || stopwatchStartTime);
    const localName = (demoDisplayName || 'Guest Grinder').trim() || 'Guest Grinder';

    const localDemoRow = {
      id: 'demo-visitor-me',
      displayName: `${localName} (You)`,
      stealthName: localName,
      isMe: true,
      todayFocused: history[todayStr] || 0,
      yesterdayFocused: history[yesterdayStr] || 0,
      thisWeekFocused,
      lastWeekFocused,
      thisMonthFocused,
      lastMonthFocused,
      wakeupTime: todayDaily.wakeupTime || null,
      workStartedTime: todayDaily.workStartedTime || null,
      bedTime: isActivelyGrinding ? Date.now() : (todayDaily.workStartedTime || todayDaily.wakeupTime || Date.now()),
      yesterdayBedTime: null,
      profilePicture: null,
      grindBotSkin: myGrindBotSkin || 'orb',
      streak: currentStreak,
      maxStreak,
    };

    const filteredRemote = leaderboardData.filter((u) => !u.isMe && u.id !== 'demo-visitor-me');
    return [...filteredRemote, localDemoRow];
  }, [
    isDemoMode,
    demoDisplayName,
    leaderboardData,
    storeHistory,
    storeDailyTimes,
    timerEndAt,
    stopwatchStartTime,
    myGrindBotSkin,
  ]);

  const getVal = useCallback((u: any) => {
    if (leaderboardFilter === 'today') return leaderboardPeriod === 'current' ? u.todayFocused : u.yesterdayFocused;
    if (leaderboardFilter === 'week') return leaderboardPeriod === 'current' ? u.thisWeekFocused : u.lastWeekFocused;
    return leaderboardPeriod === 'current' ? u.thisMonthFocused : u.lastMonthFocused;
  }, [leaderboardFilter, leaderboardPeriod]);

  const sortedAndFilteredData = useMemo(() => {
    const sorted = [...mergedLeaderboardData].sort((a, b) => {
      const valA = getVal(a) || 0;
      const valB = getVal(b) || 0;

      if (leaderboardSortMode === 'tier_active') {
        const activeA = a.isActiveRecently || valA > 0 ? 1 : 0;
        const activeB = b.isActiveRecently || valB > 0 ? 1 : 0;
        if (activeA !== activeB) return activeB - activeA;
        const tierA = TIER_WEIGHT[a.isMe ? myEffectivePlan : (a.tier || 'free')] || 1;
        const tierB = TIER_WEIGHT[b.isMe ? myEffectivePlan : (b.tier || 'free')] || 1;
        if (tierA !== tierB) return tierB - tierA;
      }

      if (valA !== valB) return valB - valA;

      const wakeA = a.wakeupTime ? new Date(a.wakeupTime).getTime() : Infinity;
      const wakeB = b.wakeupTime ? new Date(b.wakeupTime).getTime() : Infinity;
      if (wakeA !== wakeB) return wakeA < wakeB ? -1 : 1;

      const streakA = a.streak || 0;
      const streakB = b.streak || 0;
      if (streakA !== streakB) return streakB - streakA;

      const weekA = a.thisWeekFocused || 0;
      const weekB = b.thisWeekFocused || 0;
      if (weekA !== weekB) return weekB - weekA;

      const monthA = a.thisMonthFocused || 0;
      const monthB = b.thisMonthFocused || 0;
      if (monthA !== monthB) return monthB - monthA;

      return 0;
    });

    if (!leaderboardSearch.trim()) return sorted;
    return sorted.filter(u => u.displayName.toLowerCase().includes(leaderboardSearch.toLowerCase()));
  }, [mergedLeaderboardData, getVal, leaderboardSearch, leaderboardSortMode, myEffectivePlan]);

  const tierSummary = useMemo(() => {
    let active = 0;
    let pro = 0;
    let plus = 0;
    let free = 0;
    for (const u of mergedLeaderboardData) {
      const tier = u.isMe ? myEffectivePlan : (u.tier || 'free');
      if (tier === 'pro') pro++;
      else if (tier === 'plus') plus++;
      else free++;
      if (u.isActiveRecently || (getVal(u) || 0) > 0) active++;
    }
    return { active, pro, plus, free };
  }, [mergedLeaderboardData, myEffectivePlan, getVal]);

  function LeaderboardLoadingSkeleton() {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-6 w-full animate-in fade-in duration-300">
        <div className="relative flex items-center justify-center">
          <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-amber-500/30 via-yellow-500/40 to-amber-300/20 border-2 border-yellow-400/60 flex items-center justify-center shadow-[0_0_25px_rgba(234,179,8,0.4)] animate-pulse">
            <Trophy className="w-7 h-7 text-yellow-300 animate-bounce" />
          </div>
          <div className="absolute -inset-1.5 rounded-full border border-yellow-400/40 border-t-yellow-300 animate-spin" style={{ animationDuration: '2s' }}></div>
        </div>
        <div className="flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-yellow-400 animate-spin" style={{ animationDuration: '3s' }} />
          <span className="text-xs font-bold tracking-wider text-yellow-300/90 uppercase animate-pulse">
            Computing Leaderboard Rankings...
          </span>
          <Sparkles className="w-3.5 h-3.5 text-yellow-400 animate-spin" style={{ animationDuration: '3s' }} />
        </div>
        <div className="w-full flex flex-col gap-1.5 mt-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between p-2 rounded-xl bg-gradient-to-r from-amber-950/20 via-black/40 to-yellow-950/20 border border-yellow-500/10 animate-pulse">
              <div className="flex items-center gap-2.5">
                <div className="w-5 h-5 rounded-full bg-yellow-500/20 flex items-center justify-center text-[10px] font-bold text-yellow-400">#{i}</div>
                <div className="w-10 h-10 rounded-full bg-white/10"></div>
                <div className="h-3 w-24 bg-white/15 rounded"></div>
              </div>
              <div className="h-4 w-16 bg-yellow-500/20 rounded-md"></div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1 md:gap-1.5 w-full lg:max-w-3xl mx-auto min-w-0 h-full overflow-hidden">
        {/* Search Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-1 min-w-0 w-full shrink-0">
          <h4 className="text-xs md:text-sm font-bold flex items-center gap-1 truncate">
            <Trophy className="text-yellow-400 w-3 h-3 md:w-4 md:h-4 shrink-0" />
            <span className="truncate">Global Leaderboard</span>
            <button onClick={() => setShowInfoModal(true)} className="ml-1 px-1.5 py-0.5 text-white/40 hover:text-white bg-white/5 hover:bg-white/10 rounded-full transition-colors shrink-0 flex items-center gap-1">
              <span className="text-[12px] font-semibold hidden md:inline">About Leaderboard</span>
              <Info className="w-4 h-4" />
            </button>
          </h4>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] font-semibold text-white/75">
              <span className="text-emerald-300">Active {tierSummary.active}</span>
              <span className="text-white/25">·</span>
              <span className="text-sky-300">Pro {tierSummary.pro}</span>
              <span className="text-white/25">·</span>
              <span className="text-emerald-200">Plus {tierSummary.plus}</span>
              <span className="text-white/25">·</span>
              <span className="text-slate-300">Free {tierSummary.free}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                setLeaderboardSortMode((m) => (m === 'rank' ? 'tier_active' : 'rank'))
              }
              className={`px-2.5 py-1 rounded-lg border text-[10px] md:text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                leaderboardSortMode === 'tier_active'
                  ? 'bg-sky-400 text-slate-950 border-sky-300'
                  : 'bg-white/5 hover:bg-white/10 border-white/10 text-white/75'
              }`}
              title="Switch between Focus Rank sorting and Active Users by Tier (Pro -> Plus -> Free)"
            >
              {leaderboardSortMode === 'tier_active' ? 'Sorted: Active · Tier' : 'Sort by Tier'}
            </button>
            <button onClick={fetchLeaderboard} className="p-1 bg-white/5 hover:bg-white/10 rounded border border-white/10 shrink-0">
              <RefreshCw className={`w-4 h-4 ${leaderboardLoading ? "animate-spin text-blue-400" : "text-white/60"}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1 md:gap-1.5 w-full lg:max-w-3xl mx-auto min-w-0 h-full overflow-hidden">
          {typeof navigator !== 'undefined' && !navigator.onLine && (
            <div className="w-full px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] md:text-xs font-medium flex items-center justify-between gap-2 shadow-sm shrink-0 animate-in fade-in">
              <div className="flex items-center gap-1.5 min-w-0">
                <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">Offline Mode: Live ranks won't update.</span>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[9px] font-mono shrink-0 uppercase font-bold">Offline</span>
            </div>
          )}

          <div className="flex flex-col gap-1 w-full shrink-0 items-center justify-center">
            <div className="w-full">
              <div className="relative flex w-full bg-black/40 p-0.5 md:p-1 rounded-full border border-white/10 isolate">
                {(() => {
                  const viewOptions = [
                    { filter: 'today', period: 'current', label: 'Today' },
                    { filter: 'today', period: 'previous', label: 'Yesterday' },
                    { filter: 'week', period: 'current', label: 'This Week' },
                    { filter: 'week', period: 'previous', label: 'Last Week' },
                    { filter: 'month', period: 'current', label: 'This Month' },
                    { filter: 'month', period: 'previous', label: 'Last Month' },
                  ];
                  const activeIndex = viewOptions.findIndex(o => o.filter === leaderboardFilter && o.period === leaderboardPeriod);

                  return (
                    <>
                      <div
                        className="absolute top-0.5 bottom-0.5 md:top-1 md:bottom-1 rounded-full bg-blue-500/20 border border-blue-500/30 transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] -z-10 shadow-[0_0_10px_rgba(59,130,246,0.1)]"
                        style={{ width: `calc((100% - 4px) / 6)`, left: `calc(2px + ((100% - 4px) / 6) * ${activeIndex})` }}
                      />
                      {viewOptions.map((opt, i) => {
                        const isActive = activeIndex === i;
                        return (
                          <button
                            key={`${opt.filter}-${opt.period}`}
                            onClick={() => {
                              setLeaderboardFilter(opt.filter as any);
                              setLeaderboardPeriod(opt.period as any);
                            }}
                            className={`flex-1 py-0.5 md:py-1 rounded-full text-[7px] sm:text-[9px] md:text-[11px] tracking-tighter md:tracking-normal font-bold transition-all whitespace-nowrap text-center ${isActive ? 'text-blue-300 drop-shadow-md' : 'text-white/40 hover:text-white/80'}`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </>
                  );
                })()}
              </div>
            </div>

            <div className="relative w-full shrink-0 min-w-0">
              <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 text-white/30 w-3 h-3 md:w-3.5 md:h-3.5" />
              <input
                type="text"
                placeholder="Search user..."
                value={leaderboardSearch}
                onChange={(e) => setLeaderboardSearch(e.target.value)}
                className="w-full bg-black/40 border border-white/10 rounded-full pl-7 pr-3 py-1 text-[9px] md:text-xs outline-none focus:border-blue-500/50 transition-colors"
              />
            </div>
          </div>

          {leaderboardLoading && leaderboardData.length === 0 ? (
            <LeaderboardLoadingSkeleton />
          ) : (
            <div className="flex-1 relative overflow-hidden min-h-0 w-full pb-1">
              <ScrollableWithArrows className="flex flex-col gap-1 sm:gap-1.5 w-full min-w-0 pr-1 h-full pb-10">
                {sortedAndFilteredData.length === 0 ? (
                  <p className="text-white/40 italic text-center py-2 text-[9px] md:text-xs">No user found.</p>
                ) : (
                  (() => {
                    const totalActive = sortedAndFilteredData.filter((item) => (getVal(item) || 0) > 0).length;
                    return sortedAndFilteredData.map((user, index) => {
                      const val = getVal(user) || 0;
                      const isTop3 = index < 3 && val > 0;
                      const isUserMe = Boolean(user.isMe && !hideYouInLeaderboard);
                      const safeId = user._id || user.id;
                      const displayName =
                        user.isMe && hideYouInLeaderboard
                          ? (user.stealthName || user.displayName.replace(/\s*\(You\)\s*/gi, '').replace(/\s*\(.*?\)\s*/g, ''))
                          : user.displayName.replace(/\s*\(.*?\)\s*/g, '');
                      const rowSkin = user.isMe ? myGrindBotSkin : (user.grindBotSkin || 'orb');
                      const rowMood = computeLeaderboardMood({
                        rankIndex: index,
                        totalActive,
                        focusedMins: val,
                      });
                      const rowChar = getCompanionMeta(rowSkin);

                      const cardHighlightClass = isUserMe
                        ? 'bg-gradient-to-r from-blue-500/15 via-indigo-500/10 to-black/50 border-blue-400/45 shadow-[0_0_14px_rgba(59,130,246,0.16)] z-10'
                        : isTop3
                          ? index === 0
                            ? 'bg-gradient-to-r from-amber-500/15 via-yellow-500/5 to-black/55 border-amber-400/40 shadow-[0_0_16px_rgba(245,158,11,0.12)]'
                            : index === 1
                              ? 'bg-gradient-to-r from-slate-300/10 via-white/[0.03] to-black/50 border-slate-300/30'
                              : 'bg-gradient-to-r from-orange-500/12 via-amber-700/5 to-black/50 border-amber-600/35'
                          : 'bg-black/45 border-white/10 hover:bg-black/65 hover:border-white/20';

                      const rankCornerClass = isTop3
                        ? index === 0
                          ? 'bg-yellow-400 text-slate-950 border-yellow-300 shadow-[0_0_10px_rgba(250,204,21,0.5)]'
                          : index === 1
                            ? 'bg-slate-200 text-slate-900 border-slate-100'
                            : 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-white/10 text-white/80 border-white/15';

                      return (
                        <div
                          key={safeId}
                          className={`relative flex items-center gap-2.5 sm:gap-3.5 px-2.5 py-2 sm:px-3 sm:py-2.5 rounded-xl border transition-all w-full min-w-0 shadow-sm ${cardHighlightClass}`}
                        >
                          {/* TOP-LEFT BORDER RANK BADGE */}
                          <span
                            className={`absolute top-0 left-0 z-20 px-1.5 py-0.5 rounded-tl-[11px] rounded-br-lg border-r border-b font-black text-[9.5px] sm:text-[11px] leading-none tracking-tighter ${rankCornerClass}`}
                          >
                            #{index + 1}
                          </span>

                          {/* LEFT COLUMN: Profile/Companion Slot (Larger on Desktop) */}
                          <div className="flex flex-col items-center justify-center shrink-0 pt-2 sm:pt-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!showCompanionSlot && user.profilePicture) {
                                  setSelectedImageOverlay({ url: user.profilePicture, title: displayName });
                                } else {
                                  setSelectedCompanionOverlay({
                                    skin: rowSkin,
                                    mood: rowMood,
                                    displayName,
                                    rank: index + 1,
                                    focusMins: val,
                                    profilePicture: user.profilePicture,
                                  });
                                }
                              }}
                              className="relative w-[46px] h-[46px] sm:w-[72px] sm:h-[72px] md:w-[80px] md:h-[80px] flex items-center justify-center shrink-0 cursor-pointer group/slot hover:scale-105 active:scale-95 transition-transform focus:outline-none"
                              title={
                                showCompanionSlot
                                  ? `${displayName}'s companion: ${rowChar.name} — Tap to enlarge`
                                  : `${displayName}'s profile — Tap to enlarge`
                              }
                            >
                              {/* Companion Layer */}
                              <div
                                className={`absolute inset-0 flex items-center justify-center transition-all duration-500 ${
                                  showCompanionSlot ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
                                }`}
                              >
                                <GrindBotAvatar
                                  skin={rowSkin}
                                  customImageUrl={user.isMe ? myCustomCompanionUrl : user.customCompanionUrl}
                                  mood={rowMood}
                                  size={isMobileViewport ? 46 : 74}
                                  showEmote={true}
                                />
                              </div>

                              {/* Profile Picture / Initial Layer */}
                              <div
                                className={`absolute inset-0.5 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center font-black text-base sm:text-2xl text-white overflow-hidden border border-white/25 shadow-[0_0_14px_rgba(59,130,246,0.28)] transition-all duration-500 ${
                                  !showCompanionSlot ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
                                }`}
                              >
                                {user.profilePicture ? (
                                  <img src={user.profilePicture} alt={displayName} className="w-full h-full object-cover" />
                                ) : (
                                  <span>{displayName.charAt(0).toUpperCase()}</span>
                                )}
                              </div>
                            </button>
                          </div>

                          {/* RIGHT CARD BODY: Top Row (Name + Single-Line Streak & Max) + Bottom Row (Focus Time + Timeline) */}
                          <div className="flex flex-col min-w-0 flex-1 justify-center gap-1.5">
                            {/* TOP ROW: Name + Single-Line Streak & Max Streak Next To Name */}
                            <div className="flex items-center justify-between gap-2 w-full min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span
                                  className={`font-extrabold text-[13px] sm:text-base md:text-[17px] tracking-normal break-words whitespace-normal leading-snug min-w-0 ${
                                    isUserMe ? 'text-sky-300' : isTop3 && index === 0 ? 'text-amber-100' : 'text-white'
                                  }`}
                                >
                                  {displayName}
                                </span>
                                {isUserMe && (
                                  <span className="text-[8.5px] sm:text-[9.5px] font-black uppercase px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 shrink-0 leading-none">
                                    You
                                  </span>
                                )}
                                {(() => {
                                  const rowTier = user.isMe ? myEffectivePlan : (user.tier || 'free');
                                  const tierClass =
                                    rowTier === 'pro'
                                      ? 'bg-sky-500/20 border-sky-400/45 text-sky-300'
                                      : rowTier === 'plus'
                                        ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                                        : 'bg-slate-800/80 border-slate-700 text-slate-300';
                                  return (
                                    <span className={`text-[8.5px] sm:text-[9.5px] font-black uppercase px-1.5 py-0.5 rounded border shrink-0 leading-none ${tierClass}`}>
                                      {rowTier}
                                    </span>
                                  );
                                })()}
                              </div>

                              {(user.streak > 0 || user.maxStreak > 0) && (
                                <div className="inline-flex items-center gap-1.5 bg-red-500/20 border border-red-500/35 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full shrink-0 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] text-red-200 font-black leading-none">
                                    <Flame className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-red-400 shrink-0" />
                                    {user.streak}d
                                  </span>
                                  <span className="text-red-300/45 text-[9px] leading-none">•</span>
                                  <span className="text-[9.5px] sm:text-[10.5px] text-red-200/90 font-bold leading-none">
                                    Max {user.maxStreak || 0}d
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* BOTTOM ROW: Large Focus Time + Bigger Routine Timeline */}
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 w-full min-w-0">
                              <div className="flex items-baseline shrink-0">
                                <span
                                  className={`font-mono font-black text-xl sm:text-2xl md:text-[26px] tracking-tight leading-none ${
                                    val > 0
                                      ? isTop3 && index === 0
                                        ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.35)]'
                                        : 'text-emerald-300'
                                      : 'text-white/40'
                                  }`}
                                >
                                  {Math.floor(val / 60)}
                                  <span className="text-xs sm:text-sm font-bold opacity-70 ml-0.5 mr-1">h</span>
                                  {val % 60}
                                  <span className="text-xs sm:text-sm font-bold opacity-70 ml-0.5">m</span>
                                </span>
                              </div>

                              <RoutineTimeline
                                wakeupTime={user.wakeupTime}
                                workStartedTime={user.workStartedTime}
                                bedTime={user.bedTime}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()
                )}
              </ScrollableWithArrows>
            </div>
          )}
        </div>

        {showInfoModal && (
          <LeaderboardInfo
            close={() => setShowInfoModal(false)}
          />
        )}
      </div>

      {/* Large Transparent Tap-to-View Companion Showcase Overlay */}
      {selectedCompanionOverlay && (() => {
        const char = getCompanionMeta(selectedCompanionOverlay.skin);
        const hrs = Math.floor(selectedCompanionOverlay.focusMins / 60);
        const mins = selectedCompanionOverlay.focusMins % 60;
        return (
          <div
            onClick={() => setSelectedCompanionOverlay(null)}
            className="fixed inset-0 z-[99999] bg-black/55 backdrop-blur-md flex flex-col items-center justify-center gap-4 p-4 animate-in fade-in zoom-in-95 duration-200"
          >
            <button
              type="button"
              onClick={() => setSelectedCompanionOverlay(null)}
              className="fixed top-5 right-5 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white/80 hover:text-white border border-white/15 backdrop-blur-md transition-colors cursor-pointer"
              aria-label="Close companion preview"
            >
              <X className="w-5 h-5" />
            </button>

            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/50 border border-white/15 backdrop-blur-md text-xs sm:text-sm font-black text-white shadow-xl"
            >
              <span className="text-amber-300">Rank #{selectedCompanionOverlay.rank}</span>
              <span className="text-white/40">•</span>
              <span>{selectedCompanionOverlay.displayName}</span>
              <span className="text-white/40">•</span>
              <span className="text-sky-300 font-mono">{hrs}h {mins}m</span>
            </div>

            <div onClick={(e) => e.stopPropagation()} className="relative flex items-center justify-center my-2">
              <GrindBotAvatar
                skin={selectedCompanionOverlay.skin}
                mood={selectedCompanionOverlay.mood}
                size={210}
                showEmote={true}
              />
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              style={{ borderColor: `${char.accentHex}88`, boxShadow: `0 0 28px ${char.glowRgba}` }}
              className="max-w-sm w-full px-4 py-3 rounded-2xl bg-black/55 border backdrop-blur-md text-center flex flex-col gap-1"
            >
              <div className="flex items-center justify-center gap-1.5 text-sm font-black text-white">
                <span>{char.badgeIcon}</span>
                <span>{char.name}</span>
                <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-sky-300">
                  {char.tag}
                </span>
              </div>
              <p className="text-xs text-white/85 italic leading-relaxed">
                &ldquo;{char.moodLines[selectedCompanionOverlay.mood]}&rdquo;
              </p>
            </div>
          </div>
        );
      })()}
    </>
  );
});