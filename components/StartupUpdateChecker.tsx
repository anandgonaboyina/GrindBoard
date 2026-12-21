'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import pkgJson from '@/package.json';

interface TauriUpdateHandle {
  version: string;
  body?: string;
  downloadAndInstall: (onEvent?: (event: any) => void) => Promise<void>;
}

export interface UpdateCheckDetail {
  status: 'checking' | 'available' | 'up-to-date' | 'error';
  currentVersion: string;
  version?: string;
  message?: string;
  body?: string;
}

function logUpdater(line: string) {
  if (!isTauriDesktop()) return;
  void tauriInvoke('log_updater_event', { line }).catch(() => {});
}

export async function getInstalledAppVersion(): Promise<string> {
  if (!isTauriDesktop()) return pkgJson.version;
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    const v = await getVersion();
    if (v && typeof v === 'string') return v;
  } catch {}
  return pkgJson.version;
}

export default function StartupUpdateChecker() {
  const [updateMsg, setUpdateMsg] = useState('');
  const [currentVersion, setCurrentVersion] = useState(pkgJson.version);
  const [tauriUpdate, setTauriUpdate] = useState<TauriUpdateHandle | null>(null);
  const tauriUpdateRef = useRef<TauriUpdateHandle | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string>('');
  const checkingPromiseRef = useRef<Promise<UpdateCheckDetail> | null>(null);

  const emitResult = (detail: UpdateCheckDetail) => {
    window.dispatchEvent(new CustomEvent('grindboard-update-check-result', { detail }));
  };

  const runTauriCheck = async (manual = false): Promise<UpdateCheckDetail> => {
    if (!isTauriDesktop()) {
      return { status: 'up-to-date', currentVersion: pkgJson.version };
    }
    if (checkingPromiseRef.current) {
      // Never leave a manual caller stuck on "Checking..." — share the active promise result!
      const shared = await checkingPromiseRef.current;
      emitResult(shared);
      return shared;
    }

    const job = (async (): Promise<UpdateCheckDetail> => {
      const installedVer = await getInstalledAppVersion();
      setCurrentVersion(installedVer);
      emitResult({ status: 'checking', currentVersion: installedVer });
      logUpdater(`[updater] checking v${installedVer}${manual ? ' (manual)' : ' (startup)'}`);
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const result = await Promise.race([
          check({ timeout: 8000 }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Update check timed out')), 10000)),
        ]);
        if (result && typeof result.version === 'string') {
          logUpdater(`[updater] available v${result.version}`);
          tauriUpdateRef.current = result as unknown as TauriUpdateHandle;
          setTauriUpdate(result as unknown as TauriUpdateHandle);
          const detail: UpdateCheckDetail = {
            status: 'available',
            currentVersion: installedVer,
            version: result.version,
            body: typeof result.body === 'string' ? result.body : undefined,
          };
          emitResult(detail);
          return detail;
        }
        logUpdater(`[updater] up-to-date (v${installedVer})`);
        const detail: UpdateCheckDetail = { status: 'up-to-date', currentVersion: installedVer, version: installedVer };
        emitResult(detail);
        return detail;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logUpdater(`[updater] error: ${msg}`);
        const detail: UpdateCheckDetail = { status: 'error', currentVersion: installedVer, message: msg };
        emitResult(detail);
        return detail;
      } finally {
        checkingPromiseRef.current = null;
      }
    })();

    checkingPromiseRef.current = job;
    return job;
  };

  useEffect(() => {
    const desktop = isTauriDesktop();
    const onManualCheck = () => {
      void runTauriCheck(true);
    };
    const onStartInstall = () => {
      void handleInstallTauriUpdate();
    };
    window.addEventListener('grindboard-check-for-updates', onManualCheck);
    window.addEventListener('grindboard-install-update', onStartInstall);

    // Check immediately on Tauri startup (mandatory modal if newer build exists);
    // Web/PWA keeps a lightweight 6s delayed non-blocking check.
    const delayMs = desktop ? 600 : 6000;
    const timer = setTimeout(async () => {
      if (desktop) {
        await runTauriCheck(false);
        return;
      }

      const hasChecked = sessionStorage.getItem('hasCheckedUpdateV2');
      if (hasChecked) return;
      sessionStorage.setItem('hasCheckedUpdateV2', 'true');
      try {
        const res = await fetch('/api/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'check' }),
        });
        const data = await res.json();
        if (data.updateAvailable) {
          const shortMsg = data.message.split('\n')[0] || 'An update is available!';
          setUpdateMsg(shortMsg);
        }
      } catch {
        // Silently fail on startup check if offline
      }
    }, delayMs);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('grindboard-check-for-updates', onManualCheck);
      window.removeEventListener('grindboard-install-update', onStartInstall);
    };
  }, []);

  const handleInstallTauriUpdate = async () => {
    const activeUpdate = tauriUpdateRef.current;
    if (!activeUpdate || installing) return;
    setInstalling(true);
    setProgressPct(0);
    setStatusNote('Downloading update…');
    let downloaded = 0;
    let total = 0;
    try {
      await activeUpdate.downloadAndInstall((event: any) => {
        if (!event || !event.event) return;
        if (event.event === 'Started') {
          total = Number(event.data?.contentLength) || 0;
          setProgressPct(0);
          setStatusNote('Downloading update…');
        } else if (event.event === 'Progress') {
          downloaded += Number(event.data?.chunkLength) || 0;
          if (total > 0) {
            setProgressPct(Math.min(100, Math.round((downloaded / total) * 100)));
          }
        } else if (event.event === 'Finished') {
          setProgressPct(100);
          setStatusNote('Launching installer… GrindBoard will close briefly.');
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logUpdater(`[updater] install error: ${msg}`);
      setInstalling(false);
      setStatusNote(`Download failed: ${msg}`);
    }
  };

  // Mandatory non-skippable update overlay on Tauri desktop when a newer release is available
  if (tauriUpdate) {
    return (
      <div
        data-desktop-interactive="true"
        className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/75 backdrop-blur-md p-4 pointer-events-auto"
      >
        <div
          data-desktop-interactive="true"
          className="relative w-full max-w-md rounded-2xl border border-sky-400/50 bg-[#0c111d] p-5 text-white shadow-2xl pointer-events-auto"
        >
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-300 shrink-0">
              <Download size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-base font-bold text-white">
                Required Update: v{currentVersion} → v{tauriUpdate.version}
              </h4>
              <p className="text-[11px] text-white/60 mt-0.5">
                A new GrindBoard desktop version is available. Install now to continue with the latest fixes.
              </p>
            </div>
          </div>

          {tauriUpdate.body && (
            <div className="mt-3 max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-white/80 whitespace-pre-wrap leading-relaxed">
              {tauriUpdate.body}
            </div>
          )}

          {(installing || statusNote) && (
            <div className="mt-3 flex flex-col gap-1.5">
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-400 to-indigo-400 transition-all duration-200"
                  style={{ width: `${progressPct ?? 0}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-white/70">
                <span>{statusNote}</span>
                {progressPct !== null && <span className="font-mono">{progressPct}%</span>}
              </div>
            </div>
          )}

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={() => { void handleInstallTauriUpdate(); }}
              className="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold disabled:opacity-60 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download size={14} />
              <span>{installing ? 'Downloading & Installing…' : `Download & Install v${tauriUpdate.version}`}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!updateMsg) return null;

  return (
    <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[9999] bg-black/60 backdrop-blur-2xl border border-blue-500/50 text-white px-8 py-6 rounded-3xl shadow-[0_0_40px_rgba(59,130,246,0.4)] flex items-center gap-6 animate-in slide-in-from-top-10 zoom-in-95 duration-500 min-w-[450px]">
      <div className="bg-blue-500/20 p-4 rounded-full shrink-0">
        <RefreshCw size={32} className="text-blue-400" />
      </div>
      <div className="flex flex-col gap-2 pr-8 w-full">
        <h4 className="font-bold text-xl text-blue-100">Grind Board Update</h4>
        <p className="text-sm text-white/70 mb-2 leading-relaxed">{updateMsg}</p>
        <button
          onClick={() => {
            setUpdateMsg('');
            const store = useDashboardStore.getState();
            if (!store.isSettingsOpen) {
              store.toggleSettings();
            }
            store.setSettingsActiveTab('about');
          }}
          className="self-start text-sm font-bold bg-blue-600 hover:bg-blue-500 text-white px-6 py-2.5 rounded-xl transition-all shadow-lg shadow-blue-500/20 border border-blue-500 hover:scale-105"
        >
          View Update Details
        </button>
      </div>
      <button
        onClick={() => setUpdateMsg('')}
        className="absolute top-4 right-4 p-2 text-white/40 hover:text-white hover:bg-white/10 rounded-xl transition-colors"
        title="Dismiss"
      >
        <X size={20} />
      </button>
    </div>
  );
}
