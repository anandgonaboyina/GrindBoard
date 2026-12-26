"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import {
  ChevronDown, CalendarDays, Calendar, ListTodo,
  ImageIcon, Newspaper, Trophy, Users, Hourglass, Eye, EyeOff
} from "lucide-react";

// Components
import Dock from "@/components/Navbar";
import BigClock from "@/components/BigClock";
import Timer from "@/components/Timer";
import Stopwatch from "@/components/Stopwatch";
import TaskManager from "@/components/TaskManager";
import StatsModal from "@/components/modals/StatsModal";
import NotesManager from "@/components/NotesManager";
import RoadmapManager from "@/components/RoadmapManager";
import MiniCalendar from "@/components/MiniCalendar";
import Countdown from "@/components/Countdown";
import Timetable from "@/components/Timetable";
import DayStartModal from "@/components/modals/DayStartModal";
import DraggableClock from "@/components/DraggableClock";
import SettingsModal from "@/components/SettingsModal";
import RightToolbar from "@/components/RightToolbar";
import DeadlineTickerWidget from "@/components/DeadlineTickerWidget";
import StartupUpdateChecker from "@/components/StartupUpdateChecker";
import FriendRequestPopup from "@/components/FriendRequestPopup";
import GroupRequestPopup from "@/components/GroupRequestPopup";
import GlobalBroadcastPopup from "@/components/GlobalBroadcastPopup";
import VideoBackground from "@/components/VideoBackground";
import LoadingScreen from "@/components/LoadingScreen";
import NewsModal from "@/components/NewsModal";
import ConnectionStatusToast from "@/components/ConnectionStatusToast";
import Tooltip from "@/components/Tooltip";
import GuidedTour from "@/components/GuidedTour";
import GrindBot from "@/components/GrindBot";
import OverlaySyncBridge from "@/components/OverlaySyncBridge";
import PersistentTimerAudioManager from "@/components/PersistentTimerAudioManager";
import IdleOverlayController from "@/components/IdleOverlayController";
import BurnoutRadar from '@/components/modals/BurnoutRadar';
import DemoSessionBar from '@/components/modals/DemoSessionBar';
import SettingsConflictModal from '@/components/modals/SettingsConflictModal';
import PreStartLockScreen, { readStartupLockPrefs } from '@/components/PreStartLockScreen';

let hasDismissedPreStartThisLaunch = false;
import UpgradeModal from '@/components/billing/UpgradeModal';
import OfferSpotlightModal from '@/components/billing/OfferSpotlightModal';
import FloatingOfferWidget from '@/components/billing/FloatingOfferWidget';
import { isDemoSessionActive } from '@/lib/demoSession';
import { useBillingStore } from '@/store/billingStore';
// Logic & Stores
import { useDashboardStore } from "@/store/dashboardStore";
import { useTaskStore } from "@/store/taskStore";
import { useTimetableStore } from "@/store/timetableStore";
import { useNoteStore } from "@/store/noteStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useDashboardLogic, useIsMobile } from "@/hooks";
import { COUNTDOWN_AUTO_DELETE_MS, parseCountdownTargetMs, sortCountdownsNearestFirst } from "@/lib/grindBotEngine";
import { isTauriDesktop, tauriInvoke, useWallpaperOccluded } from "@/lib/desktopOverlay";
import { dedupJsonFetch } from "@/lib/dedupFetch";
import { setSyncingFromCloud } from "@/store/dashboardStore/sync";
import AppTimeModal from "@/components/modals/AppTimeModal";

export default function Dashboard() {
  const isMobile = useIsMobile(769);
  const [activeCountdownId, setActiveCountdownId] = useState<string | null>(null);
  const dragStartX = useRef<number | null>(null);
  const [calendarSwipeX, setCalendarSwipeX] = useState(0);
  const calendarSwipingRef = useRef(false);
  const calendarSuppressClickRef = useRef(false);
  const [isOverlayVisible, setIsOverlayVisible] = useState(true);
  const isWallpaperOccluded = useWallpaperOccluded();
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [appTimeModalOpen, setAppTimeModalOpen] = useState(false);
  const [showPreStartLock, setShowPreStartLock] = useState(false);
  const [hideDesktopIcons, setHideDesktopIcons] = useState(false);
  const isSharedTimetableOpen = useDashboardStore((s) => s.isTimetableModalOpen);

  useEffect(() => {
    const dt = isTauriDesktop();
    setIsDesktopApp(dt);
    const skipOnce =
      typeof window !== 'undefined' &&
      ((window as unknown as { __GB_SKIP_STARTUP_LOCK_ONCE?: boolean }).__GB_SKIP_STARTUP_LOCK_ONCE ||
        sessionStorage.getItem('gb_skip_startup_lock_once') === '1');
    if (skipOnce) {
      hasDismissedPreStartThisLaunch = true;
      try {
        (window as unknown as { __GB_SKIP_STARTUP_LOCK_ONCE?: boolean }).__GB_SKIP_STARTUP_LOCK_ONCE = false;
        sessionStorage.removeItem('gb_skip_startup_lock_once');
      } catch {}
    }
    if (dt && !hasDismissedPreStartThisLaunch && !isDemoSessionActive()) {
      const prefs = readStartupLockPrefs();
      if (prefs.enabled) {
        setShowPreStartLock(true);
      }
    }
    if (!dt) return;
    void tauriInvoke<boolean>('get_hide_desktop_icons').then((val) => {
      if (typeof val === 'boolean') setHideDesktopIcons(val);
    });
    const onIconsChanged = (e: Event) => {
      setHideDesktopIcons(Boolean((e as CustomEvent<{ enabled?: boolean }>).detail?.enabled));
    };
    const onEnterSleep = () => {
      setShowPreStartLock(true);
    };
    const onOpenAppTime = () => {
      if (isTauriDesktop()) setAppTimeModalOpen(true);
    };
    window.addEventListener('grindboard-desktop-icons-changed', onIconsChanged);
    window.addEventListener('grindboard-enter-sleep', onEnterSleep);
    window.addEventListener('grindboard-open-app-time-modal', onOpenAppTime);
    return () => {
      window.removeEventListener('grindboard-desktop-icons-changed', onIconsChanged);
      window.removeEventListener('grindboard-enter-sleep', onEnterSleep);
      window.removeEventListener('grindboard-open-app-time-modal', onOpenAppTime);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('wallpaper-occluded', isWallpaperOccluded);
    return () => {
      document.documentElement.classList.remove('wallpaper-occluded');
    };
  }, [isWallpaperOccluded]);

  // Lock root viewport overscroll on dashboard so empty-area wheel scrolling never bounces widgets/dock/clock
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyOverscroll = body.style.overscrollBehavior;

    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, []);

  // Hydration - MUST BE AT THE TOP AND UNCONDITIONAL
  const _hasHydratedDashboard = useDashboardStore((state) => state._hasHydrated);
  const _hasHydratedTask = useTaskStore((state) => state._hasHydrated);
  const _hasHydratedTimetable = useTimetableStore((state) => state._hasHydrated);
  const _hasHydratedNote = useNoteStore((state) => state._hasHydrated);
  const _hasHydratedSettings = useSettingsStore((state) => state._hasHydrated);

  const _hasHydrated = _hasHydratedDashboard && _hasHydratedTask && _hasHydratedTimetable && _hasHydratedNote && _hasHydratedSettings;

  useEffect(() => {
    if (!showPreStartLock && _hasHydrated && !isDemoSessionActive() && !useDashboardStore.getState().isDemoMode) {
      void useBillingStore.getState().fetchBillingPlans();
    }
  }, [_hasHydrated, showPreStartLock]);

  // Dual Desktop Interactivity: sync visible dashboard widget/button/dialog rects to Rust (Tauri only)
  // IMMEDIATELY on mount (including during startup/lock/DayStartModal) so UI controls & toggle stay clickable
  // while empty space passes straight through to Windows desktop icons.
  useEffect(() => {
    if (!isDesktopApp) return;
    let rafId = 0;
    const syncRects = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        try {
          const dpr = window.devicePixelRatio || 1;
          const baseX = window.screenX || 0;
          const baseY = window.screenY || 0;
          const selectors = [
            '[data-tour="desktop-icons-toggle"]',
            '[data-tour="wallpaper-btn"]',
            '[data-tour="grindbot-toggle"]',
            '[data-tour="timetable-btn"]',
            '[data-tour="app-time-btn"]',
            '[data-tour="calendar-drawer"]',
            '[data-desktop-interactive="true"]',
            '[role="dialog"]',
            '#nav-dock',
            '.glass-panel',
            '.pointer-events-auto',
            'button',
            'input',
            'select',
            'textarea',
          ].join(',');
          const nodes = Array.from(document.querySelectorAll(selectors));
          const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          for (const el of nodes) {
            if (!(el instanceof HTMLElement)) continue;
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none' || parseFloat(style.opacity || '1') <= 0.05) {
              continue;
            }
            const r = el.getBoundingClientRect();
            if (r.width < 10 || r.height < 10) continue;
            // Skip full-screen backdrop/wrapper containers so empty space remains click-through
            if (r.width >= vw * 0.9 && r.height >= vh * 0.85) continue;
            rects.push({
              x: Math.round((baseX + r.left) * dpr),
              y: Math.round((baseY + r.top) * dpr),
              width: Math.round(r.width * dpr),
              height: Math.round(r.height * dpr),
            });
          }
          void tauriInvoke('set_desktop_widget_rects', { rects });
        } catch {}
      });
    };
    syncRects();
    const interval = setInterval(syncRects, 600);
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      mo = new MutationObserver(syncRects);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    }
    window.addEventListener('resize', syncRects);
    window.addEventListener('grindboard-desktop-icons-changed', syncRects);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(interval);
      mo?.disconnect();
      window.removeEventListener('resize', syncRects);
      window.removeEventListener('grindboard-desktop-icons-changed', syncRects);
    };
  }, [isDesktopApp, showPreStartLock, _hasHydrated]);

  // Inject decoupled background logic
  const { cycleWallpaper, handleCalendarExpand } = useDashboardLogic(isMobile, _hasHydrated);

  // Configuration
  const isHidden = useDashboardStore((state) => state.isHidden);
  const isPanicHidden = useDashboardStore((state) => state.isPanicHidden);
  const mobileHideConfig = useDashboardStore((state) => state.mobileHideConfig);
  const baseHideConfig = useDashboardStore((state) => state.hideConfig);
  const hideConfig = isMobile ? mobileHideConfig : baseHideConfig;

  // Layout & Visibility
  const dashboardScale = useDashboardStore((state) => state.dashboardScale || 1);
  const mobileDashboardScale = useDashboardStore((state) => state.mobileDashboardScale || 1);
  const activeDashboardScale = isMobile ? mobileDashboardScale : dashboardScale;
  const dockScale = useDashboardStore((state) => state.dockScale || 1);
  const dockOffset = useDashboardStore((state) => state.dockOffset || 0);
  const rightWidgetsOffset = useDashboardStore((state) => state.rightWidgetsOffset);
  const widgetZIndices = useDashboardStore((state) => state.widgetZIndices) || {};
  const currentBgType = useDashboardStore((state) => state.currentBgType);
  const countdowns = useDashboardStore((state) => state.countdowns);

  // Modals & Drawers
  const isSettingsOpen = useDashboardStore((state) => state.isSettingsOpen);
  const isTimetableOpen = useDashboardStore((state) => state.isTimetableOpen);
  const isCalendarOpen = useDashboardStore((state) => state.isCalendarOpen);
  const isTaskManagerOpen = useDashboardStore((state) => state.isTaskManagerOpen);
  const isNewsOpen = useDashboardStore((state) => state.isNewsOpen);
  const isMobileCountdownsVisible = useDashboardStore((state) => state.isMobileCountdownsVisible);
  const hasUnreadNews = useDashboardStore((state) => state.hasUnreadNews);
  const isAlarmPlaying = useDashboardStore((state) => state.isAlarmPlaying);

  // Toggles & Actions
  const setIsTimetableOpen = useDashboardStore((state) => state.setIsTimetableOpen);
  const bringToFront = useDashboardStore((state) => state.bringToFront);

  // Component Visibilities
  const showTimer = useDashboardStore((state) => state.showTimer);
  const showStopwatch = useDashboardStore((state) => state.showStopwatch);
  const showCountdowns = useDashboardStore((state) => state.showCountdowns);
  const showClock = useDashboardStore((state) => state.showClock);
  const showTodayWork = useDashboardStore((state) => state.showTodayWork);
  const showTasks = useDashboardStore((state) => state.showTasks);
  const showCalendar = useDashboardStore((state) => state.showCalendar);
  const showStats = useDashboardStore((state) => state.showStats);
  const showPlans = useDashboardStore((state) => state.showPlans);
  const showNotes = useDashboardStore((state) => state.showNotes);
  const showTimetable = useDashboardStore((state) => state.showTimetable);
  const showDock = useDashboardStore((state) => state.showDock);
  const showDeadlineAlerts = useDashboardStore((state) => state.showDeadlineAlerts);
  const showBgSwitcher = useDashboardStore((state) => state.showBgSwitcher);
  const showSettingsBtn = useDashboardStore((state) => state.showSettingsBtn);
  const  isTourOpen = useDashboardStore((state)=>state.isTourOpen);

  useEffect(() => {
    if (isDemoSessionActive()) return;
    const token = localStorage.getItem('dashboard_sync_token');
    if (!token || token === 'null') {
      window.location.href = '/';
    }
  }, []);

  // Sort countdowns so nearest upcoming target is always shown first, and silently prune >5m expired ones
  const sortedCountdowns = useMemo(() => sortCountdownsNearestFirst(countdowns || []), [countdowns]);

  useEffect(() => {
    if (!_hasHydrated || !countdowns || countdowns.length === 0) return;
    const pruneExpired = () => {
      const now = Date.now();
      const deleteFn = useDashboardStore.getState().deleteCountdown;
      countdowns.forEach((c) => {
        if (!c.endDate) return;
        const targetMs = parseCountdownTargetMs(c.endDate);
        if (targetMs !== Infinity && now - targetMs >= COUNTDOWN_AUTO_DELETE_MS) {
          deleteFn(c.id);
        }
      });
    };
    pruneExpired();
    const timer = setInterval(pruneExpired, 15000);
    return () => clearInterval(timer);
  }, [_hasHydrated, countdowns]);

  // ALL HOOKS MUST BE ABOVE THIS LINE
  const bottomRightZ = Math.max(50, widgetZIndices.tasks || 50, widgetZIndices.stopwatch || 50, widgetZIndices.timer || 50, widgetZIndices.toolbar || 50);

  useEffect(() => {
      if (isDemoSessionActive() || showPreStartLock) return;
      const fetchCountdowns = async () => {
        const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
        if (!token) return;
        try {
          const json = await dedupJsonFetch(
            `api:countdowns:${token.slice(-12)}`,
            async () => {
              const res = await fetch('/api/countdowns', {
                headers: { 'Authorization': `Bearer ${token}` },
              });
              return res.ok ? res.json() : null;
            },
            15_000,
          );
          if (json?.success && json.data?.countdowns) {
            setSyncingFromCloud(true);
            try {
              useDashboardStore.setState({ countdowns: json.data.countdowns });
            } finally {
              setSyncingFromCloud(false);
            }
          }
        } catch (e) {
          console.warn("Failed to load countdowns", e);
        }
      };

      fetchCountdowns();
    }, [showPreStartLock]);

  if (showPreStartLock && isDesktopApp) {
    return (
      <PreStartLockScreen
        onEnter={() => {
          hasDismissedPreStartThisLaunch = true;
          setShowPreStartLock(false);
        }}
      />
    );
  }

  return (
    <>
      {(!_hasHydrated || isOverlayVisible) && <LoadingScreen onFinished={() => setIsOverlayVisible(false)} />}
      
      {_hasHydrated && (
      <main className="relative overflow-hidden overscroll-none w-full h-dvh max-h-dvh flex-1" style={{ zoom: activeDashboardScale }}>
        {!isOverlayVisible && <IdleOverlayController />}
        <ConnectionStatusToast />
      <SettingsConflictModal />
        <VideoBackground />

        {/* Background Switcher Controls */}
        {(!isPanicHidden && (!isHidden || !hideConfig.bgSwitcher) && showBgSwitcher) && (
          <div className="fixed top-10 left-3 z-[40] flex flex-col items-center gap-2">
            <button data-tour="wallpaper-btn" onClick={cycleWallpaper} className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl border border-white/20 shadow-xl transition-all glass-btn hidden md:flex items-center justify-center group">
              <ImageIcon className="w-4 h-4" />
              <Tooltip text="Next Wallpaper" position="right" />
            </button>
          </div>
        )}

        <div className={isPanicHidden ? 'hidden' : 'block'}>

          {/* Independent UI Components */}
          {!isDesktopApp && showStats && <div className={(!isHidden || !hideConfig.stats) ? 'block' : 'hidden'}><StatsModal /></div>}
          <DayStartModal />
          {!isDesktopApp && showNotes && <div className={(!isHidden || !hideConfig.notes) ? 'block' : 'hidden'}><NotesManager /></div>}
          {!isDesktopApp && showPlans && <div className={(!isHidden || !hideConfig.plans) ? 'block' : 'hidden'}><RoadmapManager /></div>}

          {/* Bottom Left Stack: Target Countdowns & Deadline Ticker */}
          <div style={{ bottom: isMobile ? `${148 + dockOffset}px` : `${80 + dockOffset}px`, zIndex: 50 }} className="fixed left-1.5 sm:left-4 flex flex-col items-start gap-2.5 pointer-events-none transition-all duration-300">
{showCountdowns && (
              <div 
                className={(!isHidden || !hideConfig.countdowns) ? `pointer-events-auto transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] ${!isMobileCountdownsVisible ? '-translate-x-[150%] opacity-0 pointer-events-none h-0 overflow-hidden mb-0' : 'translate-x-0 opacity-100'}` : 'hidden'}
                onTouchStart={(e) => { dragStartX.current = e.touches[0].clientX; }}
                onTouchEnd={(e) => {
                  if (dragStartX.current !== null && dragStartX.current - e.changedTouches[0].clientX > 30) {
                    useDashboardStore.setState({ isMobileCountdownsVisible: false });
                  }
                  dragStartX.current = null;
                }}
                onTouchCancel={() => { dragStartX.current = null; }}
                onMouseDown={(e) => { dragStartX.current = e.clientX; }}
                onMouseUp={(e) => {
                  if (dragStartX.current !== null && dragStartX.current - e.clientX > 30) {
                    useDashboardStore.setState({ isMobileCountdownsVisible: false });
                  }
                  dragStartX.current = null;
                }}
                onMouseLeave={(e) => {
                  if (dragStartX.current !== null && dragStartX.current - e.clientX > 30) {
                    useDashboardStore.setState({ isMobileCountdownsVisible: false });
                  }
                  dragStartX.current = null;
                }}
              >
                {sortedCountdowns.length > 0 ? (() => {
                  const foundIdx = activeCountdownId ? sortedCountdowns.findIndex((c) => c.id === activeCountdownId) : -1;
                  const safeIndex = foundIdx >= 0 ? foundIdx : 0;
                  const currentItem = sortedCountdowns[safeIndex];
                  return (
                    <Countdown
                      key={currentItem.id}
                      id={currentItem.id}
                      hasPrev={safeIndex > 0}
                      hasNext={safeIndex < sortedCountdowns.length - 1}
                      onPrev={() => setActiveCountdownId(sortedCountdowns[safeIndex - 1]?.id || null)}
                      onNext={() => setActiveCountdownId(sortedCountdowns[safeIndex + 1]?.id || null)}
                      onAddNew={(newId) => setActiveCountdownId(newId || null)}
                      currentIndex={safeIndex}
                      totalCount={sortedCountdowns.length}
                    />
                  );
                })() : (<Countdown totalCount={0} onAddNew={(newId) => setActiveCountdownId(newId || null)} />)}
              </div>
            )}
            {showDeadlineAlerts && (
              <div className={(!isHidden || !hideConfig.deadlineAlerts) ? "pointer-events-auto" : "hidden"}><DeadlineTickerWidget /></div>
            )}
          </div>

          <div className="absolute inset-0 pointer-events-none z-50"></div>

          {/* Left Drawers */}
          <>
            {showCalendar && (
              <div data-tour="calendar-drawer" onClick={handleCalendarExpand} className={`fixed left-0 top-[26vh] sm:top-[20vh] glass-btn border-l-0 rounded-l-none rounded-r-xl sm:rounded-r-2xl p-1.5 py-2 sm:p-2.5 sm:py-3 z-[90] cursor-pointer shadow-xl flex items-center justify-center transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] group ${(!isHidden || !hideConfig.calendar) ? 'block' : 'hidden'} ${isCalendarOpen ? '-translate-x-[120%]' : 'translate-x-0'}`}>
                <Calendar size={20} className="sm:w-6 sm:h-6" /><Tooltip text="Open Calendar" position="right" />
              </div>
            )}

            <div data-tour="leaderboard-drawer" onClick={(e) => { e.stopPropagation(); useDashboardStore.setState({ isSettingsOpen: true, settingsActiveTab: 'connect', connectInitialTab: 'leaderboard' }); }} className={`fixed left-0 top-[calc(26vh+46px)] sm:top-[28vh] glass-btn border-l-0 rounded-l-none rounded-r-xl sm:rounded-r-2xl p-1.5 py-2 sm:p-2.5 sm:py-3 cursor-pointer shadow-xl flex items-center justify-center z-40 group transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${isCalendarOpen || isSettingsOpen ? '-translate-x-[120%] opacity-0 pointer-events-none' : 'translate-x-0 opacity-100'} `}>
              <Trophy size={20} className="sm:w-6 sm:h-6" /><Tooltip text="Open Leaderboard" position="right" />
            </div>

            <div data-tour="groups-drawer" onClick={(e) => { e.stopPropagation(); useDashboardStore.setState({ isSettingsOpen: true, settingsActiveTab: 'connect', connectInitialTab: 'groups' }); }} className={`fixed left-0 top-[calc(26vh+92px)] sm:top-[36vh] glass-btn border-l-0 rounded-l-none rounded-r-xl sm:rounded-r-2xl p-1.5 py-2 sm:p-2.5 sm:py-3 z-[90] cursor-pointer shadow-xl flex items-center justify-center group transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${isCalendarOpen || isSettingsOpen ? '-translate-x-[120%] opacity-0 pointer-events-none' : 'translate-x-0 opacity-100'}`}>
              <Users size={20} className="sm:w-6 sm:h-6" /><Tooltip text="Open Groups" position="right" />
            </div>

            <div onClick={() => useDashboardStore.getState().setIsMobileCountdownsVisible(true)} className={`fixed left-0 top-[calc(26vh+138px)] sm:top-[44vh] glass-btn border-l-0 rounded-l-none rounded-r-xl sm:rounded-r-2xl p-1.5 py-2 sm:p-2.5 sm:py-3 z-[50] cursor-pointer shadow-xl flex items-center justify-center group transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${((!isHidden || !hideConfig.countdowns) && showCountdowns) ? 'block' : 'hidden'} ${isMobileCountdownsVisible ? '-translate-x-[120%]' : 'translate-x-0'}`}>
              <Hourglass size={20} className="sm:w-6 sm:h-6 text-indigo-400 animate-pulse" /><Tooltip text="Open Target Countdowns" position="right" />
            </div>

            <div
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                const el = e.target as HTMLElement | null;
                if (el && (el.closest('textarea') || el.closest('input'))) return;

                const startX = e.clientX;
                const startY = e.clientY;
                let latestDx = 0;
                calendarSwipingRef.current = true;

                const cleanup = () => {
                  calendarSwipingRef.current = false;
                  setCalendarSwipeX(0);
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onEnd);
                  window.removeEventListener('pointercancel', onEnd);
                };

                const onMove = (ev: PointerEvent) => {
                  const dx = ev.clientX - startX;
                  const dy = ev.clientY - startY;
                  latestDx = dx;
                  if (dx < -4 && Math.abs(dx) >= Math.abs(dy) * 0.7) {
                    setCalendarSwipeX(Math.max(-240, dx));
                  }
                  if (dx <= -24 && Math.abs(dx) >= Math.abs(dy) * 0.7) {
                    calendarSuppressClickRef.current = true;
                    setTimeout(() => { calendarSuppressClickRef.current = false; }, 120);
                    cleanup();
                    useDashboardStore.setState({ isCalendarOpen: false });
                  }
                };

                const onEnd = () => {
                  if (latestDx <= -24) {
                    calendarSuppressClickRef.current = true;
                    setTimeout(() => { calendarSuppressClickRef.current = false; }, 120);
                    useDashboardStore.setState({ isCalendarOpen: false });
                  }
                  cleanup();
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onEnd);
                window.addEventListener('pointercancel', onEnd);
              }}
              onClickCapture={(e) => {
                if (calendarSuppressClickRef.current) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              style={
                isCalendarOpen && calendarSwipeX < 0
                  ? { transform: `translateX(${calendarSwipeX}px)`, transition: 'none' }
                  : undefined
              }
              className={`fixed top-[100px] left-0 h-auto max-h-[calc(100vh-140px)] w-auto max-w-[85vw] pb-4 pl-2 pr-0 sm:pl-4 flex flex-col transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] z-[100] group select-none touch-pan-y ${isCalendarOpen ? 'translate-x-0 pointer-events-auto' : '-translate-x-[calc(100%+20px)] pointer-events-none'}`}
            >
              <div className={`w-full h-full relative ${!isCalendarOpen ? 'pointer-events-none' : ''}`}><MiniCalendar /></div>
            </div>
          </>

          {/* Right Drawers */}
          {showTasks && (
            <>
              <div data-tour="task-drawer" onClick={() => { if (!isTaskManagerOpen) useDashboardStore.setState({ isTaskManagerOpen: true }) }} className={`fixed right-0 top-[20vh] glass-btn border-r-0 rounded-r-none rounded-l-xl sm:rounded-l-2xl p-1.5 py-2 sm:p-2.5 sm:py-3 z-[90] cursor-pointer shadow-xl flex items-center justify-center group transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${(!isHidden || !hideConfig.tasks) ? 'block' : 'hidden'} ${isTaskManagerOpen ? 'translate-x-[120%]' : 'translate-x-0'}`}>
                <ListTodo size={20} className="sm:w-6 sm:h-6" /><Tooltip text="Open Tasks" position="left" />
              </div>
              <div onTouchStart={(e) => { dragStartX.current = e.touches[0].clientX; }} onTouchEnd={(e) => { if (dragStartX.current !== null && e.changedTouches[0].clientX - dragStartX.current > 30) { useDashboardStore.setState({ isTaskManagerOpen: false }); } dragStartX.current = null; }} onTouchCancel={() => { dragStartX.current = null; }} onMouseDown={(e) => { dragStartX.current = e.clientX; }} onMouseUp={(e) => { if (dragStartX.current !== null && e.clientX - dragStartX.current > 30) { useDashboardStore.setState({ isTaskManagerOpen: false }); } dragStartX.current = null; }} onMouseLeave={(e) => { if (dragStartX.current !== null && e.clientX - dragStartX.current > 30) { useDashboardStore.setState({ isTaskManagerOpen: false }); } dragStartX.current = null; }} className={`fixed top-[140px] right-0 h-auto max-h-[calc(100vh-200px)] w-[320px] sm:w-[340px] max-w-[85vw] pb-4 pr-2 pl-0 sm:pr-4 flex flex-col transition-transform duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] z-[100] ${isTaskManagerOpen ? 'translate-x-0 pointer-events-auto' : 'translate-x-full pointer-events-none'}`}>
                <div className="w-full h-full relative"><TaskManager /></div>
              </div>
            </>
          )}

          { !isTourOpen && _hasHydrated && (<div className={(!isHidden || !hideConfig.settingsBtn) ? 'block' : 'hidden'}>
            <NewsModal />
          </div>)}

          {/* Center Display Components */}
          <div className={(showClock || showTodayWork || showTimer || showStopwatch) ? 'block' : 'hidden'}>
            <div style={{ zIndex: widgetZIndices.clock || 50 }} className={`absolute pointer-events-none ease-[cubic-bezier(0.23,1,0.32,1)] origin-top md:origin-top-left  ${currentBgType === 'image' ? 'top-32 left-1/2 -translate-x-1/2 translate-y-0 scale-[0.85] md:scale-100 md:top-40 origin-top' : 'top-32 left-1/2 -translate-x-1/2 md:top-40 md:left-10 md:translate-x-0 translate-y-0 scale-[0.85] md:scale-100'}`}>
              <DraggableClock><BigClock /></DraggableClock>
            </div>
          </div>

          {(showTimetable || isDesktopApp) && (
            <div className={(!isHidden || !hideConfig.timetable || isDesktopApp) ? 'block' : 'hidden'}>
              <div style={{ zIndex: widgetZIndices.timetable || 50, bottom: isMobile ? `${96 + dockOffset}px` : `${160 + dockOffset}px` }} className="block absolute left-1/2 -translate-x-1/2 w-[calc(100vw)] md:w-auto flex flex-col items-center scale-[0.9] md:scale-100 origin-bottom pointer-events-none transition-all duration-300">
                {!isDesktopApp && showTimetable && (
                  <div onPointerDown={() => bringToFront('timetable')} className={`flex flex-col items-center gap-2 absolute bottom-0 origin-bottom w-full md:w-auto transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${isTimetableOpen ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto' : 'opacity-0 translate-y-12 scale-90 pointer-events-none'}`}>
                    <Timetable />
                    <button onClick={() => setIsTimetableOpen(false)} className="bg-black/40 backdrop-blur-md border border-white/10 rounded-full px-3 py-3 text-white/60 hover:text-white hover:bg-black/60 transition-colors flex items-center gap-2 shadow-xl"><ChevronDown size={18} /></button>
                  </div>
                )}
                <div
                  data-tour="timetable-btn"
                  onPointerDown={() => bringToFront('timetable')}
                  className={`absolute bottom-0 origin-bottom flex items-center justify-center gap-2 transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${!(isDesktopApp ? isSharedTimetableOpen : isTimetableOpen) ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto delay-300' : 'opacity-0 translate-y-8 scale-50 pointer-events-none'}`}
                >
                  {isDesktopApp && (!isPanicHidden || isTourOpen) && (
                    <button
                      type="button"
                      data-tour="desktop-icons-toggle"
                      data-desktop-interactive="true"
                      onClick={() => {
                        const next = !hideDesktopIcons;
                        setHideDesktopIcons(next);
                        void tauriInvoke('set_hide_desktop_icons', { enabled: next });
                      }}
                      title={hideDesktopIcons ? 'Show Windows Desktop Icons' : 'Hide Windows Desktop Icons'}
                      aria-label={hideDesktopIcons ? 'Show Windows Desktop Icons' : 'Hide Windows Desktop Icons'}
                      className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-full border shadow-xl transition-all cursor-pointer pointer-events-auto text-[11px] font-semibold backdrop-blur-md whitespace-nowrap ${
                        hideDesktopIcons
                          ? 'bg-sky-500/25 border-sky-400/50 text-sky-100 hover:bg-sky-500/35'
                          : 'bg-black/45 border-white/20 text-white/90 hover:bg-black/65'
                      } ${isTourOpen ? 'opacity-100 visible ring-2 ring-sky-400/70' : ''}`}
                    >
                      {hideDesktopIcons ? <EyeOff className="w-3.5 h-3.5 text-sky-300" /> : <Eye className="w-3.5 h-3.5 text-emerald-300" />}
                      <span>{hideDesktopIcons ? 'Icons Hidden' : 'Icons Shown'}</span>
                    </button>
                  )}

                  {showTimetable && (!isHidden || !hideConfig.timetable) && (
                    <button
                      onClick={() => {
                        if (isDesktopApp) {
                          useDashboardStore.getState().setIsTimetableModalOpen(true);
                        } else {
                          setIsTimetableOpen(true);
                        }
                      }}
                      className="bg-black/35 backdrop-blur-md border border-white/15 rounded-full w-10 h-10 flex items-center justify-center text-white/85 hover:text-white hover:bg-black/55 transition-all shadow-xl hover:scale-105 group cursor-pointer shrink-0"
                    >
                      <CalendarDays size={19} className="text-purple-400" />
                      <Tooltip text="Timetable" position="top" />
                    </button>
                  )}

                  {isDesktopApp && (
                    <button
                      type="button"
                      data-tour="app-time-btn"
                      data-desktop-interactive="true"
                      onClick={() => setAppTimeModalOpen(true)}
                      className="rounded-full w-10 h-10 p-0 border border-emerald-400/55 hover:border-emerald-300/90 flex items-center justify-center shadow-xl hover:scale-105 transition-all group cursor-pointer overflow-hidden shrink-0"
                      title="App Time & Daily Limits"
                    >
                      <img
                        src="/branding/app-time-icon.jpg"
                        alt="App Time"
                        className="w-full h-full object-cover scale-[1.32] rounded-full pointer-events-none"
                      />
                      <Tooltip text="App Time & Limits" position="top" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {showDock && (
            <div style={{ bottom: isMobile ? `${8 + dockOffset}px` : `${72 + dockOffset}px`, transform: `translateX(-50%) scale(${isMobile ? mobileDashboardScale : dockScale})`, transformOrigin: 'bottom center' }} className={(!isHidden || !hideConfig.dock) ? "block absolute left-1/2 z-50 transition-all duration-300 w-[calc(100vw-16px)] max-w-md sm:w-auto sm:max-w-none flex justify-center" : 'hidden'}>
              <Dock onOpenNotes={() => useDashboardStore.getState().toggleNotes()} />
            </div>
          )}
        </div>
        
        {/* Bottom Right Container */}
        <div style={{ bottom: `${rightWidgetsOffset + 30}px`, zIndex: bottomRightZ }} className="absolute right-1 sm:right-2 md:right-2 flex items-end transition-all duration-300 pointer-events-none scale-[0.75] sm:scale-85 md:scale-100 origin-bottom-right">
          <div className={`flex flex-col items-end gap-2 pointer-events-none mr-1 md:mr-[10px] relative z-20 ${isPanicHidden ? 'hidden' : ''}`}>
            <div className="flex flex-col md:flex-row items-end md:items-start gap-2 md:gap-3 pointer-events-auto">
              <div className={(!isHidden || !hideConfig.stopwatch) && showStopwatch ? '' : 'hidden'}><Stopwatch /></div>
              <div className={((!isHidden || !hideConfig.timer) && showTimer) || isAlarmPlaying ? '' : 'hidden'}><Timer /></div>
            </div>
          </div>
          <div className="pointer-events-none relative z-10"><RightToolbar /></div>
        </div>

        <BurnoutRadar/>
        {!isDesktopApp && <SettingsModal />}
        {isDesktopApp && (
          <AppTimeModal
            isOpen={appTimeModalOpen}
            onClose={() => setAppTimeModalOpen(false)}
          />
        )}
        <StartupUpdateChecker />
        <GrindBot />
        <OverlaySyncBridge
          onNextWallpaper={cycleWallpaper}
          isDashboardReady={Boolean(_hasHydrated && !isOverlayVisible)}
        />
        <PersistentTimerAudioManager />
        <FriendRequestPopup />
        <GroupRequestPopup />
        <GlobalBroadcastPopup />
        <GuidedTour />
        <DemoSessionBar isDashboardReady={Boolean(_hasHydrated && !isOverlayVisible)} />
        <UpgradeModal />
        <OfferSpotlightModal isDashboardReady={Boolean(_hasHydrated && !isOverlayVisible)} />
        <FloatingOfferWidget isDashboardReady={Boolean(_hasHydrated && !isOverlayVisible)} />
      </main>
      )}
    </>
  );
}