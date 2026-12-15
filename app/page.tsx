'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  Shield,
  ChevronDown,
  Maximize,
  Minimize,
  X,
  Download,
  Monitor,
  Sparkles,
  CheckCircle2,
  ArrowUpRight,
  Layers,
  Play,
} from 'lucide-react';

import FeatureCarousel from '@/components/landing/FeatureCarousel';
import FeatureShowcase from '@/components/landing/FeatureShowcase';
import ConfirmationModal from '@/components/ConfirmationModal';
import AuthForm from '@/components/auth/AuthForm';
import { useIsMobile, preloadWallpaperSource } from '@/hooks';
import {
  OVERLAY_DASHBOARD_READY_KEY,
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
} from '@/lib/desktopOverlay';

export default function CloudLogin() {
  const router = useRouter();
  const isMobileView = useIsMobile(769);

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

  // -- Video Expand State & Hydration Fix ---
  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  // --- Animated Business Taglines ---
  const taglines = [
    "The Ultimate Dashboard for Deep Work.",
    "Outwork Your Rivals in Real-Time.",
    "Take Absolute Control of Your Schedule.",
    "Chase Yourself Every Day and Own Your Pace.",
    "Crush Your Daily Rhythm and Outwork Yesterday.",
    "Master Your Focus, Month by Month, Day by Day.",
    "The Ultimate Engine to Measure and Beat Your Best Self.",
    "Build Relentless Discipline and Dominate Your Schedule.",
    "Your Personalized Productivity Hub.",
    "Manifest Your Biggest Ambitions."
  ];

  const [taglineIndex, setTaglineIndex] = useState(0);

  // Prevent background scrolling when video is expanded
  useEffect(() => {
    setIsMounted(true);
    if (isVideoExpanded) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = 'unset'; };
  }, [isVideoExpanded]);

  useEffect(() => {
    const interval = setInterval(() => {
      setTaglineIndex((prev) => (prev + 1) % taglines.length);
    }, 3500);
    return () => clearInterval(interval);
  }, [taglines.length]);

  useEffect(() => {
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

    // Ensure overlay stays hidden/closed while unauthenticated on the login page
    localStorage.removeItem(OVERLAY_DASHBOARD_READY_KEY);
    broadcastOverlayMessage({ type: 'DASHBOARD_READY_CHANGED', ready: false });
    if (isTauriDesktop()) {
      void tauriInvoke('set_overlay_dashboard_ready', { ready: false });
    }
  }, [router]);

  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.defaultMuted = true;
      videoRef.current.muted = true;
      videoRef.current.play().catch((err) => {
        console.warn("Autoplay blocked or failed:", err);
      });
    }
  }, [isMounted]);

  const handleDemoLogin = async () => {
    setShowDemoModal(true);
    setIsLoading(true);
    preloadWallpaperSource('/wallpapers/naruto.webp');
    preloadWallpaperSource('/wallpapers/defaultWallpaper2.jpeg');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isDemo: true })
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
    } catch (err) {
      setShowDemoModal(false);
    } finally {
      setIsLoading(false);
    }
  };

  // Visual-only: quick-scan chips under the headline
  const highlights = ['Task Manager', 'Notes', 'Focus Timer', 'Deadlines', 'Groups & Chat'];

  // Compact mobile clearance (pl-8 pr-2.5) so text gets maximum width while clearing the left scroll rail
  const container = 'w-full max-w-[1440px] mx-auto pl-8 pr-2.5 sm:pl-11 sm:pr-6 md:pl-14 md:pr-8 lg:pl-16 lg:pr-12 xl:px-20';

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <main className="text-white font-sans relative w-full h-[100dvh] overflow-x-hidden overflow-y-auto custom-scrollbar selection:bg-blue-500/40">

      <style dangerouslySetInnerHTML={{
        __html: `
        @keyframes text-shimmer {
          0% { background-position: -200% center; }
          100% { background-position: 200% center; }
        }
        @keyframes slide-in-left {
          0% { opacity: 0; transform: translateX(-28px); }
          100% { opacity: 1; transform: translateX(0); }
        }
        @keyframes slide-in-down {
          0% { opacity: 0; transform: translateY(-18px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        @keyframes slide-in-up {
          0% { opacity: 0; transform: translateY(18px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        @keyframes cta-shine {
          0% { transform: translateX(-120%) skewX(-20deg); }
          55%, 100% { transform: translateX(260%) skewX(-20deg); }
        }
        @keyframes demo-glow {
          0%, 100% { box-shadow: 0 0 18px rgba(16, 185, 129, 0.32), 0 0 0 0 rgba(16, 185, 129, 0.35); }
          50% { box-shadow: 0 0 30px rgba(16, 185, 129, 0.58), 0 0 0 5px rgba(16, 185, 129, 0); }
        }
        @keyframes win-glow {
          0%, 100% { box-shadow: 0 0 22px rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.30); }
          50% { box-shadow: 0 0 36px rgba(56, 189, 248, 0.28); border-color: rgba(56, 189, 248, 0.60); }
        }

        .animate-text-shimmer { background-size: 200% auto; animation: text-shimmer 6s linear infinite; }
        .anim-slide-left { animation: slide-in-left 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        .anim-slide-down { animation: slide-in-down 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        .anim-slide-up { animation: slide-in-up 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        .animate-cta-shine { animation: cta-shine 3.6s ease-in-out infinite; }
        .animate-demo-glow { animation: demo-glow 2.8s ease-in-out infinite; }
        .animate-win-glow { animation: win-glow 3.2s ease-in-out infinite; }

        .delay-100 { animation-delay: 100ms; }
        .delay-200 { animation-delay: 200ms; }
        .delay-300 { animation-delay: 300ms; }
        .delay-400 { animation-delay: 400ms; }

        @media (prefers-reduced-motion: reduce) {
          .animate-text-shimmer, .anim-slide-left,
          .anim-slide-down, .anim-slide-up,
          .animate-cta-shine, .animate-demo-glow,
          .animate-win-glow { animation: none !important; }
        }
        `
      }} />

      {/* --- AMBIENT BACKGROUND --- */}
      <div className="fixed inset-0 pointer-events-none z-0 bg-[#050811]">
        <div
          className="absolute inset-0 opacity-90"
          style={{
            background:
              'radial-gradient(850px circle at 12% 10%, rgba(37, 99, 235, 0.20), transparent 60%), radial-gradient(750px circle at 92% 25%, rgba(99, 102, 241, 0.16), transparent 60%), radial-gradient(700px circle at 50% 90%, rgba(16, 185, 129, 0.10), transparent 65%)',
          }}
        />
        <div className="hidden sm:block absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_at_center,black_55%,transparent_90%)]" />
      </div>

      {/* --- ALWAYS-VISIBLE LEFT-SIDE VERTICAL SCROLL RAIL (SLIM ON MOBILE) --- */}
      <aside
        aria-label="Page navigation and scroll control"
        className="fixed left-1 sm:left-2.5 lg:left-4 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-1.5 md:gap-3 py-1.5 px-0.5 md:py-3 md:px-1.5 rounded-full bg-[#070d1c]/85 backdrop-blur-xl border border-white/15 shadow-[0_8px_28px_rgba(0,0,0,0.75)]"
      >
        {/* Top / Hero */}
        <button
          type="button"
          onClick={() => scrollToSection('hero-section')}
          title="Top / Sign In"
          className="group relative w-5 h-5 md:w-7 md:h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-all"
        >
          <span className="w-1.5 h-1.5 md:w-2 md:h-2 rounded-full bg-blue-400 group-hover:scale-125 transition-transform" />
          <span className="hidden md:block pointer-events-none absolute left-10 px-2.5 py-1 rounded-md bg-slate-900 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity shadow-xl">
            Overview & Login
          </span>
        </button>

        <div className="w-px h-3 md:h-5 bg-gradient-to-b from-blue-400/50 to-emerald-400/50" />

        {/* Video Preview */}
        <button
          type="button"
          onClick={() => scrollToSection('preview-section')}
          title="Live Preview"
          className="group relative w-5 h-5 md:w-7 md:h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-all"
        >
          <Play className="w-2.5 h-2.5 md:w-3 md:h-3 text-emerald-400" />
          <span className="hidden md:block pointer-events-none absolute left-10 px-2.5 py-1 rounded-md bg-slate-900 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity shadow-xl">
            Mobile Preview
          </span>
        </button>

        <div className="w-px h-3 md:h-5 bg-gradient-to-b from-emerald-400/50 to-indigo-400/50" />

        {/* All Features */}
        <button
          type="button"
          onClick={() => scrollToSection('features-section')}
          title="All Features"
          className="group relative w-5 h-5 md:w-7 md:h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-all"
        >
          <Layers className="w-2.5 h-2.5 md:w-3.5 md:h-3.5 text-indigo-400" />
          <span className="hidden md:block pointer-events-none absolute left-10 px-2.5 py-1 rounded-md bg-slate-900 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity shadow-xl">
            Core Features
          </span>
        </button>

        {/* Vertical Scroll Down Trigger */}
        <button
          type="button"
          onClick={() => scrollToSection('preview-section')}
          aria-label="Scroll down"
          className="mt-0.5 pt-1.5 md:pt-2 border-t border-white/10 flex flex-col items-center gap-0.5 text-white/70 hover:text-white transition-colors group"
        >
          <span className="[writing-mode:vertical-rl] rotate-180 text-[7.5px] md:text-[9px] font-mono font-bold tracking-[0.16em] uppercase text-white/60 group-hover:text-blue-300">
            Scroll
          </span>
          <ChevronDown className="w-3 h-3 md:w-4 md:h-4 text-blue-400 animate-bounce" />
        </button>
      </aside>

      {/* --- TOP NAV BAR --- */}
      <header className="fixed top-0 inset-x-0 z-50 h-12 sm:h-14 lg:h-[68px] bg-[#050811]/85 backdrop-blur-xl border-b border-white/[0.07] anim-slide-down">
        <div className={`${container} h-full flex items-center justify-between gap-2 sm:gap-4`}>
          {/* Brand */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="relative group shrink-0">
              <div className="absolute -inset-0.5 bg-gradient-to-r from-blue-500 to-indigo-600 rounded-lg sm:rounded-xl blur opacity-50 group-hover:opacity-90 transition duration-500" />
              <div className="w-7 h-7 sm:w-9 sm:h-9 lg:w-10 lg:h-10 bg-black rounded-lg sm:rounded-xl border border-white/20 flex items-center justify-center relative z-10 overflow-hidden shadow-lg">
                <img
                  src="/icon.png"
                  alt="Grind Board"
                  className="w-full h-full object-cover"
                  onError={(e) => { e.currentTarget.src = '/icon-192x192.png'; }}
                />
              </div>
            </div>
            <div className="flex flex-col justify-center min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-sm sm:text-lg lg:text-xl font-black tracking-tight uppercase text-transparent bg-clip-text bg-gradient-to-r from-white via-blue-200 to-white animate-text-shimmer leading-none truncate">
                  Grind Board
                </span>
                <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/15 text-blue-300 border border-blue-400/25">
                  v2.0
                </span>
              </div>
              <span className="hidden lg:flex text-[10px] font-mono font-semibold tracking-widest text-emerald-400/90 uppercase items-center gap-1 mt-1">
                <Shield className="w-3 h-3" /> AES-256 Cloud Sync
              </span>
            </div>
          </div>

          {/* Center Quick Section Links */}
          <nav className="hidden lg:flex items-center gap-6 text-xs font-bold text-white/60">
            <button
              type="button"
              onClick={() => scrollToSection('hero-section')}
              className="hover:text-white transition-colors"
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('preview-section')}
              className="hover:text-white transition-colors"
            >
              Mobile App
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features-section')}
              className="hover:text-white transition-colors"
            >
              Capabilities
            </button>
          </nav>

          {/* Right Action + Creator Badge */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={isLoading}
              className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-bold text-emerald-300 hover:text-white bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full transition-all"
            >
              <span>Demo</span>
              <ArrowUpRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </button>

            <div className="flex items-center gap-1 text-[10px] sm:text-xs font-semibold text-rose-200 bg-rose-500/10 border border-rose-500/25 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full">
              <span className="hidden sm:inline">Made with</span>
              <span className="text-rose-500 animate-pulse">❤️</span>
              <span>by <strong className="text-white font-extrabold">Anand</strong></span>
            </div>
          </div>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* SECTION 1: INDUSTRIAL SPLIT HERO (TIGHT TOP START ON MOBILE, ZERO DEAD GAP) */}
      {/* ========================================================================= */}
      <section
        id="hero-section"
        className={`${container} relative z-10 flex flex-col justify-start pt-[54px] pb-3 sm:pt-20 sm:pb-6 lg:pt-[92px] lg:pb-12`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 sm:gap-5 lg:gap-10 xl:gap-12 items-start">

          {/* LEFT COLUMN (7/12): Value Prop + Desktop Companion + Feature Carousel */}
          <div className="lg:col-span-7 w-full min-w-0 flex flex-col gap-1.5 sm:gap-4 lg:gap-6 anim-slide-left delay-100 text-center lg:text-left items-center lg:items-start">

            {/* Single-line full-width eyebrow badge on mobile */}
            <div className="w-full sm:w-auto inline-flex items-center justify-center lg:justify-start gap-1.5 text-[9.5px] min-[375px]:text-[10.5px] sm:text-xs font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 rounded-full px-2.5 py-1 sm:px-3.5 sm:py-1.5 whitespace-nowrap overflow-hidden">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="truncate">Built for students &amp; builders tracking daily progress</span>
            </div>

            {/* Primary Headline */}
            <div className="space-y-0.5 sm:space-y-2 w-full">
              <h1 className="text-[24px] min-[380px]:text-[27px] leading-[1.08] sm:text-5xl xl:text-[62px] font-black tracking-tight text-white">
                Plan your day.{' '}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-indigo-300 to-emerald-400">
                  Beat yesterday.
                </span>
              </h1>

              {/* Fixed-height Rotating Tagline Slot */}
              <div className="w-full relative h-5 sm:h-9 overflow-hidden">
                <h2
                  key={taglineIndex}
                  className="absolute inset-x-0 top-0 text-[11.5px] sm:text-lg xl:text-xl font-bold tracking-tight text-white/75 animate-in slide-in-from-right-8 fade-in duration-500 truncate sm:whitespace-normal leading-snug"
                >
                  {taglines[taglineIndex]}
                </h2>
              </div>
            </div>

            {/* Compact Capability Chips */}
            <ul className="w-full flex flex-wrap justify-center lg:justify-start gap-1 sm:gap-2">
              {highlights.map((item) => (
                <li
                  key={item}
                  className="inline-flex items-center gap-1 text-[9.5px] sm:text-xs font-semibold text-white/80 bg-white/[0.04] border border-white/10 rounded-md sm:rounded-lg px-1.5 py-0.5 sm:px-3 sm:py-1.5"
                >
                  <CheckCircle2 className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-blue-400 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>

            {/* Animated Desktop Companion Strip (md+) */}
            {!isMobileView && (
              <div className="hidden md:flex w-full items-center justify-between gap-4 rounded-2xl border border-sky-400/35 bg-gradient-to-r from-sky-500/[0.14] via-blue-600/[0.11] to-indigo-600/[0.14] px-4 lg:px-5 py-3.5 backdrop-blur-md animate-win-glow relative overflow-hidden">
                <div className="flex items-center gap-3.5 min-w-0 relative z-10">
                  <div className="relative w-11 h-11 shrink-0 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center shadow-lg border border-sky-200/40">
                    <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-300 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-400" />
                    </span>
                    <Monitor className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0 text-left">
                    <div className="flex items-center gap-2">
                      <p className="text-sm lg:text-base font-black tracking-tight text-white truncate">
                        Windows Wallpaper App
                      </p>
                      <span className="text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-sky-400/20 text-sky-200 border border-sky-300/35 shrink-0">
                        Win 10/11
                      </span>
                    </div>
                    <p className="text-xs text-white/70 truncate">
                      Live PC Desktop Wallpaper + Always-On-Top Companion
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1 shrink-0 relative z-10">
                  <a
                    href="/downloads/GrindBoard-Wallpaper-Setup.exe"
                    download="GrindBoard-Wallpaper-Setup.exe"
                    className="group relative overflow-hidden px-4 py-2.5 rounded-xl font-black text-xs lg:text-sm tracking-wide bg-gradient-to-r from-sky-400 via-blue-500 to-indigo-600 hover:from-sky-300 hover:via-blue-400 hover:to-indigo-500 text-white shadow-[0_0_24px_rgba(14,165,233,0.45)] hover:shadow-[0_0_32px_rgba(56,189,248,0.7)] transition-all flex items-center gap-2 border border-sky-300/60 whitespace-nowrap active:scale-[0.98]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-cta-shine"
                    />
                    <Download className="w-4 h-4 shrink-0 group-hover:translate-y-0.5 transition-transform" />
                    <span>Download Windows App (.exe)</span>
                  </a>
                  <a
                    href="/downloads/GrindBoard-Wallpaper-Setup.msi"
                    download="GrindBoard-Wallpaper-Setup.msi"
                    className="text-[10px] text-sky-300/90 hover:text-sky-200 underline underline-offset-2 font-semibold"
                  >
                    or get the .msi installer
                  </a>
                </div>
              </div>
            )}

            {/* Interactive Feature Carousel (Desktop) */}
            {!isMobileView && (
              <div className="w-full pt-1 rounded-3xl bg-white/[0.02] border border-white/[0.07] p-3 lg:p-4">
                <FeatureCarousel />
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (5/12): Conversion Rail (AuthForm + Highlighted Instant Demo) */}
          <div className="lg:col-span-5 w-full max-w-[440px] lg:max-w-none mx-auto lg:sticky lg:top-[88px] flex flex-col gap-2 sm:gap-3.5 anim-slide-up delay-200">
            <div className="rounded-2xl sm:rounded-3xl bg-[#090f20]/85 backdrop-blur-2xl border border-white/10 p-0.5 sm:p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
              <AuthForm />
            </div>

            {/* Highlighted Instant Demo Card */}
            <div className="rounded-xl sm:rounded-2xl bg-gradient-to-r from-emerald-500/[0.08] via-teal-500/[0.06] to-emerald-500/[0.08] border border-emerald-400/30 p-2 sm:p-3.5 backdrop-blur-xl flex flex-col gap-1.5 sm:gap-2">
              <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-semibold text-white/60 px-0.5">
                <span className="flex items-center gap-1.5 text-emerald-300 font-bold">
                  <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 animate-pulse" /> Instant Sandbox — No Sign-Up
                </span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300 font-mono text-[9px] sm:text-[10px] font-bold">
                  25 MIN FREE
                </span>
              </div>

              <button
                onClick={handleDemoLogin}
                disabled={isLoading}
                className="group relative overflow-hidden w-full py-2.5 sm:py-3.5 rounded-xl font-black text-xs sm:text-[15px] tracking-wide bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400 hover:from-emerald-400 hover:via-teal-400 hover:to-emerald-300 text-slate-950 transition-all flex items-center justify-center gap-2 border border-emerald-200/70 disabled:opacity-70 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 animate-demo-glow active:scale-[0.99]"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent animate-cta-shine"
                />
                <Shield className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <span>{isLoading ? 'Preparing Demo...' : 'Explore Live Demo Mode'}</span>
                <ArrowUpRight className="w-4 h-4 shrink-0 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
              </button>

              <p className="hidden sm:block text-center text-[11px] text-white/50">
                Pre-loaded with sample tasks, notes &amp; timers. Try every feature immediately.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* SECTION 2: BALANCED 2-COLUMN MEDIA + WORKFLOW PREVIEW                     */}
      {/* ========================================================================= */}
      <section id="preview-section" className={`${container} relative z-10 py-4 sm:py-8 lg:py-14 border-t border-white/[0.06]`}>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 lg:gap-10 items-center">

          {/* Left 5 Cols: Industrial Pitch & Key Metrics */}
          <div className="lg:col-span-5 flex flex-col gap-2 sm:gap-4 text-center lg:text-left">
            <span className="inline-flex items-center gap-2 self-center lg:self-start text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-widest text-blue-300 bg-blue-500/10 border border-blue-400/25 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full">
              Cross-Device Sync
            </span>
            <h2 className="text-lg sm:text-3xl lg:text-4xl font-black tracking-tight text-white leading-tight">
              Your command center on desktop.{' '}
              <span className="text-white/50">In your pocket on the move.</span>
            </h2>
            <p className="text-xs sm:text-base text-white/65 leading-relaxed">
              Start a deep-work timer on your PC wallpaper, review your tasks on your phone between classes, and sync every second automatically with AES-256 encryption.
            </p>

            <div className="grid grid-cols-3 gap-2 sm:gap-3 pt-1">
              <div className="rounded-xl sm:rounded-2xl bg-white/[0.03] border border-white/10 p-2 sm:p-3.5 text-left">
                <p className="text-xs sm:text-xl font-black text-white">AES-256</p>
                <p className="text-[9.5px] sm:text-[11px] text-white/50 font-medium mt-0.5">Encrypted sync</p>
              </div>
              <div className="rounded-xl sm:rounded-2xl bg-white/[0.03] border border-white/10 p-2 sm:p-3.5 text-left">
                <p className="text-xs sm:text-xl font-black text-emerald-400">Offline</p>
                <p className="text-[9.5px] sm:text-[11px] text-white/50 font-medium mt-0.5">Local-first speed</p>
              </div>
              <div className="rounded-xl sm:rounded-2xl bg-white/[0.03] border border-white/10 p-2 sm:p-3.5 text-left">
                <p className="text-xs sm:text-xl font-black text-blue-400">Real-Time</p>
                <p className="text-[9.5px] sm:text-[11px] text-white/50 font-medium mt-0.5">Squad ranks</p>
              </div>
            </div>
          </div>

          {/* Right 7 Cols: Promo Video Player */}
          <div className="lg:col-span-7 w-full">
            <div
              className={`
              transition-all duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)]
              ${isVideoExpanded
                ? 'fixed inset-0 z-[9999] bg-[#050811]/95 backdrop-blur-2xl p-4 md:p-6 flex flex-col items-center justify-center m-0 rounded-none'
                : 'w-full z-40 bg-white/[0.03] backdrop-blur-2xl border border-white/10 rounded-2xl sm:rounded-3xl p-2 sm:p-3 lg:p-4 shadow-[0_14px_40px_rgba(0,0,0,0.55)]'
              }
            `}
            >
              {isVideoExpanded && (
                <button
                  onClick={() => setIsVideoExpanded(false)}
                  aria-label="Close video"
                  className="absolute top-4 right-4 md:top-8 md:right-8 p-3 bg-white/10 hover:bg-white/20 rounded-full text-white backdrop-blur-md transition-all z-[10000]"
                >
                  <X className="w-6 h-6" />
                </button>
              )}

              <div className={`flex items-center justify-between px-1 transition-all duration-700 ${isVideoExpanded ? 'mb-6 text-center scale-110' : 'mb-2 sm:mb-3'}`}>
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <h3 className="text-xs lg:text-sm font-black text-white uppercase tracking-wider">
                      Grindboard Mobile Intro
                    </h3>
                  </div>
                  <p className="text-[11px] lg:text-xs text-white/50 font-medium">
                    See our seamless mobile web app experience in action.
                  </p>
                </div>

                {!isVideoExpanded && (
                  <button
                    type="button"
                    onClick={() => setIsVideoExpanded(true)}
                    className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-bold text-white/70 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 px-2.5 py-1.5 rounded-lg transition-colors"
                  >
                    <Maximize className="w-3.5 h-3.5" />
                    <span>Expand</span>
                  </button>
                )}
              </div>

              <div
                onClick={() => setIsVideoExpanded(!isVideoExpanded)}
                className={`overflow-hidden border border-white/10 relative bg-black/60 shadow-inner group cursor-pointer flex items-center justify-center transition-all duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] w-full
                  ${isVideoExpanded ? 'h-full max-h-[85vh] rounded-3xl' : 'aspect-video rounded-xl sm:rounded-2xl'}
                `}
              >
                {isMounted && (
                  <video
                    ref={videoRef}
                    src="/branding/grindboard-mobile-app-promo.mp4"
                    preload="metadata"
                    autoPlay
                    loop
                    muted
                    playsInline
                    controls={isVideoExpanded}
                    className={`w-full h-full transition-all duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${isVideoExpanded ? 'object-contain' : 'object-cover'}`}
                  />
                )}

                <div className="absolute bottom-3 right-3 p-2 bg-black/70 hover:bg-black/90 rounded-xl text-white backdrop-blur-md transition-all opacity-100 lg:opacity-0 lg:group-hover:opacity-100 flex items-center justify-center shadow-xl border border-white/10">
                  {isVideoExpanded ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile Carousel (tight spacing, with left rail clearance) */}
      {isMobileView && (
        <div className={`${container} relative z-10 py-2 border-t border-white/[0.06]`}>
          <FeatureCarousel />
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 3: FULL FEATURE SHOWCASE                                          */}
      {/* ========================================================================= */}
      <section id="features-section" className="w-full relative z-10 bg-black/25 border-t border-white/[0.06] backdrop-blur-md pl-7 sm:pl-9 md:pl-10">
        <FeatureShowcase />
      </section>

      {/* --- FOOTER STRIP --- */}
      <footer className="relative z-10 w-full border-t border-white/[0.07] bg-[#050811]/90">
        <div className={`${container} py-4 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-white/50`}>
          <div className="flex items-center gap-2">
            <span className="font-black text-white/80 tracking-tight uppercase">Grind Board</span>
            <span className="text-white/25">•</span>
            <span>Built for deep work &amp; daily discipline</span>
          </div>
          <span className="flex items-center gap-1.5 text-emerald-400/80 font-mono text-[11px]">
            <Shield className="w-3.5 h-3.5" /> AES-256 Cloud Sync
          </span>
          <span>Made with ❤️ by <strong className="text-white/80">Anand</strong></span>
        </div>
      </footer>

      {/* Confirmation Modal (Logic Untouched) */}
      <ConfirmationModal
        isOpen={showDemoModal}
        onClose={() => {
          const myAppKeys = [
            'theme',
            'user_session',
            'userSettings',
            'dashboardLayout'
          ];
          myAppKeys.forEach(key => localStorage.removeItem(key));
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
                  state: { tasks: seed.tasks, tomorrowTasks: [], tasksDate: seed.todayStr, lastModified: Date.now() },
                  version: 0,
                })
              );
            }
            if (seed?.notes) {
              localStorage.setItem(
                'notes-storage',
                JSON.stringify({
                  state: { notes: seed.notes, activeNoteId: seed.notes[0]?.id || null, lastModified: Date.now() },
                  version: 0,
                })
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
            } catch {
              /* ignore */
            }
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
              <p className="font-semibold text-emerald-500">
                Demo environment is ready!
              </p>
            )}
            <p className="opacity-90">
              You're about to explore the app using demo credentials. You will be automatically logged out when the <strong>25-minute</strong> demo period expires.
            </p>
            <div className="opacity-80">
              <p className="font-bold mb-2">Here is what you can do:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Create and complete tasks in the <strong>Task Manager</strong></li>
                <li>Write markdown-formatted notes in the <strong>Notes</strong> app</li>
                <li>Use the <strong>Timer</strong> and <strong>Stopwatch</strong> to track focus time</li>
                <li>Add countdowns and check deadlines</li>
                <li>Interact with the <strong>Groups</strong> and <strong>Global Chat</strong> (Connect Tab)</li>
                <li>Customize backgrounds and shortcuts in <strong>Settings</strong></li>
              </ul>
            </div>
            <p className="text-xs opacity-60 italic mt-2">
              Note: Changes made in demo mode will not be permanently saved.
            </p>
          </div>
        }
        hideCancel={true}
        confirmText={isLoading ? "Setting up..." : "Understood, Let's Go!"}
      />
    </main>
  );
}
