"use client";

import React, { useEffect, useState, useRef } from 'react';
import {
  ShieldCheck, Wifi, WifiOff, Zap, ExternalLink, Quote,
  Trophy, Sigma, Smartphone, Lock, Sparkles, Compass, Flame, Users
} from 'lucide-react';
import { useDashboardStore } from "@/store/dashboardStore";
import { setBypassCloudSync, setAbortInstantLoad, failedToLoadDB, hasCloudStoreSynced, setSyncingFromCloud } from "@/store/dashboardStore/sync";
import { useTaskStore } from '@/store/taskStore';
import { useTimetableStore } from '@/store/timetableStore';
import { useNoteStore } from '@/store/noteStore';
import { useSettingsStore } from '@/store/settingsStore';
import { preloadWallpaperSource } from '@/hooks';

interface LoadingScreenProps {
  onFinished?: () => void;
}

interface LoadingState {
  progress: number;
  statusText: string;
}

// Reusable helper to systematically force local hydration states
const forceHydrateAllStores = () => {
  useDashboardStore.getState().setHasHydrated(true);
  useTaskStore.getState().setHasHydrated(true);
  useTimetableStore.getState().setHasHydrated(true);
  useNoteStore.getState().setHasHydrated(true);
  useSettingsStore.getState().setHasHydrated(true);
};

// Reusable helper to safely fetch instantaneous store hydration evaluations
const checkAllStoresHydrated = () => {
  return useDashboardStore.getState()._hasHydrated &&
         useTaskStore.getState()._hasHydrated &&
         useTimetableStore.getState()._hasHydrated &&
         useNoteStore.getState()._hasHydrated &&
         useSettingsStore.getState()._hasHydrated;
};

const SHOWCASE_SESSION_KEY = 'grindboard_intro_showcase_seen';
let bootSyncPromise: Promise<void> | null = null;
let bootSyncDoneAt = 0;
const STAGE1_DURATION_MS = 8000;
const STAGE2_DURATION_MS = 5000;
const FULL_LOOP_MS = STAGE1_DURATION_MS + STAGE2_DURATION_MS;
const SPLIT_REVEAL_MS = 450;

interface ShowcaseSlide {
  id: string;
  stage: 1 | 2;
  badge: string;
  headline: string;
  subline: string;
  accent: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'core-1',
    stage: 1,
    badge: 'Live Focus Arena',
    headline: 'Compete Live on Global Leaderboards & Beat Yesterday',
    subline: 'Real-time Today, Week & Month ranks with daily streaks, 7-day averages & wake-up logs',
    accent: 'from-amber-400 to-orange-400',
    icon: Trophy,
  },
  {
    id: 'core-2',
    stage: 1,
    badge: 'Shared Accountability',
    headline: 'Collaborative Focus Circles, Group Tasks & Wake-Up Logs',
    subline: 'Daily-reset squad tasks, live friend presence & honest routine timestamps',
    accent: 'from-emerald-400 to-teal-400',
    icon: Users,
  },
  {
    id: 'core-3',
    stage: 1,
    badge: 'GrindBot [ SYSTEM ]',
    headline: 'Priority Quests, Auto-Shifting Timetable & Idle Guard',
    subline: '22 companions, spaced-repetition revisions & 5m validated focus chunks',
    accent: 'from-sky-400 to-cyan-400',
    icon: Flame,
  },
  {
    id: 'core-4',
    stage: 1,
    badge: 'Unified OS Sync',
    headline: 'Offline-First Speed Across Browser, PWA & Windows Desktop',
    subline: 'AES-256 cloud vault reconciles instantly with WorkerW live wallpaper mode',
    accent: 'from-sky-400 to-emerald-400',
    icon: Lock,
  },
  {
    id: 'core-5',
    stage: 2,
    badge: 'Zero-Clutter Planning',
    headline: 'Dynamic Timetable Slots & Calendar Deadline Locks',
    subline: 'Adjust one block and every downstream time updates automatically',
    accent: 'from-sky-400 to-indigo-400',
    icon: Compass,
  },
  {
    id: 'core-6',
    stage: 2,
    badge: 'True LaTeX & Roadmaps',
    headline: 'Multi-Roadmap Trees & Instant KaTeX / PDF Notes',
    subline: 'Free-floating notes, offline WASM PDF compilation & structured study milestones',
    accent: 'from-emerald-400 to-sky-400',
    icon: Sigma,
  },
  {
    id: 'core-7',
    stage: 2,
    badge: 'Privacy First',
    headline: 'Custom Leaderboard Aliases & Panic Privacy Shield',
    subline: 'Stay anonymous until you connect as friends; hide sensitive widgets in one key',
    accent: 'from-sky-300 to-teal-400',
    icon: Sparkles,
  },
  {
    id: 'core-8',
    stage: 2,
    badge: 'Mobile & Desktop PWA',
    headline: 'Seamless Real-Time Continuity Across Every Screen',
    subline: 'Start a session on Windows and review progress on your phone effortlessly',
    accent: 'from-emerald-300 to-cyan-400',
    icon: Smartphone,
  },
];

export default function LoadingScreen({ onFinished }: LoadingScreenProps) {
  const [loadingState, setLoadingState] = useState<LoadingState>({
    progress: 15,
    statusText: 'Connecting to Workspace...',
  });
  const [isOnline, setIsOnline] = useState(true);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [isExtraDataFetched, setIsExtraDataFetched] = useState(false);
  const [hasFinishedRendering, setHasFinishedRendering] = useState(false);

  // Play showcase animations naturally while loading, without forcing an artificial wait once fetch finishes
  const shouldPlayShowcase = true;
  const [isSplitScene, setIsSplitScene] = useState<boolean>(false);
  const [currentStage, setCurrentStage] = useState<1 | 2>(1);

  // NEW: State to detect if we have an empty local cache and must wait for the cloud
  const [isAwaitingCloudInjection, setIsAwaitingCloudInjection] = useState(true);

  // Subscribe to hydration states cleanly
  const _hasHydratedDashboard = useDashboardStore((state) => state._hasHydrated);
  const _hasHydratedTask = useTaskStore((state) => state._hasHydrated);
  const _hasHydratedTimetable = useTimetableStore((state) => state._hasHydrated);
  const _hasHydratedNote = useNoteStore((state) => state._hasHydrated);
  const _hasHydratedSettings = useSettingsStore((state) => state._hasHydrated);
  
  // We subscribe to history here so the component re-renders when cloud data arrives
  const history = useDashboardStore((state) => state.history);
  
  const _hasHydrated = _hasHydratedDashboard && _hasHydratedTask && _hasHydratedTimetable && _hasHydratedNote && _hasHydratedSettings;
  const initialHydratedRef = useRef(_hasHydrated);

  // Use a mutable ref for data-fetching tracking to prevent stale timeout closures
  const isExtraDataFetchedRef = useRef(false);
  useEffect(() => {
    isExtraDataFetchedRef.current = isExtraDataFetched;
  }, [isExtraDataFetched]);

  // Lightweight event-driven showcase stage timers (zero 60ms interval churn during boot)
  useEffect(() => {
    try {
      sessionStorage.setItem(SHOWCASE_SESSION_KEY, '1');
    } catch {
      /* ignore */
    }

    const splitTimer = setTimeout(() => setIsSplitScene(true), SPLIT_REVEAL_MS);
    let stageTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleStage2 = () => {
      stageTimer = setTimeout(() => {
        setCurrentStage(2);
        stageTimer = setTimeout(() => {
          setCurrentStage(1);
          scheduleStage2();
        }, STAGE2_DURATION_MS);
      }, STAGE1_DURATION_MS);
    };
    scheduleStage2();

    return () => {
      clearTimeout(splitTimer);
      if (stageTimer) clearTimeout(stageTimer);
    };
  }, []);

  // Main Orchestration, Wallpaper Pre-warming & Instant Demo Support
  useEffect(() => {
    // Pre-warm active desktop/mobile wallpaper immediately during boot
    const ds = useDashboardStore.getState();
    const isMob = typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
    const customList = isMob ? ds.customMobileWallpapers : ds.customDesktopWallpapers;
    const customIdx = isMob ? ds.activeMobileCustomIndex : ds.activeDesktopCustomIndex;
    const initialBg =
      customIdx !== null && customList?.[customIdx]
        ? customList[customIdx]
        : isMob
          ? '/wallpapers/defaultWallpaper2.jpeg'
          : ds.wallpaper || '/wallpapers/naruto.webp';
    preloadWallpaperSource(initialBg);

    const checkOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    setIsOnline(checkOnline);

    if (!checkOnline) {
      setLoadingState({ progress: 100, statusText: 'Offline Mode — Loading Local Workspace...' });
      setBypassCloudSync(true);
      setIsExtraDataFetched(true);
      setIsAwaitingCloudInjection(false);
      return;
    }

    // Check if local storage already has hydrated state
    const localData = localStorage.getItem('dashboard-storage');
    if (localData && localData.length > 50) {
      setIsAwaitingCloudInjection(false);
    }

    // Instant Guest/Demo entry: pre-seeded locally in sessionStorage, skip blocking network waterfalls
    let isInstantDemo = false;
    try {
      const demoMeta = sessionStorage.getItem('grindboard_demo_session');
      if (sessionStorage.getItem('grindboard_instant_demo') === '1' || demoMeta) {
        isInstantDemo = true;
        sessionStorage.removeItem('grindboard_instant_demo');
      }
    } catch {
      /* ignore */
    }

    const syncRemoteData = () => {
      if (bootSyncPromise) return bootSyncPromise;
      if (Date.now() - bootSyncDoneAt < 10_000) return Promise.resolve();
      bootSyncPromise = Promise.allSettled([
        useTaskStore.getState().fetchTasks(),
        useNoteStore.getState().fetchNotes(),
        useDashboardStore.getState().fetchRoadmaps(true),
      ]).then(() => {
        const token = localStorage.getItem('dashboard_sync_token');
        if (token && navigator.onLine) {
          return fetch('/api/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ data: {}, modifiedCollections: [], incrementHistory: true }),
          })
            .then((res) => res.json())
            .then((json) => {
              if (json.updatedHistory && useDashboardStore.getState()._hasHydrated) {
                setSyncingFromCloud(true);
                try {
                  useDashboardStore.setState((state: any) => ({
                    history: { ...state.history, ...json.updatedHistory },
                  }));
                } finally {
                  setSyncingFromCloud(false);
                }
              }
            })
            .catch(() => {});
        }
      }).finally(() => {
        bootSyncDoneAt = Date.now();
        bootSyncPromise = null;
      });
      return bootSyncPromise;
    };

    if (isInstantDemo) {
      setLoadingState({ progress: 100, statusText: 'Demo Environment Ready!' });
      forceHydrateAllStores();
      setIsAwaitingCloudInjection(false);
      setIsExtraDataFetched(true);
      return;
    }

    // Step 1: Initial load state
    setLoadingState({ progress: 30, statusText: 'Authenticating & Loading Profile...' });

    // Step 2: Fetch tasks and notes dynamically
    const fetchExtraData = async () => {
      try {
        await syncRemoteData();
      } finally {
        setIsExtraDataFetched(true);
      }
    };

    fetchExtraData();

    // Fallback: If sync/hydration stalls after 12s, unlock UI safely WITHOUT faking
    // bypassCloudSync or overwriting localStorage with unhydrated default values.
    const safetyMs = 12000;
    const timerSafety = setTimeout(() => {
      if (!checkAllStoresHydrated() || isAwaitingCloudInjection) {
        console.warn('Hydration safety trigger activated: unlocking UI while keeping local cache protected.');
        const hasLocal = Boolean(
          localStorage.getItem('dashboard-storage') ||
            localStorage.getItem('dashboard-storage.bak'),
        );
        if (hasLocal && !useDashboardStore.getState()._hasHydrated) {
          void import('@/store/dashboardStore/sync')
            .then((m) => m.rehydrateDashboardFromLocalOnly())
            .catch(() => {});
        }
        forceHydrateAllStores();
        setIsExtraDataFetched(true);
        setIsAwaitingCloudInjection(false);
      }
    }, safetyMs);

    return () => {
      clearTimeout(timerSafety);
    };
  }, []);

  // Listen for the moment the cloud data gets injected into the local state
  useEffect(() => {
    if (isAwaitingCloudInjection && _hasHydratedDashboard) {
      // If history exists, cloud sync finished cleanly, or failedToLoadDB was flagged, we are done waiting
      if (hasCloudStoreSynced || Object.keys(history || {}).length > 0 || failedToLoadDB) {
        setIsAwaitingCloudInjection(false);
      }
    }
  }, [_hasHydratedDashboard, history, isAwaitingCloudInjection]);

  // Completion sequence: open immediately as soon as fetch & hydration finish
  useEffect(() => {
    const dataReady = _hasHydrated && isExtraDataFetched && !isAwaitingCloudInjection;
    if (dataReady) {
      setLoadingState({ progress: 100, statusText: 'Workspace Ready!' });

      const settlementDelay = initialHydratedRef.current ? 50 : 120;

      const timerFade = setTimeout(() => {
        setIsFadingOut(true);
      }, settlementDelay);

      const timerUnmount = setTimeout(() => {
        setHasFinishedRendering(true);
        if (onFinished) onFinished();
      }, settlementDelay + 280);

      return () => {
        clearTimeout(timerFade);
        clearTimeout(timerUnmount);
      };
    } else if (_hasHydrated && (!isExtraDataFetched || isAwaitingCloudInjection)) {
      setLoadingState({ progress: 75, statusText: 'Synchronizing Cloud Data...' });
    } else if (!_hasHydrated && isExtraDataFetched) {
      setLoadingState({ progress: 75, statusText: 'Decrypting Workspace & Timetable...' });
    }
  }, [_hasHydrated, isExtraDataFetched, isAwaitingCloudInjection, onFinished]);

  // handler to bypass stalled connections instantly
  const handleLoadOffline = () => {
    try {
      sessionStorage.setItem(SHOWCASE_SESSION_KEY, '1');
    } catch {
      /* ignore */
    }
    setAbortInstantLoad(true);
    setBypassCloudSync(true);
    setLoadingState({ progress: 100, statusText: 'Loading Offline Instantly...' });
    setIsExtraDataFetched(true);
    setIsAwaitingCloudInjection(false);

    // short processing macro-tick before forcefully hydrating
    setTimeout(() => {
      forceHydrateAllStores();
    }, 50);
  };

  if (hasFinishedRendering) return null;

  const { progress, statusText } = loadingState;
  const visibleStageSlides = isSplitScene
    ? SHOWCASE_SLIDES.filter((s) => s.stage === currentStage)
    : SHOWCASE_SLIDES.filter((s) => s.stage === 1);

  return (
    <div
      className={`fixed inset-0 h-[100dvh] w-screen bg-slate-950 z-[99999] flex flex-col justify-between p-3 sm:p-6 lg:p-10 text-slate-100 font-sans overflow-hidden select-none transition-opacity duration-300 ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
      }`}
    >
      <style>{`
        @keyframes gbHeroFloat {
          0%, 100% { transform: translateY(0px) scale(1); }
          50% { transform: translateY(-6px) scale(1.02); }
        }
        @keyframes gbOrbitSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes gbStageSwap {
          0% { opacity: 0; transform: translateY(8px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .gb-hero-float {
          animation: gbHeroFloat 3.6s ease-in-out infinite;
        }
        .gb-orbit-slow {
          animation: gbOrbitSpin 12s linear infinite;
        }
        .gb-stage-swap {
          animation: gbStageSwap 0.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Ambient Radial Lighting + Subtle Grid */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(850px circle at 20% 15%, rgba(56, 189, 248, 0.14), transparent 60%), radial-gradient(780px circle at 82% 80%, rgba(16, 185, 129, 0.10), transparent 60%)',
          }}
        />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(148,163,184,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.03)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_45%,transparent_85%)]" />
      </div>

      {/* 1. TOP STATUS BAR */}
      <header className="relative z-10 w-full max-w-6xl mx-auto flex items-center justify-between gap-2 shrink-0">
        <div className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-mono font-medium text-emerald-300 bg-slate-900/90 border border-slate-800 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>AES-256 Encrypted</span>
        </div>

        {isOnline ? (
          <div className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-mono font-semibold text-sky-300 bg-slate-900/90 border border-slate-800 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full">
            <Wifi className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Cloud Arena Connected</span>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-mono font-semibold text-amber-300 bg-slate-900/90 border border-amber-500/30 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full">
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Offline Local Mode</span>
          </div>
        )}
      </header>

      {/* 2. CENTER GLASS WORKSPACE SHELL (my-auto prevents mobile top clipping when content scales) */}
      <main className="relative z-10 w-full max-w-5xl mx-auto flex-1 min-h-0 flex flex-col overflow-y-auto no-scrollbar py-2 sm:py-4">
        <div className="my-auto w-full rounded-2xl sm:rounded-3xl bg-slate-900/75 border border-slate-800 shadow-[0_28px_90px_rgba(0,0,0,0.75)] backdrop-blur-xl p-4 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 lg:gap-8 items-center">
          {/* Left Identity + Big Animated Orbital Logo */}
          <div className="lg:col-span-5 flex flex-col items-center lg:items-start text-center lg:text-left gap-3 sm:gap-4 pt-1 sm:pt-0">
            <div className="relative group gb-hero-float my-1">
              <div className="absolute -inset-3.5 sm:-inset-4 rounded-full border border-sky-400/25 border-dashed gb-orbit-slow pointer-events-none">
                <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.9)]" />
                <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]" />
              </div>
              <div className="pointer-events-none absolute -inset-3 rounded-3xl bg-gradient-to-tr from-sky-500/30 via-transparent to-emerald-500/25 blur-xl opacity-80 animate-pulse" />
              <div className="relative w-24 h-24 sm:w-28 sm:h-28 md:w-32 md:h-32 rounded-3xl bg-slate-950 border border-slate-700/90 p-1 shadow-[0_0_45px_rgba(56,189,248,0.28)] overflow-hidden">
                <img
                  src="/icon.png"
                  alt="GrindBoard"
                  className="w-full h-full object-cover rounded-[20px]"
                  onError={(e) => {
                    e.currentTarget.src = '/icon-192x192.png';
                  }}
                />
              </div>
            </div>

            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[10px] font-mono text-sky-400 uppercase tracking-widest mb-1.5 sm:mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Booting Focus OS
              </div>
              <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-white">
                GrindBoard
              </h1>
              <p className="mt-1.5 sm:mt-2.5 text-xs sm:text-sm text-slate-400 leading-relaxed max-w-md">
                Grind live with a global community of builders—track wake-up logs, climb real-time
                leaderboards, and stay locked in across web and Windows desktop.
              </p>
            </div>

            <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-400 pt-1">
              <Quote className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Eliminate mental clutter. Beat yesterday.</span>
            </div>
          </div>

          {/* Right Curated Capabilities */}
          <div
            key={`stage-${currentStage}`}
            className="lg:col-span-7 flex flex-col gap-2 gb-stage-swap"
          >
            <div className="flex items-center justify-between px-1 mb-0.5">
              <span className="text-[10px] sm:text-[11px] font-mono font-semibold uppercase tracking-widest text-sky-400">
                {currentStage === 1 ? 'Live Accountability Arena' : 'Execution & Privacy Engine'}
              </span>
              <span className="text-[10px] sm:text-[11px] font-mono text-slate-500 tabular-nums">
                {currentStage === 1 ? '01 / 02' : '02 / 02'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {visibleStageSlides.map((slide, idx) => {
                const IconComp = slide.icon;
                return (
                  <div
                    key={slide.id}
                    className={`${
                      idx >= 2 ? 'hidden sm:flex' : 'flex'
                    } rounded-xl sm:rounded-2xl bg-slate-950/85 border border-slate-800/90 px-3 py-2.5 sm:px-4 sm:py-3 items-start gap-2.5 sm:gap-3 transition-colors`}
                  >
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                      <IconComp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-400" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[9.5px] sm:text-[10px] font-mono font-semibold uppercase tracking-wider bg-gradient-to-r ${slide.accent} bg-clip-text text-transparent`}
                        >
                          {slide.badge}
                        </span>
                      </div>
                      <h2 className="text-xs sm:text-sm font-bold text-slate-100 leading-snug mt-0.5">
                        {slide.headline}
                      </h2>
                      <p className="text-[11px] text-slate-400 leading-snug mt-0.5 hidden sm:block">
                        {slide.subline}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* 3. SLEEK PROGRESS & OFFLINE BYPASS FOOTER */}
      <footer className="relative z-10 w-full max-w-2xl mx-auto flex flex-col gap-2 shrink-0">
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-3.5 py-3 sm:px-4 sm:py-3.5 shadow-xl backdrop-blur-md">
          <div className="flex items-center justify-between text-xs font-mono mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isOnline ? 'bg-sky-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              <span className="text-slate-200 truncate text-[11px] sm:text-xs">{statusText}</span>
            </div>
            <span className="text-sky-400 font-bold tabular-nums shrink-0 ml-3">{progress}%</span>
          </div>

          <div className="w-full h-2 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ease-out ${
                isOnline
                  ? 'bg-gradient-to-r from-sky-400 to-emerald-400'
                  : 'bg-gradient-to-r from-amber-500 to-amber-400'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 text-slate-400">
              <span>Built by @anandgonaboyina</span>
              <a
                href="https://github.com/anandgonaboyina"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-mono transition-colors"
              >
                <span>GitHub</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <button
              type="button"
              onClick={handleLoadOffline}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 font-semibold transition-colors cursor-pointer"
              title="Skip waiting for cloud sync and load immediately from local cache"
            >
              <Zap className="w-3 h-3 text-amber-400" />
              <span>Load Offline Instantly</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}