'use client';

import { useEffect, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { isTauriDesktop } from '@/lib/desktopOverlay';

interface TauriUpdateHandle {
  version: string;
  body?: string;
  downloadAndInstall: (onEvent?: (event: any) => void) => Promise<void>;
}

export default function StartupUpdateChecker() {
  const [updateMsg, setUpdateMsg] = useState('');
  const [tauriUpdate, setTauriUpdate] = useState<TauriUpdateHandle | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string>('');

  useEffect(() => {
    const hasChecked = sessionStorage.getItem('hasCheckedUpdateV2');
    if (hasChecked) return;
    sessionStorage.setItem('hasCheckedUpdateV2', 'true');

    const desktop = isTauriDesktop();

    // Wait 6 seconds after dashboard unlocks before checking so boot stays snappy
    const timer = setTimeout(async () => {
      if (desktop) {
        try {
          const { check } = await import('@tauri-apps/plugin-updater');
          const result = await Promise.race([
            check({ timeout: 8000 }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 9000)),
          ]);
          if (result && typeof result.version === 'string') {
            setTauriUpdate(result as unknown as TauriUpdateHandle);
          }
        } catch {
          // Fail silently when offline, unconfigured pubkey, or GitHub unreachable
        }
        return;
      }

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
    }, 6000);

    return () => clearTimeout(timer);
  }, []);

  const handleInstallTauriUpdate = async () => {
    if (!tauriUpdate || installing) return;
    setInstalling(true);
    setProgressPct(0);
    setStatusNote('Downloading update…');
    let downloaded = 0;
    let total = 0;
    try {
      await tauriUpdate.downloadAndInstall((event: any) => {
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
    } catch {
      setInstalling(false);
      setStatusNote('Download failed or canceled. You can retry later.');
    }
  };

  if (tauriUpdate) {
    return (
      <div className="fixed inset-0 z-[99990] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
        <div className="relative w-full max-w-md rounded-2xl border border-sky-400/35 bg-[#0c111d] p-5 text-white shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 shrink-0">
              <Download size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-base font-bold text-white">
                GrindBoard Update Available — v{tauriUpdate.version}
              </h4>
              <p className="text-[11px] text-white/55 mt-0.5">
                On Windows, GrindBoard will close automatically after launching the installer.
              </p>
            </div>
            {!installing && (
              <button
                type="button"
                onClick={() => setTauriUpdate(null)}
                className="p-1.5 text-white/40 hover:text-white rounded-lg hover:bg-white/10 cursor-pointer"
                title="Later"
              >
                <X size={16} />
              </button>
            )}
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
              onClick={() => setTauriUpdate(null)}
              className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white/80 disabled:opacity-40 cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              disabled={installing}
              onClick={() => { void handleInstallTauriUpdate(); }}
              className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={14} />
              <span>{installing ? 'Installing…' : 'Download & Update'}</span>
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
            store.setSettingsActiveTab('update');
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
