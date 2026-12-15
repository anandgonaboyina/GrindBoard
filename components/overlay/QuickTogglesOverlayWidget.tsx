'use client';

import React from 'react';
import {
  Clock,
  Eye,
  EyeOff,
  GripVertical,
  Image as ImageIcon,
  Pause,
  Settings,
  Timer as TimerIcon,
  VolumeX,
} from 'lucide-react';
import {
  OverlayDashboardSnapshot,
  broadcastOverlayMessage,
} from '@/lib/desktopOverlay';

export default function QuickTogglesOverlayWidget({
  snapshot,
  onDragHandlePointerDown,
}: {
  snapshot: OverlayDashboardSnapshot;
  onDragHandlePointerDown?: (e: React.PointerEvent) => void;
}) {
  const isTimerRunning = Boolean(snapshot.timerEndAt);
  const isSwRunning = Boolean(snapshot.stopwatchStartTime);

  return (
    <div
      data-overlay-interactive="true"
      className="flex items-center justify-center p-1 select-none pointer-events-auto"
    >
      <div className="flex items-center gap-1.5 rounded-full bg-black/80 backdrop-blur-xl border border-white/15 px-2.5 py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
        {onDragHandlePointerDown && (
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              onDragHandlePointerDown(e);
            }}
            title="Drag Quick Toggles"
            className="cursor-grab active:cursor-grabbing text-white/40 hover:text-white/80 flex items-center pr-0.5"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </div>
        )}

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
