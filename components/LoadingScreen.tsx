"use client";

import React, { useEffect, useState, useRef } from 'react';
import {
  ShieldCheck, Wifi, WifiOff, Zap, ExternalLink, Quote,
  Trophy, Sigma, Smartphone, Layers, Lock, Sparkles
} from 'lucide-react';
import { useDashboardStore } from "@/store/dashboardStore";
import { setBypassCloudSync, setAbortInstantLoad, failedToLoadDB } from "@/store/dashboardStore/sync";
import { useTaskStore } from '@/store/taskStore';
import { useTimetableStore } from '@/store/timetableStore';
import { useNoteStore } from '@/store/noteStore';
import { useSettingsStore } from '@/store/settingsStore';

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
const SPLIT_REVEAL_MS = 2000;

interface ShowcaseSlide {
  id: string;
  stage: 1 | 2;
  revealAtMs: number;
  badge: string;
  headline: string;
  subline: string;
  accent: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'beat-1',
    stage: 1,
    revealAtMs: 2200,
    badge: 'Focus Competition',
    headline: 'Beat Your Yesterday — LeetCode-Style Focus Leaderboard & Heatmap',
    subline: 'Track daily efficiency, compare streaks & outwork your best self',
    accent: 'from-amber-400 via-orange-400 to-rose-400',
    icon: Trophy,
  },
  {
    id: 'beat-2',
    stage: 1,
    revealAtMs: 4100,
    badge: 'True LaTeX Engine',
    headline: 'Pure LaTeX Notes + Client-Side WebAssembly PDF Compiler',
    subline: 'Instant KaTeX math, TikZ/Forest vector diagrams & offline PDF export',
    accent: 'from-indigo-400 via-blue-400 to-cyan-400',
    icon: Sigma,
  },
  {
    id: 'beat-3',
    stage: 1,
    revealAtMs: 6000,
    badge: 'Unified Workspace',
    headline: 'Desktop Web + Mobile PWA Synced Workspace',
    subline: 'Seamless offline-first hub across laptop & mobile',
    accent: 'from-emerald-400 via-teal-400 to-cyan-400',
    icon: Smartphone,
  },
  {
    id: 'beat-4',
    stage: 2,
    revealAtMs: 8200,
    badge: 'Zero-Clutter Sync',
    headline: 'AES-256 Encrypted Vault & Instant Offline-First Cache',
    subline: 'Works smoothly offline and reconciles cloud updates automatically',
    accent: 'from-sky-400 via-blue-500 to-indigo-400',
    icon: Lock,
  },
  {
    id: 'beat-5',
    stage: 2,
    revealAtMs: 9700,
    badge: 'Deep Planning',
    headline: 'Hierarchical Roadmaps, Timetable & Deadline Alerts',
    subline: 'Turn long-term ambitions into structured daily milestones',
    accent: 'from-purple-400 via-fuchsia-400 to-pink-400',
    icon: Layers,
  },
  {
    id: 'beat-6',
    stage: 2,
    revealAtMs: 11200,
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

  // Play the 8s/5s split showcase on every open, refresh, and reload
  const shouldPlayShowcase = true;
  const [minShowcaseElapsed, setMinShowcaseElapsed] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);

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

  // Showcase clock: runs 5s Stage 1 + 5s Stage 2 (looping every 10s until load finishes)
  useEffect(() => {
    if (!shouldPlayShowcase) {
      setMinShowcaseElapsed(true);
      return;
    }
    try {
      sessionStorage.setItem(SHOWCASE_SESSION_KEY, '1');
    } catch {
      /* ignore */
    }

    const start = performance.now();
    const tick = setInterval(() => {
      const diff = performance.now() - start;
      setElapsedMs(diff);
      if (diff >= STAGE1_DURATION_MS) {
        setMinShowcaseElapsed(true);
      }
    }, 60);

    const minTimer = setTimeout(() => {
      setElapsedMs(STAGE1_DURATION_MS);
      setMinShowcaseElapsed(true);
    }, STAGE1_DURATION_MS);

    return () => {
      clearInterval(tick);
      clearTimeout(minTimer);
    };
  }, [shouldPlayShowcase]);

  // Main Orchestration & Real-time Fetching
  useEffect(() => {
    const checkOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    setIsOnline(checkOnline);

    if (!checkOnline) {
      setLoadingState({ progress: 100, statusText: 'Offline Mode — Loading Local Workspace...' });
      setBypassCloudSync(true);
      setIsExtraDataFetched(true);
      setIsAwaitingCloudInjection(false);
      return;
    }

    // Step 1: Initial load state
    setLoadingState({ progress: 30, statusText: 'Authenticating & Loading Profile...' });

    // Check if local storage is completely empty (First Load on a new device/Lively)
    const localData = localStorage.getItem('dashboard-storage');
    if (localData && localData.length > 50) {
      // If we already have local data, we don't need to wait for the cloud injection to render the UI!
      setIsAwaitingCloudInjection(false);
    }

    // Step 2: Fetch tasks and notes dynamically
    const fetchExtraData = async () => {
      try {
        await Promise.allSettled([
          useTaskStore.getState().fetchTasks(),
          useNoteStore.getState().fetchNotes()
        ]);
        const token = localStorage.getItem('dashboard_sync_token');
        if (token && navigator.onLine) {
          fetch('/api/store', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ data: {}, modifiedCollections: [], incrementHistory: true })
          })
          .then(res => res.json())
          .then(json => {
            if (json.updatedHistory) {
              useDashboardStore.setState((state: any) => ({ 
                history: { ...state.history, ...json.updatedHistory } 
              }));
            }
          })
          .catch(() => {});
        }
      } finally {
        setIsExtraDataFetched(true);
      }
    };
    
    fetchExtraData();

    // Fallback: If sync/hydration stalls after 14s (or 5s when skipping showcase), execute automated local recovery
    const safetyMs = shouldPlayShowcase ? 14000 : 5000;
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
  }, [shouldPlayShowcase]);

  // Listen for the moment the cloud data gets injected into the local state
  useEffect(() => {
    if (isAwaitingCloudInjection && _hasHydratedDashboard) {
      // If history exists, or if failedToLoadDB was flagged (meaning network failed), we are done waiting!
      if (Object.keys(history || {}).length > 0 || failedToLoadDB) {
        setIsAwaitingCloudInjection(false);
      }
    }
  }, [_hasHydratedDashboard, history, isAwaitingCloudInjection]);

  // Completion sequence & smooth real-time progress steps
  useEffect(() => {
    const dataReady = _hasHydrated && isExtraDataFetched && !isAwaitingCloudInjection;
    if (dataReady && minShowcaseElapsed) {
      setLoadingState({ progress: 100, statusText: 'Workspace Ready!' });

      const settlementDelay = shouldPlayShowcase ? 180 : (initialHydratedRef.current ? 50 : 150);

      const timerFade = setTimeout(() => {
        setIsFadingOut(true);
      }, settlementDelay);

      const timerUnmount = setTimeout(() => {
        setHasFinishedRendering(true);
        if (onFinished) onFinished();
      }, settlementDelay + 300);

      return () => {
        clearTimeout(timerFade);
        clearTimeout(timerUnmount);
      };
    } else if (dataReady && !minShowcaseElapsed) {
      setLoadingState({ progress: 92, statusText: 'Finalizing Workspace Showcase...' });
    } else if (_hasHydrated && (!isExtraDataFetched || isAwaitingCloudInjection)) {
      setLoadingState({ progress: 75, statusText: 'Synchronizing Cloud Data...' });
    } else if (!_hasHydrated && isExtraDataFetched) {
      setLoadingState({ progress: 75, statusText: 'Decrypting Workspace & Timetable...' });
    }
  }, [_hasHydrated, isExtraDataFetched, isAwaitingCloudInjection, minShowcaseElapsed, shouldPlayShowcase, onFinished]);

  // handler to bypass stalled connections or skip showcase instantly
  const handleLoadOffline = () => {
    try {
      sessionStorage.setItem(SHOWCASE_SESSION_KEY, '1');
    } catch {
      /* ignore */
    }
    setAbortInstantLoad(true);
    setBypassCloudSync(true);
    setMinShowcaseElapsed(true);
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
  const loopMs = elapsedMs % FULL_LOOP_MS;
  const isSplitScene = shouldPlayShowcase && loopMs >= SPLIT_REVEAL_MS;
  const currentStage: 1 | 2 = loopMs < STAGE1_DURATION_MS ? 1 : 2;
  const currentStageSlides = SHOWCASE_SLIDES.filter((s) => s.stage === currentStage);
  const visibleStageSlides = isSplitScene
    ? currentStageSlides.filter((s) => loopMs >= s.revealAtMs)
    : [];
  const latestSlideId = visibleStageSlides[visibleStageSlides.length - 1]?.id ?? '';

  // Smooth eased visual bar during the 8s showcase so progress glides fluidly like a promo reel
  const showcaseEasedProgress = shouldPlayShowcase && rawProgress < 100
    ? Math.min(94, Math.max(10, Math.round(10 + 84 * Math.min(1, elapsedMs / STAGE1_DURATION_MS))))
    : rawProgress;
  const progress = Math.max(rawProgress === 100 ? 100 : Math.min(rawProgress, showcaseEasedProgress), showcaseEasedProgress);
  
  return (
    <div
      className={`fixed inset-0 h-[100dvh] w-screen bg-[#06060e] z-[99999] flex flex-col justify-between p-5 sm:p-8 md:p-12 text-white font-sans overflow-hidden select-none transition-opacity duration-300 ${isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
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
          animation: shimmerSlow 2.5s infinite linear;
        }
        @keyframes heroFloat {
          0%, 100% { transform: translateY(0px) scale(1); }
          50% { transform: translateY(-7px) scale(1.025); }
        }
        .animate-hero-float {
          animation: heroFloat 3.4s ease-in-out infinite;
        }
        @keyframes orbitSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-orbit-slow {
          animation: orbitSpin 12s linear infinite;
        }
        @keyframes promoSlideIn {
          0% { opacity: 0; transform: translateX(48px) scale(0.96); filter: blur(6px); }
          100% { opacity: 1; transform: translateX(0px) scale(1); filter: blur(0px); }
        }
        .animate-promo-slide {
          animation: promoSlideIn 0.68s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes stageSwapFade {
          0% { opacity: 0; transform: translateY(10px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .animate-stage-swap {
          animation: stageSwapFade 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes titleReveal {
          0% { opacity: 0; transform: translateY(10px) scale(0.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        .animate-title-reveal {
          animation: titleReveal 0.65s cubic-bezier(0.22, 1, 0.36, 1) forwards;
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

      {/* 2. CENTERPIECE HERO (Center Intro -> Slides Left as Feature Points Enter on Right) */}
      <main className="relative z-10 w-full max-w-5xl mx-auto flex flex-col items-center justify-center my-auto px-2 sm:px-4">
        <div
          className={`w-full flex flex-col items-center transition-all duration-700 ease-out ${
            isSplitScene ? 'md:flex-row md:items-center md:justify-between gap-4 sm:gap-6 md:gap-10' : 'justify-center gap-4'
          }`}
        >
          {/* LEFT / CENTER HERO COLUMN: Logo + Grind Board + Preserved Vision Quote */}
          <div
            className={`flex flex-col transition-all duration-700 ease-out ${
              isSplitScene
                ? 'w-full md:w-[44%] items-center text-center md:items-start md:text-left'
                : 'w-full max-w-2xl items-center text-center'
            }`}
          >
            {/* Animated Glowing Logo + Orbital Ring */}
            <div
              className={`relative group animate-hero-float transition-all duration-700 ease-out ${
                isSplitScene
                  ? 'mb-2.5 sm:mb-3 md:mb-4 scale-90 sm:scale-95 md:scale-100'
                  : 'mb-4 sm:mb-5 scale-100'
              }`}
            >
              <div className="absolute -inset-4 rounded-full border border-blue-400/20 border-dashed animate-orbit-slow pointer-events-none">
                <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
                <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-purple-400 shadow-[0_0_10px_rgba(192,132,252,0.9)]" />
              </div>
              <div className="absolute -inset-2 bg-gradient-to-r from-blue-600 via-indigo-500 to-purple-600 rounded-3xl blur-xl opacity-75 group-hover:opacity-100 transition duration-700 animate-pulse" />
              <div
                className={`relative rounded-3xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-500 p-0.5 shadow-[0_0_50px_rgba(59,130,246,0.4)] overflow-hidden transition-all duration-700 ${
                  isSplitScene ? 'w-14 h-14 sm:w-20 sm:h-20 md:w-24 md:h-24' : 'w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28'
                }`}
              >
                <img
                  src="/icon.png"
                  alt="Grind Board Logo"
                  className="w-full h-full object-cover rounded-[22px]"
                  onError={(e) => { e.currentTarget.src = '/icon-192x192.png' }}
                />
              </div>
            </div>

            {/* Title */}
            <h1
              className={`font-black tracking-tight bg-gradient-to-r from-white via-slate-100 to-blue-200 bg-clip-text text-transparent drop-shadow-md animate-title-reveal transition-all duration-700 ${
                isSplitScene
                  ? 'text-2xl sm:text-3xl md:text-4xl mb-1.5 sm:mb-2'
                  : 'text-3xl sm:text-4xl md:text-5xl mb-2.5 sm:mb-3'
              }`}
            >
              Grind Board
            </h1>

            {/* Preserved Vision Statement */}
            <div className={`relative transition-all duration-700 ${isSplitScene ? 'max-w-md px-1 md:px-0 mb-1' : 'max-w-xl mx-auto px-3 sm:px-4 mb-3'}`}>
              <Quote className={`w-4 h-4 text-blue-400/40 absolute -top-2 -left-4 rotate-180 hidden ${isSplitScene ? '' : 'sm:block'}`} />
              <p
                className={`text-white/80 leading-relaxed font-sans italic drop-shadow-sm transition-all duration-700 ${
                  isSplitScene ? 'text-[10px] sm:text-xs md:text-sm line-clamp-3 md:line-clamp-none' : 'text-xs sm:text-sm md:text-base'
                }`}
              >
                "Built to eliminate distractions and create a single, unified workspace. Everything you need to stay deeply focused, plan your day, and track your goals — created with a vision to clear all mental clutter and empower every single day."
              </p>
            </div>
          </div>

          {/* RIGHT VIDEO REVEAL COLUMN: Points slide in sequentially from the right after logo shifts left */}
          {isSplitScene && (
            <div
              key={`stage-${currentStage}`}
              className="animate-stage-swap w-full md:w-[54%] flex flex-col gap-2 sm:gap-2.5 text-left"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest text-blue-300/90 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                  {currentStage === 1 ? 'Inside Your Workspace' : 'Deep Sync & Privacy Engine'}
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {currentStage === 1 ? '01 / 02' : '02 / 02'}
                </span>
              </div>

              <div className="flex flex-col gap-2 sm:gap-2.5">
                {visibleStageSlides.map((slide) => {
                  const IconComp = slide.icon;
                  const isNewest = slide.id === latestSlideId;
                  return (
                    <div
                      key={slide.id}
                      className={`animate-promo-slide relative overflow-hidden rounded-xl sm:rounded-2xl border px-3 py-2 sm:px-4 sm:py-2.5 backdrop-blur-md transition-all duration-500 ${
                        isNewest
                          ? 'border-blue-400/45 bg-white/[0.08] shadow-[0_8px_28px_rgba(37,99,235,0.25)]'
                          : 'border-white/12 bg-white/[0.035] opacity-90'
                      }`}
                    >
                      {isNewest && (
                        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.08] to-transparent animate-shimmer-slow pointer-events-none" />
                      )}
                      <div className="relative flex items-center gap-2.5 sm:gap-3">
                        <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-gradient-to-br ${slide.accent} p-[1px] shrink-0 shadow-md`}>
                          <div className="w-full h-full rounded-[7px] sm:rounded-[11px] bg-[#0a0d1a]/90 flex items-center justify-center">
                            <IconComp className="w-4 h-4 text-white" />
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className={`text-[9px] font-black uppercase tracking-wider bg-gradient-to-r ${slide.accent} bg-clip-text text-transparent`}>
                            {slide.badge}
                          </div>
                          <div className="text-[11px] sm:text-xs md:text-sm font-extrabold text-white leading-snug">
                            {slide.headline}
                          </div>
                          <div className="text-[10px] text-slate-300/75 truncate hidden sm:block">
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

        {/* Creator Attribution & GitHub Pill Row (Visible on Mobile here) */}
        <div className="flex md:hidden flex-wrap items-center justify-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200 bg-rose-500/10 border border-rose-500/25 px-3.5 py-1.5 rounded-full shadow-sm backdrop-blur-md">
            <span>Made with</span>
            <span className="text-rose-500 animate-pulse text-sm">❤️</span>
            <span>by <strong className="text-white font-extrabold tracking-wide">Anand</strong></span>
          </div>

          <a
            href="https://github.com/anandgonaboyina"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 px-3.5 py-1.5 rounded-full transition-all hover:scale-105 shadow-sm group"
            title="Visit Anand's GitHub Profile"
          >
            <svg className="w-3.5 h-3.5 fill-sky-400 group-hover:rotate-12 transition-transform" viewBox="0 0 24 24">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
            </svg>
            <span>github.com/anandgonaboyina</span>
            <ExternalLink className="w-3 h-3 text-sky-400 opacity-70 group-hover:opacity-100" />
          </a>
        </div>
      </main>

      {/* 3. FULL-WIDTH BOTTOM PROGRESS & OFFLINE CONTROLS */}
      <footer className="relative z-10 w-full max-w-2xl mx-auto flex flex-col items-center">
        {/* Creator Attribution & GitHub Pill Row (Visible on Desktop here above the loading status text) */}
        <div className="hidden md:flex items-center justify-center gap-3 mb-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-rose-200 bg-rose-500/10 border border-rose-500/25 px-3.5 py-1.5 rounded-full shadow-sm backdrop-blur-md">
            <span>Made with</span>
            <span className="text-rose-500 animate-pulse text-sm">❤️</span>
            <span>by <strong className="text-white font-extrabold tracking-wide">Anand</strong></span>
          </div>

          <a
            href="https://github.com/anandgonaboyina"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 text-xs font-mono font-bold text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 px-3.5 py-1.5 rounded-full transition-all hover:scale-105 shadow-sm group"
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