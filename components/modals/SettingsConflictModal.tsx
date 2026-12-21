'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowLeftRight, Cloud, HardDrive, ShieldAlert, X } from 'lucide-react';
import {
  commitSettingsConflictChoice,
  getPendingSettingsConflict,
  subscribeSettingsConflict,
  type SettingsConflictSnapshot,
} from '@/lib/settingsQueue';
import { isDemoSessionActive } from '@/lib/demoSession';

function formatHumanValue(val: any): string {
  if (val === undefined) return 'Not set';
  if (val === null) return 'None';
  if (typeof val === 'boolean') return val ? 'Enabled' : 'Disabled';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') {
    if (!val.trim()) return 'Empty';
    if (val.startsWith('/wallpapers/')) return val.replace('/wallpapers/', '');
    if (val.startsWith('/ringtones/')) return val.replace('/ringtones/', '');
    return val.length > 60 ? `${val.slice(0, 57)}…` : val;
  }
  if (Array.isArray(val)) return `${val.length} item${val.length === 1 ? '' : 's'}`;
  if (typeof val === 'object') {
    const count = Object.keys(val).length;
    return `${count} field${count === 1 ? '' : 's'}`;
  }
  return String(val);
}

function formatTimestamp(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Unknown time';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return 'Unknown time';
  }
}

export default function SettingsConflictModal() {
  const [snapshot, setSnapshot] = useState<SettingsConflictSnapshot | null>(null);
  const [pendingChoice, setPendingChoice] = useState<'local' | 'cloud' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [isCommitting, setIsCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    setSnapshot(getPendingSettingsConflict());
    return subscribeSettingsConflict((next) => {
      setSnapshot(next);
      setPendingChoice(null);
      setSecondsLeft(5);
      setIsCommitting(false);
      setErrorMsg(null);
    });
  }, []);

  useEffect(() => {
    if (!pendingChoice || !snapshot || isCommitting) return;
    if (secondsLeft <= 0) {
      let cancelled = false;
      setIsCommitting(true);
      setErrorMsg(null);
      void commitSettingsConflictChoice(pendingChoice, snapshot).then((res) => {
        if (cancelled) return;
        setIsCommitting(false);
        if (!res.ok) {
          setPendingChoice(null);
          setSecondsLeft(5);
          if (res.error) setErrorMsg(res.error);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    const timer = setTimeout(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [pendingChoice, secondsLeft, snapshot, isCommitting]);

  if (!snapshot || isDemoSessionActive() || typeof document === 'undefined') {
    return null;
  }

  const startCountdown = (choice: 'local' | 'cloud') => {
    setErrorMsg(null);
    setPendingChoice(choice);
    setSecondsLeft(5);
  };

  const handleCancel = () => {
    if (isCommitting) return;
    setPendingChoice(null);
    setSecondsLeft(5);
    setErrorMsg(null);
  };

  const handleSwap = () => {
    if (isCommitting || !pendingChoice) return;
    setPendingChoice(pendingChoice === 'local' ? 'cloud' : 'local');
    setSecondsLeft(5);
    setErrorMsg(null);
  };

  const progressPct = pendingChoice ? ((5 - secondsLeft) / 5) * 100 : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-conflict-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-amber-500/40 bg-zinc-950 text-zinc-100 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800 px-5 py-4 bg-amber-500/5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="settings-conflict-title" className="text-base font-semibold text-white">
                Settings Sync Conflict Detected
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Background sync is paused until you choose which version to keep. Only differing fields are shown below.
              </p>
            </div>
          </div>
        </div>

        {(snapshot.notice || errorMsg) && (
          <div className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <span>{errorMsg || snapshot.notice}</span>
          </div>
        )}

        <div className="px-5 py-4 max-h-[52vh] overflow-y-auto space-y-2.5">
          <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 text-[11px] font-medium text-zinc-400 pb-1 border-b border-zinc-800">
            <span>Setting</span>
            <span className="flex items-center gap-1.5 text-sky-300">
              <HardDrive className="h-3.5 w-3.5" />
              Your Local / Offline
            </span>
            <span className="flex items-center gap-1.5 text-emerald-300">
              <Cloud className="h-3.5 w-3.5" />
              Cloud DB
            </span>
          </div>
          <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 text-[10px] text-zinc-500 -mt-1.5 pb-1">
            <span>Last updated</span>
            <span>{formatTimestamp(snapshot.localUpdatedAt)}</span>
            <span>{formatTimestamp(snapshot.cloudLastModified)}</span>
          </div>

          {snapshot.diffs.map((diff) => (
            <div
              key={diff.key}
              className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 items-center rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <div className="font-medium text-zinc-100 truncate">{diff.label}</div>
                {diff.reason === 'overwrite_risk' && (
                  <span className="inline-block mt-0.5 text-[10px] text-amber-400">
                    Would replace saved value with empty
                  </span>
                )}
              </div>
              <div className="rounded-lg bg-sky-500/10 border border-sky-500/20 px-2.5 py-1.5 text-sky-200 break-words">
                {formatHumanValue(diff.localValue)}
              </div>
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1.5 text-emerald-200 break-words">
                {formatHumanValue(diff.cloudValue)}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-zinc-800 bg-zinc-900/50 px-5 py-4 space-y-3">
          {pendingChoice ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className={pendingChoice === 'local' ? 'text-sky-300' : 'text-emerald-300'}>
                    {isCommitting
                      ? 'Applying changes safely…'
                      : pendingChoice === 'local'
                        ? `Saving Local edits to Cloud in ${secondsLeft}s…`
                        : `Applying Cloud DB settings in ${secondsLeft}s…`}
                  </span>
                  <span className="text-zinc-400">Backup saved before commit</span>
                </div>
                <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-1000 linear ${
                      pendingChoice === 'local' ? 'bg-sky-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isCommitting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSwap}
                  disabled={isCommitting}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Swap to {pendingChoice === 'local' ? 'Cloud DB' : 'Keep Local'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-[11px] text-zinc-500">
                The losing version is backed up locally to <code className="text-zinc-400">settings-storage.preconflict.bak</code>.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => startCountdown('cloud')}
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors"
                >
                  Use Cloud DB Settings
                </button>
                <button
                  type="button"
                  onClick={() => startCountdown('local')}
                  className="rounded-xl border border-sky-500/40 bg-sky-500/20 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 transition-colors"
                >
                  Keep Local (Your Offline Edits)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
