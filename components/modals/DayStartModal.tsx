'use client';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  Sunrise,
  Sparkles,
  Moon,
  Coffee,
  Check,
  X,
  AlertTriangle,
  Clock,
  RefreshCw,
  Loader2,
  WifiOff,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { getLocalDateString } from '@/utils/date';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getSyncToken } from '@/store/dashboardStore/helpers';
import { isDemoSessionActive } from '@/lib/demoSession';

const QUICK_SNOOZE_OPTIONS = [
  { label: '30m', hours: 0.5 },
  { label: '1h', hours: 1 },
  { label: '2h', hours: 2 },
];

export default function DayStartModal() {
  const {
    dailyTimes,
    updateDailyTime,
    isDayStartModalOpen,
    isDemoMode,
    _hasHydrated,
  } = useDashboardStore();

  const today = getLocalDateString();
  const todayTimes = dailyTimes[today] || {};

  const [mounted, setMounted] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [confirming, setConfirming] = useState<'wakeupTime' | null>(null);
  const [pendingTime, setPendingTime] = useState<number | null>(null);
  // Device-local custom snooze duration in hours (NEVER synced to Cloud DB)
  const [snoozeHours, setSnoozeHours] = useState<string>(() => {
    if (typeof window === 'undefined') return '2';
    try {
      const saved = localStorage.getItem('wakeup_snooze_custom_hours');
      const num = saved ? parseFloat(saved) : 2;
      return Number.isFinite(num) && num > 0 ? String(num) : '2';
    } catch {
      return '2';
    }
  });
  const [isCheckingDb, setIsCheckingDb] = useState(false);
  const [dbCheckFeedback, setDbCheckFeedback] = useState<string | null>(null);
  const [dbFoundWakeupTime, setDbFoundWakeupTime] = useState<number | null>(null);

  // Post-wake-up log celebration state (5s auto-close + manual X cross)
  const [isLoggedCelebration, setIsLoggedCelebration] = useState(false);
  const [celebrationTimer, setCelebrationTimer] = useState(5);
  const [loggedDisplayTime, setLoggedDisplayTime] = useState<number | null>(null);

  // Guard ref prevents cloud/store re-checks from prematurely closing the 5s celebration or DB-found notice
  const isCelebrationActiveRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    if (typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);
  }, []);

  const fetchDbWakeupForToday = async (): Promise<{ ok: boolean; wakeupTime: number | null }> => {
    if (typeof window === 'undefined' || !navigator.onLine) {
      return { ok: false, wakeupTime: null };
    }
    const token = getSyncToken();
    if (!token) {
      return { ok: false, wakeupTime: null };
    }
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(`/api/daily-routine?t=${Date.now()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (!res.ok) return { ok: false, wakeupTime: null };
      const json = await res.json();
      const dbWakeup = json?.data?.dailyTimes?.[today]?.wakeupTime;
      return {
        ok: true,
        wakeupTime: typeof dbWakeup === 'number' && dbWakeup > 0 ? dbWakeup : null,
      };
    } catch {
      return { ok: false, wakeupTime: null };
    }
  };

  const applyCloudWakeupLocally = (ts: number) => {
    const storeState = useDashboardStore.getState();
    const existingDay = storeState.dailyTimes?.[today] || {};
    if (existingDay.wakeupTime !== ts) {
      useDashboardStore.setState({
        dailyTimes: {
          ...(storeState.dailyTimes || {}),
          [today]: { ...existingDay, wakeupTime: ts },
        },
      });
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('grindboard_wakeup_date', today);
      localStorage.removeItem('grindboard_wakeup_offline_dismissed_date');
      localStorage.removeItem('wakeup_snooze_until');
    }
  };

  // 1. DB-FIRST CHECK (ONLINE) & LOCAL CHECK (OFFLINE) BEFORE POPULATING
  useEffect(() => {
    if (!_hasHydrated) return;

    let cancelled = false;
    let timeoutId: NodeJS.Timeout | undefined;

    const runCheck = async () => {
      if (isCelebrationActiveRef.current) return;
      if (isDemoMode || isDemoSessionActive()) {
        if (useDashboardStore.getState().isDayStartModalOpen) {
          useDashboardStore.setState({ isDayStartModalOpen: false });
        }
        return;
      }

      const storeState = useDashboardStore.getState();
      const currentDailyTimes = storeState.dailyTimes?.[today] || {};
      const hasLocalWakeup = Boolean(currentDailyTimes.wakeupTime);

      if (typeof window !== 'undefined') {
        Object.keys(localStorage).forEach((key) => {
          if (key.startsWith('grindboard_wakeup_logged_')) {
            localStorage.removeItem(key);
          }
        });

        const localDate = localStorage.getItem('grindboard_wakeup_date');
        if (localDate && localDate !== today) {
          localStorage.removeItem('grindboard_wakeup_date');
        }
        const offlineDismissDate = localStorage.getItem('grindboard_wakeup_offline_dismissed_date');
        if (offlineDismissDate && offlineDismissDate !== today) {
          localStorage.removeItem('grindboard_wakeup_offline_dismissed_date');
        }
      }

      if (hasLocalWakeup || (typeof window !== 'undefined' && localStorage.getItem('grindboard_wakeup_date') === today)) {
        if (typeof window !== 'undefined') {
          localStorage.setItem('grindboard_wakeup_date', today);
        }
        if (!isCelebrationActiveRef.current && useDashboardStore.getState().isDayStartModalOpen) {
          useDashboardStore.setState({ isDayStartModalOpen: false });
        }
        return;
      }

      // Check snooze before querying / opening
      const snoozeUntil = typeof window !== 'undefined' ? localStorage.getItem('wakeup_snooze_until') : null;
      if (snoozeUntil) {
        const timeRemaining = parseInt(snoozeUntil, 10) - Date.now();
        if (timeRemaining > 0) {
          if (!isCelebrationActiveRef.current && useDashboardStore.getState().isDayStartModalOpen) {
            useDashboardStore.setState({ isDayStartModalOpen: false });
          }
          timeoutId = setTimeout(async () => {
            if (cancelled || isCelebrationActiveRef.current) return;
            localStorage.removeItem('wakeup_snooze_until');
            const dbCheck = await fetchDbWakeupForToday();
            if (dbCheck.wakeupTime) {
              applyCloudWakeupLocally(dbCheck.wakeupTime);
              return;
            }
            const latestStore = useDashboardStore.getState();
            const cloudHasIt = Boolean(latestStore.dailyTimes?.[today]?.wakeupTime);
            const localHasIt = localStorage.getItem('grindboard_wakeup_date') === today;
            if (!cloudHasIt && !localHasIt) {
              useDashboardStore.setState({ isDayStartModalOpen: true });
            }
          }, timeRemaining);
          return;
        } else if (typeof window !== 'undefined') {
          localStorage.removeItem('wakeup_snooze_until');
        }
      }

      // If ONLINE: check MongoDB DailyRoutine BEFORE ever opening the modal!
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const dbRes = await fetchDbWakeupForToday();
        if (cancelled || isCelebrationActiveRef.current) return;

        if (dbRes.wakeupTime) {
          applyCloudWakeupLocally(dbRes.wakeupTime);
          useDashboardStore.setState({ isDayStartModalOpen: false });
          return;
        }

        // Device is online and DB confirmed not logged today -> clear any offline temporary dismissal and open
        if (typeof window !== 'undefined') {
          localStorage.removeItem('grindboard_wakeup_offline_dismissed_date');
        }
        if (!useDashboardStore.getState().isDayStartModalOpen) {
          useDashboardStore.setState({ isDayStartModalOpen: true });
        }
        return;
      }

      // OFFLINE path: stay closed if user clicked "Already Logged" offline today
      if (
        typeof window !== 'undefined' &&
        localStorage.getItem('grindboard_wakeup_offline_dismissed_date') === today
      ) {
        return;
      }

      if (!useDashboardStore.getState().isDayStartModalOpen) {
        useDashboardStore.setState({ isDayStartModalOpen: true });
      }
    };

    const syncDelay = setTimeout(() => {
      void runCheck();
    }, 500);

    const handleOnline = () => {
      setIsOnline(true);
      void runCheck();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      cancelled = true;
      clearTimeout(syncDelay);
      if (timeoutId) clearTimeout(timeoutId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
    // Intentionally exclude dailyTimes so logging inside modal does not re-trigger & close the 5s celebration
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [_hasHydrated, today, isDemoMode]);

  const closeCelebrationNow = () => {
    isCelebrationActiveRef.current = false;
    setIsLoggedCelebration(false);
    setDbFoundWakeupTime(null);
    setDbCheckFeedback(null);
    setLoggedDisplayTime(null);
    useDashboardStore.setState({ isDayStartModalOpen: false });
  };

  // 5-second countdown timer for post-log celebration
  useEffect(() => {
    if (!isLoggedCelebration) return;

    const timer = setInterval(() => {
      setCelebrationTimer((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          isCelebrationActiveRef.current = false;
          setIsLoggedCelebration(false);
          setLoggedDisplayTime(null);
          if (useDashboardStore.getState().isDayStartModalOpen) {
            useDashboardStore.setState({ isDayStartModalOpen: false });
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isLoggedCelebration]);

  const handleTimeAction = () => {
    setDbCheckFeedback(null);
    setPendingTime(Date.now());
    setConfirming('wakeupTime');
  };

  const confirmAction = () => {
    if (confirming && pendingTime) {
      isCelebrationActiveRef.current = true;
      const currentCloudWakeup = useDashboardStore.getState().dailyTimes?.[today]?.wakeupTime;
      const finalTime = currentCloudWakeup || pendingTime;
      if (!currentCloudWakeup) {
        updateDailyTime(today, confirming, pendingTime);
      }

      if (typeof window !== 'undefined') {
        localStorage.setItem('grindboard_wakeup_date', today);
        localStorage.removeItem('grindboard_wakeup_offline_dismissed_date');
        localStorage.removeItem('wakeup_snooze_until');
        window.dispatchEvent(new Event('app_sync_now'));
      }

      setLoggedDisplayTime(finalTime);
      setCelebrationTimer(5);
      setIsLoggedCelebration(true);

      setConfirming(null);
      setPendingTime(null);
    }
  };

  const cancelAction = () => {
    setConfirming(null);
    setPendingTime(null);
  };

  const handleOfflineAlreadyLogged = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('grindboard_wakeup_offline_dismissed_date', today);
      localStorage.removeItem('wakeup_snooze_until');
    }
    useDashboardStore.setState({ isDayStartModalOpen: false });
  };

  const handleOnlineDidCheck = async () => {
    if (isCheckingDb) return;
    setIsCheckingDb(true);
    setDbCheckFeedback(null);

    const dbRes = await fetchDbWakeupForToday();
    setIsCheckingDb(false);

    if (dbRes.wakeupTime) {
      isCelebrationActiveRef.current = true;
      applyCloudWakeupLocally(dbRes.wakeupTime);
      setDbFoundWakeupTime(dbRes.wakeupTime);
      setTimeout(() => {
        closeCelebrationNow();
      }, 2800);
    } else if (!dbRes.ok) {
      setDbCheckFeedback('Could not reach server right now. Check connection and try again.');
    } else {
      setDbCheckFeedback('Not logged in DB for today yet — tap Log Now when you are ready!');
    }
  };

  const adjustSnoozeHours = (delta: number) => {
    const current = parseFloat(snoozeHours);
    const base = Number.isFinite(current) && current > 0 ? current : 2;
    const next = Math.min(24, Math.max(0.25, Math.round((base + delta) * 4) / 4));
    setSnoozeHours(String(next));
  };

  const handleSnooze = (overrideHours?: number) => {
    const parsedHours = typeof overrideHours === 'number' ? overrideHours : parseFloat(snoozeHours);
    const clampedHours = Number.isFinite(parsedHours) && parsedHours > 0 ? Math.min(24, Math.max(0.1, parsedHours)) : 2;
    if (typeof overrideHours === 'number') {
      setSnoozeHours(String(clampedHours));
    }
    if (typeof window !== 'undefined') {
      const snoozeDuration = Math.round(clampedHours * 60 * 60 * 1000);
      const snoozeUntil = Date.now() + snoozeDuration;
      // Strictly local-device only — NEVER persisted to Zustand synced state or Cloud DB
      localStorage.setItem('wakeup_snooze_custom_hours', String(clampedHours));
      localStorage.setItem('wakeup_snooze_until', snoozeUntil.toString());

      setTimeout(async () => {
        if (isCelebrationActiveRef.current) return;
        localStorage.removeItem('wakeup_snooze_until');
        const dbRes = await fetchDbWakeupForToday();
        if (dbRes.wakeupTime) {
          applyCloudWakeupLocally(dbRes.wakeupTime);
          return;
        }
        const latestStore = useDashboardStore.getState();
        const cloudHasIt = Boolean(latestStore.dailyTimes?.[today]?.wakeupTime);
        const localHasIt = localStorage.getItem('grindboard_wakeup_date') === today;
        if (!cloudHasIt && !localHasIt) {
          useDashboardStore.setState({ isDayStartModalOpen: true });
        }
      }, snoozeDuration);
    }

    useDashboardStore.setState({ isDayStartModalOpen: false });
  };

  const formatTime = (ts?: number | null) => {
    if (!ts) return null;
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  if (!isDayStartModalOpen || !mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{ zIndex: 999999 }}
      className="fixed inset-0 flex items-center justify-center p-4 bg-transparent animate-in fade-in duration-300 pointer-events-auto"
    >
      <div data-desktop-interactive="true" className="relative w-full max-w-md flex flex-col items-center justify-center pointer-events-auto">
        {dbFoundWakeupTime ? (
          <div className="relative w-full max-w-md rounded-2xl bg-slate-950/98 border border-emerald-400/50 ring-1 ring-emerald-400/20 p-5 sm:p-6 flex flex-col items-center gap-3 text-center animate-in zoom-in-95 duration-300">
            <button
              type="button"
              onClick={closeCelebrationNow}
              title="Close"
              className="absolute top-3 right-3 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
              <Check className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                You already woke up at {formatTime(dbFoundWakeupTime)}!
              </h3>
              <p className="text-xs text-slate-300">
                Found your wake-up log in the cloud database for today. Syncing locally and closing...
              </p>
            </div>
          </div>
        ) : isLoggedCelebration ? (
          <div className="relative w-full max-w-md rounded-2xl bg-slate-950/95 backdrop-blur-2xl border border-emerald-400/50 shadow-[0_0_60px_rgba(16,185,129,0.28)] p-5 sm:p-6 flex flex-col items-center gap-4 text-center animate-in zoom-in-95 duration-300">
            <div className="absolute -top-16 left-1/2 -translate-x-1/2 w-64 h-64 bg-gradient-to-tr from-emerald-500/25 via-sky-500/20 to-amber-500/20 rounded-full blur-3xl pointer-events-none"></div>

            <button
              type="button"
              onClick={closeCelebrationNow}
              title="Close immediately"
              className="absolute top-3 right-3 z-20 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center relative z-10 shadow-[0_0_24px_rgba(16,185,129,0.3)]">
              <Check className="w-6 h-6 text-emerald-400 animate-bounce" />
            </div>

            <div className="space-y-1.5 relative z-10">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-bold text-xs uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                <span>Wake Up Logged!</span>
              </div>
              <h3 className="text-lg sm:text-xl font-black text-white pt-1">
                {formatTime(loggedDisplayTime || todayTimes.wakeupTime)}
              </h3>
              <p className="text-xs text-slate-300">
                Your wake-up time is saved and synced for today. Have a productive day!
              </p>
            </div>

            <div className="w-full pt-3 border-t border-white/10 flex items-center justify-between gap-3 relative z-10">
              <span className="text-xs font-bold text-emerald-300/90 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                Closing in {celebrationTimer}s...
              </span>
              <button
                type="button"
                onClick={closeCelebrationNow}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="relative w-full rounded-2xl bg-slate-950/95 border border-white/20 ring-1 ring-white/10 overflow-hidden animate-in zoom-in-95 duration-300">
            <div className="absolute -top-16 left-1/2 -translate-x-1/2 w-56 h-56 bg-gradient-to-tr from-amber-500/20 via-sky-500/20 to-purple-500/20 rounded-full blur-3xl pointer-events-none"></div>

            <div className="p-4 border-b border-white/10 flex justify-center items-center bg-white/5 relative z-10">
              <div className="flex flex-col text-center">
                <h2 className="text-base font-bold text-white tracking-wide flex items-center justify-center gap-1.5">
                  Daily Routine Log
                </h2>
                <span className="text-[11px] font-medium text-sky-300/80">Track your real wake-up time</span>
              </div>
            </div>

            <div className="p-4 sm:p-5 flex flex-col gap-4 relative z-10">
              <div className="p-3.5 bg-gradient-to-r from-purple-950/60 via-indigo-950/40 to-slate-900/60 border border-purple-400/40 rounded-xl flex flex-col gap-2 shadow-lg">
                <div className="flex items-center gap-2 text-purple-200 font-bold text-xs sm:text-sm">
                  <Moon className="w-4 h-4 text-purple-300 animate-pulse shrink-0" />
                  <span>Working past 12:00 AM (Midnight)?</span>
                </div>
                <p className="text-xs text-white/90 leading-relaxed">
                  If you are working late and <strong className="text-purple-300 font-bold underline decoration-purple-400/60">haven't slept yet tonight</strong>, please <strong className="text-red-300 font-bold">DO NOT click Log Now!</strong>
                  <br className="hidden sm:block" />
                  Simply pick a custom <strong className="text-sky-300 font-bold">Snooze</strong> duration below (saved on this device only) and log your time when you actually wake up tomorrow.
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <div className={`flex flex-col p-2.5 rounded-xl bg-white/5 border transition-all duration-500 ${!todayTimes.wakeupTime ? 'border-sky-400/50 shadow-[0_0_20px_rgba(56,189,248,0.15)]' : 'border-white/10'}`}>
                  {todayTimes.wakeupTime ? (
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <Coffee className="w-6 h-6 text-sky-300 animate-bounce" />
                        <span className="text-xs font-bold text-white">Wake Up Time Logged</span>
                      </div>
                      <span className="text-xs font-bold text-sky-300 bg-sky-500/20 border border-sky-400/30 px-3 py-1 rounded-lg font-mono">
                        {formatTime(todayTimes.wakeupTime)}
                      </span>
                    </div>
                  ) : confirming === 'wakeupTime' ? (
                    <div className="flex flex-col gap-3 animate-in fade-in zoom-in-95 duration-200">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-bold bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-xl">
                        <AlertTriangle className="w-4 h-4 shrink-0 animate-bounce" />
                        <span>Confirm logging Wake Up at {formatTime(pendingTime)}?</span>
                      </div>

                      <p className="text-[11px] text-white/70 leading-snug">
                        Confirming will permanently log <strong className="text-sky-300">{formatTime(pendingTime)}</strong> as your wake-up time for today's friend leaderboard.
                      </p>

                      <div className="flex flex-col sm:flex-row gap-2 mt-1">
                        <button
                          onClick={confirmAction}
                          className="flex-1 py-2 px-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(16,185,129,0.4)] transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer border border-emerald-300/30"
                        >
                          <Check className="w-4 h-4" /> Yes, Log {formatTime(pendingTime)}
                        </button>
                        <button
                          onClick={cancelAction}
                          className="py-2 px-3 bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 border border-purple-400/30 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1 active:scale-95 cursor-pointer"
                        >
                          <X className="w-4 h-4 text-purple-300" /> Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {/* Primary Wake-Up Action Row */}
                      <div className="flex justify-between items-center gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0 shadow-sm">
                            <Coffee className="w-4 h-4 text-sky-300 animate-bounce" style={{ animationDuration: '2.5s' }} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-bold text-white">Log Wake Up Time</span>
                            <span className="text-[10px] text-white/50">Permanent once confirmed</span>
                          </div>
                        </div>

                        <button
                          onClick={handleTimeAction}
                          className="text-xs font-bold px-4 py-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white rounded-xl transition-all shadow-[0_0_15px_rgba(56,189,248,0.5)] active:scale-95 border border-sky-400/30 flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <Sunrise className="w-4 h-4 animate-bounce" /> Log Now
                        </button>
                      </div>

                      {/* Snooze Section: 3 Quick Presets + Custom Stepper */}
                      <div className="p-2.5 rounded-xl bg-zinc-900/70 border border-white/10 flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-sky-400/80" />
                            Quick Snooze
                          </span>
                          <span className="text-[10px] text-zinc-500">This device only</span>
                        </div>

                        <div className="flex flex-nowrap w-full items-center justify-between gap-0.5 md:gap-1">
                          {/* 3 Quick Snooze Buttons */}
                          <div className="flex items-center gap-1">
                            {QUICK_SNOOZE_OPTIONS.map((opt) => (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => handleSnooze(opt.hours)}
                                title={`Snooze for ${opt.label} (this device only)`}
                                className="p-1 md:px-2.5 md:py-1.5 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 hover:border-sky-400/40 text-xs font-mono font-bold text-zinc-200 hover:text-sky-200 transition-all active:scale-95 cursor-pointer"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {/* Custom Stepper + Snooze Button */}
                          <div className="inline-flex items-center rounded-lg bg-zinc-950/80 border border-white/15 focus-within:border-sky-400/50 overflow-hidden transition-colors">
                            <input
                              type="number"
                              min="0.25"
                              max="24"
                              step="0.5"
                              value={snoozeHours}
                              onChange={(e) => setSnoozeHours(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSnooze();
                                }
                              }}
                              title="Custom snooze hours (this device only)"
                              aria-label="Custom snooze hours"
                              className="w-11 bg-transparent pl-2 pr-0.5 py-1.5 text-xs font-mono font-bold text-white outline-none text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            />
                            <span className="text-[10px] font-bold text-zinc-400 pr-1 select-none">h</span>

                            <div className="flex flex-col border-l border-white/10">
                              <button
                                type="button"
                                onClick={() => adjustSnoozeHours(0.5)}
                                title="Increase by 0.5h"
                                aria-label="Increase snooze hours"
                                className="px-1.5 py-0.5 hover:bg-white/10 text-zinc-400 hover:text-white transition-colors cursor-pointer flex items-center justify-center"
                              >
                                <ChevronUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => adjustSnoozeHours(-0.5)}
                                title="Decrease by 0.5h"
                                aria-label="Decrease snooze hours"
                                className="px-1.5 py-0.5 border-t border-white/10 hover:bg-white/10 text-zinc-400 hover:text-white transition-colors cursor-pointer flex items-center justify-center"
                              >
                                <ChevronDown className="w-3 h-3" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSnooze()}
                              className="text-xs font-bold px-2.5 py-1.5 md:w-2xl bg-blue-800/90 hover:bg-blue-700 rounded-xl flex justify-center items-center text-zinc-100 border-l border-white/10 transition-all active:scale-95 cursor-pointer flex items-center gap-1"
                              title="Snooze for custom hours (this device only)"
                            >
                              Snooze
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Offline "Already Logged" <-> Online "Did Check (DB)" button */}
                      <div className="pt-2 border-t border-white/10 flex flex-col gap-1.5">
                        {isOnline ? (
                          <button
                            type="button"
                            disabled={isCheckingDb}
                            onClick={handleOnlineDidCheck}
                            className="w-full py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-sky-200 text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {isCheckingDb ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>Checking DB for today's log...</span>
                              </>
                            ) : (
                              <>
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>Already logged on another device? Check DB</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleOfflineAlreadyLogged}
                            className="w-full py-1.5 px-3 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-amber-200 text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <WifiOff className="w-3.5 h-3.5" />
                            <span>Already Logged (Offline — re-checks when online)</span>
                          </button>
                        )}

                        {dbCheckFeedback && (
                          <p className="text-[11px] text-center text-amber-300 font-semibold">
                            {dbCheckFeedback}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}