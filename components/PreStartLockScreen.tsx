'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronUp, Clock, Lock, Unlock } from 'lucide-react';
import { DEFAULT_TIME_QUOTES } from '@/utils/quoteEngine';
import { isTauriDesktop } from '@/lib/desktopOverlay';

export const STARTUP_LOCK_PREFS_KEY = 'grindboard_startup_lock_prefs_v1';

export type StartupLockQuotePos = 'top' | 'center' | 'bottom';

export interface StartupLockPrefs {
  enabled: boolean;
  quotesEnabled: boolean;
  quotePosition: StartupLockQuotePos;
  passwordHash: string | null;
  idleLockMins: number;
}

export const DEFAULT_STARTUP_LOCK_PREFS: StartupLockPrefs = {
  enabled: true,
  quotesEnabled: false,
  quotePosition: 'bottom',
  passwordHash: null,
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
      passwordHash: typeof parsed.passwordHash === 'string' && parsed.passwordHash ? parsed.passwordHash : null,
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
}

async function sha256Hex(text: string): Promise<string> {
  const buf = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  const [elapsedSecs, setElapsedSecs] = useState(0);
  const [clockText, setClockText] = useState('');
  const [dateText, setDateText] = useState('');
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [showPasswordPrompt, setShowPasswordPrompt] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [quote] = useState(
    () => DEFAULT_TIME_QUOTES[Math.floor(Math.random() * DEFAULT_TIME_QUOTES.length)],
  );

  const dragStartYRef = useRef<number | null>(null);
  const startMonoRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);

  // Monotonic startup elapsed counter (unaffected by wall-clock jumps; cleared immediately on unmount/enter)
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

  const attemptEnter = () => {
    if (prefs.passwordHash) {
      setShowPasswordPrompt(true);
      setPasswordError(null);
      return;
    }
    onEnter();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showPasswordPrompt) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        attemptEnter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!isTauriDesktop()) return null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefs.passwordHash) {
      onEnter();
      return;
    }
    const candidateHash = await sha256Hex(passwordInput);
    if (candidateHash === prefs.passwordHash) {
      onEnter();
    } else {
      setPasswordError('Incorrect lock password.');
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (showPasswordPrompt || (e.target as HTMLElement)?.closest('input, button, form')) return;
    dragStartYRef.current = e.clientY;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    if (delta < 0) {
      setDragOffsetY(Math.max(-220, delta));
    }
  };

  const handlePointerUp = () => {
    if (dragStartYRef.current === null) return;
    const shouldEnter = dragOffsetY <= -65;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    if (shouldEnter) attemptEnter();
  };

  const quoteNode = prefs.quotesEnabled ? (
    <div className="max-w-xl text-center px-6 py-2 select-none">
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
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClick={(e) => {
        if (showPasswordPrompt || (e.target as HTMLElement)?.closest('input, form')) return;
        if (Math.abs(dragOffsetY) < 8) attemptEnter();
      }}
      className="fixed inset-0 z-[100000] flex flex-col justify-between items-center bg-slate-950 text-white select-none overflow-hidden cursor-pointer"
      style={{
        backgroundImage:
          'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.18), transparent 45%), radial-gradient(circle at 80% 75%, rgba(99,102,241,0.2), transparent 50%), url(/wallpapers/defaultWallpaper2.jpeg)',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div className="absolute inset-0 bg-slate-950/65 pointer-events-none" />

      <div
        className="relative z-10 w-full flex flex-col items-center justify-between min-h-screen px-6 py-10 transition-transform duration-150 ease-out"
        style={{ transform: `translateY(${dragOffsetY}px)` }}
      >
        {/* Top bar: startup elapsed pill + optional top quote */}
        <div className="flex flex-col items-center gap-4">
          <div
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/45 px-3.5 py-1.5 text-xs font-mono font-semibold text-sky-200"
            title="Time since GrindBoard started"
          >
            <Clock className="w-3.5 h-3.5 text-sky-400" />
            <span>{formatElapsed(elapsedSecs)}</span>
          </div>
          {prefs.quotePosition === 'top' && quoteNode}
        </div>

        {/* Center Windows-style clock + optional center quote + password form */}
        <div className="flex flex-col items-center text-center gap-3 my-auto">
          <div className="text-6xl sm:text-8xl font-extralight tracking-tight tabular-nums text-white drop-shadow-lg">
            {clockText || '--:--'}
          </div>
          <div className="text-base sm:text-xl font-medium text-white/80 tracking-wide">
            {dateText}
          </div>
          {prefs.quotePosition === 'center' && <div className="mt-4">{quoteNode}</div>}

          {showPasswordPrompt && prefs.passwordHash && (
            <form
              onSubmit={handlePasswordSubmit}
              onClick={(e) => e.stopPropagation()}
              className="mt-6 flex flex-col items-center gap-2.5 w-72 rounded-2xl border border-white/15 bg-black/60 p-4"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-200">
                <Lock className="w-3.5 h-3.5" />
                <span>Enter Lock Password</span>
              </div>
              <input
                type="password"
                autoFocus
                value={passwordInput}
                onChange={(e) => {
                  setPasswordInput(e.target.value);
                  setPasswordError(null);
                }}
                placeholder="Password"
                className="w-full rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-sky-400"
              />
              {passwordError && <p className="text-[11px] text-rose-300">{passwordError}</p>}
              <div className="flex items-center gap-2 w-full">
                <button
                  type="button"
                  onClick={() => {
                    setShowPasswordPrompt(false);
                    setPasswordInput('');
                    setPasswordError(null);
                  }}
                  className="flex-1 rounded-xl border border-white/15 bg-white/10 py-1.5 text-xs font-medium text-white/80 hover:bg-white/15"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-sky-500 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Unlock
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Bottom prompt: swipe up or click */}
        <div className="flex flex-col items-center gap-4">
          {prefs.quotePosition === 'bottom' && quoteNode}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              attemptEnter();
            }}
            className="group flex flex-col items-center gap-1 rounded-full border border-white/20 bg-white/10 hover:bg-white/15 px-6 py-2.5 text-sm font-semibold tracking-wide text-white transition-all active:scale-95"
          >
            <ChevronUp className="w-4 h-4 text-sky-300 group-hover:-translate-y-0.5 transition-transform" />
            <span className="inline-flex items-center gap-1.5">
              {prefs.passwordHash ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              Start grind today
            </span>
          </button>
          <span className="text-[10px] uppercase tracking-widest text-white/50">
            Swipe up, click, or press Enter
          </span>
        </div>
      </div>
    </div>
  );
}
