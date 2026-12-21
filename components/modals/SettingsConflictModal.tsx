'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Cloud,
  HardDrive,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  commitSettingsConflictChoice,
  getPendingSettingsConflict,
  subscribeSettingsConflict,
  type SettingsConflictSnapshot,
} from '@/lib/settingsQueue';
import { isDemoSessionActive } from '@/lib/demoSession';

const COUNTDOWN_SECONDS = 5;

function formatHumanValue(val: any): string {
  if (val === undefined) return 'Not set';
  if (val === null) return 'None';
  if (typeof val === 'boolean') return val ? 'Enabled' : 'Disabled';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') {
    if (!val.trim()) return 'Empty';
    if (val.startsWith('/wallpapers/')) return val.replace('/wallpapers/', '');
    if (val.startsWith('/ringtones/')) return val.replace('/ringtones/', '');
    return val.length > 48 ? `${val.slice(0, 45)}…` : val;
  }
  if (Array.isArray(val)) return `${val.length} item${val.length === 1 ? '' : 's'}`;
  if (typeof val === 'object') {
    const count = Object.keys(val).length;
    return `${count} field${count === 1 ? '' : 's'}`;
  }
  return String(val);
}

function formatTimestamp(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Unknown';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Unknown';
  }
}

export default function SettingsConflictModal() {
  const [snapshot, setSnapshot] = useState<SettingsConflictSnapshot | null>(null);
  const [pendingChoice, setPendingChoice] = useState<'local' | 'cloud' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [isCommitting, setIsCommitting] = useState(false);
  const [showDiffs, setShowDiffs] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Instant cancel token checked right before committing (safe even in the final 1s)
  const commitTokenRef = useRef(0);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    setSnapshot(getPendingSettingsConflict());
    return subscribeSettingsConflict((next) => {
      commitTokenRef.current += 1;
      cancelledRef.current = false;
      setSnapshot(next);
      setPendingChoice(null);
      setSecondsLeft(COUNTDOWN_SECONDS);
      setIsCommitting(false);
      setErrorMsg(null);
    });
  }, []);

  useEffect(() => {
    if (!pendingChoice || !snapshot || isCommitting) return;

    if (secondsLeft <= 0) {
      if (cancelledRef.current) return;
      const myToken = commitTokenRef.current;
      setIsCommitting(true);
      setErrorMsg(null);
      void commitSettingsConflictChoice(pendingChoice, snapshot).then((res) => {
        if (commitTokenRef.current !== myToken || cancelledRef.current) return;
        setIsCommitting(false);
        if (!res.ok) {
          setPendingChoice(null);
          setSecondsLeft(COUNTDOWN_SECONDS);
          if (res.error) setErrorMsg(res.error);
        }
      });
      return;
    }

    const myToken = commitTokenRef.current;
    const timer = setTimeout(() => {
      if (commitTokenRef.current !== myToken || cancelledRef.current) return;
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [pendingChoice, secondsLeft, snapshot, isCommitting]);

  if (!snapshot || isDemoSessionActive() || typeof document === 'undefined') {
    return null;
  }

  const startCountdown = (choice: 'local' | 'cloud') => {
    commitTokenRef.current += 1;
    cancelledRef.current = false;
    setErrorMsg(null);
    setPendingChoice(choice);
    setSecondsLeft(COUNTDOWN_SECONDS);
  };

  const handleCancel = () => {
    // Invalidate any pending tick/commit immediately — safe even during the last second
    cancelledRef.current = true;
    commitTokenRef.current += 1;
    setIsCommitting(false);
    setPendingChoice(null);
    setSecondsLeft(COUNTDOWN_SECONDS);
    setErrorMsg(null);
  };

  const handleSwap = () => {
    if (!pendingChoice) return;
    cancelledRef.current = false;
    commitTokenRef.current += 1;
    setIsCommitting(false);
    setPendingChoice(pendingChoice === 'local' ? 'cloud' : 'local');
    setSecondsLeft(COUNTDOWN_SECONDS);
    setErrorMsg(null);
  };

  const handleConfirmNow = () => {
    if (!pendingChoice || !snapshot || isCommitting) return;
    cancelledRef.current = false;
    commitTokenRef.current += 1;
    const myToken = commitTokenRef.current;
    setIsCommitting(true);
    setErrorMsg(null);
    void commitSettingsConflictChoice(pendingChoice, snapshot).then((res) => {
      if (commitTokenRef.current !== myToken || cancelledRef.current) return;
      setIsCommitting(false);
      if (!res.ok) {
        setPendingChoice(null);
        setSecondsLeft(COUNTDOWN_SECONDS);
        if (res.error) setErrorMsg(res.error);
      }
    });
  };

  const progressPct = pendingChoice
    ? ((COUNTDOWN_SECONDS - secondsLeft) / COUNTDOWN_SECONDS) * 100
    : 0;

  return createPortal(
    // Centered overlay modal (keeps action buttons safely above Windows taskbar and clickable when Desktop Icons are ON)
    <div
      data-desktop-interactive="true"
      className="fixed inset-0 z-[99999] pointer-events-auto flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-conflict-title"
        data-desktop-interactive="true"
        className="pointer-events-auto w-full max-w-md max-h-[calc(100vh-4rem)] overflow-y-auto rounded-2xl border border-amber-500/45 bg-zinc-950/95 backdrop-blur-xl text-zinc-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2.5 border-b border-zinc-800 px-3.5 py-2.5 bg-amber-500/10">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <div className="min-w-0">
              <h2 id="settings-conflict-title" className="text-xs font-bold text-white leading-tight">
                Settings Wipe Risk Detected
              </h2>
              <p className="text-[10.5px] text-zinc-300/80 leading-snug mt-0.5">
                {snapshot.diffs.length} core field{snapshot.diffs.length === 1 ? '' : 's'} differ — sync paused. Inspect your dashboard freely before choosing.
              </p>
            </div>
          </div>
        </div>

        {(snapshot.notice || errorMsg) && (
          <div className="mx-3 mt-2.5 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
            <span>{errorMsg || snapshot.notice}</span>
          </div>
        )}

        {/* Expandable compact diff list */}
        <div className="px-3.5 py-2">
          <button
            type="button"
            onClick={() => setShowDiffs((v) => !v)}
            className="w-full flex items-center justify-between text-[10.5px] font-semibold text-zinc-300 hover:text-white py-1 cursor-pointer"
          >
            <span>
              {showDiffs ? 'Hide' : 'Review'} {snapshot.diffs.length} differing field{snapshot.diffs.length === 1 ? '' : 's'}
            </span>
            {showDiffs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showDiffs && (
            <div className="mt-1.5 max-h-48 overflow-y-auto space-y-1.5 pr-1">
              <div className="flex items-center justify-between text-[9.5px] text-zinc-500 px-1">
                <span>Local: {formatTimestamp(snapshot.localUpdatedAt)}</span>
                <span>Cloud: {formatTimestamp(snapshot.cloudLastModified)}</span>
              </div>
              {snapshot.diffs.map((diff) => (
                <div
                  key={diff.key}
                  className="rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-[10.5px]"
                >
                  <div className="font-semibold text-zinc-100 truncate">
                    {diff.label}
                    {diff.reason === 'overwrite_risk' && (
                      <span className="ml-1.5 text-[9px] text-amber-400 font-medium">
                        (empty overwrite)
                      </span>
                    )}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className="rounded bg-sky-500/10 border border-sky-500/20 px-1.5 py-1 text-sky-200 truncate" title={String(diff.localValue)}>
                      <span className="opacity-65">Local: </span>{formatHumanValue(diff.localValue)}
                    </div>
                    <div className="rounded bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-1 text-emerald-200 truncate" title={String(diff.cloudValue)}>
                      <span className="opacity-65">Cloud: </span>{formatHumanValue(diff.cloudValue)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5 space-y-2">
          {pendingChoice ? (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span className={pendingChoice === 'local' ? 'text-sky-300' : 'text-emerald-300'}>
                    {isCommitting
                      ? 'Applying safely…'
                      : pendingChoice === 'local'
                        ? `Saving Local → Cloud in ${secondsLeft}s…`
                        : `Applying Cloud DB in ${secondsLeft}s…`}
                  </span>
                  <span className="text-[10px] text-zinc-400">Backup saved</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-1000 linear ${
                      pendingChoice === 'local' ? 'bg-sky-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSwap}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  Swap ({pendingChoice === 'local' ? 'Cloud' : 'Local'})
                </button>
                <button
                  type="button"
                  disabled={isCommitting}
                  onClick={handleConfirmNow}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                    pendingChoice === 'local'
                      ? 'border-sky-400/60 bg-sky-500 hover:bg-sky-400 text-slate-950'
                      : 'border-emerald-400/60 bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  {isCommitting ? 'Saving…' : 'Confirm Now'}
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => startCountdown('cloud')}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
              >
                <Cloud className="h-3.5 w-3.5" />
                Use Cloud
              </button>
              <button
                type="button"
                onClick={() => startCountdown('local')}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/30 cursor-pointer"
              >
                <HardDrive className="h-3.5 w-3.5" />
                Keep Local
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
