'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Monitor,
  Globe,
  Play,
  Pause,
  Sparkles,
  Trophy,
  Clock,
  Layers,
  Users,
} from 'lucide-react';

function computeSecondsLeftToday(): number {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(0, Math.floor((midnight.getTime() - now.getTime()) / 1000));
}

function formatHMS(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function HeroProductPreview() {
  const [surfaceMode, setSurfaceMode] = useState<'desktop' | 'web'>('desktop');
  const [timerRunning, setTimerRunning] = useState(true);
  const [focusSecs, setFocusSecs] = useState(24 * 60 + 18);
  const [dayLeftSecs, setDayLeftSecs] = useState<number>(8 * 3600 + 14 * 60 + 42);
  const [nudgeAcknowledged, setNudgeAcknowledged] = useState(false);

  useEffect(() => {
    setDayLeftSecs(computeSecondsLeftToday());
    const id = setInterval(() => {
      setDayLeftSecs(computeSecondsLeftToday());
      setFocusSecs((prev) => {
        if (!timerRunning) return prev;
        return prev > 0 ? prev - 1 : 25 * 60;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  const focusMMSS = `${String(Math.floor(focusSecs / 60)).padStart(2, '0')}:${String(focusSecs % 60).padStart(2, '0')}`;

  return (
    <div className="relative w-full">
      <div className="pointer-events-none absolute -inset-4 bg-gradient-to-tr from-sky-500/15 via-transparent to-emerald-500/15 blur-2xl rounded-3xl" />

      <div className="relative rounded-2xl sm:rounded-3xl bg-slate-900/90 border border-slate-800 shadow-[0_28px_90px_rgba(0,0,0,0.75)] overflow-hidden backdrop-blur-xl">
        {/* Window Chrome + Interactive Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800/90 bg-slate-950/85">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
            <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
            <span className="ml-2 text-[11px] font-mono text-slate-400">
              {surfaceMode === 'desktop'
                ? 'Live Windows Desktop · Floats Over VS Code & Chrome'
                : 'Global Grind Arena · /dashboard'}
            </span>
          </div>

          <div className="inline-flex items-center rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setSurfaceMode('desktop')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                surfaceMode === 'desktop'
                  ? 'bg-sky-500/15 text-sky-300 border border-sky-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Monitor className="w-3 h-3" />
              <span>Desktop Engine</span>
            </button>
            <button
              type="button"
              onClick={() => setSurfaceMode('web')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                surfaceMode === 'web'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>Web App</span>
            </button>
          </div>
        </div>

        {/* Simulated Workspace Canvas */}
        <div className="relative p-4 sm:p-6 bg-slate-950/75 min-h-[360px] flex flex-col justify-between gap-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-45"
            style={{
              background:
                surfaceMode === 'desktop'
                  ? 'radial-gradient(500px circle at 75% 20%, rgba(56, 189, 248, 0.14), transparent 60%), radial-gradient(420px circle at 20% 80%, rgba(16, 185, 129, 0.10), transparent 60%)'
                  : 'radial-gradient(500px circle at 30% 25%, rgba(16, 185, 129, 0.14), transparent 60%), radial-gradient(450px circle at 80% 75%, rgba(56, 189, 248, 0.12), transparent 60%)',
            }}
          />

          {/* Floating Top Focus Pill */}
          <div className="relative z-10 flex items-center justify-center">
            <button
              type="button"
              onClick={() => setTimerRunning((v) => !v)}
              title="Click to toggle Focus Timer"
              className="group inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-slate-950/95 border border-sky-400/35 shadow-[0_8px_28px_rgba(14,165,233,0.22)] hover:border-sky-300/60 transition-all cursor-pointer"
            >
              <span className="w-5 h-5 rounded-full bg-orange-500/20 border border-orange-400/35 flex items-center justify-center">
                <Flame className="w-3 h-3 text-orange-400" />
              </span>
              <span className="text-xs font-semibold text-slate-200 tabular-nums">
                Today: <strong className="text-white">4h 15m</strong>
              </span>
              <span className="text-slate-600">|</span>
              <span className="text-xs font-mono font-bold text-sky-300 tabular-nums">
                {focusMMSS}
              </span>
              <span className="w-5 h-5 rounded-full bg-slate-800 group-hover:bg-sky-500/20 flex items-center justify-center text-slate-300">
                {timerRunning ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
              </span>
            </button>
          </div>

          {/* Main Grid Inside Preview */}
          <div className="relative z-10 grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
            {/* Day Left Clock + Quest Spotlight */}
            <div className="md:col-span-7 flex flex-col gap-3">
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex items-center justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-widest text-sky-400">
                    <Clock className="w-3 h-3" /> Time Left Today
                  </span>
                  <div className="text-2xl sm:text-3xl font-black tracking-tight text-white font-mono tabular-nums mt-1">
                    {formatHMS(dayLeftSecs)}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Wake 06:30 AM · 14d Streak Active
                  </p>
                </div>
                <div className="text-right">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Live Grinding
                  </span>
                  <div className="text-xs font-semibold text-slate-300 mt-2">
                    Global Rank <span className="text-sky-300 font-bold">#4</span>
                  </div>
                </div>
              </div>

              {/* Active Quest Card */}
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-emerald-400 flex items-center gap-1.5">
                    <Layers className="w-3 h-3" /> [ SYSTEM ] Spotlight Quest
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    75 / 90m
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-100 truncate">
                      Complete Distributed Systems Sprint
                    </span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/25 shrink-0">
                    Spaced · 7d
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div className="h-full w-5/6 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400" />
                </div>
              </div>
            </div>

            {/* Right Column: Live Squad Focus Circle + Companion */}
            <div className="md:col-span-5 flex flex-col gap-3 justify-between">
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-emerald-400" /> Focus Circle · Squad
                  </span>
                  <span className="text-[10px] font-mono text-amber-300 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-400/25 inline-flex items-center gap-1">
                    <Trophy className="w-2.5 h-2.5" /> #2 Today
                  </span>
                </div>

                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between rounded-lg bg-slate-950/90 border border-slate-800/80 px-2.5 py-1.5">
                    <span className="text-slate-200 font-medium flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> @arjun
                    </span>
                    <span className="font-mono text-emerald-300 tabular-nums">5h 10m · Focusing</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-950/90 border border-sky-500/30 px-2.5 py-1.5">
                    <span className="text-white font-semibold flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" /> You
                    </span>
                    <span className="font-mono text-sky-300 tabular-nums">4h 15m · Rank #4</span>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400">
                  Shared daily-reset group quests · Live progress
                </div>
              </div>

              {/* GrindBot Companion Mini Pill */}
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-full bg-gradient-to-br from-sky-400 to-indigo-500 flex items-center justify-center shadow-[0_0_16px_rgba(56,189,248,0.45)] transition-transform duration-300 ${
                      nudgeAcknowledged ? 'scale-110' : 'scale-100'
                    }`}
                  >
                    <Sparkles className="w-4 h-4 text-slate-950" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-100 truncate">
                      GrindBot · 22 Heroes
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {nudgeAcknowledged ? 'Focus quest locked in!' : 'Idle guard + Rank #4 badge'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNudgeAcknowledged(true);
                    setTimeout(() => setNudgeAcknowledged(false), 1800);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 transition-colors cursor-pointer shrink-0"
                >
                  {nudgeAcknowledged ? 'Locked!' : 'Focus'}
                </button>
              </div>
            </div>
          </div>

          {/* Footer Hint Inside Mockup */}
          <div className="relative z-10 flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800/80 pt-2.5">
            <span>
              {surfaceMode === 'desktop'
                ? 'Always-on-top Focus Pill & Companion float cleanly above Windows apps'
                : 'Offline-first local speed synced live via AES-256 Cloud Vault'}
            </span>
            <span className="font-mono text-sky-400 hidden sm:inline">Live Presence</span>
          </div>
        </div>
      </div>
    </div>
  );
}
