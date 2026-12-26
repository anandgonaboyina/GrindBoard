'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Minimize2, Plus, ShieldOff, Sparkles, X } from 'lucide-react';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

interface AppLimitPrompt {
  exe: string;
  displayName: string;
  usedSeconds: number;
  limitMinutes: number;
  iconDataUri?: string | null;
}

function formatDuration(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function AppLimitPage() {
  const [prompt, setPrompt] = useState<AppLimitPrompt | null>(null);
  const [customVal, setCustomVal] = useState('10');
  const [customUnit, setCustomUnit] = useState<'min' | 'hr'>('min');
  const [busy, setBusy] = useState(false);

  const getCustomMinutes = () => {
    const raw = Number(customVal);
    if (!Number.isFinite(raw) || raw <= 0) return customUnit === 'hr' ? 60 : 5;
    return Math.max(1, Math.min(1440, Math.round(customUnit === 'hr' ? raw * 60 : raw)));
  };

  useEffect(() => {
    document.documentElement.classList.add('tauri-overlay-transparent');
    document.body.classList.add('tauri-overlay-transparent');
    if (isTauriDesktop()) {
      void tauriInvoke<AppLimitPrompt | null>('get_active_app_limit_prompt')
        .then((p) => setPrompt(p))
        .catch(() => {});
    }
    return () => {
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  const act = async (action: 'add_minutes' | 'ignore_today' | 'dismiss' | 'minimize', minutes?: number) => {
    if (!prompt || busy || !isTauriDesktop()) return;
    setBusy(true);
    try {
      await tauriInvoke('grant_app_time_extension', {
        exe: prompt.exe,
        action,
        minutes: minutes ?? null,
      });
    } catch {
      setBusy(false);
    }
  };

  if (!prompt) {
    return (
      <div className="w-screen h-screen bg-transparent flex items-center justify-center p-2">
        <div className="w-full h-full rounded-[24px] bg-[#020617] border border-amber-400/40 flex items-center justify-center text-xs text-slate-400">
          Loading app limit…
        </div>
      </div>
    );
  }

  const limitSecs = Math.max(60, prompt.limitMinutes * 60);
  const pct = Math.min(100, Math.round((prompt.usedSeconds / limitSecs) * 100));
  const initial = (prompt.displayName || prompt.exe).trim().charAt(0).toUpperCase() || '?';

  return (
    <div className="w-screen h-screen bg-transparent overflow-hidden select-none">
      <div className="w-full h-full rounded-[24px] bg-[#020617] border border-amber-400/50 text-white p-4 flex flex-col justify-between gap-3">
        {/* Top row */}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
            <Clock className="w-3 h-3" />
            Daily App Limit Reached
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('dismiss')}
            className="p-1 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-white/60 hover:text-white cursor-pointer"
            title="Dismiss (nudges again in 60s)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* App identity & progress */}
        <div className="flex flex-col items-center text-center gap-2">
          {prompt.iconDataUri ? (
            <img
              src={prompt.iconDataUri}
              alt={prompt.displayName}
              className="w-12 h-12 rounded-2xl bg-slate-900 border border-white/10 p-1.5 object-contain"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-xl font-black text-amber-300">
              {initial}
            </div>
          )}
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white leading-tight">
              {prompt.displayName}
            </h1>
            <p className="text-[11px] font-mono text-slate-400">{prompt.exe}</p>
          </div>

          <div className="w-full max-w-[300px] space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="text-amber-300 font-bold">{formatDuration(prompt.usedSeconds)} used</span>
              <span className="text-slate-400">{prompt.limitMinutes}m limit</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div className="h-full rounded-full bg-amber-400" style={{ width: `${pct}%` }} />
            </div>
          </div>
        </div>

        {/* Extension buttons */}
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-3 gap-1.5">
            {[5, 15, 30].map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy}
                onClick={() => void act('add_minutes', m)}
                className="inline-flex items-center justify-center gap-1 py-1.5 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-amber-500/20 hover:border-amber-400/45 text-amber-100 font-bold text-xs cursor-pointer transition-colors"
              >
                <Plus className="w-3 h-3 text-amber-300" />
                <span>{m} min</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-amber-400/25 bg-white/[0.04] px-2.5 py-1.5">
            <input
              type="text"
              inputMode="decimal"
              value={customVal}
              onChange={(e) => setCustomVal(e.target.value.replace(/[^0-9.]/g, ''))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void act('add_minutes', getCustomMinutes());
                }
              }}
              onKeyUp={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="w-16 rounded-lg bg-black/40 border border-white/10 focus:border-amber-400/70 px-2 py-1 text-center font-mono text-xs font-bold text-white outline-none"
            />
            <div className="inline-flex rounded-lg bg-black/40 border border-white/10 overflow-hidden shrink-0">
              {(['min', 'hr'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    if (u === customUnit) return;
                    const curMins = getCustomMinutes();
                    setCustomUnit(u);
                    setCustomVal(
                      u === 'hr'
                        ? String(Number((curMins / 60).toFixed(1)))
                        : String(curMins),
                    );
                  }}
                  className={`px-2 py-1 text-[10px] font-bold cursor-pointer ${
                    customUnit === u ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act('add_minutes', getCustomMinutes())}
              className="ml-auto inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-xs cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>Allow Extra</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void act('minimize')}
            className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm cursor-pointer transition-colors"
          >
            <Minimize2 className="w-4 h-4" />
            <span>Minimize App &amp; Take a Break</span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void act('ignore_today')}
              className="inline-flex items-center justify-center gap-1 py-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 font-semibold text-xs cursor-pointer"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Ignore Today</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act('dismiss')}
              className="inline-flex items-center justify-center gap-1 py-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 font-semibold text-xs cursor-pointer"
            >
              <span>Dismiss</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
