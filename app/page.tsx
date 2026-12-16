'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Cpu,
  Download,
  Flame,
  Globe,
  Lock,
  Maximize,
  Menu,
  Minimize,
  Monitor,
  Shield,
  Smartphone,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';

import ConfirmationModal from '@/components/ConfirmationModal';
import AuthForm from '@/components/auth/AuthForm';
import AuthModal from '@/components/auth/AuthModal';
import HeroProductPreview from '@/components/landing/HeroProductPreview';
import RevealOnScroll from '@/components/landing/RevealOnScroll';
import { preloadWallpaperSource } from '@/hooks';
import {
  OVERLAY_DASHBOARD_READY_KEY,
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
} from '@/lib/desktopOverlay';

const WINDOWS_INSTALLER_URL = '/downloads/GrindBoard-Wallpaper-Setup.exe';

const HERO_HEADLINES = [
  {
    lead: 'Grind Live Together in a',
    highlight: 'Global Focus Arena.',
  },
  {
    lead: 'Beat Yesterday With Real-Time',
    highlight: 'Shared Accountability.',
  },
  {
    lead: 'Turn Your Desktop Into a',
    highlight: 'Distraction-Proof Focus Engine.',
  },
  {
    lead: 'Lock In Daily Discipline With',
    highlight: 'Live Ranks & Quests.',
  },
];

const BENTO_FEATURES = [
  {
    id: 'global-leaderboard',
    span: 'md:col-span-2',
    eyebrow: 'Competitive Focus Arena',
    title: 'Beat Yesterday — Live Global Leaderboards & Focus Streaks',
    description:
      'Compete live against daily grinders across Today, This Week, and This Month views. Track 60-minute daily streaks, compare 7-day & last-week daily averages, and inspect friends’ wake-up and start-work accountability logs.',
    icon: Trophy,
    accent: 'text-amber-400',
    pill: 'Live Ranks + Streaks',
    bullets: [
      'Real-time rank updates as completed focus blocks log',
      'Optional custom alias so stats stay anonymous until you connect',
      'Visible Daily Avg, Streak, and Routine Wake/Work timestamps',
    ],
  },
  {
    id: 'focus-circles',
    span: 'md:col-span-1',
    eyebrow: 'Shared Accountability',
    title: 'Focus Circles & Midnight-Reset Squads',
    description:
      'Turn solitary work into real team accountability. Join Focus Circles, sync 3-tab group tasks in real time, and inspect friends’ live progress and weekly schedules.',
    icon: Users,
    accent: 'text-emerald-400',
    pill: 'Group Accountability',
    bullets: [
      'Group tasks auto-reset completion at midnight daily',
      'Public instant-join or private approval-only circles',
    ],
  },
  {
    id: 'grindbot-quests',
    span: 'md:col-span-1',
    eyebrow: 'GrindBot [ ! SYSTEM ! ]',
    title: 'Daily Quest Spotlight & Spaced Repetition',
    description:
      'Pick from 22 expressive companions showing your live Today Rank, daily #1 spotlight quest, weekday quests, and automatic 1→3→7→14→30d spaced-repetition revisions.',
    icon: Sparkles,
    accent: 'text-sky-400',
    pill: '22 Companions',
    bullets: [
      'Launch task-linked Focus Timers in one click',
      'Idle drift guard nudges you when focus hits zero',
    ],
  },
  {
    id: 'discipline-timetable',
    span: 'md:col-span-1',
    eyebrow: 'Discipline & Timing',
    title: 'Auto-Shifting Timetable & Idle Protection',
    description:
      'Adjust one slot duration and every downstream slot recalculates automatically. Built-in 2-hour Timer & 1-hour Stopwatch idle locks keep every logged hour honest.',
    icon: CalendarClock,
    accent: 'text-indigo-400',
    pill: '5m Validated Chunks',
    bullets: [
      'Morning Wake-Up & Start-Work accountability logs',
      'Calendar deadline warnings + countdown alerts',
    ],
  },
  {
    id: 'cloud-privacy',
    span: 'md:col-span-1',
    eyebrow: 'Cloud Sync & Privacy',
    title: 'AES-256 Encrypted Vault + Offline-First Speed',
    description:
      'Every timer tick, task, and timetable edit saves locally at 0ms latency and reconciles cleanly across PC, web, and mobile PWA—protected by a one-key Panic Privacy Shield.',
    icon: Lock,
    accent: 'text-emerald-300',
    pill: 'Offline-First + PWA',
    bullets: [
      'Keyboard Panic hotkey (or mobile Eye trigger)',
      'Instant JSON backup & cross-device restore',
    ],
  },
  {
    id: 'desktop-engine',
    span: 'md:col-span-2',
    eyebrow: 'Native Windows Engine',
    title: 'Win32 WorkerW Live Wallpaper + Always-On-Top Overlays',
    description:
      'Embeds GrindBoard directly behind your Windows 10/11 desktop icons with zero third-party host, pausing heavy video loops when maximized apps cover the screen. Keep your Focus Pill and GrindBot Companion floating over VS Code & Chrome via non-blocking overlays—with LaTeX/KaTeX notes, roadmaps, and quote nudges ready whenever you need them.',
    icon: Monitor,
    accent: 'text-sky-400',
    pill: 'Zero-Lag Auto-Pause',
    bullets: [
      'Lightweight per-user installer (~12 MB) — no Admin UAC prompt',
      'System Tray quick toggles, native audio chime fallback & Boot Launch',
      'Includes free-floating edge-dockable LaTeX notes & roadmap planner on tap',
    ],
  },
];

const CAPABILITY_CHIPS = [
  'Global Focus Leaderboard',
  'Collaborative Focus Circles',
  'Wake-Up & Start-Work Logs',
  '22 GrindBot Hero Forms',
  'Spaced-Repetition Quests',
  'Auto-Calculating Timetable',
  'Calendar Deadline Locks',
  'Focus & Panic Privacy Shield',
  'LaTeX / KaTeX + PDF Notes',
  'Native Windows WorkerW App',
];

const WEB_COMPARISON = [
  'Instant access on Chrome, Safari, Edge & installable Mobile PWA',
  'Global Leaderboard (Today/Week/Month) & live focus streaks',
  'Shared Focus Circles, daily-reset Group Tasks & Friend stats',
  'Daily Wake-Up accountability logs, Timetables & Quest planner',
  'Offline-first 0ms speed with AES-256 encrypted MongoDB sync',
];

const DESKTOP_COMPARISON = [
  'Everything in the Web Arena, synced in real time across devices',
  'Native Win32 WorkerW interactive desktop wallpaper (no Lively needed)',
  'Smart occlusion auto-pause saves GPU/RAM under maximized apps',
  'Always-on-top Focus Pill & GrindBot over VS Code and Chrome',
  '3-screen per-user installer, System Tray controls & Windows auto-start',
];

type NavSectionId = 'features' | 'mobile-preview' | 'desktop-engine' | 'desktop-app';

const NAV_ITEMS: { id: NavSectionId; label: string }[] = [
  { id: 'features', label: 'Features' },
  { id: 'desktop-engine', label: 'Desktop Engine' },
  { id: 'mobile-preview', label: 'Mobile Preview' },
  { id: 'desktop-app', label: 'Web vs. Desktop' },
];

export default function CloudLogin() {
  const router = useRouter();

  const [isMounted, setIsMounted] = useState(false);
  const [isDesktopExe, setIsDesktopExe] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [headlineIndex, setHeadlineIndex] = useState(0);
  const [activeSection, setActiveSection] = useState<NavSectionId | null>(null);
  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const promoVideoRef = useRef<HTMLVideoElement>(null);
  const scrollLockRef = useRef<{
    id: NavSectionId | null;
    targetTop: number;
    expiresAt: number;
  } | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [showDemoModal, setShowDemoModal] = useState(false);
  const [demoAuthData, setDemoAuthData] = useState<{
    token: string;
    username: string;
    demoSeed?: {
      deadlines: any[];
      countdowns: any[];
      tasks: any[];
      notes: any[];
      todayStr: string;
    };
  } | null>(null);

  // Rotate hero headline automatically every 3.8s
  useEffect(() => {
    const id = setInterval(() => {
      setHeadlineIndex((prev) => (prev + 1) % HERO_HEADLINES.length);
    }, 3800);
    return () => clearInterval(id);
  }, []);

  // Ensure promo video plays muted smoothly on mount
  useEffect(() => {
    if (promoVideoRef.current && !isDesktopExe) {
      promoVideoRef.current.defaultMuted = true;
      promoVideoRef.current.muted = true;
      promoVideoRef.current.play().catch(() => {});
    }
  }, [isMounted, isDesktopExe]);

  // Lock body scroll & close expanded video with Escape
  useEffect(() => {
    if (!isVideoExpanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsVideoExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [isVideoExpanded]);

  // Scroll-spy tracking across sections (monotonic top-to-bottom order + click lock)
  useEffect(() => {
    if (typeof window === 'undefined' || isDesktopExe) return;

    const updateActiveSection = () => {
      const lock = scrollLockRef.current;
      if (lock) {
        if (Math.abs(window.scrollY - lock.targetTop) <= 6 || Date.now() >= lock.expiresAt) {
          scrollLockRef.current = null;
        } else {
          return;
        }
      }

      if (window.scrollY < 160) {
        setActiveSection((prev) => (prev === null ? prev : null));
        return;
      }

      const atBottom =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;
      if (atBottom) {
        const lastId = NAV_ITEMS[NAV_ITEMS.length - 1].id;
        setActiveSection((prev) => (prev === lastId ? prev : lastId));
        return;
      }

      const triggerY = 160;
      let current: NavSectionId | null = null;
      for (const item of NAV_ITEMS) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= triggerY) {
          current = item.id;
        }
      }
      setActiveSection((prev) => (prev === current ? prev : current));
    };

    let rafPending = false;
    const onScroll = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        updateActiveSection();
      });
    };

    const onScrollEnd = () => {
      scrollLockRef.current = null;
      updateActiveSection();
    };

    updateActiveSection();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scrollend', onScrollEnd, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scrollend', onScrollEnd);
    };
  }, [isDesktopExe]);

  useEffect(() => {
    setIsMounted(true);
    const inTauri =
      (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) ||
      isTauriDesktop();
    setIsDesktopExe(inTauri);

    router.prefetch('/dashboard');
    const token = localStorage.getItem('dashboard_token');
    const syncToken = localStorage.getItem('dashboard_sync_token');
    const role = localStorage.getItem('dashboard_role');

    if (token && token !== 'null') {
      if (role === 'admin') {
        router.push('/admin');
        return;
      } else if (syncToken && syncToken !== 'null') {
        router.push('/dashboard');
        return;
      } else {
        localStorage.removeItem('dashboard_token');
        localStorage.removeItem('dashboard_role');
        localStorage.removeItem('dashboard_username');
      }
    }

    if (!inTauri && typeof window !== 'undefined' && window.location.search.includes('mode=register')) {
      setAuthModalMode('register');
      setAuthModalOpen(true);
    }

    // Ensure overlay stays hidden/closed while unauthenticated on /
    localStorage.removeItem(OVERLAY_DASHBOARD_READY_KEY);
    broadcastOverlayMessage({ type: 'DASHBOARD_READY_CHANGED', ready: false });
    if (inTauri) {
      void tauriInvoke('set_overlay_dashboard_ready', { ready: false });
    }
  }, [router]);

  const openAuthModal = (mode: 'login' | 'register') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
    setMobileNavOpen(false);
  };

  const scrollToSection = (id: NavSectionId) => {
    setMobileNavOpen(false);
    setActiveSection(id);
    const el = document.getElementById(id);
    if (!el) return;
    const navOffset = 84;
    const maxTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const top = Math.min(
      maxTop,
      Math.max(0, el.getBoundingClientRect().top + window.scrollY - navOffset),
    );
    scrollLockRef.current = { id, targetTop: top, expiresAt: Date.now() + 950 };
    window.scrollTo({ top, behavior: 'smooth' });
  };

  const handleDemoLogin = async () => {
    setShowDemoModal(true);
    setIsLoading(true);
    preloadWallpaperSource('/wallpapers/naruto.webp');
    preloadWallpaperSource('/wallpapers/defaultWallpaper2.jpeg');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isDemo: true }),
      });
      const data = await res.json();

      if (res.ok && data.token) {
        setDemoAuthData({
          token: data.token,
          username: data.username,
          demoSeed: data.demoSeed,
        });
      } else {
        setShowDemoModal(false);
      }
    } catch {
      setShowDemoModal(false);
    } finally {
      setIsLoading(false);
    }
  };

  const renderDemoModal = () => (
    <ConfirmationModal
      isOpen={showDemoModal}
      onClose={() => {
        const myAppKeys = ['theme', 'user_session', 'userSettings', 'dashboardLayout'];
        myAppKeys.forEach((key) => localStorage.removeItem(key));
        setShowDemoModal(false);
      }}
      isLoading={isLoading}
      confirmDisabled={!demoAuthData}
      onConfirm={() => {
        if (demoAuthData) {
          const seed = demoAuthData.demoSeed;
          const demoState = {
            state: {
              wallpaper: '/wallpapers/naruto.webp',
              bgIndex: 1,
              peekModeWallpaper: '/wallpapers/defaultWallpaper2.jpeg',
              panicWallpaperSwitch: true,
              customDesktopWallpapers: [
                '/wallpapers/naruto.webp',
                '/wallpapers/defaultWallpaper2.jpeg',
              ],
              activeDesktopCustomIndex: 0,
              deadlines: seed?.deadlines || [],
              countdowns: seed?.countdowns || [],
              isHidden: false,
              isPanicHidden: false,
            },
            version: 0,
          };
          localStorage.setItem('dashboard-storage', JSON.stringify(demoState));
          if (seed?.tasks) {
            localStorage.setItem(
              'tasks-storage',
              JSON.stringify({
                state: {
                  tasks: seed.tasks,
                  tomorrowTasks: [],
                  tasksDate: seed.todayStr,
                  lastModified: Date.now(),
                },
                version: 0,
              }),
            );
          }
          if (seed?.notes) {
            localStorage.setItem(
              'notes-storage',
              JSON.stringify({
                state: {
                  notes: seed.notes,
                  activeNoteId: seed.notes[0]?.id || null,
                  lastModified: Date.now(),
                },
                version: 0,
              }),
            );
          }
          localStorage.removeItem('dashboard_last_modified');
          localStorage.setItem('dashboard_token', demoAuthData.token);
          localStorage.setItem('dashboard_sync_token', demoAuthData.token);
          localStorage.setItem('dashboard_username', demoAuthData.username);
          localStorage.setItem('demo_session_start', Date.now().toString());
          localStorage.removeItem('dashboard_role');
          try {
            sessionStorage.setItem('grindboard_instant_demo', '1');
          } catch {}
          router.push('/dashboard');
        }
      }}
      title="Welcome to the Demo!"
      message={
        <div className="flex flex-col gap-4 text-sm mt-2">
          {isLoading ? (
            <p className="font-semibold text-emerald-500 animate-pulse">
              Provisioning your demo environment...
            </p>
          ) : (
            <p className="font-semibold text-emerald-500">Demo environment is ready!</p>
          )}
          <p className="opacity-90">
            You&apos;re about to explore the app using demo credentials. You will be automatically
            logged out when the <strong>25-minute</strong> demo period expires.
          </p>
          <div className="opacity-80">
            <p className="font-bold mb-2">Here is what you can do:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                Create and complete tasks in the <strong>Task Manager</strong> and{' '}
                <strong>Focus Circles</strong>
              </li>
              <li>
                Track your rank live on the <strong>Global Leaderboard</strong>
              </li>
              <li>
                Use the <strong>Timer</strong>, <strong>Timetable</strong>, and{' '}
                <strong>GrindBot Quests</strong>
              </li>
              <li>Add countdowns, deadlines, and daily routine logs</li>
              <li>Customize wallpapers, audio alerts, and shortcuts in Settings</li>
            </ul>
          </div>
          <p className="text-xs opacity-60 italic mt-2">
            Note: Changes made in demo mode will not be permanently saved.
          </p>
        </div>
      }
      hideCancel={true}
      confirmText={isLoading ? 'Setting up...' : "Understood, Let's Go!"}
    />
  );

  // Inside installed Tauri Windows .exe: render centered Auth card only (no marketing page or Download CTAs)
  if (isMounted && isDesktopExe) {
    return (
      <main className="min-h-[100dvh] w-full bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{
            background:
              'radial-gradient(680px circle at 25% 20%, rgba(56, 189, 248, 0.14), transparent 60%), radial-gradient(640px circle at 80% 80%, rgba(16, 185, 129, 0.10), transparent 60%)',
          }}
        />
        <div className="relative z-10 w-full max-w-[430px] flex flex-col gap-4">
          <div className="flex items-center justify-center gap-2.5 mb-1">
            <img
              src="/icon.png"
              alt="GrindBoard Wallpaper"
              className="w-9 h-9 rounded-xl border border-slate-700 object-cover shadow-lg"
            />
            <div className="text-left">
              <div className="text-base font-bold tracking-tight text-white leading-none">
                GrindBoard Wallpaper
              </div>
              <div className="text-[11px] text-sky-400 font-mono mt-1">
                Windows Desktop Command Center
              </div>
            </div>
          </div>

          <AuthForm initialMode="login" variant="card" />

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={isLoading}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-emerald-400 hover:text-emerald-300 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isLoading ? 'Preparing Demo...' : 'Explore 25m Live Demo Mode'}</span>
          </button>
        </div>

        {renderDemoModal()}
      </main>
    );
  }

  const activeHeadline = HERO_HEADLINES[headlineIndex];

  return (
    <main className="min-h-[100dvh] w-full bg-slate-950 text-slate-100 font-sans relative overflow-x-clip selection:bg-sky-500/30 selection:text-white">
      <style>{`
        @keyframes gbHeadlineSwap {
          0% {
            opacity: 0;
            transform: translateY(12px) scale(0.985);
            filter: blur(4px);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
            filter: blur(0px);
          }
        }
        @keyframes gbRevealUp {
          0% {
            opacity: 0;
            transform: translateY(16px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .gb-headline-swap {
          animation: gbHeadlineSwap 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .gb-reveal-1 {
          animation: gbRevealUp 0.55s cubic-bezier(0.22, 1, 0.36, 1) 40ms both;
        }
        .gb-reveal-2 {
          animation: gbRevealUp 0.6s cubic-bezier(0.22, 1, 0.36, 1) 120ms both;
        }
        .gb-reveal-3 {
          animation: gbRevealUp 0.65s cubic-bezier(0.22, 1, 0.36, 1) 200ms both;
        }
        .gb-reveal-4 {
          animation: gbRevealUp 0.7s cubic-bezier(0.22, 1, 0.36, 1) 280ms both;
        }
        @media (prefers-reduced-motion: reduce) {
          .gb-headline-swap, .gb-reveal-1, .gb-reveal-2, .gb-reveal-3, .gb-reveal-4 {
            animation: none !important;
          }
        }
      `}</style>

      {/* Ambient Radial Lighting */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(900px circle at 18% 8%, rgba(56, 189, 248, 0.14), transparent 58%), radial-gradient(800px circle at 85% 22%, rgba(16, 185, 129, 0.10), transparent 58%), radial-gradient(750px circle at 50% 88%, rgba(59, 130, 246, 0.08), transparent 60%)',
          }}
        />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(148,163,184,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.03)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_center,black_45%,transparent_85%)]" />
      </div>

      {/* 1. STICKY GLASS NAVBAR */}
      <header className="sticky top-0 inset-x-0 z-50 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              scrollLockRef.current = { id: null, targetTop: 0, expiresAt: Date.now() + 950 };
              setActiveSection(null);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2.5 text-left cursor-pointer group shrink-0"
          >
            <img
              src="/icon.png"
              alt="GrindBoard Logo"
              className="w-8 h-8 rounded-xl border border-slate-700/80 object-cover shadow-md group-hover:border-sky-400/60 transition-colors"
            />
            <span className="text-base sm:text-lg font-bold tracking-tight text-white">
              GrindBoard
            </span>
          </button>

          <nav aria-label="Section navigation" className="hidden lg:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className={`relative py-1.5 transition-colors cursor-pointer ${
                    isActive ? 'text-sky-400 font-semibold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && (
                    <span className="absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full bg-sky-400" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-slate-900 border border-transparent hover:border-slate-800 transition-all cursor-pointer"
            >
              Sign In
            </button>

            <a
              href={WINDOWS_INSTALLER_URL}
              download="GrindBoard-Wallpaper-Setup.exe"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 transition-all"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span>Download .exe</span>
            </a>

            <button
              type="button"
              onClick={() => openAuthModal('register')}
              className="px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs sm:text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.28)] transition-all cursor-pointer active:scale-[0.98]"
            >
              Get Started
            </button>

            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="lg:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile & Tablet Nav Drawer */}
        {mobileNavOpen && (
          <div className="lg:hidden border-t border-slate-800 bg-slate-950/95 px-4 py-3 flex flex-col gap-1.5 text-sm font-medium">
            {NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className={`text-left py-2 px-3 rounded-lg transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-400/30 font-semibold'
                      : 'text-slate-300 hover:bg-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
            <a
              href={WINDOWS_INSTALLER_URL}
              download="GrindBoard-Wallpaper-Setup.exe"
              className="inline-flex items-center gap-2 py-2 px-3 rounded-lg text-sky-400 hover:bg-slate-900"
            >
              <Download className="w-4 h-4" />
              <span>Download Windows App (.exe)</span>
            </a>
          </div>
        )}
      </header>

      {/* 2. HERO SECTION */}
      <section className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 lg:pt-20 pb-16 sm:pb-24">
        <div className="max-w-4xl mx-auto text-center flex flex-col items-center">
          <div className="gb-reveal-1 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-900/90 border border-slate-800 text-xs font-medium text-sky-300 shadow-sm mb-6">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>Global Accountability Hub + Native Windows Wallpaper Engine</span>
          </div>

          {/* Fixed-height animated rotating hero headline */}
          <div className="gb-reveal-2 w-full min-h-[82px] sm:min-h-[118px] lg:min-h-[136px] flex items-center justify-center">
            <h1
              key={headlineIndex}
              className="gb-headline-swap text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.08]"
            >
              {activeHeadline.lead}{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 via-cyan-300 to-emerald-400">
                {activeHeadline.highlight}
              </span>
            </h1>
          </div>

          <p className="gb-reveal-2 mt-5 text-base sm:text-lg text-slate-400 max-w-2xl leading-relaxed">
            Grind alongside a global community of builders and students. Track live leaderboards,
            daily wake-up accountability, Focus Circles, and quests—unified with a Windows desktop
            engine that floats cleanly over Chrome and VS Code.
          </p>

          <div className="gb-reveal-3 mt-8 flex flex-wrap items-center justify-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => openAuthModal('register')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_0_32px_rgba(56,189,248,0.35)] transition-all cursor-pointer active:scale-[0.98]"
            >
              <span>Start Focusing Free</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <a
              href={WINDOWS_INSTALLER_URL}
              download="GrindBoard-Wallpaper-Setup.exe"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white border border-slate-700 hover:border-slate-600 transition-all"
            >
              <Download className="w-4 h-4 text-sky-400" />
              <span>Download for Windows (.exe)</span>
            </a>

            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={isLoading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl text-sm font-semibold text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 border border-emerald-500/25 transition-all cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isLoading ? 'Loading Sandbox...' : 'Explore Live Demo'}</span>
            </button>
          </div>

          <p className="gb-reveal-3 mt-5 text-xs font-medium text-slate-500 tracking-wide">
            AES-256 Cloud Sync &nbsp;·&nbsp; Offline-First Web &amp; PWA &nbsp;·&nbsp; Lightweight
            Per-User Windows Installer
          </p>
        </div>

        <div className="gb-reveal-4 mt-12 sm:mt-14 max-w-5xl mx-auto">
          <HeroProductPreview />
        </div>
      </section>

      {/* 3. CURATED FEATURES SHOWCASE (#features & #desktop-engine) */}
      <section
        id="features"
        className="scroll-mt-24 relative z-10 border-t border-slate-800/80 bg-slate-950/60 py-16 sm:py-24"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="max-w-2xl mb-10 sm:mb-12">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold uppercase tracking-widest text-sky-400">
              <Cpu className="w-3.5 h-3.5" /> Core Philosophy &amp; Capabilities
            </span>
            <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-white">
              One unified focus arena—built to beat yesterday.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-400 leading-relaxed">
              Every system inside GrindBoard reinforces real daily execution: live peer momentum,
              honest focus logs, structured timetables, and ambient desktop immersion.
            </p>
          </RevealOnScroll>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {BENTO_FEATURES.map((feat, idx) => {
              const Icon = feat.icon;
              const isDesktopEngineCard = feat.id === 'desktop-engine';
              return (
                <RevealOnScroll
                  key={feat.id}
                  delayMs={idx * 70}
                  className={`${feat.span} ${isDesktopEngineCard ? 'scroll-mt-24' : ''}`}
                >
                  <article
                    id={isDesktopEngineCard ? 'desktop-engine' : undefined}
                    className={`h-full rounded-2xl bg-slate-900/75 border border-slate-800 hover:border-slate-700 p-6 flex flex-col justify-between gap-5 transition-all backdrop-blur-sm ${
                      isDesktopEngineCard ? 'scroll-mt-24' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-9 h-9 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center">
                            <Icon className={`w-4 h-4 ${feat.accent}`} />
                          </div>
                          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                            {feat.eyebrow}
                          </span>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-950 border border-slate-800 text-slate-300">
                          {feat.pill}
                        </span>
                      </div>

                      <h3 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                        {feat.title}
                      </h3>
                      <p className="mt-2 text-sm text-slate-400 leading-relaxed">
                        {feat.description}
                      </p>
                    </div>

                    <ul className="space-y-1.5 pt-4 border-t border-slate-800/80">
                      {feat.bullets.map((b) => (
                        <li key={b} className="flex items-center gap-2 text-xs text-slate-300">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                </RevealOnScroll>
              );
            })}
          </div>

          {/* Deep Capability Strip */}
          <RevealOnScroll delayMs={120}>
            <div className="mt-8 rounded-2xl bg-slate-900/50 border border-slate-800/80 p-4 sm:p-5 flex flex-wrap items-center gap-2 justify-center">
              {CAPABILITY_CHIPS.map((chip) => (
                <span
                  key={chip}
                  className="px-3 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-xs font-medium text-slate-300"
                >
                  {chip}
                </span>
              ))}
            </div>
          </RevealOnScroll>
        </div>
      </section>

      {/* 4. MOBILE PWA & CONTINUITY SHOWCASE (#mobile-preview: video LEFT on desktop, BOTTOM on mobile) */}
      <section
        id="mobile-preview"
        className="scroll-mt-24 relative z-10 border-t border-slate-800/80 py-16 sm:py-24"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            {/* LEFT ON DESKTOP (lg:order-1), BOTTOM ON MOBILE (order-2) */}
            <RevealOnScroll className="lg:col-span-7 order-2 lg:order-1">
              <div
                className={
                  isVideoExpanded
                    ? 'fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-xl p-4 sm:p-8 flex flex-col items-center justify-center'
                    : 'rounded-2xl sm:rounded-3xl bg-slate-900/80 border border-slate-800 p-3 sm:p-4 shadow-[0_24px_70px_rgba(0,0,0,0.65)]'
                }
              >
                {isVideoExpanded && (
                  <button
                    type="button"
                    onClick={() => setIsVideoExpanded(false)}
                    aria-label="Close mobile intro video"
                    className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2.5 rounded-full bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 cursor-pointer z-10"
                  >
                    <X className="w-5 h-5" />
                  </button>
                )}

                <div className="flex items-center justify-between gap-3 px-1 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-200">
                      GrindBoard Mobile Intro
                    </span>
                  </div>
                  {!isVideoExpanded && (
                    <button
                      type="button"
                      onClick={() => setIsVideoExpanded(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-colors cursor-pointer"
                    >
                      <Maximize className="w-3.5 h-3.5 text-sky-400" />
                      <span>Expand</span>
                    </button>
                  )}
                </div>

                <div
                  onClick={() => setIsVideoExpanded((v) => !v)}
                  className={`relative overflow-hidden border border-slate-800 bg-slate-950 cursor-pointer group ${
                    isVideoExpanded
                      ? 'w-full max-w-5xl max-h-[82dvh] rounded-2xl'
                      : 'w-full aspect-video rounded-xl sm:rounded-2xl'
                  }`}
                >
                  {isMounted && (
                    <video
                      ref={promoVideoRef}
                      src="/branding/grindboard-mobile-app-promo.mp4"
                      preload="metadata"
                      autoPlay
                      loop
                      muted
                      playsInline
                      controls={isVideoExpanded}
                      className={`w-full h-full ${isVideoExpanded ? 'object-contain' : 'object-cover'}`}
                    />
                  )}
                  <div className="absolute bottom-3 right-3 p-2 rounded-xl bg-slate-950/80 border border-slate-700/80 text-white opacity-90 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                    {isVideoExpanded ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </div>
                </div>
              </div>
            </RevealOnScroll>

            {/* RIGHT ON DESKTOP (lg:order-2), TOP ON MOBILE (order-1) */}
            <RevealOnScroll delayMs={90} className="lg:col-span-5 order-1 lg:order-2 flex flex-col gap-4">
              <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-xs font-mono font-semibold text-emerald-300">
                <Smartphone className="w-3.5 h-3.5" /> Installable Mobile PWA
              </div>

              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
                Start focus on your PC.{' '}
                <span className="text-slate-400">Track accountability in your pocket.</span>
              </h2>

              <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                Install GrindBoard straight to Android or iOS from your browser—zero app store
                needed. Check squad leaderboards, log wake-up times, run focus timers offline, and
                keep your entire schedule synced in real time.
              </p>

              <div className="grid grid-cols-3 gap-2.5 pt-2">
                <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                  <div className="text-sm sm:text-base font-bold text-white font-mono">AES-256</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Encrypted sync</div>
                </div>
                <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                  <div className="text-sm sm:text-base font-bold text-emerald-400 font-mono">0ms</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Offline cache</div>
                </div>
                <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3">
                  <div className="text-sm sm:text-base font-bold text-sky-400 font-mono">Live</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Squad ranks</div>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </div>
      </section>

      {/* 5. WEB APP VS. WINDOWS WALLPAPER .EXE COMPARISON (#desktop-app) */}
      <section
        id="desktop-app"
        className="scroll-mt-24 relative z-10 border-t border-slate-800/80 py-16 sm:py-24"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll className="text-center max-w-2xl mx-auto mb-12">
            <span className="text-xs font-mono font-semibold uppercase tracking-widest text-emerald-400">
              Web vs. Desktop Engine
            </span>
            <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-white">
              Start in your browser. Upgrade your OS with the Windows app.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-400">
              Use one encrypted account across Mobile PWA, Browser, and Windows Desktop.
            </p>
          </RevealOnScroll>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Web App Column */}
            <RevealOnScroll delayMs={60}>
              <div className="h-full rounded-3xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-xs font-semibold text-emerald-300 mb-4">
                    <Globe className="w-3.5 h-3.5" /> Web App · Browser &amp; Mobile PWA
                  </div>
                  <h3 className="text-2xl font-bold text-white">GrindBoard Web</h3>
                  <p className="mt-2 text-sm text-slate-400">
                    Zero installation required. Compete on leaderboards, update tasks, and track
                    focus on any device.
                  </p>

                  <ul className="mt-6 space-y-3">
                    {WEB_COMPARISON.map((item) => (
                      <li key={item} className="flex items-start gap-2.5 text-sm text-slate-200">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="w-full py-3 rounded-xl text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition-all cursor-pointer"
                >
                  Create Free Web Account
                </button>
              </div>
            </RevealOnScroll>

            {/* Windows Desktop .exe Column */}
            <RevealOnScroll delayMs={140}>
              <div className="h-full rounded-3xl bg-gradient-to-b from-slate-900 via-slate-900/95 to-sky-950/30 border border-sky-500/40 p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-[0_0_50px_rgba(56,189,248,0.12)]">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-400/35 text-xs font-semibold text-sky-300 mb-4">
                    <Monitor className="w-3.5 h-3.5" /> Windows 10/11 · Native Tauri Engine
                  </div>
                  <h3 className="text-2xl font-bold text-white">GrindBoard Wallpaper (.exe)</h3>
                  <p className="mt-2 text-sm text-slate-300">
                    Lightweight per-user installer (~12 MB) with zero Admin popups—embeds into your
                    Windows desktop and floats above active apps.
                  </p>

                  <ul className="mt-6 space-y-3">
                    {DESKTOP_COMPARISON.map((item) => (
                      <li key={item} className="flex items-start gap-2.5 text-sm text-slate-100">
                        <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <a
                  href={WINDOWS_INSTALLER_URL}
                  download="GrindBoard-Wallpaper-Setup.exe"
                  className="w-full py-3.5 rounded-xl text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(56,189,248,0.3)] transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Windows Installer (.exe)</span>
                </a>
              </div>
            </RevealOnScroll>
          </div>
        </div>
      </section>

      {/* 6. BOTTOM CONVERSION BANNER */}
      <section className="relative z-10 border-t border-slate-800/80 py-16 sm:py-20">
        <RevealOnScroll className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950/40 border border-slate-800 p-8 sm:p-12 text-center flex flex-col items-center gap-6 shadow-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950 border border-slate-800 text-xs font-mono text-sky-400">
              <Flame className="w-3.5 h-3.5 text-orange-400" /> Ready to beat yesterday?
            </div>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white max-w-2xl">
              Stop losing hours to invisible drift. Lock in today&apos;s quests.
            </h2>
            <div className="flex flex-wrap items-center justify-center gap-3 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_0_28px_rgba(56,189,248,0.32)] transition-all cursor-pointer"
              >
                <span>Create Free Account</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href={WINDOWS_INSTALLER_URL}
                download="GrindBoard-Wallpaper-Setup.exe"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-all"
              >
                <Download className="w-4 h-4 text-sky-400" />
                <span>Download for Windows</span>
              </a>
            </div>
          </div>
        </RevealOnScroll>
      </section>

      {/* CLEAN FOOTER */}
      <footer className="relative z-10 border-t border-slate-800/80 bg-slate-950/90 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon.png"
              alt="GrindBoard"
              className="w-5 h-5 rounded-md border border-slate-800 object-cover"
            />
            <span className="font-bold text-slate-200">GrindBoard</span>
            <span className="text-slate-700">·</span>
            <span>Global Focus Arena &amp; Windows Wallpaper Engine</span>
          </div>

          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-emerald-400/90 font-mono">
              <Shield className="w-3.5 h-3.5" /> AES-256 Encrypted Sync
            </span>
            <span className="text-slate-700">·</span>
            <a
              href="https://github.com/anandgonaboyina"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-sky-400 transition-colors font-medium"
            >
              Built by <strong className="text-slate-200">@anandgonaboyina</strong>
            </a>
          </div>
        </div>
      </footer>

      {/* On-Demand Auth Modal */}
      <AuthModal
        isOpen={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
        onTryDemo={handleDemoLogin}
        demoLoading={isLoading}
      />

      {renderDemoModal()}
    </main>
  );
}
