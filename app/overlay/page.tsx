'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Clock,
  Eye,
  EyeOff,
  Flame,
  GripVertical,
  Image as ImageIcon,
  Pause,
  Play,
  Settings,
  Square,
  Timer as TimerIcon,
  VolumeX,
} from 'lucide-react';
import GrindBotAvatar from '@/components/GrindBotAvatar';
import { getLocalDateString } from '@/utils/date';
import { getCompanionMeta } from '@/lib/grindBotCharacters';
import type { GrindBotMood } from '@/lib/grindBotEngine';
import {
  DEFAULT_OVERLAY_WIDGETS,
  OVERLAY_BROADCAST_CHANNEL,
  OVERLAY_SNAPSHOT_STORAGE_KEY,
  OVERLAY_WIDGETS_STORAGE_KEY,
  OverlayCommand,
  OverlayDashboardSnapshot,
  OverlayWidgetsConfig,
  broadcastOverlayMessage,
  normalizeOverlayWidgetsConfig,
  readOverlaySnapshot,
  readOverlayWidgetsConfig,
  tauriStartDraggingCurrentWindow,
} from '@/lib/desktopOverlay';

const OVERLAY_POSITIONS_KEY = 'grindboard_overlay_positions';

interface SavedPositions {
  topPill: { x: number; y: number };
  companion: { x: number; y: number };
  quickToggles: { x: number; y: number };
}

const DEFAULT_POSITIONS: SavedPositions = {
  topPill: { x: 24, y: 14 },
  companion: { x: 24, y: 120 },
  quickToggles: { x: 24, y: 92 },
};

function readInitialSnapshotFromDashboardStorage(): OverlayDashboardSnapshot {
  const existing = readOverlaySnapshot();
  if (existing) return existing;

  let st: Record<string, any> = {};
  if (typeof window !== 'undefined') {
    try {
      const persisted = localStorage.getItem('dashboard-storage');
      if (persisted) {
        const parsed = JSON.parse(persisted);
        st = parsed?.state || parsed || {};
      }
    } catch {}
  }

  const today = getLocalDateString();
  const pausedSw =
    typeof window !== 'undefined'
      ? parseInt(localStorage.getItem('stopwatch_paused_secs') || '0', 10) || 0
      : 0;

  return {
    timerEndAt: st.timerEndAt ?? null,
    timerPausedLeft: st.timerPausedLeft ?? null,
    timerInitialMins: st.timerInitialMins ?? null,
    stopwatchStartTime: st.stopwatchStartTime ?? null,
    stopwatchPausedSecs: pausedSw,
    isAlarmPlaying: false,
    isIntervalRinging: false,
    todayMins: st.history?.[today] || 0,
    isHidden: Boolean(st.isHidden),
    isPanicHidden: Boolean(st.isPanicHidden),
    grindBotSkin: st.grindBotSkin || 'system_hero',
    grindBotDailyFocusGoalMins: st.grindBotDailyFocusGoalMins || 240,
    pendingTargetsCount: 0,
    updatedAt: Date.now(),
  };
}

function formatClockSecs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function TopPillOverlayWidget({
  snapshot,
  nowMs,
  nativeWindowDrag,
}: {
  snapshot: OverlayDashboardSnapshot;
  nowMs: number;
  nativeWindowDrag: boolean;
}) {
  const todayHours = Math.floor((snapshot.todayMins || 0) / 60);
  const todayRemMins = (snapshot.todayMins || 0) % 60;
  const focusText = todayHours > 0 ? `${todayHours}h ${todayRemMins}m` : `${todayRemMins}m`;

  const nowDate = new Date(nowMs);
  const eod = new Date(nowDate);
  eod.setHours(23, 59, 59, 999);
  const msLeft = Math.max(0, eod.getTime() - nowMs);
  const hrsLeft = Math.floor(msLeft / (1000 * 60 * 60));
  const minsLeft = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
  const timeLeftText = `${hrsLeft}h ${minsLeft}m left`;

  const timerSecs = snapshot.timerEndAt
    ? Math.max(0, Math.floor((snapshot.timerEndAt - nowMs) / 1000))
    : snapshot.timerPausedLeft;
  const stopwatchSecs = snapshot.stopwatchStartTime
    ? Math.max(0, Math.floor((nowMs - snapshot.stopwatchStartTime) / 1000))
    : snapshot.stopwatchPausedSecs > 0
      ? snapshot.stopwatchPausedSecs
      : null;

  const isTimerRunning = Boolean(snapshot.timerEndAt);
  const isTimerActive = timerSecs !== null && (isTimerRunning || timerSecs > 0);

  return (
    <div className="flex items-center justify-center gap-2 select-none px-1 py-1">
      <div
        data-tauri-drag-region={nativeWindowDrag ? true : undefined}
        onPointerDown={(e) => {
          if (!nativeWindowDrag) return;
          const target = e.target as HTMLElement;
          if (target.closest('button')) return;
          if (e.button === 0) tauriStartDraggingCurrentWindow();
        }}
        className={`flex items-center gap-2 rounded-full backdrop-blur-xl border px-3 py-1.5 text-xs font-medium text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-colors ${
          snapshot.isAlarmPlaying
            ? 'bg-red-950/90 border-red-400/70 shadow-[0_0_24px_rgba(239,68,68,0.55)] animate-pulse'
            : 'bg-black/80 border-white/15'
        }`}
      >
        <div
          data-tauri-drag-region={nativeWindowDrag ? true : undefined}
          title="Drag Top Pill"
          className="cursor-grab active:cursor-grabbing text-white/40 hover:text-white/80 pr-0.5 flex items-center"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>

        <div className="flex items-center justify-center bg-orange-500/20 w-5 h-5 rounded-full shrink-0">
          <Flame className="text-orange-400 w-3.5 h-3.5" />
        </div>

        <div className="flex items-center whitespace-nowrap text-[12px]">
          <span>
            Today: <strong className="font-bold text-white">{focusText}</strong>
          </span>
          <span className="text-white/30 mx-1.5">|</span>
          <span className="text-white/75">{timeLeftText}</span>
        </div>

        {snapshot.isAlarmPlaying ? (
          <button
            type="button"
            onClick={() => broadcastOverlayMessage({ type: 'STOP_ALARM' })}
            className="ml-1 px-2.5 py-0.5 rounded-full bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] flex items-center gap-1 shadow active:scale-95 transition-all cursor-pointer"
          >
            <VolumeX className="w-3.5 h-3.5" />
            <span>Stop</span>
          </button>
        ) : isTimerActive ? (
          <div className="flex items-center gap-1 ml-1 pl-2 border-l border-white/15">
            <TimerIcon
              className={`w-3.5 h-3.5 ${isTimerRunning ? 'text-sky-400 animate-pulse' : 'text-amber-300'}`}
            />
            <span className="font-mono font-bold text-sky-300 text-[12px] tabular-nums">
              {formatClockSecs(timerSecs || 0)}
            </span>
            <button
              type="button"
              title={isTimerRunning ? 'Pause Timer' : 'Resume Timer'}
              onClick={() => broadcastOverlayMessage({ type: 'TOGGLE_TIMER_PAUSE' })}
              className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              {isTimerRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            </button>
            <button
              type="button"
              title="Stop Timer"
              onClick={() => broadcastOverlayMessage({ type: 'STOP_TIMER' })}
              className="p-1 rounded-full bg-white/10 hover:bg-red-500/40 text-white/80 hover:text-white transition-colors cursor-pointer"
            >
              <Square className="w-2.5 h-2.5 fill-current" />
            </button>
          </div>
        ) : stopwatchSecs !== null ? (
          <div className="flex items-center gap-1 ml-1 pl-2 border-l border-white/15">
            <Clock
              className={`w-3.5 h-3.5 ${snapshot.stopwatchStartTime ? 'text-emerald-400 animate-pulse' : 'text-white/60'}`}
            />
            <span className="font-mono font-bold text-emerald-300 text-[12px] tabular-nums">
              {formatClockSecs(stopwatchSecs)}
            </span>
            <button
              type="button"
              title={snapshot.stopwatchStartTime ? 'Pause Stopwatch' : 'Resume Stopwatch'}
              onClick={() => broadcastOverlayMessage({ type: 'TOGGLE_STOPWATCH' })}
              className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              {snapshot.stopwatchStartTime ? (
                <Pause className="w-3 h-3" />
              ) : (
                <Play className="w-3 h-3" />
              )}
            </button>
          </div>
        ) : (
          <button
            type="button"
            title="Start 25m Focus Timer"
            onClick={() => broadcastOverlayMessage({ type: 'START_QUICK_TIMER', mins: 25 })}
            className="ml-1 px-2 py-0.5 rounded-full bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/40 text-sky-200 font-bold text-[11px] flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            <span>25m</span>
          </button>
        )}
      </div>
    </div>
  );
}

function CompanionOverlayWidget({
  snapshot,
  nowMs,
  nativeWindowDrag,
}: {
  snapshot: OverlayDashboardSnapshot;
  nowMs: number;
  nativeWindowDrag: boolean;
}) {
  const meta = useMemo(() => getCompanionMeta(snapshot.grindBotSkin), [snapshot.grindBotSkin]);

  const mood: GrindBotMood = useMemo(() => {
    const hour = new Date(nowMs).getHours();
    if (snapshot.isAlarmPlaying || (snapshot.pendingTargetsCount > 0 && hour >= 20)) return 'urgent';
    if (
      snapshot.pendingTargetsCount === 0 &&
      snapshot.todayMins >= (snapshot.grindBotDailyFocusGoalMins || 240)
    ) {
      return 'proud';
    }
    if (snapshot.timerEndAt || snapshot.stopwatchStartTime) return 'focused';
    return snapshot.todayMins < 30 ? 'nudge' : 'focused';
  }, [snapshot, nowMs]);

  const hrs = Math.floor((snapshot.todayMins || 0) / 60);
  const mins = (snapshot.todayMins || 0) % 60;
  const focusStr = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;

  return (
    <div
      data-tauri-drag-region={nativeWindowDrag ? true : undefined}
      onPointerDown={(e) => {
        if (!nativeWindowDrag) return;
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        if (e.button === 0) tauriStartDraggingCurrentWindow();
      }}
      className="flex flex-col items-center justify-center p-1.5 select-none cursor-grab active:cursor-grabbing"
    >
      <div className="relative flex flex-col items-center">
        <div
          data-tauri-drag-region={nativeWindowDrag ? true : undefined}
          className="pointer-events-none"
        >
          <GrindBotAvatar skin={meta.id} mood={mood} size={112} showEmote={true} />
        </div>

        <button
          type="button"
          onClick={() => broadcastOverlayMessage({ type: 'OPEN_GRINDBOT' })}
          title={`Toggle ${meta.name} System`}
          className="mt-1 px-2.5 py-0.5 rounded-full bg-black/80 hover:bg-black/95 border border-white/15 backdrop-blur-xl text-[10px] font-bold text-white/90 shadow-lg flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
        >
          <span className="text-orange-300">{focusStr}</span>
          {snapshot.pendingTargetsCount > 0 && (
            <>
              <span className="text-white/30">•</span>
              <span className="text-amber-300">{snapshot.pendingTargetsCount} left</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function QuickTogglesOverlayWidget({
  snapshot,
  nativeWindowDrag,
}: {
  snapshot: OverlayDashboardSnapshot;
  nativeWindowDrag: boolean;
}) {
  const isTimerRunning = Boolean(snapshot.timerEndAt);
  const isSwRunning = Boolean(snapshot.stopwatchStartTime);

  return (
    <div className="flex items-center justify-center p-1 select-none">
      <div
        data-tauri-drag-region={nativeWindowDrag ? true : undefined}
        onPointerDown={(e) => {
          if (!nativeWindowDrag) return;
          const target = e.target as HTMLElement;
          if (target.closest('button')) return;
          if (e.button === 0) tauriStartDraggingCurrentWindow();
        }}
        className="flex items-center gap-1.5 rounded-full bg-black/80 backdrop-blur-xl border border-white/15 px-2.5 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
      >
        <div
          data-tauri-drag-region={nativeWindowDrag ? true : undefined}
          title="Drag Quick Toggles"
          className="cursor-grab active:cursor-grabbing text-white/40 hover:text-white/80 flex items-center pr-0.5"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>

        {snapshot.isAlarmPlaying && (
          <button
            type="button"
            title="Stop Ringing Alarm"
            onClick={() => broadcastOverlayMessage({ type: 'STOP_ALARM' })}
            className="p-1.5 rounded-full bg-red-500 hover:bg-red-400 text-white animate-pulse shadow cursor-pointer"
          >
            <VolumeX className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          title={isTimerRunning ? 'Pause Focus Timer' : 'Start / Resume Focus Timer'}
          onClick={() => broadcastOverlayMessage({ type: 'TOGGLE_TIMER_PAUSE' })}
          className={`p-1.5 rounded-full border transition-all active:scale-95 cursor-pointer ${
            isTimerRunning
              ? 'bg-sky-500/30 border-sky-400/50 text-sky-300'
              : 'bg-white/10 border-white/10 text-white/80 hover:bg-white/20 hover:text-white'
          }`}
        >
          {isTimerRunning ? <Pause className="w-3.5 h-3.5" /> : <TimerIcon className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          title={isSwRunning ? 'Pause Stopwatch' : 'Start Stopwatch'}
          onClick={() => broadcastOverlayMessage({ type: 'TOGGLE_STOPWATCH' })}
          className={`p-1.5 rounded-full border transition-all active:scale-95 cursor-pointer ${
            isSwRunning
              ? 'bg-emerald-500/30 border-emerald-400/50 text-emerald-300'
              : 'bg-white/10 border-white/10 text-white/80 hover:bg-white/20 hover:text-white'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title={snapshot.isHidden ? 'Show Dashboard Widgets' : 'Focus Hide Widgets'}
          onClick={() => broadcastOverlayMessage({ type: 'TOGGLE_HIDE' })}
          className={`p-1.5 rounded-full border transition-all active:scale-95 cursor-pointer ${
            snapshot.isHidden
              ? 'bg-amber-500/30 border-amber-400/50 text-amber-300'
              : 'bg-white/10 border-white/10 text-white/80 hover:bg-white/20 hover:text-white'
          }`}
        >
          {snapshot.isHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          title="Next Wallpaper"
          onClick={() => broadcastOverlayMessage({ type: 'NEXT_WALLPAPER' })}
          className="p-1.5 rounded-full bg-white/10 border border-white/10 text-white/80 hover:bg-white/20 hover:text-white transition-all active:scale-95 cursor-pointer"
        >
          <ImageIcon className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title="Open Settings on Desktop"
          onClick={() => broadcastOverlayMessage({ type: 'OPEN_SETTINGS' })}
          className="p-1.5 rounded-full bg-white/10 border border-white/10 text-white/80 hover:bg-white/20 hover:text-white transition-all active:scale-95 cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function OverlayContent() {
  const searchParams = useSearchParams();
  const widgetParam = searchParams.get('widget'); // 'pill' | 'companion' | 'toggles' | null
  const [config, setConfig] = useState<OverlayWidgetsConfig>(DEFAULT_OVERLAY_WIDGETS);
  const [snapshot, setSnapshot] = useState<OverlayDashboardSnapshot>(
    readInitialSnapshotFromDashboardStorage,
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [positions, setPositions] = useState<SavedPositions>(DEFAULT_POSITIONS);
  const dragRef = useRef<{
    key: keyof SavedPositions;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    // Ensure root html/body remain completely transparent and free of scrollbars
    if (typeof document !== 'undefined') {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
      document.body.style.overflow = 'hidden';
    }

    setConfig(readOverlayWidgetsConfig());
    setSnapshot(readInitialSnapshotFromDashboardStorage());

    try {
      const savedPos = localStorage.getItem(OVERLAY_POSITIONS_KEY);
      if (savedPos) {
        setPositions((prev) => ({ ...prev, ...JSON.parse(savedPos) }));
      }
    } catch {}

    broadcastOverlayMessage({ type: 'REQUEST_SNAPSHOT' });

    const tick = setInterval(() => setNowMs(Date.now()), 1000);

    const onStorage = (e: StorageEvent) => {
      if (e.key === OVERLAY_WIDGETS_STORAGE_KEY && e.newValue) {
        try {
          setConfig(normalizeOverlayWidgetsConfig(JSON.parse(e.newValue)));
        } catch {}
      } else if (e.key === OVERLAY_SNAPSHOT_STORAGE_KEY && e.newValue) {
        try {
          setSnapshot(JSON.parse(e.newValue));
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(OVERLAY_BROADCAST_CHANNEL)
        : null;
    if (channel) {
      channel.onmessage = (ev) => {
        const msg = ev.data as OverlayCommand;
        if (msg?.type === 'DASHBOARD_SNAPSHOT') {
          setSnapshot(msg.snapshot);
        } else if (msg?.type === 'OVERLAY_CONFIG_UPDATED') {
          setConfig(normalizeOverlayWidgetsConfig(msg.config));
        }
      };
    }

    return () => {
      clearInterval(tick);
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  // Custom DOM drag handlers for unified /overlay page (when no ?widget= is passed)
  useEffect(() => {
    if (widgetParam) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const { key, startX, startY, origX, origY } = dragRef.current;
      const nextX = Math.max(0, origX + (e.clientX - startX));
      const nextY = Math.max(0, origY + (e.clientY - startY));
      setPositions((prev) => ({ ...prev, [key]: { x: nextX, y: nextY } }));
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setPositions((latest) => {
        try {
          localStorage.setItem(OVERLAY_POSITIONS_KEY, JSON.stringify(latest));
        } catch {}
        return latest;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [widgetParam]);

  if (widgetParam === 'pill') {
    return (
      <main className="w-screen h-screen bg-transparent flex items-center justify-center overflow-hidden">
        <TopPillOverlayWidget snapshot={snapshot} nowMs={nowMs} nativeWindowDrag={true} />
      </main>
    );
  }

  if (widgetParam === 'companion') {
    return (
      <main className="w-screen h-screen bg-transparent flex items-center justify-center overflow-hidden">
        <CompanionOverlayWidget snapshot={snapshot} nowMs={nowMs} nativeWindowDrag={true} />
      </main>
    );
  }

  if (widgetParam === 'toggles') {
    return (
      <main className="w-screen h-screen bg-transparent flex items-center justify-center overflow-hidden">
        <QuickTogglesOverlayWidget snapshot={snapshot} nativeWindowDrag={true} />
      </main>
    );
  }

  const startLocalDrag = (key: keyof SavedPositions) => (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    dragRef.current = {
      key,
      startX: e.clientX,
      startY: e.clientY,
      origX: positions[key].x,
      origY: positions[key].y,
    };
  };

  return (
    <main className="relative w-screen h-screen bg-transparent overflow-hidden pointer-events-none">
      {config.topPill && (
        <div
          style={{ left: positions.topPill.x, top: positions.topPill.y }}
          onPointerDown={startLocalDrag('topPill')}
          className="fixed pointer-events-auto"
        >
          <TopPillOverlayWidget snapshot={snapshot} nowMs={nowMs} nativeWindowDrag={false} />
        </div>
      )}

      {config.quickToggles && (
        <div
          style={{ left: positions.quickToggles.x, top: positions.quickToggles.y }}
          onPointerDown={startLocalDrag('quickToggles')}
          className="fixed pointer-events-auto"
        >
          <QuickTogglesOverlayWidget snapshot={snapshot} nativeWindowDrag={false} />
        </div>
      )}

      {config.companion && (
        <div
          style={{ left: positions.companion.x, top: positions.companion.y }}
          onPointerDown={startLocalDrag('companion')}
          className="fixed pointer-events-auto"
        >
          <CompanionOverlayWidget snapshot={snapshot} nowMs={nowMs} nativeWindowDrag={false} />
        </div>
      )}
    </main>
  );
}

export default function OverlayPage() {
  return (
    <Suspense fallback={null}>
      <OverlayContent />
    </Suspense>
  );
}
