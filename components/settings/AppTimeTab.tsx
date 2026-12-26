'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  ExternalLink,
  Monitor,
  Moon,
  Pause,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { broadcastOverlayMessage, isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

interface AppTimeConfigLite {
  enabled: boolean;
  paused: boolean;
  idleTimeoutMinutes: number;
  trackSleepMode: boolean;
  trackIdle: boolean;
  trackOther: boolean;
  trackedApps: Array<{
    exe: string;
    displayName: string;
    dailyLimitMinutes: number | null;
    exemptFromIdle?: boolean;
    bonusDate?: string | null;
    bonusMinutesToday?: number;
    ignoreLimitDate?: string | null;
  }>;
}

export default function AppTimeTab() {
  const [config, setConfig] = useState<AppTimeConfigLite | null>(null);
  const [saving, setSaving] = useState(false);
  const [idleInput, setIdleInput] = useState('15');

  const loadConfig = useCallback(async () => {
    if (!isTauriDesktop()) return;
    try {
      const cfg = await tauriInvoke<AppTimeConfigLite>('get_app_time_config');
      if (!cfg) return;
      setConfig(cfg);
      setIdleInput(String(cfg.idleTimeoutMinutes ?? 15));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    if (!isTauriDesktop()) return;
    let unlisten: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen('grindboard-app-time-updated', () => {
          void loadConfig();
        }),
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [loadConfig]);

  const persist = async (next: AppTimeConfigLite) => {
    if (!isTauriDesktop()) return;
    setSaving(true);
    try {
      const saved = await tauriInvoke<AppTimeConfigLite>('set_app_time_config', {
        config: {
          enabled: next.enabled,
          paused: next.paused,
          idleTimeoutMinutes: Math.max(1, Math.min(240, Math.round(next.idleTimeoutMinutes || 15))),
          trackSleepMode: next.trackSleepMode,
          trackIdle: next.trackIdle,
          trackOther: next.trackOther,
          trackedApps: next.trackedApps.map((a) => ({
            exe: a.exe,
            displayName: a.displayName,
            dailyLimitMinutes: a.dailyLimitMinutes ?? null,
            exemptFromIdle: Boolean(a.exemptFromIdle),
            bonusDate: a.bonusDate ?? null,
            bonusMinutesToday: a.bonusMinutesToday ?? 0,
            ignoreLimitDate: a.ignoreLimitDate ?? null,
          })),
        },
      });
      if (saved) {
        setConfig(saved);
        setIdleInput(String(saved.idleTimeoutMinutes ?? 15));
        window.dispatchEvent(new CustomEvent('grindboard-app-time-config-changed'));
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isTauriDesktop() || !config) return null;

  return (
    <div className="flex flex-col gap-2.5 p-2.5 md:p-3 rounded-xl bg-gradient-to-br from-emerald-950/30 via-white/[0.03] to-sky-950/25 border border-emerald-400/25 shadow-sm">
      <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
        <h4 className="text-[10px] md:text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5" /> Local App Time Tracker
        </h4>
        <span className="text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
          100% Local
        </span>
      </div>

      {/* Enable toggle + 1-line privacy note */}
      <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border bg-black/40 border-white/10">
        <div className="flex flex-col min-w-0">
          <span className="text-[10.5px] md:text-xs font-bold text-white/90">
            Enable Local App Time Tracking
          </span>
          <span className="text-[9px] text-white/50 flex items-center gap-1 mt-0.5">
            <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
            <span>
              Stays 100% local on this PC (last 30 days). Only tracks selected app names — never tabs, titles, or cloud.
            </span>
          </span>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void persist({ ...config, enabled: !config.enabled })}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
            config.enabled ? 'bg-emerald-500' : 'bg-white/20'
          }`}
          aria-pressed={config.enabled}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
              config.enabled ? 'translate-x-4.5' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {config.enabled && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border bg-black/40 border-white/10">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void persist({ ...config, paused: !config.paused })}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                  config.paused
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800'
                }`}
              >
                {config.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span>{config.paused ? 'Resume' : 'Pause'}</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950/70 border border-white/10 text-[10.5px] text-white/75">
                <Clock className="w-3 h-3 text-sky-400" />
                <span>Idle (min)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={idleInput}
                  onChange={(e) => setIdleInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = Math.max(1, Math.min(240, parseInt(idleInput || '15', 10) || 15));
                      setIdleInput(String(val));
                      void persist({ ...config, idleTimeoutMinutes: val });
                    }
                  }}
                  onKeyUp={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onBlur={() => {
                    const val = Math.max(1, Math.min(240, parseInt(idleInput || '15', 10) || 15));
                    setIdleInput(String(val));
                    if (val !== config.idleTimeoutMinutes) {
                      void persist({ ...config, idleTimeoutMinutes: val });
                    }
                  }}
                  className="w-11 bg-slate-900 border border-slate-700 focus:border-sky-400 rounded px-1 py-0.5 text-center font-mono font-bold text-white outline-none"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => {
                broadcastOverlayMessage({ type: 'OPEN_APP_TIME_MODAL' });
                window.dispatchEvent(new CustomEvent('grindboard-open-app-time-modal'));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10.5px] font-black cursor-pointer shrink-0"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open App Time Manager ({config.trackedApps.length})</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[10px] text-white/80 cursor-pointer">
              <span className="flex items-center gap-1.5 truncate">
                <Moon className="w-3 h-3 text-indigo-400 shrink-0" />
                <span>Sleep Mode</span>
              </span>
              <input
                type="checkbox"
                checked={config.trackSleepMode}
                onChange={(e) => void persist({ ...config, trackSleepMode: e.target.checked })}
                className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
              />
            </label>
            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[10px] text-white/80 cursor-pointer">
              <span className="flex items-center gap-1.5 truncate">
                <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                <span>Idle Time</span>
              </span>
              <input
                type="checkbox"
                checked={config.trackIdle}
                onChange={(e) => void persist({ ...config, trackIdle: e.target.checked })}
                className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
              />
            </label>
            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[10px] text-white/80 cursor-pointer">
              <span className="flex items-center gap-1.5 truncate">
                <Monitor className="w-3 h-3 text-slate-400 shrink-0" />
                <span>Other (nameless)</span>
              </span>
              <input
                type="checkbox"
                checked={config.trackOther}
                onChange={(e) => void persist({ ...config, trackOther: e.target.checked })}
                className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
              />
            </label>
          </div>
        </>
      )}
    </div>
  );
}
