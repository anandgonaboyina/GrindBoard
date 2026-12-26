'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Clock,
  EyeOff,
  FolderOpen,
  History,
  Monitor,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { markFilePickerOpen, scheduleFilePickerClose } from '@/lib/filePickerGuard';

interface TrackedAppConfig {
  exe: string;
  displayName: string;
  dailyLimitMinutes: number | null;
  exemptFromIdle?: boolean;
  bonusDate?: string | null;
  bonusMinutesToday?: number;
  ignoreLimitDate?: string | null;
  iconDataUri?: string | null;
}

interface AppTimeConfigView {
  enabled: boolean;
  paused: boolean;
  idleTimeoutMinutes: number;
  trackSleepMode: boolean;
  trackIdle: boolean;
  trackOther: boolean;
  trackedApps: TrackedAppConfig[];
  recentlySeen: TrackedAppConfig[];
  todayDate: string;
}

interface RunningAppEntry {
  exe: string;
  displayName: string;
  exePath: string;
  iconDataUri?: string | null;
}

interface AppTimeStatRow {
  exe: string;
  displayName: string;
  seconds: number;
  dailyLimitMinutes: number | null;
  effectiveLimitMinutes: number | null;
  iconDataUri?: string | null;
  isTracked: boolean;
}

interface AppTimeStatsResponse {
  range: 'today' | '7d' | '30d';
  startDate: string;
  endDate: string;
  totalFocusSeconds: number;
  sleepSeconds: number;
  idleSeconds: number;
  otherSeconds: number;
  apps: AppTimeStatRow[];
}

type LimitUnit = 'min' | 'hr';

function formatDuration(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function AppIconBadge({
  name,
  iconDataUri,
  size = 'md',
}: {
  name: string;
  iconDataUri?: string | null;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'w-7 h-7 rounded-lg text-[11px]' : 'w-9 h-9 rounded-xl text-xs';
  if (iconDataUri) {
    return (
      <img
        src={iconDataUri}
        alt={name}
        className={`${dim} object-contain bg-slate-900/80 border border-white/10 p-1 shrink-0`}
      />
    );
  }
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      className={`${dim} flex items-center justify-center font-black text-sky-300 bg-sky-500/15 border border-sky-400/30 shrink-0`}
    >
      {initial}
    </div>
  );
}

function minsToUnitDraft(mins: number | null | undefined, unit: LimitUnit): string {
  if (!mins || mins <= 0) return '';
  if (unit === 'hr') {
    const h = mins / 60;
    return Number.isInteger(h) ? String(h) : h.toFixed(1).replace(/\.0$/, '');
  }
  return String(mins);
}

export default function AppTimeTab() {
  const [config, setConfig] = useState<AppTimeConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [runningApps, setRunningApps] = useState<RunningAppEntry[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);

  const [statsRange, setStatsRange] = useState<'today' | '7d' | '30d'>('today');
  const [stats, setStats] = useState<AppTimeStatsResponse | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const [idleInput, setIdleInput] = useState('15');
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});
  const [limitUnits, setLimitUnits] = useState<Record<string, LimitUnit>>({});
  const [confirmClear, setConfirmClear] = useState(false);

  const syncDraftsFromConfig = useCallback((cfg: AppTimeConfigView, unitMap?: Record<string, LimitUnit>) => {
    setIdleInput(String(cfg.idleTimeoutMinutes ?? 15));
    const drafts: Record<string, string> = {};
    const nextUnits: Record<string, LimitUnit> = { ...(unitMap || {}) };
    for (const a of cfg.trackedApps || []) {
      const unit = nextUnits[a.exe] || (a.dailyLimitMinutes && a.dailyLimitMinutes >= 60 && a.dailyLimitMinutes % 60 === 0 ? 'hr' : 'min');
      nextUnits[a.exe] = unit;
      drafts[a.exe] = minsToUnitDraft(a.dailyLimitMinutes, unit);
    }
    setLimitUnits(nextUnits);
    setLimitDrafts(drafts);
  }, []);

  const loadConfigAndStats = useCallback(
    async (rangeToLoad: 'today' | '7d' | '30d' = 'today') => {
      if (!isTauriDesktop()) return;
      try {
        const cfg = await tauriInvoke<AppTimeConfigView>('get_app_time_config');
        if (!cfg) return;
        setConfig(cfg);
        syncDraftsFromConfig(cfg);
        if (cfg.enabled) {
          setLoadingStats(true);
          const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', {
            range: rangeToLoad,
          });
          if (s) setStats(s);
        } else {
          setStats(null);
        }
      } catch {
        // ignore invoke errors outside desktop runtime
      } finally {
        setLoading(false);
        setLoadingStats(false);
      }
    },
    [syncDraftsFromConfig],
  );

  useEffect(() => {
    void loadConfigAndStats(statsRange);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Stay strictly synced with the system tray Pause / Resume App Time Tracking item
  useEffect(() => {
    if (!isTauriDesktop()) return;
    let unlisten: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen('grindboard-app-time-updated', () => {
          void loadConfigAndStats(statsRange);
        }),
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [loadConfigAndStats, statsRange]);

  const refreshStats = async (range: 'today' | '7d' | '30d') => {
    if (!isTauriDesktop()) return;
    setStatsRange(range);
    setLoadingStats(true);
    try {
      const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', { range });
      if (s) setStats(s);
    } catch {
      // ignore
    } finally {
      setLoadingStats(false);
    }
  };

  const persistConfig = async (next: AppTimeConfigView, unitMapOverride?: Record<string, LimitUnit>) => {
    if (!isTauriDesktop()) return;
    setSaving(true);
    try {
      const saved = await tauriInvoke<AppTimeConfigView>('set_app_time_config', {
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
            dailyLimitMinutes: a.dailyLimitMinutes && a.dailyLimitMinutes > 0 ? a.dailyLimitMinutes : null,
            exemptFromIdle: Boolean(a.exemptFromIdle),
            bonusDate: a.bonusDate ?? null,
            bonusMinutesToday: a.bonusMinutesToday ?? 0,
            ignoreLimitDate: a.ignoreLimitDate ?? null,
          })),
        },
      });
      if (!saved) return;
      setConfig(saved);
      syncDraftsFromConfig(saved, unitMapOverride ?? limitUnits);
      if (saved.enabled) {
        const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', {
          range: statsRange,
        });
        if (s) setStats(s);
      } else {
        setStats(null);
      }
    } finally {
      setSaving(false);
    }
  };

  const openAppPicker = async () => {
    setPickerOpen(true);
    setLoadingApps(true);
    try {
      const list = await tauriInvoke<RunningAppEntry[]>('get_running_apps_for_tracking');
      setRunningApps(list ?? []);
    } catch {
      setRunningApps([]);
    } finally {
      setLoadingApps(false);
    }
  };

  const handleAddApp = async (entry: { exe: string; displayName: string; iconDataUri?: string | null }) => {
    if (!config) return;
    if (config.trackedApps.some((a) => a.exe === entry.exe)) return;
    await persistConfig({
      ...config,
      trackedApps: [
        ...config.trackedApps,
        {
          exe: entry.exe,
          displayName: entry.displayName,
          dailyLimitMinutes: null,
          exemptFromIdle: false,
          iconDataUri: entry.iconDataUri ?? null,
        },
      ],
    });
  };

  const handlePickManualFile = async () => {
    if (!config) return;
    markFilePickerOpen();
    try {
      const picked = await tauriInvoke<{ name: string; path: string } | null>('pick_local_app_file');
      if (!picked || !picked.path) return;
      const baseName = picked.path.split(/[\\/]/).pop() || picked.name;
      const exe = baseName.toLowerCase().endsWith('.exe')
        ? baseName.toLowerCase()
        : `${picked.name.trim().toLowerCase().replace(/[^a-z0-9._ -]/g, '')}.exe`;
      if (!exe || config.trackedApps.some((a) => a.exe === exe)) return;
      const iconDataUri = await tauriInvoke<string | null>('cache_app_time_icon', {
        exe,
        sourcePath: picked.path,
      });
      await persistConfig({
        ...config,
        trackedApps: [
          ...config.trackedApps,
          {
            exe,
            displayName: picked.name.trim() || exe.replace(/\.exe$/i, ''),
            dailyLimitMinutes: null,
            exemptFromIdle: false,
            iconDataUri: iconDataUri ?? null,
          },
        ],
      });
    } catch {
      // cancelled or unsupported
    } finally {
      scheduleFilePickerClose(600);
    }
  };

  const handleRemoveTrackedApp = async (exe: string) => {
    if (!config) return;
    await persistConfig({
      ...config,
      trackedApps: config.trackedApps.filter((a) => a.exe !== exe),
    });
  };

  const handleSaveLimit = async (exe: string, unitOverride?: LimitUnit) => {
    if (!config) return;
    const unit = unitOverride ?? limitUnits[exe] ?? 'min';
    const raw = (limitDrafts[exe] ?? '').trim();
    const num = Number(raw);
    const parsed =
      raw === ''
        ? null
        : Number.isFinite(num) && num > 0
          ? Math.max(1, Math.min(1440, Math.round(unit === 'hr' ? num * 60 : num)))
          : null;
    if (raw !== '' && parsed === null) return;
    await persistConfig(
      {
        ...config,
        trackedApps: config.trackedApps.map((a) =>
          a.exe === exe ? { ...a, dailyLimitMinutes: parsed } : a,
        ),
      },
      { ...limitUnits, [exe]: unit },
    );
  };

  const handleSwitchUnit = (exe: string, nextUnit: LimitUnit) => {
    if (!config) return;
    const app = config.trackedApps.find((a) => a.exe === exe);
    const nextUnits = { ...limitUnits, [exe]: nextUnit };
    setLimitUnits(nextUnits);
    setLimitDrafts((prev) => ({
      ...prev,
      [exe]: minsToUnitDraft(app?.dailyLimitMinutes, nextUnit),
    }));
  };

  const handleToggleExemptIdle = async (exe: string) => {
    if (!config) return;
    await persistConfig({
      ...config,
      trackedApps: config.trackedApps.map((a) =>
        a.exe === exe ? { ...a, exemptFromIdle: !a.exemptFromIdle } : a,
      ),
    });
  };

  const handleConfirmClearHistory = async () => {
    setConfirmClear(false);
    await tauriInvoke('clear_app_time_history');
    await loadConfigAndStats(statsRange);
  };

  const trackedExeSet = useMemo(
    () => new Set((config?.trackedApps || []).map((a) => a.exe)),
    [config?.trackedApps],
  );

  const statsMaxSeconds = useMemo(() => {
    if (!stats) return 1;
    return Math.max(
      1,
      stats.sleepSeconds,
      stats.idleSeconds,
      stats.otherSeconds,
      ...stats.apps.map((a) => a.seconds),
    );
  }, [stats]);

  if (!isTauriDesktop()) return null;

  if (loading || !config) {
    return (
      <div className="rounded-xl border border-white/10 bg-black/40 p-4 text-center text-[11px] text-white/50">
        Loading local app time tracker…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 p-2.5 md:p-3 rounded-xl bg-gradient-to-br from-emerald-950/30 via-white/[0.03] to-sky-950/25 border border-emerald-400/25 shadow-sm">
      {/* Section Header & Master Toggle */}
      <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
        <h4 className="text-[10px] md:text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5" /> Local App Time Tracker &amp; Daily Timer
        </h4>
        <span className="text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
          100% Local
        </span>
      </div>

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
          onClick={() => void persistConfig({ ...config, enabled: !config.enabled })}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
            config.enabled ? 'bg-emerald-500' : 'bg-white/20'
          }`}
          aria-pressed={config.enabled}
          aria-label="Enable Local App Time Tracking"
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
              config.enabled ? 'translate-x-4.5' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {config.enabled && (
        <div className="flex flex-col gap-2.5">
          {/* Controls bar */}
          <div className="rounded-lg border border-white/10 bg-black/40 p-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persistConfig({ ...config, paused: !config.paused })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold border transition-colors cursor-pointer ${
                    config.paused
                      ? 'bg-amber-500/20 border-amber-400/40 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {config.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                  <span>{config.paused ? 'Resume Tracking' : 'Pause Tracking'}</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-white/10 text-[10.5px] text-white/75">
                  <Clock className="w-3 h-3 text-sky-400" />
                  <span>Idle timeout (min)</span>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={idleInput}
                    onChange={(e) => setIdleInput(e.target.value)}
                    onBlur={() => {
                      const val = Math.max(1, Math.min(240, Math.round(Number(idleInput) || 15)));
                      setIdleInput(String(val));
                      if (val !== config.idleTimeoutMinutes) {
                        void persistConfig({ ...config, idleTimeoutMinutes: val });
                      }
                    }}
                    className="w-11 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center font-mono font-bold text-white outline-none focus:border-sky-400"
                  />
                </label>
              </div>

              {/* Inline Clear All History confirmation */}
              {confirmClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-rose-300">Clear All?</span>
                  <button
                    type="button"
                    onClick={() => void handleConfirmClearHistory()}
                    className="px-2 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[10px] font-black cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[10.5px] font-bold cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear All History</span>
                </button>
              )}
            </div>

            {/* 3 Split Non-Focus Bucket Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-2 border-t border-white/10">
              <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-[10px] text-white/80 cursor-pointer">
                <span className="flex items-center gap-1.5 truncate">
                  <Moon className="w-3 h-3 text-indigo-400 shrink-0" />
                  <span>Track Sleep Mode</span>
                </span>
                <input
                  type="checkbox"
                  checked={config.trackSleepMode}
                  onChange={(e) =>
                    void persistConfig({ ...config, trackSleepMode: e.target.checked })
                  }
                  className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-[10px] text-white/80 cursor-pointer">
                <span className="flex items-center gap-1.5 truncate">
                  <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>Track Idle</span>
                </span>
                <input
                  type="checkbox"
                  checked={config.trackIdle}
                  onChange={(e) =>
                    void persistConfig({ ...config, trackIdle: e.target.checked })
                  }
                  className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-[10px] text-white/80 cursor-pointer">
                <span className="flex items-center gap-1.5 truncate">
                  <Monitor className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>Track Other (nameless)</span>
                </span>
                <input
                  type="checkbox"
                  checked={config.trackOther}
                  onChange={(e) =>
                    void persistConfig({ ...config, trackOther: e.target.checked })
                  }
                  className="accent-sky-400 w-3.5 h-3.5 cursor-pointer shrink-0"
                />
              </label>
            </div>
            <p className="text-[9px] text-white/40 px-0.5">
              Single-bucket precedence: Locked/Suspended &gt; Sleep Mode &gt; Idle (unless exempted) &gt; Focus Apps &gt; Other Apps. Counts windowed, snapped, maximized &amp; fullscreen windows.
            </p>
          </div>

          {/* Selected Focus Apps */}
          <div className="rounded-lg border border-white/10 bg-black/40 overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-white/10">
              <div>
                <h5 className="text-[10.5px] font-black uppercase tracking-wider text-white/90">
                  Selected Focus Apps ({config.trackedApps.length})
                </h5>
                <p className="text-[9px] text-white/45">
                  Optional daily limit (min / hr) &amp; idle exemption for video/lecture apps.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void openAppPicker()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[10.5px] font-black cursor-pointer transition-colors shrink-0"
              >
                <Plus className="w-3 h-3 stroke-[2.5]" />
                <span>Add App</span>
              </button>
            </div>

            {config.trackedApps.length === 0 ? (
              <div className="p-4 text-center text-[11px] text-white/50">
                No focus apps selected yet. Click <strong>Add App</strong> to pick currently open apps.
              </div>
            ) : (
              <div className="divide-y divide-white/10">
                {config.trackedApps.map((app) => {
                  const unit = limitUnits[app.exe] || 'min';
                  return (
                    <div
                      key={app.exe}
                      className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <AppIconBadge name={app.displayName} iconDataUri={app.iconDataUri} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {app.displayName}
                          </p>
                          <p className="text-[10px] font-mono text-white/45 truncate">{app.exe}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleExemptIdle(app.exe)}
                          title="Keep counting even with no mouse/keyboard input (for lectures/videos)"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                            app.exemptFromIdle
                              ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                              : 'bg-slate-950 border-white/10 text-white/45 hover:text-white/80'
                          }`}
                        >
                          <EyeOff className="w-3 h-3" />
                          <span>No-Idle</span>
                        </button>

                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-950 border border-white/10 text-[10px] text-white/55">
                          <span>Limit</span>
                          <input
                            type="number"
                            min={unit === 'hr' ? 0.5 : 1}
                            max={unit === 'hr' ? 24 : 1440}
                            step={unit === 'hr' ? 0.5 : 1}
                            placeholder="Off"
                            value={limitDrafts[app.exe] ?? ''}
                            onChange={(e) =>
                              setLimitDrafts((prev) => ({ ...prev, [app.exe]: e.target.value }))
                            }
                            onBlur={() => void handleSaveLimit(app.exe)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveLimit(app.exe);
                              }
                            }}
                            className="w-12 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center font-mono font-bold text-white placeholder:text-slate-600 outline-none focus:border-sky-400"
                          />
                          <div className="inline-flex rounded bg-slate-900 border border-slate-800 overflow-hidden">
                            {(['min', 'hr'] as const).map((u) => (
                              <button
                                key={u}
                                type="button"
                                onClick={() => handleSwitchUnit(app.exe, u)}
                                className={`px-1.5 py-0.5 text-[9px] font-bold cursor-pointer ${
                                  unit === u ? 'bg-sky-400 text-slate-950' : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                {u}
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleRemoveTrackedApp(app.exe)}
                          title="Stop tracking (preserves 30-day history)"
                          className="p-1.5 rounded-lg border border-white/10 bg-slate-950 hover:bg-rose-500/20 hover:border-rose-500/40 text-white/45 hover:text-rose-300 cursor-pointer transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add App Picker (Currently Open + Privacy-Safe Recently Seen) */}
          {pickerOpen && (
            <div className="rounded-lg border border-sky-400/35 bg-slate-950/90 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-[10.5px] font-black uppercase tracking-wider text-sky-300">
                  Add Focus App (Windowed / Fullscreen / UWP)
                </h5>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handlePickManualFile()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[10px] font-bold text-slate-200 cursor-pointer"
                  >
                    <FolderOpen className="w-3 h-3 text-amber-300" />
                    <span>Browse .exe / .lnk</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openAppPicker()}
                    className="p-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
                    title="Refresh running apps"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingApps ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    className="p-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {loadingApps ? (
                <p className="text-[11px] text-white/50 py-3 text-center">Scanning open windows…</p>
              ) : runningApps.length === 0 ? (
                <p className="text-[11px] text-white/50 py-3 text-center">
                  No other visible apps detected right now. Try <strong>Browse .exe / .lnk</strong>.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                  {runningApps.map((entry) => {
                    const already = trackedExeSet.has(entry.exe);
                    return (
                      <button
                        key={entry.exe}
                        type="button"
                        disabled={already || saving}
                        onClick={() => void handleAddApp(entry)}
                        className={`flex items-center gap-2 p-2 rounded-lg border text-left transition-colors ${
                          already
                            ? 'border-emerald-500/30 bg-emerald-500/10 opacity-70 cursor-default'
                            : 'border-white/10 bg-slate-900/70 hover:bg-slate-800 hover:border-sky-400/40 cursor-pointer'
                        }`}
                      >
                        <AppIconBadge
                          name={entry.displayName}
                          iconDataUri={entry.iconDataUri}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold text-white truncate">
                            {entry.displayName}
                          </p>
                          <p className="text-[9.5px] font-mono text-white/45 truncate">
                            {entry.exe}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold text-sky-300 shrink-0">
                          {already ? 'Added' : '+ Add'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Privacy-safe Recently Seen (only previously selected apps in saved history) */}
              {config.recentlySeen && config.recentlySeen.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/55">
                    <History className="w-3 h-3 text-sky-400" />
                    <span>Recently seen (your saved tracked apps)</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {config.recentlySeen.map((r) => (
                      <button
                        key={r.exe}
                        type="button"
                        disabled={saving}
                        onClick={() => void handleAddApp(r)}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-white/10 bg-slate-900 hover:bg-slate-800 hover:border-sky-400/40 text-[10px] font-semibold text-white/85 cursor-pointer"
                      >
                        <AppIconBadge name={r.displayName} iconDataUri={r.iconDataUri} size="sm" />
                        <span>{r.displayName}</span>
                        <Plus className="w-3 h-3 text-sky-300" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* On-demand 4-bucket Stats View */}
          <div className="rounded-lg border border-white/10 bg-black/40 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <h5 className="text-[10.5px] font-black uppercase tracking-wider text-white/90">
                  Local Usage Breakdown
                </h5>
                <button
                  type="button"
                  onClick={() => void refreshStats(statsRange)}
                  className="p-1 rounded text-white/45 hover:text-white hover:bg-white/10 cursor-pointer"
                  title="Refresh stats"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingStats ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="inline-flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-lg border border-white/10">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7 Days' },
                    { id: '30d', label: '30 Days' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void refreshStats(r.id)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                      statsRange === r.id
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-white/50 hover:text-white'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {stats && (
              <div className="space-y-3">
                {/* 4 Separate Bucket Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
                  <div className="rounded-lg border border-sky-500/20 bg-sky-500/10 p-2">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-sky-300/80">
                      Focus Apps
                    </p>
                    <p className="text-xs sm:text-sm font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.totalFocusSeconds)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/10 p-2">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-indigo-300/80">
                      Sleep Mode
                    </p>
                    <p className="text-xs sm:text-sm font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.sleepSeconds)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-2">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-amber-300/80">
                      Idle
                    </p>
                    <p className="text-xs sm:text-sm font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.idleSeconds)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-700/80 bg-slate-950/60 p-2">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                      Other Apps
                    </p>
                    <p className="text-xs sm:text-sm font-mono font-black text-slate-200 mt-0.5 tabular-nums">
                      {formatDuration(stats.otherSeconds)}
                    </p>
                  </div>
                </div>

                {stats.apps.length === 0 ? (
                  <p className="text-[11px] text-white/45 text-center py-3">
                    No focus app activity recorded for this range yet.
                  </p>
                ) : (
                  <div className="space-y-2 pt-0.5">
                    {stats.apps.map((row) => {
                      const pct = Math.min(100, Math.round((row.seconds / statsMaxSeconds) * 100));
                      return (
                        <div key={row.exe} className="flex items-center gap-2.5">
                          <AppIconBadge
                            name={row.displayName}
                            iconDataUri={row.iconDataUri}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-white truncate">
                                {row.displayName}
                                {!row.isTracked && (
                                  <span className="ml-1 text-[9.5px] font-normal text-white/40">
                                    (removed)
                                  </span>
                                )}
                              </span>
                              <span className="font-mono font-bold text-sky-300 tabular-nums shrink-0">
                                {formatDuration(row.seconds)}
                                {statsRange === 'today' && row.dailyLimitMinutes
                                  ? ` / ${row.dailyLimitMinutes}m`
                                  : ''}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-sky-400 transition-all duration-300"
                                style={{ width: `${Math.max(pct, row.seconds > 0 ? 3 : 0)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
