'use client';

import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  Lock,
  Monitor,
  MonitorPlay,
  Sparkles,
  Timer as TimerIcon,
} from 'lucide-react';
import {
  DEFAULT_OVERLAY_WIDGETS,
  OVERLAY_BROADCAST_CHANNEL,
  OverlayCommand,
  OverlayWidgetKey,
  OverlayWidgetsConfig,
  isTauriDesktop,
  normalizeOverlayWidgetsConfig,
  readOverlayWidgetsConfig,
  saveOverlayWidgetsConfig,
  tauriInvoke,
} from '@/lib/desktopOverlay';
import {
  readStartupLockPrefs,
  writeStartupLockPrefs,
  type StartupLockPrefs,
  type StartupLockQuotePos,
} from '@/components/PreStartLockScreen';
import {
  disableFastUnlock,
  isFastUnlockEnabled,
  saveFastUnlockVerifier,
} from '@/lib/fastUnlock';
import { ensureGlobalFilePickerListeners } from '@/lib/filePickerGuard';
import AppTimeTab from './AppTimeTab';

interface LockWallpaperStatus {
  mode: 'pc' | 'custom';
  fileName: string | null;
  previewDataUri: string | null;
  sizeBytes: number | null;
}

export default React.memo(function WindowsTab({
  setIsWallpaperTutorialOpen,
}: {
  setIsWallpaperTutorialOpen: (isOpen: boolean) => void;
}) {
  const [hideDesktopIcons, setHideDesktopIcons] = useState(false);
  const [startupLockPrefs, setStartupLockPrefs] = useState<StartupLockPrefs>(() => readStartupLockPrefs());
  const [overlayWidgets, setOverlayWidgets] = useState<OverlayWidgetsConfig>(DEFAULT_OVERLAY_WIDGETS);

  // Sleep Screen Wallpaper (local only, %LOCALAPPDATA%\GrindBoardWallpaper\)
  const [lockWp, setLockWp] = useState<LockWallpaperStatus>({
    mode: 'pc',
    fileName: null,
    previewDataUri: null,
    sizeBytes: null,
  });
  const [lockWpBusy, setLockWpBusy] = useState(false);
  const [lockWpError, setLockWpError] = useState<string | null>(null);

  // Fast Unlock (PBKDF2-HMAC-SHA256 verifier derived from GrindBoard account password)
  const [fastUnlockOn, setFastUnlockOn] = useState<boolean>(() => isFastUnlockEnabled());
  const [showFastUnlockSetup, setShowFastUnlockSetup] = useState(false);
  const [fastUnlockPass, setFastUnlockPass] = useState('');
  const [showFastUnlockPass, setShowFastUnlockPass] = useState(false);
  const [fastUnlockBusy, setFastUnlockBusy] = useState(false);
  const [fastUnlockMsg, setFastUnlockMsg] = useState<string | null>(null);
  const [isOAuthOnlyAccount, setIsOAuthOnlyAccount] = useState(false);

  useEffect(() => {
    ensureGlobalFilePickerListeners();
    if (!isTauriDesktop()) return;

    void tauriInvoke<boolean>('get_hide_desktop_icons').then((val) => {
      if (typeof val === 'boolean') setHideDesktopIcons(val);
    });
    const onIconsChanged = (e: Event) => {
      const enabled = Boolean((e as CustomEvent<{ enabled?: boolean }>).detail?.enabled);
      setHideDesktopIcons(enabled);
    };
    window.addEventListener('grindboard-desktop-icons-changed', onIconsChanged);

    setOverlayWidgets(readOverlayWidgetsConfig());
    void tauriInvoke<OverlayWidgetsConfig>('get_overlay_widgets').then((cfg) => {
      if (cfg) setOverlayWidgets(normalizeOverlayWidgetsConfig(cfg));
    });

    void tauriInvoke<LockWallpaperStatus>('get_lock_screen_wallpaper').then((status) => {
      if (status && (status.mode === 'pc' || status.mode === 'custom')) {
        setLockWp(status);
      }
    });

    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) setOverlayWidgets(normalizeOverlayWidgetsConfig(detail));
    };
    window.addEventListener('grindboard-overlay-config', onCustom);

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'OVERLAY_CONFIG_UPDATED') {
          setOverlayWidgets(normalizeOverlayWidgetsConfig(msg.config));
        }
      };
    }

    return () => {
      window.removeEventListener('grindboard-desktop-icons-changed', onIconsChanged);
      window.removeEventListener('grindboard-overlay-config', onCustom);
      channel?.close();
    };
  }, []);

  const handleToggleOverlayWidget = async (key: OverlayWidgetKey) => {
    const next: OverlayWidgetsConfig = {
      ...overlayWidgets,
      [key]: !overlayWidgets[key],
    };
    setOverlayWidgets(next);
    await saveOverlayWidgetsConfig(next);
  };

  const handlePickLockWallpaper = async () => {
    setLockWpBusy(true);
    setLockWpError(null);
    try {
      const result = await tauriInvoke<LockWallpaperStatus | null>('pick_and_save_lock_wallpaper');
      if (result && (result.mode === 'pc' || result.mode === 'custom')) {
        setLockWp(result);
      }
    } catch (err) {
      setLockWpError(typeof err === 'string' ? err : 'Could not save selected wallpaper.');
    } finally {
      setLockWpBusy(false);
    }
  };

  const handleClearLockWallpaper = async () => {
    setLockWpBusy(true);
    setLockWpError(null);
    try {
      const result = await tauriInvoke<LockWallpaperStatus>('clear_lock_screen_wallpaper');
      if (result && (result.mode === 'pc' || result.mode === 'custom')) {
        setLockWp(result);
      } else {
        setLockWp({ mode: 'pc', fileName: null, previewDataUri: null, sizeBytes: null });
      }
    } catch (err) {
      setLockWpError(typeof err === 'string' ? err : 'Could not reset sleep wallpaper.');
    } finally {
      setLockWpBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 md:gap-4 pb-2">
      <div className="flex items-start justify-between gap-2 px-1">
        <div className="flex flex-col">
          <h3 className="text-sm md:text-base font-bold text-white/90 flex items-center gap-2">
            <Monitor className="w-4 h-4 text-sky-400" />
            <span>Windows Desktop &amp; Sleep Mode</span>
          </h3>
          <p className="text-white/50 text-[10px] md:text-[11px] leading-snug break-words mt-0.5">
            Desktop overlays, Explorer icon visibility, Sleep / Lock screen, local sleep wallpaper, and Fast Unlock.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsWallpaperTutorialOpen(true)}
          className="px-2.5 py-1.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white/90 rounded-lg font-bold text-[10px] active:scale-95 transition-all shrink-0 cursor-pointer"
        >
          App Guide
        </button>
      </div>

      {/* LOCAL APP TIME TRACKER & DAILY APP TIMER (Tauri-only, 100% local — placed at top) */}
      <AppTimeTab />

      {/* SLEEP / STARTUP LOCK SCREEN SECTION */}
      <div className="flex flex-col gap-2.5 p-2.5 md:p-3 rounded-xl bg-gradient-to-br from-sky-950/35 via-white/[0.03] to-indigo-950/25 border border-sky-400/25 shadow-sm">
        <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
          <h4 className="text-[10px] md:text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" /> Sleep Mode &amp; Lock Screen
          </h4>
          <span className="text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/30">
            Zero-WebView2
          </span>
        </div>

        {/* Toggle Startup Sleep / Lock Screen */}
        <div className="flex flex-col gap-2 p-2.5 rounded-lg border bg-black/40 border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-col min-w-0">
              <span className="text-[10.5px] md:text-xs font-bold text-white/90">Startup Lock Screen</span>
              <span className="text-[9px] text-white/50">
                Lightweight Windows-style sleep screen on app launch (pauses heavy widgets/polling until entered).
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = { ...startupLockPrefs, enabled: !startupLockPrefs.enabled };
                setStartupLockPrefs(next);
                writeStartupLockPrefs(next);
              }}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                startupLockPrefs.enabled ? 'bg-sky-500' : 'bg-white/20'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                  startupLockPrefs.enabled ? 'translate-x-4.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
            <label className="inline-flex items-center gap-1.5 text-[10px] font-bold text-white/80 cursor-pointer">
              <input
                type="checkbox"
                checked={startupLockPrefs.quotesEnabled}
                onChange={(e) => {
                  const next = { ...startupLockPrefs, quotesEnabled: e.target.checked };
                  setStartupLockPrefs(next);
                  writeStartupLockPrefs(next);
                }}
                className="accent-sky-400"
              />
              <span>Show quotes on sleep screen</span>
            </label>
            {startupLockPrefs.quotesEnabled && (
              <div className="flex items-center gap-1 bg-black/50 p-0.5 rounded-md border border-white/10">
                {(['top', 'center', 'bottom'] as StartupLockQuotePos[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => {
                      const next = { ...startupLockPrefs, quotePosition: pos };
                      setStartupLockPrefs(next);
                      writeStartupLockPrefs(next);
                    }}
                    className={`px-2 py-0.5 rounded text-[9px] font-bold capitalize cursor-pointer ${
                      startupLockPrefs.quotePosition === pos
                        ? 'bg-sky-500/30 text-sky-200'
                        : 'text-white/50 hover:text-white'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sleep Screen Wallpaper (local only) */}
        <div className="flex flex-col gap-2 p-2.5 rounded-lg bg-black/40 border border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {lockWp.mode === 'custom' && lockWp.previewDataUri ? (
                <img
                  src={lockWp.previewDataUri}
                  alt="Sleep screen wallpaper preview"
                  className="h-10 w-16 rounded-lg object-cover border border-white/15 shrink-0"
                />
              ) : (
                <div className="h-10 w-16 rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center shrink-0">
                  <ImageIcon className="w-4 h-4 text-white/40" />
                </div>
              )}
              <div className="flex flex-col min-w-0">
                <span className="text-[10.5px] md:text-xs font-bold text-white/95">Sleep Screen Wallpaper</span>
                <span className="text-[9.5px] text-white/55 truncate">
                  {lockWp.mode === 'custom'
                    ? `Custom Wallpaper (${lockWp.fileName || 'custom'})`
                    : 'PC Wallpaper (Transparent)'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={lockWpBusy}
                onClick={handlePickLockWallpaper}
                className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/30 disabled:opacity-50 cursor-pointer"
              >
                {lockWpBusy ? 'Working...' : 'Choose Image'}
              </button>
              {lockWp.mode === 'custom' && (
                <button
                  type="button"
                  disabled={lockWpBusy}
                  onClick={handleClearLockWallpaper}
                  className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-white/10 hover:bg-white/15 text-white/80 border border-white/15 disabled:opacity-50 cursor-pointer"
                >
                  Use PC Wallpaper
                </button>
              )}
            </div>
          </div>
          {lockWpError && <p className="text-[9.5px] text-rose-300">{lockWpError}</p>}
          <p className="text-[9px] text-white/45">
            Stored locally on this PC for offline sleep mode. Leave unset to show your Windows desktop wallpaper behind the glass pills.
          </p>
        </div>

        {/* Fast Unlock Password (with Show/Hide Eye Toggle) */}
        <div className="flex flex-col gap-2.5 p-2.5 rounded-lg bg-black/40 border border-white/10">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col min-w-0">
              <span className="text-[10.5px] md:text-xs font-bold text-white/95 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-sky-400" />
                <span>Fast Unlock (Sleep Password)</span>
              </span>
              <span className="text-[9px] text-white/50 mt-0.5">
                {isOAuthOnlyAccount
                  ? 'Unavailable for Google/OAuth-only accounts with no password.'
                  : 'Require your GrindBoard account password when unlocking from Sleep Mode (stored locally, works offline).'}
              </span>
            </div>
            <button
              type="button"
              disabled={isOAuthOnlyAccount}
              onClick={() => {
                if (fastUnlockOn) {
                  disableFastUnlock();
                  setFastUnlockOn(false);
                  setShowFastUnlockSetup(false);
                  setShowFastUnlockPass(false);
                  setFastUnlockMsg('Fast Unlock disabled.');
                } else {
                  setShowFastUnlockSetup((v) => !v);
                  setFastUnlockMsg(null);
                  setFastUnlockPass('');
                  setShowFastUnlockPass(false);
                }
              }}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
                isOAuthOnlyAccount
                  ? 'bg-slate-800 opacity-50 cursor-not-allowed'
                  : fastUnlockOn
                    ? 'bg-sky-500 cursor-pointer'
                    : 'bg-white/20 cursor-pointer'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                  fastUnlockOn ? 'translate-x-4.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {showFastUnlockSetup && !fastUnlockOn && !isOAuthOnlyAccount && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl p-2">
              <div className="relative flex-1 min-w-0">
                <input
                  type={showFastUnlockPass ? 'text' : 'password'}
                  value={fastUnlockPass}
                  onChange={(e) => {
                    setFastUnlockPass(e.target.value);
                    setFastUnlockMsg(null);
                  }}
                  placeholder="Verify your GrindBoard account password"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-sky-400 rounded-lg pl-3 pr-9 py-1.5 text-xs text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowFastUnlockPass((v) => !v)}
                  aria-label={showFastUnlockPass ? 'Hide password' : 'Show password'}
                  title={showFastUnlockPass ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  {showFastUnlockPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                disabled={fastUnlockBusy || !fastUnlockPass}
                onClick={async () => {
                  setFastUnlockBusy(true);
                  setFastUnlockMsg(null);
                  try {
                    const acctUser = localStorage.getItem('dashboard_username')?.trim() || '';
                    const res = await fetch('/api/auth/login', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ username: acctUser, password: fastUnlockPass }),
                    });
                    if (!res.ok) {
                      const err = await res.json().catch(() => null);
                      if (String(err?.error || '').toLowerCase().includes('oauth')) {
                        setIsOAuthOnlyAccount(true);
                      }
                      setFastUnlockMsg(err?.error || 'Incorrect account password.');
                      return;
                    }
                    await saveFastUnlockVerifier(fastUnlockPass, true);
                    setFastUnlockOn(true);
                    setShowFastUnlockSetup(false);
                    setFastUnlockPass('');
                    setShowFastUnlockPass(false);
                    setFastUnlockMsg('Fast Unlock enabled.');
                  } catch {
                    setFastUnlockMsg('Reconnect once to verify and enable Fast Unlock.');
                  } finally {
                    setFastUnlockBusy(false);
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
              >
                {fastUnlockBusy ? 'Verifying…' : 'Verify & Enable'}
              </button>
            </div>
          )}

          {fastUnlockMsg && <p className="text-[10.5px] text-sky-300">{fastUnlockMsg}</p>}
        </div>
      </div>

      {/* DESKTOP OVERLAY WIDGETS & EXPLORER ICONS */}
      <div className="flex flex-col gap-2 p-2.5 md:p-3 rounded-xl bg-white/[0.03] border border-white/10 shadow-sm">
        <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10">
          <h4 className="text-[10px] md:text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
            <MonitorPlay className="w-3.5 h-3.5" /> Desktop Overlays &amp; Icons
          </h4>
          <span className="text-[8px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/30">
            Always On Top
          </span>
        </div>
        <p className="text-[9px] md:text-[10px] text-white/60 px-1 leading-snug break-words">
          Pin clickable floating widgets above other apps without stealing focus. Top Pill stays centered by default; unlock to drag either widget anywhere.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-0.5">
          {[
            {
              key: 'topPill' as OverlayWidgetKey,
              icon: TimerIcon,
              label: 'Top Pill',
              desc: 'Centered status, timer & stopwatch drawer',
              color: 'text-sky-400',
            },
            {
              key: 'companion' as OverlayWidgetKey,
              icon: Sparkles,
              label: 'Companion',
              desc: 'Movable companion (hold for Notes & Plan Day)',
              color: 'text-amber-300',
            },
          ].map(({ key, icon: Icon, label, desc, color }) => {
            const enabled = overlayWidgets[key];
            return (
              <div
                key={key}
                onClick={() => handleToggleOverlayWidget(key)}
                className={`flex items-center justify-between p-2 md:p-2.5 rounded-lg border cursor-pointer transition-all ${
                  enabled
                    ? 'bg-sky-500/15 border-sky-400/40'
                    : 'bg-black/40 border-white/5 hover:bg-white/5'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 pr-2">
                  <Icon className={`${color} w-3.5 h-3.5 shrink-0 mt-0.5`} />
                  <div className="flex flex-col min-w-0">
                    <span className="text-[10px] md:text-[11px] font-bold text-white/95 leading-tight">
                      {label}
                    </span>
                    <span className="text-[8.5px] text-white/50 leading-tight mt-0.5">
                      {desc}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleOverlayWidget(key);
                  }}
                  className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors shrink-0 ${
                    enabled ? 'bg-sky-500' : 'bg-white/20'
                  }`}
                >
                  <span
                    className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${
                      enabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between p-2.5 rounded-lg border bg-black/40 border-white/10 mt-0.5">
          <div className="flex flex-col min-w-0 pr-2">
            <span className="text-[10.5px] md:text-xs font-bold text-white/90">Hide Windows Desktop Icons</span>
            <span className="text-[9px] text-white/50">
              Hides Explorer icons while GrindBoard runs and auto-restores on exit/uninstall (never forces manually hidden icons back on).
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !hideDesktopIcons;
              setHideDesktopIcons(next);
              void tauriInvoke('set_hide_desktop_icons', { enabled: next });
            }}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
              hideDesktopIcons ? 'bg-sky-500' : 'bg-white/20'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                hideDesktopIcons ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
});
