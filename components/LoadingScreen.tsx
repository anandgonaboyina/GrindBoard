"use client";

import React, { useEffect, useState, useRef } from 'react';
import {
  ShieldCheck, Wifi, WifiOff, Zap, ExternalLink, Quote,
  Trophy, Sigma, Smartphone, Layers, Lock, Sparkles, Compass, Flame, Users
} from 'lucide-react';
import { useDashboardStore } from "@/store/dashboardStore";
import { setBypassCloudSync, setAbortInstantLoad, failedToLoadDB, setSyncingFromCloud } from "@/store/dashboardStore/sync";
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
    id: 'why-1',
    stage: 1,
    badge: 'Why Grind Board?',
    headline: 'One Unified Focus OS — Zero Tab-Hopping, Zero Distractions',
    subline: 'Tasks, timetable, timers, roadmaps & notes unified in one clutter-free command center',
    accent: 'from-cyan-400 via-blue-400 to-indigo-400',
    icon: Compass,
  },
  {
    id: 'why-2',
    stage: 1,
    badge: 'Real Accountability',
    headline: 'Kill Procrastination With Wake-Up Logs, Streaks & Deadline Locks',
    subline: 'Daily discipline checkpoints keep you honest every single morning',
    accent: 'from-rose-400 via-orange-400 to-amber-400',
    icon: Flame,
  },
  {
    id: 'why-3',
    stage: 1,
    badge: 'Friend-Tested',
    headline: '40+ Days Battle-Tested Daily Efficiency & Ambient Focus Space',
    subline: 'Built alongside real daily grinders with custom wallpapers, audio & peek focus mode',
    accent: 'from-violet-400 via-purple-400 to-fuchsia-400',
    icon: Users,
  },
  {
    id: 'beat-1',
    stage: 1,
    badge: 'Focus Competition',
    headline: 'Beat Your Yesterday — LeetCode-Style Focus Leaderboard & Heatmap',
    subline: 'Track daily efficiency, compare streaks & outwork your best self',
    accent: 'from-amber-400 via-orange-400 to-rose-400',
    icon: Trophy,
  },
  {
    id: 'beat-2',
    stage: 1,
    badge: 'True LaTeX Engine',
    headline: 'Pure LaTeX Notes + Client-Side WebAssembly PDF Compiler',
    subline: 'Instant KaTeX math, TikZ/Forest vector diagrams & offline PDF export',
    accent: 'from-indigo-400 via-blue-400 to-cyan-400',
    icon: Sigma,
  },
  {
    id: 'beat-3',
    stage: 1,
    badge: 'Unified Workspace',
    headline: 'Desktop Web + Mobile PWA Synced Workspace',
    subline: 'Seamless offline-first hub across laptop & mobile',
    accent: 'from-emerald-400 via-teal-400 to-cyan-400',
    icon: Smartphone,
  },
  {
    id: 'beat-4',
    stage: 2,
    badge: 'Zero-Clutter Sync',
    headline: 'AES-256 Encrypted Vault & Instant Offline-First Cache',
    subline: 'Works smoothly offline and reconciles cloud updates automatically',
    accent: 'from-sky-400 via-blue-500 to-indigo-400',
    icon: Lock,
  },
  {
    id: 'beat-5',
    stage: 2,
    badge: 'Deep Planning',
    headline: 'Hierarchical Roadmaps, Timetable & Deadline Alerts',
    subline: 'Turn long-term ambitions into structured daily milestones',
    accent: 'from-purple-400 via-fuchsia-400 to-pink-400',
    icon: Layers,
  },
  {
    id: 'beat-6',
    stage: 2,
    badge: 'Privacy First',
    headline: 'Anonymous Public Stats Until You Connect As Friends',
    subline: 'Your focus hours, tasks, and notes stay private by default',
    accent: 'from-teal-400 via-emerald-400 to-lime-400',
    icon: Sparkles,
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

    // Instant Guest/Demo entry: pre-seeded locally, skip blocking network waterfalls
    let isInstantDemo = false;
    try {
      if (sessionStorage.getItem('grindboard_instant_demo') === '1' && localData) {
        isInstantDemo = true;
        sessionStorage.removeItem('grindboard_instant_demo');
      }
    } catch {
      /* ignore */
    }

    const syncRemoteData = () => {
      return Promise.allSettled([
        useTaskStore.getState().fetchTasks(),
        useNoteStore.getState().fetchNotes(),
      ]).then(() => {
        const token = localStorage.getItem('dashboard_sync_token');
        if (token && navigator.onLine) {
          fetch('/api/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ data: {}, modifiedCollections: [], incrementHistory: true }),
          })
            .then((res) => res.json())
            .then((json) => {
              if (json.updatedHistory) {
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
      });
    };

    if (isInstantDemo) {
      setLoadingState({ progress: 100, statusText: 'Demo Environment Ready!' });
      forceHydrateAllStores();
      setIsAwaitingCloudInjection(false);
      setIsExtraDataFetched(true);
      // Quietly refresh any background collections without blocking dashboard paint
      setTimeout(() => {
        void syncRemoteData();
      }, 600);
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

    // Fallback: If sync/hydration stalls after 5s, execute automated local recovery
    const safetyMs = 5000;
    const timerSafety = setTimeout(() => {
      if (!checkAllStoresHydrated() || isAwaitingCloudInjection) {
        console.warn("Hydration safety trigger activated: bypassing cloud hang.");
        setBypassCloudSync(true);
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
      // If history exists, or if failedToLoadDB was flagged (meaning network failed), we are done waiting!
      if (Object.keys(history || {}).length > 0 || failedToLoadDB) {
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

  // Destructure for the JSX variables & compute promo-video reel choreography
  const { progress: rawProgress, statusText } = loadingState;
  const visibleStageSlides = isSplitScene
    ? SHOWCASE_SLIDES.filter((s) => s.stage === currentStage)
    : [];

  const progress = rawProgress;
  
  return (
    <div
      className={`fixed inset-0 h-[100dvh] w-screen bg-[#06060e] z-[99999] flex flex-col justify-between p-4 sm:p-6 md:p-10 text-white font-sans overflow-hidden select-none transition-opacity duration-300 ${isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
        }`}
    >
      <style>{`
        @keyframes flip3D {
          0% { transform: perspective(400px) rotateY(0deg); }
          50% { transform: perspective(400px) rotateY(180deg); }
          100% { transform: perspective(400px) rotateY(360deg); }
        }
        .animate-flip-3d {
          display: inline-block;
          animation: flip3D 2.5s infinite ease-in-out;
          transform-style: preserve-3d;
        }
        @keyframes shimmerSlow {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(200%); }
        }
        .animate-shimmer-slow {
          animation: shimmerSlow 2.6s infinite linear;
        }
        @keyframes heroFloat {
          0%, 100% { transform: translateY(0px) scale(1); }
          50% { transform: translateY(-6px) scale(1.02); }
        }
        .animate-hero-float {
          animation: heroFloat 3.6s ease-in-out infinite;
        }
        @keyframes logoRotateTravelDesktop {
          0% { transform: translateX(200px) rotate(-360deg) scale(1.08); }
          100% { transform: translateX(0px) rotate(0deg) scale(1); }
        }
        @keyframes logoRotateTravelMobile {
          0% { transform: translateY(64px) rotate(-360deg) scale(1.08); }
          100% { transform: translateY(0px) rotate(0deg) scale(1); }
        }
        .animate-logo-rotate-travel {
          animation: logoRotateTravelMobile 0.85s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @media (min-width: 768px) {
          .animate-logo-rotate-travel {
            animation: logoRotateTravelDesktop 0.9s cubic-bezier(0.22, 1, 0.36, 1) forwards;
          }
        }
        @keyframes orbitSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-orbit-slow {
          animation: orbitSpin 12s linear infinite;
        }
        @keyframes waveCardEnter {
          0% { opacity: 0; transform: translateX(36px) translateY(-10px) scale(0.95); filter: blur(4px); }
          65% { opacity: 1; transform: translateX(-3px) translateY(2px) scale(1.015); filter: blur(0px); }
          100% { opacity: 1; transform: translateX(0px) translateY(0px) scale(1); filter: blur(0px); }
        }
        @keyframes waveFlowRipple {
          0%, 100% { transform: translateX(0px) scale(1); }
          32% { transform: translateX(6px) scale(1.016); }
          64% { transform: translateX(0px) scale(1); }
        }
        .animate-wave-enter {
          opacity: 0;
          animation:
            waveCardEnter 0.52s cubic-bezier(0.22, 1, 0.36, 1) forwards,
            waveFlowRipple 3.2s ease-in-out infinite;
        }
        @keyframes stageSwapFade {
          0% { opacity: 0; transform: translateY(8px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .animate-stage-swap {
          animation: stageSwapFade 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes titleReveal {
          0% { opacity: 0; transform: translateY(10px) scale(0.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        .animate-title-reveal {
          animation: titleReveal 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes auroraDrift {
          0%, 100% { transform: translate(-50%, 0) scale(1); opacity: 0.65; }
          50% { transform: translate(-46%, 14px) scale(1.08); opacity: 0.95; }
        }
        .animate-aurora {
          animation: auroraDrift 7s ease-in-out infinite;
        }
      `}</style>

      {/* FULL-SCREEN BACKGROUND LIGHTING & GRADIENTS */}
      <div className="absolute inset-0 bg-gradient-to-br from-blue-950/25 via-indigo-950/15 to-purple-950/30 pointer-events-none" />
      <div
        className="absolute inset-0 opacity-[0.06] pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.4) 1px, transparent 1px)',
          backgroundSize: '42px 42px',
        }}
      />
      <div className="absolute top-0 left-1/2 w-full max-w-7xl h-[400px] bg-blue-600/15 rounded-full blur-[140px] pointer-events-none animate-aurora" />
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[350px] bg-purple-600/15 rounded-full blur-[140px] pointer-events-none" />

      {/* 1. TOP HEADER BAR */}
      <header className="relative z-10 w-full flex items-center justify-between">
        {/* AES Encryption Badge */}
        <div className="flex items-center gap-1.5 text-[9px] sm:text-xs font-mono font-semibold text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 rounded-full backdrop-blur-md shadow-sm">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span className="tracking-wide"><pre>AES-256 Encrypted</pre></span>
        </div>

        {/* Sync Mode Badge */}
        {isOnline ? (
          <div className="text-[9px] sm:text-xs font-mono font-bold text-blue-400 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/30 inline-flex items-center gap-2 shadow-sm backdrop-blur-md">
            <div className="animate-flip-3d flex items-center justify-center">
              <Wifi className="w-3.5 h-3.5 text-blue-400" />
            </div>
            <span><pre>Cloud Sync Enabled</pre>
            </span>
          </div>
        ) : (
          <div className="text-[10px] sm:text-xs font-mono font-bold text-amber-400 px-3.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 inline-flex items-center gap-2 shadow-sm backdrop-blur-md">
            <div className="animate-flip-3d flex items-center justify-center">
              <WifiOff className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <span>Offline Mode</span>
          </div>
        )}
      </header>

      {/* 2. CENTERPIECE HERO (Center Intro -> Quick Single-Rotate Travel Left as Wave Feature Points Enter on Right) */}
      <main className="relative z-10 w-full max-w-6xl mx-auto flex-1 min-h-0 flex flex-col items-center justify-center overflow-y-auto no-scrollbar px-1 sm:px-4 py-1 sm:py-2">
        <div
          className={`my-auto w-full flex flex-col items-center transition-all duration-500 ease-out ${
            isSplitScene ? 'md:flex-row md:items-center md:justify-between gap-3 sm:gap-5 md:gap-8' : 'justify-center gap-4'
          }`}
        >
          {/* LEFT / CENTER HERO COLUMN: Always Centered Within Its Section + Kept Big */}
          <div
            className={`flex flex-col items-center justify-center text-center transition-all duration-500 ease-out ${
              isSplitScene
                ? 'w-full md:w-[43%]'
                : 'w-full max-w-2xl'
            }`}
          >
            {/* Animated Glowing Logo + Orbital Ring with Single-Rotate Travel */}
            <div className={isSplitScene ? 'animate-logo-rotate-travel' : ''}>
              <div className="relative group animate-hero-float mb-3 sm:mb-4">
                <div className="absolute -inset-4 rounded-full border border-blue-400/20 border-dashed animate-orbit-slow pointer-events-none">
                  <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-purple-400 shadow-[0_0_10px_rgba(192,132,252,0.9)]" />
                </div>
                <div className="absolute -inset-2 bg-gradient-to-r from-blue-600 via-indigo-500 to-purple-600 rounded-3xl blur-xl opacity-75 group-hover:opacity-100 transition duration-700 animate-pulse" />
                <div className="relative w-20 h-20 sm:w-24 sm:h-24 md:w-32 md:h-32 rounded-3xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-500 p-0.5 shadow-[0_0_50px_rgba(59,130,246,0.4)] overflow-hidden">
                  <img
                    src="/icon.png"
                    alt="Grind Board Logo"
                    className="w-full h-full object-cover rounded-[22px]"
                    onError={(e) => { e.currentTarget.src = '/icon-192x192.png' }}
                  />
                </div>
              </div>
            </div>

            {/* Title — Remains Big in Split Mode */}
            <h1 className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight bg-gradient-to-r from-white via-slate-100 to-blue-200 bg-clip-text text-transparent drop-shadow-md animate-title-reveal mb-2 sm:mb-3">
              Grind Board
            </h1>

            {/* Preserved Vision Statement — Remains Big & Centered */}
            <div className="relative max-w-lg mx-auto px-2 sm:px-4 mb-1">
              <Quote className="w-4 h-4 text-blue-400/40 absolute -top-2 -left-2 rotate-180 hidden sm:block" />
              <p className="text-white/85 text-xs sm:text-sm md:text-[15px] leading-relaxed font-sans italic drop-shadow-sm">
                "Built to eliminate distractions and create a single, unified workspace. Everything you need to stay deeply focused, plan your day, and track your goals — created with a vision to clear all mental clutter and empower every single day."
              </p>
            </div>
          </div>

          {/* RIGHT VIDEO REVEAL COLUMN: All Points Appear Together With Top-to-Bottom Wave Flow & Size Hierarchy */}
          {isSplitScene && (
            <div
              key={`stage-${currentStage}`}
              className="animate-stage-swap w-full md:w-[55%] flex flex-col gap-1.5 sm:gap-2 text-left"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest text-blue-300/90 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                  {currentStage === 1 ? 'Why You Need Grind Board' : 'Deep Sync & Privacy Engine'}
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {currentStage === 1 ? '01 / 02' : '02 / 02'}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 sm:gap-2">
                {visibleStageSlides.map((slide, idx) => {
                  const IconComp = slide.icon;
                  // Graduated top-to-bottom visual hierarchy (top 3 spotlight items slightly larger -> bottom 3 sleek)
                  const tierClasses =
                    idx === 0
                      ? 'px-3 py-2 sm:px-3.5 sm:py-2 border-blue-400/45 bg-white/[0.09] shadow-[0_6px_24px_rgba(37,99,235,0.22)]'
                      : idx === 1
                        ? 'px-3 py-1.5 sm:px-3.5 sm:py-2 border-indigo-400/35 bg-white/[0.075]'
                        : idx === 2
                          ? 'px-2.5 py-1.5 sm:px-3 sm:py-1.5 border-purple-400/25 bg-white/[0.06]'
                          : 'px-2.5 py-1 sm:px-3 sm:py-1.5 border-white/15 bg-white/[0.04]';
                  const titleSizeClass =
                    idx === 0
                      ? 'text-[11px] sm:text-[13px] md:text-[14.5px]'
                      : idx <= 2
                        ? 'text-[10.5px] sm:text-xs md:text-[13.5px]'
                        : 'text-[10px] sm:text-[11.5px] md:text-[12.5px]';
                  const iconBoxSize =
                    idx === 0
                      ? 'w-8 h-8 sm:w-9 sm:h-9'
                      : idx <= 2
                        ? 'w-7 h-7 sm:w-8 sm:h-8'
                        : 'w-6 h-6 sm:w-7 sm:h-7';

                  return (
                    <div
                      key={slide.id}
                      style={{
                        animationDelay: `${idx * 55}ms, ${480 + idx * 210}ms`,
                      }}
                      className={`animate-wave-enter relative overflow-hidden rounded-xl border backdrop-blur-md transition-colors ${tierClasses}`}
                    >
                      <div
                        className="absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.06] to-transparent animate-shimmer-slow pointer-events-none"
                        style={{ animationDelay: `${idx * 180}ms` }}
                      />
                      <div className="relative flex items-center gap-2 sm:gap-2.5">
                        <div className={`${iconBoxSize} rounded-lg bg-gradient-to-br ${slide.accent} p-[1px] shrink-0 shadow-md`}>
                          <div className="w-full h-full rounded-[7px] bg-[#0a0d1a]/90 flex items-center justify-center">
                            <IconComp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`text-[8px] sm:text-[9px] font-black uppercase tracking-wider bg-gradient-to-r ${slide.accent} bg-clip-text text-transparent`}>
                              {slide.badge}
                            </span>
                          </div>
                          <div className={`${titleSizeClass} font-extrabold text-white leading-snug`}>
                            {slide.headline}
                          </div>
                          <div className="text-[9.5px] sm:text-[10px] text-slate-300/75 truncate hidden sm:block">
                            {slide.subline}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 3. FULL-WIDTH BOTTOM PROGRESS & OFFLINE CONTROLS */}
      <footer className="relative z-10 w-full max-w-2xl mx-auto flex flex-col items-center">
        {/* Creator Attribution & GitHub Pill Row (Visible on BOTH Mobile and Desktop just above the loading bar) */}
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 mb-2 sm:mb-3">
          <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-rose-200 bg-rose-500/10 border border-rose-500/25 px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-full shadow-sm backdrop-blur-md">
            <span>Made with</span>
            <span className="text-rose-500 animate-pulse text-xs sm:text-sm">❤️</span>
            <span>by <strong className="text-white font-extrabold tracking-wide">Anand</strong></span>
          </div>

          <a
            href="https://github.com/anandgonaboyina"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-[11px] sm:text-xs font-mono font-bold text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-full transition-all hover:scale-105 shadow-sm group"
            title="Visit Anand's GitHub Profile"
          >
            <svg className="w-3.5 h-3.5 fill-sky-400 group-hover:rotate-12 transition-transform" viewBox="0 0 24 24">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
            </svg>
            <span>github.com/anandgonaboyina</span>
            <ExternalLink className="w-3 h-3 text-sky-400 opacity-70 group-hover:opacity-100" />
          </a>
        </div>

        {/* Status Text & Percentage */}
        <div className="w-full flex items-center justify-between text-xs font-mono font-semibold text-white/80 mb-2 px-1">
          <div className="flex items-center gap-2 overflow-hidden">
            <div className={`w-2.5 h-2.5 rounded-full shrink-0 animate-pulse shadow-md ${isOnline ? 'bg-blue-400 shadow-blue-500/80' : 'bg-amber-400 shadow-amber-400/80'}`} />
            <span className="text-xs sm:text-sm text-blue-200/90 font-medium tracking-wide truncate">
              {statusText}
            </span>
          </div>
          <span className="text-blue-400 font-bold text-xs sm:text-sm shrink-0 ml-2">{progress}%</span>
        </div>

        {/* Full-width Glass Progress Bar */}
        <div className="w-full h-3.5 bg-black/60 border border-white/15 rounded-full p-0.5 shadow-2xl backdrop-blur-md relative overflow-hidden mb-3">
          <div
            className={`h-full rounded-full transition-all duration-500 ease-out relative overflow-hidden ${isOnline
              ? 'bg-gradient-to-r from-blue-600 via-indigo-500 to-cyan-400 shadow-[0_0_20px_rgba(59,130,246,0.8)]'
              : 'bg-gradient-to-r from-amber-600 via-amber-500 to-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.8)]'
              }`}
            style={{ width: `${progress}%` }}
          >
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-shimmer-slow" />
          </div>
        </div>

        {/* Instant Offline Button Bar */}
        <div className="w-full bg-amber-500/10 border border-amber-500/20 rounded-2xl p-2 sm:px-4 sm:py-2 flex flex-col sm:flex-row items-center justify-between gap-2 backdrop-blur-md shadow-sm">
          <span className="text-[11px] sm:text-xs text-amber-200/90 font-medium text-center sm:text-left">
            Slow network or taking time? Skip waiting and load instantly:
          </span>
          <button
            onClick={handleLoadOffline}
            className="px-3.5 py-1.5 rounded-xl bg-amber-500/25 hover:bg-amber-500/40 border border-amber-500/50 text-amber-200 hover:text-white text-xs font-bold transition-all shadow-md active:scale-95 flex items-center justify-center gap-2 cursor-pointer shrink-0 group"
            title="Skip waiting for online cloud sync and load instantly from local cache"
          >
            <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400 group-hover:scale-110 transition-transform animate-pulse" />
            <span>Load Offline Instantly</span>
          </button>
        </div>
      </footer>
    </div>
  );
}