'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  Flame,
  Globe,
  Layers,
  Lock,
  Menu,
  Monitor,
  MousePointerClick,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';

import ConfirmationModal from '@/components/ConfirmationModal';
import AuthForm from '@/components/auth/AuthForm';
import AuthModal from '@/components/auth/AuthModal';
import HeroProductPreview from '@/components/landing/HeroProductPreview';
import { preloadWallpaperSource } from '@/hooks';
import {
  OVERLAY_DASHBOARD_READY_KEY,
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
} from '@/lib/desktopOverlay';

const WINDOWS_INSTALLER_URL = 'https://github.com/anandgonaboyina';

const BENTO_FEATURES = [
  {
    id: 'workerw-engine',
    span: 'md:col-span-2',
    eyebrow: 'Windows Desktop Engine',
    title: 'Native Win32 WorkerW Wallpaper + Auto-Pause',
    description:
      'Turns your actual Windows 10/11 desktop into a live, interactive focus canvas directly behind desktop icons. Automatically pauses heavy video & blur loops the instant a full-screen window covers your desktop.',
    icon: Monitor,
    accent: 'text-sky-400',
    pill: 'Zero Lively Host Needed',
    bullets: ['Clean per-user %LOCALAPPDATA% install', 'Smart GPU/RAM occlusion detection', 'System Tray quick controls & Boot Launch'],
  },
  {
    id: 'floating-overlays',
    span: 'md:col-span-1',
    eyebrow: 'Always-On-Top Overlays',
    title: 'Floats Over VS Code & Chrome',
    description:
      'Your centered Focus Pill and GrindBot Companion stay visible over any active app using non-blocking click-through region masks.',
    icon: MousePointerClick,
    accent: 'text-indigo-400',
    pill: 'WS_EX_TOPMOST',
    bullets: ['Drop-down inline Timer & Stopwatch', 'Right-click radial quick launcher'],
  },
  {
    id: 'idle-squeeze',
    span: 'md:col-span-1',
    eyebrow: 'Idle Drift Guard',
    title: 'Away-From-Focus & Quote Squeeze',
    description:
      'Tracks cumulative time away from focus with wall-clock precision, surfaces custom or motivational time quotes, and supports spring-animated Squeeze snoozing.',
    icon: BellRing,
    accent: 'text-amber-400',
    pill: 'Date.now() Drift Clock',
    bullets: ['Cumulative drift never resets on snooze', 'Configurable interval & cooldown mins'],
  },
  {
    id: 'edge-notes',
    span: 'md:col-span-1',
    eyebrow: 'Free-Floating Workspace',
    title: 'Edge-Bubble LaTeX & Markdown Notes',
    description:
      'Write structured notes with live KaTeX math and PDF export. Drag to the top edge to maximize or snap to left/right screen edges into sleek Android-style bubbles.',
    icon: FileText,
    accent: 'text-purple-400',
    pill: 'KaTeX + Edge Snap',
    bullets: ['Persisted size, position & docked edge', 'Stays interactive over any window'],
  },
  {
    id: 'quests-analytics',
    span: 'md:col-span-1',
    eyebrow: 'Planning & Urgency',
    title: 'Quests, Timetables & Burnout Radar',
    description:
      'Organize Today/Tomorrow queues, multi-roadmap milestones, hour-by-hour timetables, consistency heatmaps, and live countdown deadlines in one unified hub.',
    icon: Layers,
    accent: 'text-emerald-400',
    pill: 'Heatmaps & Streaks',
    bullets: ['Day-Start morning routine check-ins', 'Custom ringtone + native Rust audio chime'],
  },
  {
    id: 'sync-security',
    span: 'md:col-span-2',
    eyebrow: 'Cloud, Squads & Privacy',
    title: 'Local-First Speed with Encrypted Cloud Sync',
    description:
      'Zero-latency local storage reconciles automatically with MongoDB across browser, mobile PWA, and Windows desktop. Includes live global leaderboards, shared Group Tasks, and a one-key Panic Wallpaper hotkey.',
    icon: Lock,
    accent: 'text-sky-300',
    pill: 'AES-256 Encrypted',
    bullets: ['Live GrindBoard rank & consistency streaks', 'Shared daily-reset squad tasks', 'Instant decoy wallpaper privacy hotkey'],
  },
];

const CAPABILITY_CHIPS = [
  'Time Left Today Clock',
  'Pomodoro + Stopwatch Intervals',
  'Native Windows Rust Alarm Fallback',
  'GrindBot Companion Skins',
  'Multi-Roadmap Builder',
  'Weekly Master Timetable',
  'PDF & Raw Note Export',
  'Burnout Radar & Smoothness Score',
  'Global Rank Leaderboard',
  '25-Minute Sandbox Demo',
];

const WEB_COMPARISON = [
  'Instant browser & mobile PWA access from anywhere',
  'Priority quests, Day-Start routines & Master Timetable',
  'Focus & Pomodoro timers with interval chimes',
  'LaTeX/Markdown notebooks, roadmaps & heatmaps',
  'Real-time AES-256 cloud sync, squads & leaderboards',
];

const DESKTOP_COMPARISON = [
  'Everything in the Web App, synced in real time',
  'Native Win32 WorkerW live video & interactive wallpaper',
  'Always-on-top Focus Pill & Companion over Chrome & VS Code',
  'System-wide cumulative Idle & Quote overlay alerts',
  'Edge-dockable floating notes, System Tray & auto-start',
];

export default function CloudLogin() {
  const router = useRouter();

  const [isMounted, setIsMounted] = useState(false);
  const [isDesktopExe, setIsDesktopExe] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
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
                Create and complete tasks in the <strong>Task Manager</strong>
              </li>
              <li>
                Write markdown-formatted notes in the <strong>Notes</strong> app
              </li>
              <li>
                Use the <strong>Timer</strong> and <strong>Stopwatch</strong> to track focus time
              </li>
              <li>Add countdowns and check deadlines</li>
              <li>
                Interact with the <strong>Groups</strong> and <strong>Global Chat</strong>
              </li>
              <li>Customize backgrounds and shortcuts in Settings</li>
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

  return (
    <main className="min-h-[100dvh] w-full bg-slate-950 text-slate-100 font-sans relative overflow-x-hidden selection:bg-sky-500/30 selection:text-white">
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
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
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

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('desktop-engine')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Desktop Engine
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('desktop-app')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Web vs. Desktop
            </button>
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
              target="_blank"
              rel="noopener noreferrer"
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
              className="md:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-800 bg-slate-950/95 px-4 py-3 flex flex-col gap-2 text-sm font-medium text-slate-300">
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="text-left py-2 px-2 rounded-lg hover:bg-slate-900 cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('desktop-engine')}
              className="text-left py-2 px-2 rounded-lg hover:bg-slate-900 cursor-pointer"
            >
              Desktop Engine
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('desktop-app')}
              className="text-left py-2 px-2 rounded-lg hover:bg-slate-900 cursor-pointer"
            >
              Web vs. Desktop
            </button>
            <a
              href={WINDOWS_INSTALLER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 py-2 px-2 rounded-lg text-sky-400 hover:bg-slate-900"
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
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-900/90 border border-slate-800 text-xs font-medium text-sky-300 shadow-sm mb-6">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>Web Command Center + Native Windows Wallpaper Engine</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.08]">
            Turn Your Desktop Into a{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 via-cyan-300 to-emerald-400">
              Distraction-Proof Focus Engine.
            </span>
          </h1>

          <p className="mt-5 text-base sm:text-lg text-slate-400 max-w-2xl leading-relaxed">
            Pair live daily countdown urgency, priority quests, and edge-snapping LaTeX notes with a
            native Windows desktop wallpaper and non-blocking always-on-top overlays that float
            above Chrome and VS Code.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3 w-full sm:w-auto">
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
              target="_blank"
              rel="noopener noreferrer"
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

          <p className="mt-5 text-xs font-medium text-slate-500 tracking-wide">
            Free Cloud Sync &nbsp;·&nbsp; Lightweight Per-User Windows Installer &nbsp;·&nbsp; Works
            Across Web &amp; Desktop
          </p>
        </div>

        <div className="mt-12 sm:mt-14 max-w-5xl mx-auto">
          <HeroProductPreview />
        </div>
      </section>

      {/* 3. CURATED FEATURES SHOWCASE (#features & #desktop-engine) */}
      <section
        id="features"
        className="relative z-10 border-t border-slate-800/80 bg-slate-950/60 py-16 sm:py-24"
      >
        <div id="desktop-engine" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-10 sm:mb-12">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold uppercase tracking-widest text-sky-400">
              <Cpu className="w-3.5 h-3.5" /> Built for Deep Execution
            </span>
            <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-white">
              Every tool you need to stay locked in—without app bloat.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-400 leading-relaxed">
              Designed cleanly for builders, students, and engineers who measure output in hours
              completed—not tabs left open.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {BENTO_FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <article
                  key={feat.id}
                  className={`${feat.span} rounded-2xl bg-slate-900/75 border border-slate-800 hover:border-slate-700 p-6 flex flex-col justify-between gap-5 transition-all backdrop-blur-sm`}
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
                      <li
                        key={b}
                        className="flex items-center gap-2 text-xs text-slate-300"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>

          {/* Deep Capability Strip */}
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
        </div>
      </section>

      {/* 4. WEB APP VS. WINDOWS WALLPAPER .EXE COMPARISON (#desktop-app) */}
      <section
        id="desktop-app"
        className="relative z-10 border-t border-slate-800/80 py-16 sm:py-24"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="text-xs font-mono font-semibold uppercase tracking-widest text-emerald-400">
              Web vs. Desktop Engine
            </span>
            <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-white">
              Start in your browser. Upgrade your OS with the Windows app.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-400">
              Use the same account across both surfaces. Everything syncs automatically.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Web App Column */}
            <div className="rounded-3xl bg-slate-900/70 border border-slate-800 p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-xs font-semibold text-emerald-300 mb-4">
                  <Globe className="w-3.5 h-3.5" /> Web App · Browser &amp; Mobile
                </div>
                <h3 className="text-2xl font-bold text-white">GrindBoard Web</h3>
                <p className="mt-2 text-sm text-slate-400">
                  Zero installation required. Open your workspace on Windows, macOS, Linux, or
                  mobile anytime.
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

            {/* Windows Desktop .exe Column */}
            <div className="rounded-3xl bg-gradient-to-b from-slate-900 via-slate-900/95 to-sky-950/30 border border-sky-500/40 p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-[0_0_50px_rgba(56,189,248,0.12)]">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-400/35 text-xs font-semibold text-sky-300 mb-4">
                  <Monitor className="w-3.5 h-3.5" /> Windows 10/11 · Native Tauri Engine
                </div>
                <h3 className="text-2xl font-bold text-white">GrindBoard Wallpaper (.exe)</h3>
                <p className="mt-2 text-sm text-slate-300">
                  Lightweight per-user installer (~12 MB) with zero UAC Admin prompts—embeds into
                  your desktop and floats over every window.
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
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-3.5 rounded-xl text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(56,189,248,0.3)] transition-all"
              >
                <Download className="w-4 h-4" />
                <span>Download Windows Installer (.exe)</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 5. BOTTOM CONVERSION BANNER */}
      <section className="relative z-10 border-t border-slate-800/80 py-16 sm:py-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950/40 border border-slate-800 p-8 sm:p-12 text-center flex flex-col items-center gap-6 shadow-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950 border border-slate-800 text-xs font-mono text-sky-400">
              <Flame className="w-3.5 h-3.5 text-orange-400" /> Ready to lock in?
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
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl text-sm font-semibold bg-slate-950 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-all"
              >
                <Download className="w-4 h-4 text-sky-400" />
                <span>Download for Windows</span>
              </a>
            </div>
          </div>
        </div>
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
            <span>Web Command Center &amp; Windows Wallpaper Engine</span>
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
