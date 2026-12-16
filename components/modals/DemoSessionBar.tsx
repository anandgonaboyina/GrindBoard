'use client';

import React, { useEffect, useState } from 'react';
import { LogOut, Sparkles } from 'lucide-react';
import AuthModal from '@/components/auth/AuthModal';
import { performSignOut } from '@/lib/authLogout';
import { getDemoSessionMeta } from '@/lib/demoSession';
import { useDashboardStore } from '@/store/dashboardStore';

function formatMMSS(msRemaining: number): string {
  const totalSecs = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function DemoSessionBar() {
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const storeExpiresAt = useDashboardStore((s) => s.demoExpiresAt);
  const isTourOpen = useDashboardStore((s) => s.isTourOpen);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(25 * 60 * 1000);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [hasExpiredTriggered, setHasExpiredTriggered] = useState(false);

  useEffect(() => {
    if (!isDemoMode) return;
    const meta = getDemoSessionMeta();
    const target = storeExpiresAt || meta?.demoExpiresAt || Date.now() + 25 * 60 * 1000;
    setExpiresAt(target);
    setRemainingMs(Math.max(0, target - Date.now()));
  }, [isDemoMode, storeExpiresAt]);

  useEffect(() => {
    if (!isDemoMode || !expiresAt) return;
    const tick = () => {
      const rem = Math.max(0, expiresAt - Date.now());
      setRemainingMs(rem);
      if (rem === 0 && !hasExpiredTriggered) {
        setHasExpiredTriggered(true);
        setAuthModalOpen(true);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isDemoMode, expiresAt, hasExpiredTriggered]);

  if (!isDemoMode) return null;

  const isExpired = remainingMs <= 0;

  return (
    <>
      {!isTourOpen && (
        <div
          className="fixed top-[46px] left-1/2 -translate-x-1/2 sm:top-2.5 sm:left-auto sm:right-3 sm:translate-x-0 z-[9985] pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-950/90 border border-slate-800 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.65)] text-xs"
          role="region"
          aria-label="Demo session bar"
        >
          <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-sky-300 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>DEMO · {isExpired ? '00:00' : formatMMSS(remainingMs)}</span>
          </span>

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3 h-3" />
            <span>Get Started</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void performSignOut('/');
            }}
            title="Exit Demo Mode"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3 h-3" />
            <span className="hidden sm:inline">Exit</span>
          </button>
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode="register"
        onClose={() => {
          setAuthModalOpen(false);
          if (isExpired) {
            void performSignOut('/');
          }
        }}
      />
    </>
  );
}
