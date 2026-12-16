'use client';

import React, { useEffect, useState } from 'react';
import { Check, Clock, LogOut, Sparkles } from 'lucide-react';
import AuthModal from '@/components/auth/AuthModal';
import { performSignOut } from '@/lib/authLogout';
import { DEMO_WELCOME_ACK_KEY, getDemoSessionMeta } from '@/lib/demoSession';
import { useDashboardStore } from '@/store/dashboardStore';

export const DEMO_WELCOME_ACK_EVENT = 'grindboard-demo-welcome-ack';

function formatMMSS(msRemaining: number): string {
  const totalSecs = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface DemoSessionBarProps {
  isDashboardReady?: boolean;
}

export default function DemoSessionBar({ isDashboardReady = true }: DemoSessionBarProps) {
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const storeExpiresAt = useDashboardStore((s) => s.demoExpiresAt);
  const isTourOpen = useDashboardStore((s) => s.isTourOpen);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(25 * 60 * 1000);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [hasExpiredTriggered, setHasExpiredTriggered] = useState(false);
  const [stage, setStage] = useState<'center' | 'docked'>(() => {
    if (typeof window === 'undefined') return 'center';
    try {
      return window.sessionStorage.getItem(DEMO_WELCOME_ACK_KEY) === '1' ? 'docked' : 'center';
    } catch {
      return 'center';
    }
  });
  const [isFlyingToCorner, setIsFlyingToCorner] = useState(false);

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

  if (!isDemoMode || !isDashboardReady) return null;

  const isExpired = remainingMs <= 0;
  const formattedTime = isExpired ? '00:00' : formatMMSS(remainingMs);
  const isCentered = stage === 'center';

  const handleAcknowledgeIntro = () => {
    if (isFlyingToCorner || !isCentered) return;
    try {
      window.sessionStorage.setItem(DEMO_WELCOME_ACK_KEY, '1');
    } catch {
      // Ignore storage failures
    }
    setIsFlyingToCorner(true);
    setStage('docked');
    setTimeout(() => {
      setIsFlyingToCorner(false);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(DEMO_WELCOME_ACK_EVENT));
      }
    }, 540);
  };

  return (
    <>
      {isCentered && (
        <div
          className="fixed inset-0 z-[9984] bg-slate-950/60 backdrop-blur-sm transition-opacity duration-300"
          aria-hidden="true"
        />
      )}

      {(!isTourOpen || isCentered || isFlyingToCorner) && (
        <div
          role={isCentered ? 'dialog' : 'region'}
          aria-modal={isCentered ? 'true' : undefined}
          aria-label="Demo session countdown"
          className={`fixed z-[9985] pointer-events-auto transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isCentered
              ? 'top-1/2 right-1/2 translate-x-1/2 -translate-y-1/2 w-[calc(100vw-32px)] max-w-sm rounded-3xl bg-slate-900/95 border border-slate-800 p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl'
              : 'top-[46px] right-2 sm:top-3 sm:right-3 translate-x-0 translate-y-0 rounded-full bg-slate-950/90 border border-slate-800 px-3 py-1.5 backdrop-blur-xl shadow-[0_8px_30px_rgba(0,0,0,0.65)]'
          }`}
        >
          {isCentered ? (
            <div className="flex flex-col items-center text-center">
              <div className="w-11 h-11 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mb-3">
                <Clock className="w-5 h-5 text-sky-400" />
              </div>

              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-semibold text-emerald-300 mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live Sandbox Session
              </span>

              <h2 className="text-lg font-bold text-white tracking-tight">
                25-Minute Demo Active
              </h2>

              <div className="mt-2 font-mono text-3xl font-extrabold tabular-nums tracking-tight text-sky-300">
                {formattedTime}
              </div>

              <p className="mt-2.5 text-xs text-slate-400 leading-relaxed max-w-xs">
                Explore everything locally with zero cloud writes. This countdown will dock neatly into the top-right corner.
              </p>

              <button
                type="button"
                onClick={handleAcknowledgeIntro}
                className="mt-5 w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Okay, Got It</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-sky-300 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>DEMO · {formattedTime}</span>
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
