'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  HardDrive,
  Minus,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  applySettingsConflictPreview,
  commitSettingsConflictChoice,
  getPendingSettingsConflict,
  isSettingsSyncFrozen,
  revertSettingsConflictPreview,
  subscribeSettingsConflict,
  type SettingsConflictSnapshot,
  type SettingsPreviewRollback,
} from '@/lib/settingsQueue';
import { isDemoSessionActive } from '@/lib/demoSession';

const COMMIT_SECONDS = 10;

type MergeDirection = 'local' | 'cloud'; // 'local' = Local -> Cloud (push), 'cloud' = Cloud -> Local (pull)
type ModalStep = 'compare' | 'review';
type PillPhase = 'idle' | 'counting' | 'committing' | 'saved';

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

function isEmptyOrDefaultLike(val: any): boolean {
  if (val === undefined || val === null || val === false || val === '') return true;
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object') return Object.keys(val).length === 0;
  return false;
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

function DirectionalFlowDiagram({
  direction,
  localUpdatedAt,
  cloudLastModified,
}: {
  direction: MergeDirection;
  localUpdatedAt: number;
  cloudLastModified: number;
}) {
  const isLocalToCloud = direction === 'local';
  const strokeColor = isLocalToCloud ? '#38bdf8' : '#34d399';
  const glowClass = isLocalToCloud
    ? 'shadow-[0_0_18px_rgba(56,189,248,0.28)] border-sky-400/50 bg-sky-500/12'
    : 'shadow-[0_0_18px_rgba(52,211,153,0.28)] border-emerald-400/50 bg-emerald-500/12';

  return (
    <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/75 px-3 py-3">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(88px,1.1fr)_minmax(0,1fr)] items-center gap-2">
        {/* LEFT endpoint: Local (always blue) */}
        <div
          className={`flex flex-col items-center rounded-xl border px-2.5 py-2 text-center transition-all duration-300 ${
            isLocalToCloud
              ? `${glowClass} text-sky-100`
              : 'border-sky-500/25 bg-sky-500/5 text-sky-200/80'
          }`}
        >
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-300">
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            <span>Local</span>
          </div>
          <span className="mt-0.5 text-[9.5px] text-zinc-400 tabular-nums truncate max-w-full">
            {formatTimestamp(localUpdatedAt)}
          </span>
        </div>

        {/* Center animated connector track */}
        <div className="flex flex-col items-center gap-1 min-w-0">
          <div className="relative w-full h-7 flex items-center justify-center">
            <svg
              viewBox="0 0 120 24"
              className="w-full h-6 overflow-visible"
              aria-hidden="true"
            >
              <line
                x1="4"
                y1="12"
                x2="116"
                y2="12"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <line
                x1="4"
                y1="12"
                x2="116"
                y2="12"
                stroke={strokeColor}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray="6 6"
                className={
                  isLocalToCloud ? 'sg-flow-ltr motion-reduce:animate-none' : 'sg-flow-rtl motion-reduce:animate-none'
                }
              />
              {isLocalToCloud ? (
                <g className="sg-chevron-ltr motion-reduce:animate-none">
                  <path
                    d="M52 6 L60 12 L52 18"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M62 6 L70 12 L62 18"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.65"
                  />
                </g>
              ) : (
                <g className="sg-chevron-rtl motion-reduce:animate-none">
                  <path
                    d="M68 6 L60 12 L68 18"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M58 6 L50 12 L58 18"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.65"
                  />
                </g>
              )}
              <circle
                cx={isLocalToCloud ? 6 : 114}
                cy="12"
                r="4"
                fill={strokeColor}
                className="sg-node-pulse motion-reduce:animate-none"
              />
            </svg>
          </div>
          <span
            className={`text-[9.5px] font-bold tracking-tight whitespace-nowrap ${
              isLocalToCloud ? 'text-sky-300' : 'text-emerald-300'
            }`}
          >
            {isLocalToCloud ? 'Overwrites Cloud with Local' : 'Overwrites Local with Cloud'}
          </span>
        </div>

        {/* RIGHT endpoint: Cloud (always green) */}
        <div
          className={`flex flex-col items-center rounded-xl border px-2.5 py-2 text-center transition-all duration-300 ${
            !isLocalToCloud
              ? `${glowClass} text-emerald-100`
              : 'border-emerald-500/25 bg-emerald-500/5 text-emerald-200/80'
          }`}
        >
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
            <Cloud className="h-3.5 w-3.5 shrink-0" />
            <span>Cloud</span>
          </div>
          <span className="mt-0.5 text-[9.5px] text-zinc-400 tabular-nums truncate max-w-full">
            {formatTimestamp(cloudLastModified)}
          </span>
        </div>
      </div>
    </div>
  );
}

// [TEMP-CONFLICT-PREVIEW] START
declare global {
  interface Window {
    __gbPreviewConflict?: () => void;
    __gbClearPreviewConflict?: () => void;
  }
}

function buildMockConflictSnapshot(): SettingsConflictSnapshot {
  const now = Date.now();
  return {
    id: `preview_conflict_${now}`,
    diffs: [
      {
        key: 'customDesktopWallpapers',
        label: 'Custom Desktop Wallpapers',
        localValue: ['wp-local-01.webp'],
        cloudValue: [],
        reason: 'overwrite_risk',
      },
      {
        key: 'generalSettings.idleOverlayEnabled',
        label: 'Idle Overlay',
        localValue: true,
        cloudValue: false,
        reason: 'overwrite_risk',
      },
      {
        key: 'generalSettings.timerCompleteQuoteEnabled',
        label: 'Timer Complete Quote Enabled',
        localValue: true,
        cloudValue: false,
        reason: 'overwrite_risk',
      },
      {
        key: 'generalSettings.theme',
        label: 'Theme',
        localValue: 'dark',
        cloudValue: 'light',
        reason: 'both_changed',
      },
      {
        key: 'generalSettings.idleThresholdMins',
        label: 'Idle Threshold (min)',
        localValue: 20,
        cloudValue: 15,
        reason: 'both_changed',
      },
      {
        key: 'generalSettings.alarmDurationSecs',
        label: 'Alarm Duration (s)',
        localValue: 90,
        cloudValue: 60,
        reason: 'both_changed',
      },
      {
        key: 'generalSettings.grindBotDailyFocusGoalMins',
        label: 'Daily Focus Goal (min)',
        localValue: 300,
        cloudValue: 240,
        reason: 'both_changed',
      },
    ],
    localUpdatedAt: now - 2 * 60 * 1000,
    cloudLastModified: now - 18 * 60 * 1000,
    cloudData: {},
    localUpdates: {},
    sentSerialized: [],
    notice: 'Preview mode (no real writes): simulated conflict comparing populated Local settings vs. Cloud defaults.',
  };
}
// [TEMP-CONFLICT-PREVIEW] END

export default function SettingsConflictModal() {
  const [snapshot, setSnapshot] = useState<SettingsConflictSnapshot | null>(null);
  const [step, setStep] = useState<ModalStep>('compare');
  const [direction, setDirection] = useState<MergeDirection>('local');
  const [minimized, setMinimized] = useState(false);
  const [showDiffs, setShowDiffs] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Non-blocking 10s top-left commit pill state
  const [pillPhase, setPillPhase] = useState<PillPhase>('idle');
  const [pillChoice, setPillChoice] = useState<MergeDirection>('local');
  const [pillSnapshot, setPillSnapshot] = useState<SettingsConflictSnapshot | null>(null);
  const [remainingMs, setRemainingMs] = useState(COMMIT_SECONDS * 1000);

  const rollbackRef = useRef<SettingsPreviewRollback | null>(null);
  const reopenToReviewRef = useRef(false);
  const pillDeadlineRef = useRef<number>(0);
  const commitTokenRef = useRef(0);
  const isUnloadingOrSleepingRef = useRef(false);
  const savedDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // [TEMP-CONFLICT-PREVIEW] START
  const isPreviewModeRef = useRef(false);
  // [TEMP-CONFLICT-PREVIEW] END

  // Subscribe to global conflict snapshots
  useEffect(() => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    const initial = getPendingSettingsConflict();
    if (initial) setSnapshot(initial);

    return subscribeSettingsConflict((next) => {
      // [TEMP-CONFLICT-PREVIEW] START
      if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) return;
      // [TEMP-CONFLICT-PREVIEW] END
      setSnapshot(next);
      setErrorMsg(null);
      if (next) {
        setMinimized(false);
        if (reopenToReviewRef.current) {
          reopenToReviewRef.current = false;
          setStep('review');
        } else {
          setStep('compare');
        }
      }
    });
  }, []);

  // [TEMP-CONFLICT-PREVIEW] START
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return;

    const openPreview = () => {
      isUnloadingOrSleepingRef.current = false;
      commitTokenRef.current += 1;
      if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
      rollbackRef.current = null;
      reopenToReviewRef.current = false;
      isPreviewModeRef.current = true;
      setPillPhase('idle');
      setPillSnapshot(null);
      setErrorMsg(null);
      setShowDiffs(true);
      setStep('compare');
      setDirection('local');
      setMinimized(false);
      setSnapshot(buildMockConflictSnapshot());
      console.log('[conflict-preview] opened Step 1 (Compare)');
    };

    const clearPreview = () => {
      commitTokenRef.current += 1;
      if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
      rollbackRef.current = null;
      reopenToReviewRef.current = false;
      isPreviewModeRef.current = false;
      setPillPhase('idle');
      setPillSnapshot(null);
      setSnapshot(getPendingSettingsConflict());
      setMinimized(false);
      setStep('compare');
      setErrorMsg(null);
      console.log('[conflict-preview] cleared');
    };

    window.__gbPreviewConflict = openPreview;
    window.__gbClearPreviewConflict = clearPreview;

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('previewConflict') === '1') {
        openPreview();
      }
    } catch {
      /* ignore URL parse error */
    }

    return () => {
      if (window.__gbPreviewConflict === openPreview) delete window.__gbPreviewConflict;
      if (window.__gbClearPreviewConflict === clearPreview) delete window.__gbClearPreviewConflict;
    };
  }, []);
  // [TEMP-CONFLICT-PREVIEW] END

  // Safety guardrail: NEVER auto-commit an unconfirmed overwrite on unload, refresh, or Sleep Mode
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const abortPendingCommit = () => {
      if (pillPhase === 'counting' || pillPhase === 'committing') {
        isUnloadingOrSleepingRef.current = true;
        commitTokenRef.current += 1;
        // Leave sync frozen and `settings-storage.preconflict.bak` intact for next open
      }
    };
    window.addEventListener('beforeunload', abortPendingCommit);
    window.addEventListener('grindboard-enter-sleep', abortPendingCommit);
    return () => {
      window.removeEventListener('beforeunload', abortPendingCommit);
      window.removeEventListener('grindboard-enter-sleep', abortPendingCommit);
    };
  }, [pillPhase]);

  useEffect(() => {
    return () => {
      if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
    };
  }, []);

  // Escape key: Step 2 -> Step 1, Step 1 -> minimize safely (never applies changes)
  useEffect(() => {
    if (!snapshot || minimized || pillPhase !== 'idle') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (step === 'review') {
          setStep('compare');
        } else {
          setMinimized(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snapshot, minimized, pillPhase, step]);

  // Execute permanent commit once timer hits 0s or user clicks Save Now (✓)
  const executeCommit = (choice: MergeDirection, targetSnap: SettingsConflictSnapshot) => {
    if (isUnloadingOrSleepingRef.current) return;
    // [TEMP-CONFLICT-PREVIEW] START
    if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
      commitTokenRef.current += 1;
      console.log(`[conflict-preview] committed (${choice === 'local' ? 'Local -> Cloud' : 'Cloud -> Local'}) — simulated, zero writes`);
      setPillPhase('saved');
      setSnapshot(null);
      if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
      savedDismissTimerRef.current = setTimeout(() => {
        isPreviewModeRef.current = false;
        setPillPhase('idle');
        setPillSnapshot(null);
        console.log('[conflict-preview] dismissed Saved pill');
      }, 1200);
      return;
    }
    // [TEMP-CONFLICT-PREVIEW] END
    const myToken = ++commitTokenRef.current;
    setPillPhase('committing');
    setErrorMsg(null);
    void commitSettingsConflictChoice(choice, targetSnap).then((res) => {
      if (commitTokenRef.current !== myToken || isUnloadingOrSleepingRef.current) return;
      if (!res.ok) {
        // Revert preview back safely and reopen Step 2 with error message
        const rb = rollbackRef.current;
        rollbackRef.current = null;
        reopenToReviewRef.current = true;
        revertSettingsConflictPreview(rb, targetSnap);
        setPillPhase('idle');
        setPillSnapshot(null);
        setStep('review');
        setDirection(choice);
        setMinimized(false);
        if (res.error) setErrorMsg(res.error);
        return;
      }
      rollbackRef.current = null;
      setPillPhase('saved');
      setSnapshot(null);
      if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
      savedDismissTimerRef.current = setTimeout(() => {
        setPillPhase('idle');
        setPillSnapshot(null);
      }, 1200);
    });
  };

  // Smooth 10-second countdown tick for the top-left pill
  useEffect(() => {
    if (pillPhase !== 'counting' || !pillSnapshot) return;
    const myToken = commitTokenRef.current;
    const interval = setInterval(() => {
      if (commitTokenRef.current !== myToken || isUnloadingOrSleepingRef.current) {
        clearInterval(interval);
        return;
      }
      const left = Math.max(0, pillDeadlineRef.current - Date.now());
      setRemainingMs(left);
      if (left <= 0) {
        clearInterval(interval);
        executeCommit(pillChoice, pillSnapshot);
      }
    }, 100);
    return () => clearInterval(interval);
  }, [pillPhase, pillSnapshot, pillChoice]);

  if (isDemoSessionActive() || typeof document === 'undefined') {
    return null;
  }

  const openReview = (choice: MergeDirection) => {
    // [TEMP-CONFLICT-PREVIEW] START
    if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
      console.log(`[conflict-preview] step 2 review (${choice === 'local' ? 'Keep Local' : 'Use Cloud'})`);
    }
    // [TEMP-CONFLICT-PREVIEW] END
    setErrorMsg(null);
    setDirection(choice);
    setStep('review');
  };

  const handleApplyChanges = () => {
    if (!snapshot) return;
    isUnloadingOrSleepingRef.current = false;
    commitTokenRef.current += 1;
    // [TEMP-CONFLICT-PREVIEW] START
    if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
      rollbackRef.current = null;
      setPillChoice(direction);
      setPillSnapshot(snapshot);
      setRemainingMs(COMMIT_SECONDS * 1000);
      pillDeadlineRef.current = Date.now() + COMMIT_SECONDS * 1000;
      setPillPhase('counting');
      setErrorMsg(null);
      setMinimized(true);
      console.log(`[conflict-preview] apply preview (${direction === 'local' ? 'Local -> Cloud' : 'Cloud -> Local'}) — 10s pill started, zero writes`);
      return;
    }
    // [TEMP-CONFLICT-PREVIEW] END
    const rollback = applySettingsConflictPreview(direction, snapshot);
    rollbackRef.current = rollback;
    setPillChoice(direction);
    setPillSnapshot(snapshot);
    setRemainingMs(COMMIT_SECONDS * 1000);
    pillDeadlineRef.current = Date.now() + COMMIT_SECONDS * 1000;
    setPillPhase('counting');
    setErrorMsg(null);
    setMinimized(true);
  };

  const handleRevertFromPill = () => {
    if (!pillSnapshot) return;
    isUnloadingOrSleepingRef.current = false;
    commitTokenRef.current += 1;
    if (savedDismissTimerRef.current) clearTimeout(savedDismissTimerRef.current);
    // [TEMP-CONFLICT-PREVIEW] START
    if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
      setPillPhase('idle');
      setPillSnapshot(null);
      setDirection(pillChoice);
      setStep('review');
      setMinimized(false);
      console.log('[conflict-preview] reverted from pill -> reopened Step 2');
      return;
    }
    // [TEMP-CONFLICT-PREVIEW] END
    const snapToReopen = pillSnapshot;
    const rb = rollbackRef.current;
    rollbackRef.current = null;
    reopenToReviewRef.current = true;
    setPillPhase('idle');
    setPillSnapshot(null);
    setDirection(pillChoice);
    setStep('review');
    setMinimized(false);
    revertSettingsConflictPreview(rb, snapToReopen);
  };

  const handleSaveNowFromPill = () => {
    if (!pillSnapshot || pillPhase !== 'counting') return;
    executeCommit(pillChoice, pillSnapshot);
  };

  const styleBlock = (
    <style>{`
      @keyframes sg-dash-ltr { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
      @keyframes sg-dash-rtl { from { stroke-dashoffset: 0; } to { stroke-dashoffset: 24; } }
      @keyframes sg-chev-ltr { 0%, 100% { transform: translateX(-6px); opacity: 0.75; } 50% { transform: translateX(8px); opacity: 1; } }
      @keyframes sg-chev-rtl { 0%, 100% { transform: translateX(6px); opacity: 0.75; } 50% { transform: translateX(-8px); opacity: 1; } }
      @keyframes sg-node-glow { 0%, 100% { opacity: 0.75; } 50% { opacity: 1; } }
      .sg-flow-ltr { animation: sg-dash-ltr 0.9s linear infinite; }
      .sg-flow-rtl { animation: sg-dash-rtl 0.9s linear infinite; }
      .sg-chevron-ltr { animation: sg-chev-ltr 1.1s ease-in-out infinite; }
      .sg-chevron-rtl { animation: sg-chev-rtl 1.1s ease-in-out infinite; }
      .sg-node-pulse { animation: sg-node-glow 1.2s ease-in-out infinite; }
    `}</style>
  );

  // 1. Non-interruptive 10-second top-left Commit / Revert pill (Windows Display-Settings style)
  if (pillPhase !== 'idle' && pillSnapshot) {
    const isLocalToCloud = pillChoice === 'local';
    const secsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
    const progressPct =
      pillPhase === 'saved'
        ? 100
        : pillPhase === 'committing'
          ? 100
          : Math.max(0, Math.min(100, (remainingMs / (COMMIT_SECONDS * 1000)) * 100));

    return createPortal(
      <>
        {styleBlock}
        <div
          data-desktop-interactive="true"
          role="status"
          aria-live="polite"
          className={`fixed top-16 right-2.5 sm:top-4 sm:right-4 z-[99999] pointer-events-auto origin-top-right scale-[0.86] sm:scale-100 overflow-hidden rounded-xl border bg-zinc-950/92 backdrop-blur-xl text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.55)] ${
            pillPhase === 'saved'
              ? 'border-emerald-400/55'
              : isLocalToCloud
                ? 'border-sky-400/50'
                : 'border-emerald-400/50'
          }`}
        >
          <div className="flex items-center gap-2.5 px-3 py-2">
            {/* Mini animated direction badge */}
            <div
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-bold shrink-0 ${
                pillPhase === 'saved'
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : isLocalToCloud
                    ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                    : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {pillPhase === 'saved' ? (
                <>
                  <Check className="h-3 w-3 stroke-[2.75]" />
                  <span>Saved</span>
                </>
              ) : isLocalToCloud ? (
                <>
                  <span>Local</span>
                  <ArrowRight className="h-3 w-3 animate-pulse motion-reduce:animate-none" />
                  <span>Cloud</span>
                </>
              ) : (
                <>
                  <span>Local</span>
                  <ArrowLeft className="h-3 w-3 animate-pulse motion-reduce:animate-none" />
                  <span>Cloud</span>
                </>
              )}
            </div>

            {pillPhase !== 'saved' && (
              <>
                <span className="text-[11px] font-semibold tabular-nums text-zinc-200 whitespace-nowrap">
                  {pillPhase === 'committing' ? 'Saving…' : `Saving · ${secsLeft}s`}
                </span>

                <button
                  type="button"
                  onClick={handleRevertFromPill}
                  disabled={pillPhase === 'committing'}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[10.5px] font-semibold text-amber-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  Revert / Swap
                </button>

                <button
                  type="button"
                  onClick={handleSaveNowFromPill}
                  disabled={pillPhase === 'committing'}
                  title="Save Now"
                  aria-label="Save Now"
                  className={`inline-flex items-center justify-center rounded-lg border p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isLocalToCloud
                      ? 'border-sky-400/55 bg-sky-500/25 hover:bg-sky-500/40 text-sky-100'
                      : 'border-emerald-400/55 bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-100'
                  }`}
                >
                  <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                </button>
              </>
            )}
          </div>

          {/* Smooth 10s shrinking bottom progress hairline */}
          <div className="h-[3px] w-full bg-zinc-800/90 overflow-hidden">
            <div
              className={`h-full transition-[width] duration-100 linear ${
                pillPhase === 'saved'
                  ? 'bg-emerald-400'
                  : isLocalToCloud
                    ? 'bg-sky-400'
                    : 'bg-emerald-400'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </>,
      document.body,
    );
  }

  if (!snapshot) return null;

  // 2. Minimized "Review Later" paused status chip (top-left, non-blocking)
  if (minimized) {
    return createPortal(
      <button
        type="button"
        data-desktop-interactive="true"
        onClick={() => setMinimized(false)}
        className="fixed top-16 right-2.5 sm:top-4 sm:right-4 z-[99999] pointer-events-auto origin-top-right scale-[0.86] sm:scale-100 inline-flex items-center gap-2 rounded-xl border border-amber-400/50 bg-zinc-950/92 backdrop-blur-xl px-3 py-2 text-[11px] font-semibold text-amber-200 shadow-2xl hover:bg-zinc-900 transition-colors cursor-pointer"
      >
        <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
        <span>
          Sync paused ({snapshot.diffs.length} diff{snapshot.diffs.length === 1 ? '' : 's'}) · Review
        </span>
      </button>,
      document.body,
    );
  }

  const isLocalToCloud = direction === 'local';

  return createPortal(
    <>
      {styleBlock}
      <div
        data-desktop-interactive="true"
        className="fixed inset-0 z-[99999] pointer-events-auto flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-conflict-title"
          data-desktop-interactive="true"
          className="pointer-events-auto w-full max-w-lg max-h-[calc(100vh-4rem)] flex flex-col overflow-hidden rounded-2xl border border-amber-500/45 bg-zinc-950/95 backdrop-blur-xl text-zinc-100 shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-2.5 border-b border-zinc-800 px-4 py-3 bg-amber-500/10 shrink-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <div className="min-w-0">
                <h2 id="settings-conflict-title" className="text-xs font-bold text-white leading-tight">
                  {step === 'compare' ? 'Settings Wipe Risk Detected' : 'Review Merge Direction'}
                </h2>
                <p className="text-[10.5px] text-zinc-300/85 leading-snug mt-0.5">
                  {step === 'compare'
                    ? `${snapshot.diffs.length} core field${snapshot.diffs.length === 1 ? '' : 's'} differ — sync paused (${isPreviewModeRef.current && process.env.NODE_ENV !== 'production' ? 'preview' : isSettingsSyncFrozen() ? 'protected' : 'active'}).`
                    : 'Verify exactly what will change before previewing for 10 seconds.'}
                </p>
              </div>
            </div>

            {step === 'compare' && (
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-zinc-700/80 bg-zinc-900/80 hover:bg-zinc-800 px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
                title="Minimize so you can inspect your dashboard freely"
              >
                <Minus className="h-3 w-3" />
                Review Later
              </button>
            )}
          </div>

          {/* Notice / Error banner */}
          {(snapshot.notice || errorMsg) && (
            <div className="mx-4 mt-2.5 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200 shrink-0">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
              <span>{errorMsg || snapshot.notice}</span>
            </div>
          )}

          {/* Body */}
          <div className="px-4 py-3 overflow-y-auto space-y-2.5">
            {step === 'compare' ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowDiffs((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-zinc-300 hover:text-white py-0.5 cursor-pointer"
                >
                  <span>
                    {showDiffs ? 'Hide' : 'Show'} {snapshot.diffs.length} differing field{snapshot.diffs.length === 1 ? '' : 's'}
                  </span>
                  {showDiffs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>

                {showDiffs && (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {/* Aligned column headers: Local LEFT (blue) | Cloud RIGHT (green) */}
                    <div className="grid grid-cols-2 gap-1.5 px-1 text-[10px] font-semibold">
                      <div className="flex items-center justify-between text-sky-300/90">
                        <span className="inline-flex items-center gap-1">
                          <HardDrive className="h-3 w-3" /> Local
                        </span>
                        <span className="text-[9.5px] text-zinc-500 tabular-nums">
                          {formatTimestamp(snapshot.localUpdatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-emerald-300/90">
                        <span className="inline-flex items-center gap-1">
                          <Cloud className="h-3 w-3" /> Cloud
                        </span>
                        <span className="text-[9.5px] text-zinc-500 tabular-nums">
                          {formatTimestamp(snapshot.cloudLastModified)}
                        </span>
                      </div>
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
                          <div
                            className="rounded bg-sky-500/10 border border-sky-500/25 px-2 py-1 text-sky-200 truncate"
                            title={String(diff.localValue)}
                          >
                            {formatHumanValue(diff.localValue)}
                          </div>
                          <div
                            className="rounded bg-emerald-500/10 border border-emerald-500/25 px-2 py-1 text-emerald-200 truncate"
                            title={String(diff.cloudValue)}
                          >
                            {formatHumanValue(diff.cloudValue)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <DirectionalFlowDiagram
                  direction={direction}
                  localUpdatedAt={snapshot.localUpdatedAt}
                  cloudLastModified={snapshot.cloudLastModified}
                />

                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  <div className="text-[10px] font-semibold text-zinc-400 px-1">
                    Changes that will be previewed ({snapshot.diffs.length}):
                  </div>
                  {snapshot.diffs.map((diff) => {
                    const currentVal = isLocalToCloud ? diff.cloudValue : diff.localValue;
                    const nextVal = isLocalToCloud ? diff.localValue : diff.cloudValue;
                    const isDestructive = !isEmptyOrDefaultLike(currentVal) && isEmptyOrDefaultLike(nextVal);

                    return (
                      <div
                        key={diff.key}
                        className={`rounded-lg border px-2.5 py-1.5 text-[10.5px] ${
                          isDestructive
                            ? 'border-amber-500/40 bg-amber-500/10'
                            : 'border-zinc-800 bg-zinc-900/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-zinc-100 truncate">{diff.label}</span>
                          {isDestructive && (
                            <span className="text-[9px] font-bold text-amber-300 shrink-0">
                              Destructive
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] flex-wrap">
                          <span className="text-zinc-400">{formatHumanValue(currentVal)}</span>
                          <span className={isDestructive ? 'text-amber-400 font-bold' : isLocalToCloud ? 'text-sky-400 font-bold' : 'text-emerald-400 font-bold'}>
                            →
                          </span>
                          <span
                            className={`font-semibold ${
                              isDestructive
                                ? 'text-amber-200'
                                : isLocalToCloud
                                  ? 'text-sky-200'
                                  : 'text-emerald-200'
                            }`}
                          >
                            {formatHumanValue(nextVal)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Footer — ALWAYS Local LEFT (blue) | Cloud RIGHT (green) in Step 1 */}
          <div className="border-t border-zinc-800 bg-zinc-900/60 px-4 py-2.5 shrink-0">
            {step === 'compare' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openReview('local')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/45 bg-sky-500/20 px-3 py-2 text-[11px] font-bold text-sky-200 hover:bg-sky-500/30 transition-colors cursor-pointer"
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  Keep Local
                </button>
                <button
                  type="button"
                  onClick={() => openReview('cloud')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-3 py-2 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                >
                  <Cloud className="h-3.5 w-3.5" />
                  Use Cloud
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // [TEMP-CONFLICT-PREVIEW] START
                    if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
                      console.log('[conflict-preview] back to Step 1');
                    }
                    // [TEMP-CONFLICT-PREVIEW] END
                    setStep('compare');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDirection((d) => {
                        const next = d === 'local' ? 'cloud' : 'local';
                        // [TEMP-CONFLICT-PREVIEW] START
                        if (process.env.NODE_ENV !== 'production' && isPreviewModeRef.current) {
                          console.log(`[conflict-preview] swapped direction -> ${next === 'local' ? 'Local -> Cloud' : 'Cloud -> Local'}`);
                        }
                        // [TEMP-CONFLICT-PREVIEW] END
                        return next;
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Swap Direction
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyChanges}
                    className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      isLocalToCloud
                        ? 'border-sky-400/60 bg-sky-500 hover:bg-sky-400 text-slate-950'
                        : 'border-emerald-400/60 bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                    Apply Changes
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
