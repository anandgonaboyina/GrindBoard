'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AppWindow,
  Check,
  Clock,
  EyeOff,
  FolderOpen,
  History,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { markFilePickerOpen, scheduleFilePickerClose } from '@/lib/filePickerGuard';

export interface InstalledAppShortcutLite {
  name: string;
  path: string;
}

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

function cleanDisplayName(raw: string): string {
  return raw.replace(/\.(lnk|exe)$/i, '').replace(/\s+\(x\d+\)$/i, '').trim() || raw;
}

function minsToUnitDraft(mins: number | null | undefined, unit: LimitUnit): string {
  if (!mins || mins <= 0) return '';
  if (unit === 'hr') {
    const h = mins / 60;
    return Number.isInteger(h) ? String(h) : h.toFixed(1).replace(/\.0$/, '');
  }
  return String(mins);
}

function AppIconTile({
  name,
  iconDataUri,
  size = 'md',
}: {
  name: string;
  iconDataUri?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dim =
    size === 'sm'
      ? 'w-7 h-7 rounded-lg text-[10px]'
      : size === 'lg'
        ? 'w-10 h-10 rounded-xl text-xs'
        : 'w-9 h-9 rounded-xl text-xs';
  if (iconDataUri) {
    return (
      <img
        src={iconDataUri}
        alt={name}
        className={`${dim} object-contain bg-slate-900/90 border border-white/10 p-0.5 shrink-0`}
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

interface AppTimeModalProps {
  isOpen: boolean;
  onClose: () => void;
  installedApps?: InstalledAppShortcutLite[];
  iconMap?: Record<string, string | null>;
}

export default function AppTimeModal({
  isOpen,
  onClose,
  installedApps: installedAppsProp,
  iconMap: iconMapProp,
}: AppTimeModalProps) {
  const [mounted, setMounted] = useState(false);
  const [view, setView] = useState<'overview' | 'pick'>('overview');
  const [config, setConfig] = useState<AppTimeConfigView | null>(null);
  const [stats, setStats] = useState<AppTimeStatsResponse | null>(null);
  const [statsRange, setStatsRange] = useState<'today' | '7d' | '30d'>('today');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [runningApps, setRunningApps] = useState<RunningAppEntry[]>([]);
  const [loadingRunning, setLoadingRunning] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const [fetchedApps, setFetchedApps] = useState<InstalledAppShortcutLite[]>([]);
  const [limitDrafts, setLimitDrafts] = useState<Record<string, string>>({});
  const [limitUnits, setLimitUnits] = useState<Record<string, LimitUnit>>({});
  const [localIcons, setLocalIcons] = useState<Record<string, string | null>>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  const winApps =
    typeof window !== 'undefined'
      ? ((window as unknown as { __gbPreloadedApps?: InstalledAppShortcutLite[] }).__gbPreloadedApps ?? [])
      : [];
  const winIcons =
    typeof window !== 'undefined'
      ? ((window as unknown as { __gbPreloadedIcons?: Record<string, string | null> }).__gbPreloadedIcons ?? {})
      : {};
  const installedApps =
    installedAppsProp && installedAppsProp.length > 0
      ? installedAppsProp
      : winApps.length > 0
        ? winApps
        : fetchedApps;
  const iconMap: Record<string, string | null> = { ...winIcons, ...(iconMapProp || {}) };

  useEffect(() => {
    setMounted(true);
  }, []);

  const syncDrafts = useCallback(
    (cfg: AppTimeConfigView, unitMap?: Record<string, LimitUnit>) => {
      const drafts: Record<string, string> = {};
      const nextUnits: Record<string, LimitUnit> = { ...(unitMap || {}) };
      for (const a of cfg.trackedApps || []) {
        const unit =
          nextUnits[a.exe] ||
          (a.dailyLimitMinutes && a.dailyLimitMinutes >= 60 && a.dailyLimitMinutes % 60 === 0
            ? 'hr'
            : 'min');
        nextUnits[a.exe] = unit;
        drafts[a.exe] = minsToUnitDraft(a.dailyLimitMinutes, unit);
      }
      setLimitUnits(nextUnits);
      setLimitDrafts(drafts);
    },
    [],
  );

  const loadAll = useCallback(
    async (range: 'today' | '7d' | '30d' = 'today') => {
      if (!isTauriDesktop()) return;
      setLoading(true);
      try {
        const cfg = await tauriInvoke<AppTimeConfigView>('get_app_time_config');
        if (cfg) {
          setConfig(cfg);
          syncDrafts(cfg);
        }
        const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', { range });
        if (s) setStats(s);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    },
    [syncDrafts],
  );

  const loadRunning = useCallback(async () => {
    if (!isTauriDesktop()) return;
    setLoadingRunning(true);
    try {
      const list = await tauriInvoke<RunningAppEntry[]>('get_running_apps_for_tracking');
      setRunningApps(list ?? []);
    } catch {
      setRunningApps([]);
    } finally {
      setLoadingRunning(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !isTauriDesktop()) return;
    setView('overview');
    setConfirmClear(false);
    setSearchQuery('');
    void loadAll(statsRange);
    window.dispatchEvent(new CustomEvent('grindboard-desktop-icons-changed'));
    return () => {
      window.dispatchEvent(new CustomEvent('grindboard-desktop-icons-changed'));
    };
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen || !isTauriDesktop()) return;
    let unlisten: (() => void) | null = null;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen('grindboard-app-time-updated', () => {
          void loadAll(statsRange);
        }),
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [isOpen, loadAll, statsRange]);

  useEffect(() => {
    if (isOpen && view === 'pick') {
      void loadRunning();
      if (installedApps.length === 0 && isTauriDesktop()) {
        void tauriInvoke<InstalledAppShortcutLite[]>('list_installed_apps')
          .then((list) => {
            if (Array.isArray(list)) setFetchedApps(list);
          })
          .catch(() => {});
      }
      const t = window.setTimeout(() => searchInputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [isOpen, view, loadRunning, installedApps.length]);

  const persistConfig = async (
    next: AppTimeConfigView,
    unitMapOverride?: Record<string, LimitUnit>,
  ) => {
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
            dailyLimitMinutes:
              a.dailyLimitMinutes && a.dailyLimitMinutes > 0 ? a.dailyLimitMinutes : null,
            exemptFromIdle: Boolean(a.exemptFromIdle),
            bonusDate: a.bonusDate ?? null,
            bonusMinutesToday: a.bonusMinutesToday ?? 0,
            ignoreLimitDate: a.ignoreLimitDate ?? null,
          })),
        },
      });
      if (!saved) return;
      setConfig(saved);
      syncDrafts(saved, unitMapOverride ?? limitUnits);
      const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', {
        range: statsRange,
      });
      if (s) setStats(s);
    } finally {
      setSaving(false);
    }
  };

  const refreshStats = async (range: 'today' | '7d' | '30d') => {
    setStatsRange(range);
    const s = await tauriInvoke<AppTimeStatsResponse>('get_app_time_stats', { range });
    if (s) setStats(s);
  };

  const handleToggleApp = async (entry: {
    exe: string;
    displayName: string;
    iconDataUri?: string | null;
    sourcePath?: string;
  }) => {
    if (!config) return;
    const norm = entry.exe.toLowerCase();
    const exists = config.trackedApps.some((a) => a.exe.toLowerCase() === norm);
    if (exists) {
      await persistConfig({
        ...config,
        trackedApps: config.trackedApps.filter((a) => a.exe.toLowerCase() !== norm),
      });
      return;
    }
    // Always persist icon into %LOCALAPPDATA%\GrindBoardWallpaper\app-time-icons\<exe>.png
    // so selected apps render real icons in Overview & Limits (not only inside Pick Apps).
    let iconUri = entry.iconDataUri ?? null;
    if (entry.sourcePath) {
      const persisted = await tauriInvoke<string | null>('cache_app_time_icon', {
        exe: norm,
        sourcePath: entry.sourcePath,
      });
      if (persisted) iconUri = persisted;
    }
    await persistConfig({
      ...config,
      trackedApps: [
        ...config.trackedApps,
        {
          exe: norm,
          displayName: entry.displayName,
          dailyLimitMinutes: null,
          exemptFromIdle: false,
          iconDataUri: iconUri,
        },
      ],
    });
  };

  const handlePickInstalledApp = async (app: InstalledAppShortcutLite) => {
    if (!config) return;
    const displayName = cleanDisplayName(app.name);
    const resolvedExe =
      (await tauriInvoke<string | null>('resolve_shortcut_exe', { path: app.path })) ||
      `${displayName.toLowerCase().replace(/[^a-z0-9._ -]/g, '')}.exe`;
    if (!resolvedExe) return;
    const cachedUri = iconMap[app.path] ?? localIcons[app.path] ?? null;
    await handleToggleApp({
      exe: resolvedExe,
      displayName,
      iconDataUri: cachedUri,
      sourcePath: app.path,
    });
  };

  const handleBrowseFile = async () => {
    if (!config) return;
    markFilePickerOpen();
    try {
      const picked = await tauriInvoke<InstalledAppShortcutLite | null>('pick_local_app_file');
      if (!picked || !picked.path) return;
      const displayName = cleanDisplayName(picked.name);
      const exe =
        (await tauriInvoke<string | null>('resolve_shortcut_exe', { path: picked.path })) ||
        `${displayName.toLowerCase().replace(/[^a-z0-9._ -]/g, '')}.exe`;
      if (!exe) return;
      const iconUri =
        (await tauriInvoke<string | null>('cache_app_time_icon', {
          exe,
          sourcePath: picked.path,
        })) ?? null;
      if (!config.trackedApps.some((a) => a.exe === exe)) {
        await persistConfig({
          ...config,
          trackedApps: [
            ...config.trackedApps,
            {
              exe,
              displayName,
              dailyLimitMinutes: null,
              exemptFromIdle: false,
              iconDataUri: iconUri,
            },
          ],
        });
      }
    } catch {
      // cancelled
    } finally {
      scheduleFilePickerClose(600);
    }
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

  const handleConfirmClear = async () => {
    setConfirmClear(false);
    await tauriInvoke('clear_app_time_history');
    await loadAll(statsRange);
  };

  const trackedExeSet = useMemo(
    () => new Set((config?.trackedApps || []).map((a) => a.exe.toLowerCase())),
    [config?.trackedApps],
  );

  const filteredInstalled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return installedApps
      .filter((a) => !q || cleanDisplayName(a.name).toLowerCase().includes(q))
      .slice(0, 60);
  }, [installedApps, searchQuery]);

  // Lazy-fetch any missing icon for visible filtered installed apps
  useEffect(() => {
    if (!isOpen || view !== 'pick' || !isTauriDesktop()) return;
    let cancelled = false;
    for (const app of filteredInstalled.slice(0, 30)) {
      if (!app.path || app.path in iconMap || app.path in localIcons) continue;
      void tauriInvoke<string | null>('get_app_icon_cached', { path: app.path })
        .then((uri) => {
          if (!cancelled) setLocalIcons((prev) => ({ ...prev, [app.path]: uri || null }));
        })
        .catch(() => {
          if (!cancelled) setLocalIcons((prev) => ({ ...prev, [app.path]: null }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, view, filteredInstalled, iconMap, localIcons]);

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

  const statsByExe = useMemo(() => {
    const m = new Map<string, AppTimeStatRow>();
    for (const r of stats?.apps || []) m.set(r.exe.toLowerCase(), r);
    return m;
  }, [stats]);

  if (!mounted || !isOpen || !isTauriDesktop()) return null;

  return createPortal(
    <div
      data-portal-modal="true"
      data-desktop-interactive="true"
      className="fixed inset-0 z-[99996] flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5 pointer-events-auto"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        data-portal-modal="true"
        data-desktop-interactive="true"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[82vh] max-h-[86vh] rounded-2xl border border-slate-700/90 bg-[#0b101b] text-white shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-[#090e17] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0">
              <Activity className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-white leading-tight truncate">
                App Time &amp; Daily Limits
              </h3>
              <p className="text-[10px] text-white/45 truncate">
                100% local on this PC · last 30 days · lowercase app names only
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {config?.enabled && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistConfig({ ...config, paused: !config.paused })}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition-colors ${
                  config.paused
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800'
                }`}
              >
                {config.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span>{config.paused ? 'Resume' : 'Pause'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAll(statsRange)}
              className="p-1.5 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-nav bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 border-b border-slate-800/80 bg-slate-950/60 shrink-0">
          <div className="inline-flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setView('overview')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                view === 'overview' ? 'bg-sky-400 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Overview &amp; Limits ({config?.trackedApps.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setView('pick')}
              className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                view === 'pick' ? 'bg-emerald-400 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Pick Apps</span>
            </button>
          </div>

          {view === 'overview' ? (
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-0.5 bg-slate-900 p-0.5 rounded-xl border border-slate-800">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7d' },
                    { id: '30d', label: '30d' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void refreshStats(r.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      statsRange === r.id ? 'bg-sky-400 text-slate-950' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {confirmClear ? (
                <div className="inline-flex items-center gap-1">
                  <span className="text-[10px] font-bold text-rose-300">Clear All?</span>
                  <button
                    type="button"
                    onClick={() => void handleConfirmClear()}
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[11px] font-bold cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Clear</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleBrowseFile()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 text-xs font-bold cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Browse…</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div
          onWheel={(e) => e.stopPropagation()}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar p-4 sm:p-5 space-y-4"
        >
          {view === 'overview' ? (
            <>
              {!config?.enabled && (
                <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-200">
                  <span>Tracking is currently <strong>OFF</strong>. Enable it to start recording local usage.</span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => config && void persistConfig({ ...config, enabled: true })}
                    className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer shrink-0"
                  >
                    Turn On
                  </button>
                </div>
              )}

              {/* 4 Bucket Summary Cards */}
              {stats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80">
                      Focus Apps
                    </p>
                    <p className="text-base sm:text-lg font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.totalFocusSeconds)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-300/80">
                      Sleep Mode
                    </p>
                    <p className="text-base sm:text-lg font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.sleepSeconds)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300/80">
                      Idle
                    </p>
                    <p className="text-base sm:text-lg font-mono font-black text-white mt-0.5 tabular-nums">
                      {formatDuration(stats.idleSeconds)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Other Apps
                    </p>
                    <p className="text-base sm:text-lg font-mono font-black text-slate-200 mt-0.5 tabular-nums">
                      {formatDuration(stats.otherSeconds)}
                    </p>
                  </div>
                </div>
              )}

              {/* Selected Focus Apps + Usage Bars + Manual Limit Controls */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/50 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Focus Apps &amp; Daily Limits
                  </h4>
                  <button
                    type="button"
                    onClick={() => setView('pick')}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 hover:text-emerald-200 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add / Manage
                  </button>
                </div>

                {!config || config.trackedApps.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-xs text-slate-400">No focus apps selected yet.</p>
                    <button
                      type="button"
                      onClick={() => setView('pick')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>Pick Installed or Running Apps</span>
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {config.trackedApps.map((app) => {
                      const row = statsByExe.get(app.exe.toLowerCase());
                      const secs = row?.seconds || 0;
                      const pct = Math.min(100, Math.round((secs / statsMaxSeconds) * 100));
                      const unit = limitUnits[app.exe] || 'min';
                      return (
                        <div key={app.exe} className="p-3.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <AppIconTile
                                name={app.displayName}
                                iconDataUri={app.iconDataUri}
                              />
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-bold text-white truncate">
                                  {app.displayName}
                                </p>
                                <p className="text-[10.5px] font-mono text-slate-400 truncate">
                                  {app.exe} · <span className="text-sky-300 font-bold">{formatDuration(secs)}</span>
                                  {statsRange === 'today' && app.dailyLimitMinutes
                                    ? ` / ${app.dailyLimitMinutes}m`
                                    : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleToggleExemptIdle(app.exe)}
                                title="Exempt from Idle timeout (for videos/lectures)"
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                                  app.exemptFromIdle
                                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                                }`}
                              >
                                <EyeOff className="w-3 h-3" />
                                <span>No-Idle</span>
                              </button>

                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => {
                                    const hasLimit = Boolean(app.dailyLimitMinutes && app.dailyLimitMinutes > 0);
                                    if (hasLimit) {
                                      setLimitDrafts((prev) => ({ ...prev, [app.exe]: '' }));
                                      void persistConfig({
                                        ...config,
                                        trackedApps: config.trackedApps.map((a) =>
                                          a.exe === app.exe ? { ...a, dailyLimitMinutes: null } : a,
                                        ),
                                      });
                                    } else {
                                      const defaultMins = 60;
                                      const nextUnit = limitUnits[app.exe] || 'min';
                                      setLimitDrafts((prev) => ({
                                        ...prev,
                                        [app.exe]: minsToUnitDraft(defaultMins, nextUnit),
                                      }));
                                      void persistConfig({
                                        ...config,
                                        trackedApps: config.trackedApps.map((a) =>
                                          a.exe === app.exe ? { ...a, dailyLimitMinutes: defaultMins } : a,
                                        ),
                                      });
                                    }
                                  }}
                                  title={
                                    app.dailyLimitMinutes && app.dailyLimitMinutes > 0
                                      ? 'Disable daily timer limit'
                                      : 'Enable daily timer limit'
                                  }
                                  aria-pressed={Boolean(app.dailyLimitMinutes && app.dailyLimitMinutes > 0)}
                                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                                    app.dailyLimitMinutes && app.dailyLimitMinutes > 0
                                      ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  <span
                                    className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ${
                                      app.dailyLimitMinutes && app.dailyLimitMinutes > 0 ? 'bg-sky-400' : 'bg-slate-700'
                                    }`}
                                  >
                                    <span
                                      className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
                                        app.dailyLimitMinutes && app.dailyLimitMinutes > 0 ? 'translate-x-3' : 'translate-x-0.5'
                                      }`}
                                    />
                                  </span>
                                  <span>{app.dailyLimitMinutes && app.dailyLimitMinutes > 0 ? 'Limit' : 'No limit'}</span>
                                </button>

                                {Boolean(app.dailyLimitMinutes && app.dailyLimitMinutes > 0) && (
                                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-950 border border-sky-400/35 text-[10.5px] text-slate-400">
                                    <Clock className="w-3 h-3 text-sky-400 shrink-0" />
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      value={limitDrafts[app.exe] ?? ''}
                                      onChange={(e) => {
                                        const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                                        setLimitDrafts((prev) => ({ ...prev, [app.exe]: cleaned }));
                                      }}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          void handleSaveLimit(app.exe);
                                        }
                                      }}
                                      onKeyUp={(e) => e.stopPropagation()}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onBlur={() => void handleSaveLimit(app.exe)}
                                      className="w-12 bg-slate-900 border border-slate-700 focus:border-sky-400 rounded px-1.5 py-0.5 text-center font-mono font-bold text-white outline-none"
                                    />
                                    <div className="inline-flex rounded bg-slate-900 border border-slate-800 overflow-hidden">
                                      {(['min', 'hr'] as const).map((u) => (
                                        <button
                                          key={u}
                                          type="button"
                                          onClick={() => handleSwitchUnit(app.exe, u)}
                                          className={`px-1.5 py-0.5 text-[9px] font-bold cursor-pointer ${
                                            unit === u
                                              ? 'bg-sky-400 text-slate-950'
                                              : 'text-slate-400 hover:text-white'
                                          }`}
                                        >
                                          {u}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void handleToggleApp({
                                    exe: app.exe,
                                    displayName: app.displayName,
                                  })
                                }
                                className="p-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:bg-rose-500/20 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 cursor-pointer"
                                title="Remove from tracking (keeps 30-day history)"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-sky-400 transition-all duration-300"
                              style={{ width: `${Math.max(pct, secs > 0 ? 3 : 0)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Removed apps with preserved history */}
              {stats && stats.apps.some((r) => !r.isTracked) && (
                <div className="rounded-2xl border border-slate-800/80 bg-slate-950/40 p-3.5 space-y-2">
                  <h5 className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Previously Tracked (Preserved History)
                  </h5>
                  <div className="space-y-2">
                    {stats.apps
                      .filter((r) => !r.isTracked)
                      .map((row) => (
                        <div key={row.exe} className="flex items-center justify-between gap-2.5 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <AppIconTile name={row.displayName} iconDataUri={row.iconDataUri} size="sm" />
                            <span className="text-slate-300 truncate">{row.displayName}</span>
                          </div>
                          <span className="font-mono text-slate-400 shrink-0">{formatDuration(row.seconds)}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Navbar-style Icon-First App Picker View */
            <div className="space-y-4">
              {/* Pinned search bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  onKeyUp={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  placeholder="Search installed apps…"
                  className="w-full rounded-xl border border-white/15 bg-white/5 pl-9 pr-3 py-2 text-xs text-white outline-none focus:border-emerald-400 focus:bg-white/10"
                />
              </div>

              {/* Currently Open Apps (with UWP child PID resolution) */}
              <div>
                <div className="flex items-center justify-between mb-1.5 px-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/85">
                    Currently Open Apps
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadRunning()}
                    className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingRunning ? 'animate-spin' : ''}`} /> Refresh
                  </button>
                </div>
                {loadingRunning ? (
                  <p className="text-xs text-slate-400 py-3 text-center">Scanning open windows…</p>
                ) : runningApps.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">
                    No other visible windows detected right now.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {runningApps
                      .filter((r) =>
                        !searchQuery.trim() ||
                        r.displayName.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
                        r.exe.toLowerCase().includes(searchQuery.trim().toLowerCase()),
                      )
                      .map((entry) => {
                        const checked = trackedExeSet.has(entry.exe.toLowerCase());
                        return (
                          <button
                            key={entry.exe}
                            type="button"
                            disabled={saving}
                            onClick={() => void handleToggleApp(entry)}
                            className={`relative flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-center transition-colors cursor-pointer ${
                              checked
                                ? 'border-emerald-400/50 bg-emerald-500/12'
                                : 'border-white/10 bg-white/[0.03] hover:bg-white/10 hover:border-white/25'
                            }`}
                          >
                            <span
                              className={`absolute top-1.5 right-1.5 inline-flex items-center justify-center w-4 h-4 rounded-full border ${
                                checked
                                  ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                                  : 'bg-black/40 border-white/25 text-transparent'
                              }`}
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                            <AppIconTile
                              name={entry.displayName}
                              iconDataUri={entry.iconDataUri}
                              size="lg"
                            />
                            <span className="text-[10.5px] font-semibold text-white/90 leading-tight line-clamp-1 w-full">
                              {entry.displayName}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>

              <div className="border-t border-white/15" />

              {/* Installed System Apps (reuses Navbar's preloaded list + icons!) */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-white/45 mb-1.5 px-0.5">
                  System Apps (tick to track / untick to stop)
                </div>
                {filteredInstalled.length === 0 ? (
                  <p className="text-xs text-white/45 text-center py-6">
                    No matching installed apps. Try <strong>Browse…</strong> above.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {filteredInstalled.map((app) => {
                      const displayName = cleanDisplayName(app.name);
                      const iconUri = iconMap[app.path] ?? localIcons[app.path] ?? null;
                      const guessExe = `${displayName.toLowerCase()}.exe`;
                      const checked = config?.trackedApps.some(
                        (t) =>
                          t.displayName.toLowerCase() === displayName.toLowerCase() ||
                          t.exe.toLowerCase() === guessExe,
                      );
                      return (
                        <button
                          key={app.path}
                          type="button"
                          disabled={saving}
                          onClick={() => void handlePickInstalledApp(app)}
                          className={`relative flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-center transition-colors cursor-pointer ${
                            checked
                              ? 'border-emerald-400/50 bg-emerald-500/12'
                              : 'border-white/10 bg-white/[0.03] hover:bg-white/10 hover:border-white/25'
                          }`}
                        >
                          <span
                            className={`absolute top-1.5 right-1.5 inline-flex items-center justify-center w-4 h-4 rounded-full border ${
                              checked
                                ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                                : 'bg-black/40 border-white/25 text-transparent'
                            }`}
                          >
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                          <div className="w-10 h-10 rounded-xl bg-slate-900/90 border border-white/10 flex items-center justify-center overflow-hidden shrink-0 p-0.5">
                            {iconUri ? (
                              <img
                                src={iconUri}
                                alt={displayName}
                                className="w-full h-full object-contain rounded-lg"
                              />
                            ) : (
                              <AppWindow className="w-5 h-5 text-sky-300" />
                            )}
                          </div>
                          <span className="text-[10.5px] font-semibold text-white/90 leading-tight line-clamp-1 w-full">
                            {displayName}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Privacy-safe Recently Seen */}
              {config && config.recentlySeen.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/50">
                    <History className="w-3 h-3 text-sky-400" />
                    <span>Recently seen (your saved tracked apps)</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {config.recentlySeen.map((r) => (
                      <button
                        key={r.exe}
                        type="button"
                        disabled={saving}
                        onClick={() => void handleToggleApp(r)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-white/10 bg-slate-900 hover:bg-slate-800 hover:border-emerald-400/40 text-xs font-semibold text-white/85 cursor-pointer"
                      >
                        <AppIconTile name={r.displayName} iconDataUri={r.iconDataUri} size="sm" />
                        <span>{r.displayName}</span>
                        <Plus className="w-3 h-3 text-emerald-300" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
