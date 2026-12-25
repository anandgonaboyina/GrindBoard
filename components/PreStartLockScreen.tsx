'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronUp, Clock, Eye, EyeOff, Lock, RotateCcw, Unlock } from 'lucide-react';
import { DEFAULT_TIME_QUOTES } from '@/utils/quoteEngine';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { getWallpaperFromDB } from '@/lib/indexedDB';
import {
  clearLocalUserDataForLockReset,
  isFastUnlockEnabled,
  verifyFastUnlockPassword,
} from '@/lib/fastUnlock';

export const STARTUP_LOCK_PREFS_KEY = 'grindboard_startup_lock_prefs_v1';
export const STARTUP_LOCK_WALLPAPER_IDB_KEY = 'startup_lock_wallpaper';

export type StartupLockQuotePos = 'top' | 'center' | 'bottom';

export interface StartupLockPrefs {
  enabled: boolean;
  quotesEnabled: boolean;
  quotePosition: StartupLockQuotePos;
  hasCustomWallpaper: boolean;
  idleLockMins: number;
}

export const DEFAULT_STARTUP_LOCK_PREFS: StartupLockPrefs = {
  enabled: true,
  quotesEnabled: false,
  quotePosition: 'bottom',
  hasCustomWallpaper: false,
  idleLockMins: 0,
};

export function readStartupLockPrefs(): StartupLockPrefs {
  if (typeof window === 'undefined') return DEFAULT_STARTUP_LOCK_PREFS;
  try {
    const raw = localStorage.getItem(STARTUP_LOCK_PREFS_KEY);
    if (!raw) return DEFAULT_STARTUP_LOCK_PREFS;
    const parsed = JSON.parse(raw) as Partial<StartupLockPrefs>;
    return {
      enabled: parsed.enabled !== false,
      quotesEnabled: Boolean(parsed.quotesEnabled),
      quotePosition:
        parsed.quotePosition === 'top' ||
        parsed.quotePosition === 'center' ||
        parsed.quotePosition === 'bottom'
          ? parsed.quotePosition
          : 'bottom',
      hasCustomWallpaper: Boolean(parsed.hasCustomWallpaper),
      idleLockMins: Math.max(0, Number(parsed.idleLockMins) || 0),
    };
  } catch {
    return DEFAULT_STARTUP_LOCK_PREFS;
  }
}

export function writeStartupLockPrefs(prefs: StartupLockPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STARTUP_LOCK_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
  if (isTauriDesktop()) {
    void tauriInvoke('sync_lock_screen_prefs', {
      quotesEnabled: Boolean(prefs.quotesEnabled),
      quotePosition: prefs.quotePosition,
    }).catch(() => {});
  }
}

function formatElapsed(totalSecs: number): string {
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function PreStartLockScreen({ onEnter }: { onEnter: () => void }) {
  const [prefs] = useState<StartupLockPrefs>(() => readStartupLockPrefs());
  const [fastUnlockOn] = useState<boolean>(() => isFastUnlockEnabled());
  const [wallpaperUrl, setWallpaperUrl] = useState<string>('/wallpapers/defaultWallpaper2.jpeg');
  const [elapsedSecs, setElapsedSecs] = useState(0);
  const [clockText, setClockText] = useState('');
  const [dateText, setDateText] = useState('');
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [hideDesktopIcons, setHideDesktopIcons] = useState(false);

  const [showPasswordPrompt, setShowPasswordPrompt] = useState(false);
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [showForgotConfirm, setShowForgotConfirm] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [quote] = useState(
    () => DEFAULT_TIME_QUOTES[Math.floor(Math.random() * DEFAULT_TIME_QUOTES.length)],
  );

  const dragStartYRef = useRef<number | null>(null);
  const startMonoRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);

  // Engage Rust-side true zero-WebView power-save mode (falls back cleanly if already in WebView)
  useEffect(() => {
    if (!isTauriDesktop()) return;
    void tauriInvoke('set_sleep_power_save', { active: true });
    void tauriInvoke<boolean>('get_hide_desktop_icons').then((val) => {
      if (typeof val === 'boolean') setHideDesktopIcons(val);
    });
    const onIconsChanged = (e: Event) => {
      setHideDesktopIcons(Boolean((e as CustomEvent<{ enabled?: boolean }>).detail?.enabled));
    };
    window.addEventListener('grindboard-desktop-icons-changed', onIconsChanged);
    return () => {
      window.removeEventListener('grindboard-desktop-icons-changed', onIconsChanged);
    };
  }, []);

  // Load separate Lock Screen custom wallpaper from IndexedDB (never blocks initial paint)
  useEffect(() => {
    if (!prefs.hasCustomWallpaper) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void getWallpaperFromDB(STARTUP_LOCK_WALLPAPER_IDB_KEY)
      .then((blob) => {
        if (!blob || cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setWallpaperUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [prefs.hasCustomWallpaper]);

  // Monotonic startup elapsed counter (unaffected by wall-clock jumps; cleared immediately on enter)
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockText(
        now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }),
      );
      setDateText(
        now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
      );
    };
    updateClock();
    const id = setInterval(() => {
      const monoNow = typeof performance !== 'undefined' ? performance.now() : startMonoRef.current;
      setElapsedSecs(Math.max(0, Math.floor((monoNow - startMonoRef.current) / 1000)));
      updateClock();
    }, 1000);
    return () => clearInterval(id);
  }, []);

  if (!isTauriDesktop()) return null;

  const completeUnlock = () => {
    void tauriInvoke('set_sleep_power_save', { active: false });
    onEnter();
  };

  const attemptEnter = () => {
    if (fastUnlockOn) {
      setShowPasswordPrompt(true);
      setShowForgotConfirm(false);
      setPasswordError(null);
      setPasswordInput('');
      return;
    }
    completeUnlock();
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) return;
    setVerifying(true);
    setPasswordError(null);
    try {
      const ok = await verifyFastUnlockPassword(passwordInput);
      if (ok) {
        completeUnlock();
      } else {
        setPasswordError('Incorrect GrindBoard account password.');
      }
    } catch {
      setPasswordError('Unable to verify password right now.');
    } finally {
      setVerifying(false);
    }
  };

  const handleForgotReset = async () => {
    clearLocalUserDataForLockReset();
    try {
      await tauriInvoke('set_sleep_power_save', { active: false });
    } catch {}
    try {
      await tauriInvoke('sign_out_grindboard', { redirectPath: '/' });
    } catch {
      window.location.replace('/');
    }
  };

  const handleControlPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    dragStartYRef.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handleControlPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    if (delta < 0) {
      setDragOffsetY(Math.max(-160, delta));
    }
  };

  const handleControlPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    const swipedUp = dy <= -55;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    if (swipedUp) attemptEnter();
  };

  const quoteNode = prefs.quotesEnabled ? (
    <div className="max-w-xl text-center px-6 py-2 select-none pointer-events-none">
      <p className="text-sm sm:text-base font-medium text-white/90 drop-shadow">
        &ldquo;{quote.text}&rdquo;
      </p>
      <p className="text-[11px] uppercase tracking-widest text-sky-200/75 mt-1">
        — {quote.author}
      </p>
    </div>
  ) : null;

  return (
    <div
      className="fixed inset-0 z-[100000] flex flex-col justify-between items-center bg-slate-950 text-white select-none overflow-hidden"
      style={{
        backgroundImage: `radial-gradient(circle at 20% 20%, rgba(56,189,248,0.16), transparent 45%), radial-gradient(circle at 80% 75%, rgba(99,102,241,0.18), transparent 50%), url("${wallpaperUrl}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      {/* Compositor-only (transform + opacity) chevron keyframes */}
      <style>{`
        @keyframes gbSwipeCue {
          0%, 100% { transform: translateY(3px); opacity: 0.35; }
          50% { transform: translateY(-4px); opacity: 1; }
        }
        .gb-swipe-cue-1 { animation: gbSwipeCue 1.8s ease-in-out infinite; }
        .gb-swipe-cue-2 { animation: gbSwipeCue 1.8s ease-in-out 0.25s infinite; }
      `}</style>

      <div className="absolute inset-0 bg-slate-950/65 pointer-events-none" />

      <div className="relative z-10 w-full flex flex-col items-center justify-between min-h-screen px-6 py-10">
        {/* Top: startup elapsed pill + optional top quote (non-interactive) */}
        <div className="flex flex-col items-center gap-4 pointer-events-none">
          <div
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/45 px-3.5 py-1.5 text-xs font-mono font-semibold text-sky-200"
            title="Time since GrindBoard started"
          >
            <Clock className="w-3.5 h-3.5 text-sky-400" />
            <span>{formatElapsed(elapsedSecs)}</span>
          </div>
          {prefs.quotePosition === 'top' && quoteNode}
        </div>

        {/* Center Windows-style clock + optional center quote + Fast Unlock password form */}
        <div className="flex flex-col items-center text-center gap-3 my-auto">
          <div className="pointer-events-none text-6xl sm:text-8xl font-extralight tracking-tight tabular-nums text-white drop-shadow-lg">
            {clockText || '--:--'}
          </div>
          <div className="pointer-events-none text-base sm:text-xl font-medium text-white/80 tracking-wide">
            {dateText}
          </div>
          {prefs.quotePosition === 'center' && <div className="mt-4">{quoteNode}</div>}

          {showPasswordPrompt && fastUnlockOn && (
            <div className="mt-6 flex flex-col items-center gap-2.5 w-80 rounded-2xl border border-white/15 bg-black/80 p-4">
              {!showForgotConfirm ? (
                <form onSubmit={handlePasswordSubmit} className="flex flex-col items-center gap-2.5 w-full">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-200">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Enter GrindBoard Password</span>
                  </div>
                  <div className="relative w-full">
                    <input
                      type={showPasswordText ? 'text' : 'password'}
                      autoFocus
                      value={passwordInput}
                      onChange={(e) => {
                        setPasswordInput(e.target.value);
                        setPasswordError(null);
                      }}
                      placeholder="Account password"
                      className="w-full rounded-xl border border-white/20 bg-white/10 pl-3 pr-10 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-sky-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswordText((v) => !v)}
                      aria-label={showPasswordText ? 'Hide password' : 'Show password'}
                      title={showPasswordText ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-white/60 hover:text-white transition-colors cursor-pointer"
                    >
                      {showPasswordText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {passwordError && <p className="text-[11px] text-rose-300">{passwordError}</p>}
                  <div className="flex items-center gap-2 w-full">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPasswordPrompt(false);
                        setShowPasswordText(false);
                        setPasswordInput('');
                        setPasswordError(null);
                      }}
                      className="flex-1 rounded-xl border border-white/15 bg-white/10 py-1.5 text-xs font-medium text-white/80 hover:bg-white/15 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={verifying}
                      className="flex-1 rounded-xl bg-sky-500 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 cursor-pointer"
                    >
                      {verifying ? 'Checking…' : 'Unlock'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowForgotConfirm(true)}
                    className="text-[10.5px] text-sky-300 hover:text-sky-200 underline cursor-pointer mt-0.5"
                  >
                    Forgot password? Reset &amp; Sign in
                  </button>
                </form>
              ) : (
                <div className="flex flex-col items-center gap-2.5 w-full text-center">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Local Session?</span>
                  </div>
                  <p className="text-[11px] text-white/75 leading-snug">
                    This clears cached local login data and Fast Unlock on this PC and opens the Sign In screen. Cloud data stays safe.
                  </p>
                  <div className="flex items-center gap-2 w-full">
                    <button
                      type="button"
                      onClick={() => setShowForgotConfirm(false)}
                      className="flex-1 rounded-xl border border-white/15 bg-white/10 py-1.5 text-xs font-medium text-white/80 hover:bg-white/15 cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => { void handleForgotReset(); }}
                      className="flex-1 rounded-xl bg-rose-500 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 cursor-pointer"
                    >
                      Reset &amp; Sign in
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom: Desktop Icons toggle centered directly above Swipe-to-Unlock control */}
        <div className="flex flex-col items-center gap-3">
          {prefs.quotePosition === 'bottom' && quoteNode}

          <button
            type="button"
            onClick={() => {
              const next = !hideDesktopIcons;
              setHideDesktopIcons(next);
              void tauriInvoke('set_hide_desktop_icons', { enabled: next });
            }}
            title={hideDesktopIcons ? 'Show Windows Desktop Icons' : 'Hide Windows Desktop Icons'}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 hover:bg-black/70 px-3.5 py-1.5 text-[11px] font-semibold text-white/90 transition-colors cursor-pointer"
          >
            {hideDesktopIcons ? (
              <EyeOff className="w-3.5 h-3.5 text-sky-300" />
            ) : (
              <Eye className="w-3.5 h-3.5 text-emerald-300" />
            )}
            <span>{hideDesktopIcons ? 'Icons Hidden' : 'Icons Shown'}</span>
          </button>

          <button
            type="button"
            onPointerDown={handleControlPointerDown}
            onPointerMove={handleControlPointerMove}
            onPointerUp={handleControlPointerUp}
            onPointerCancel={handleControlPointerUp}
            onClick={attemptEnter}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                attemptEnter();
              }
            }}
            style={{ transform: `translateY(${dragOffsetY}px)` }}
            className="group flex flex-col items-center gap-1 px-6 py-3 rounded-full border border-white/20 bg-black/45 hover:bg-black/60 text-white focus:outline-none focus:ring-2 focus:ring-sky-400/70 touch-none cursor-grab active:cursor-grabbing transition-colors"
          >
            <div className="flex flex-col items-center -space-y-2.5 text-sky-300">
              <ChevronUp className="w-4 h-4 gb-swipe-cue-2" />
              <ChevronUp className="w-4 h-4 gb-swipe-cue-1" />
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold tracking-wide text-white/95">
              {fastUnlockOn ? <Lock className="w-3.5 h-3.5 text-sky-300" /> : <Unlock className="w-3.5 h-3.5 text-sky-300" />}
              Swipe up to start grind today
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
