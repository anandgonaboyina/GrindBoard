'use client';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  attachGlobalAudioUnlockListeners,
  stopIntervalChime,
  unlockAlarmAudio,
} from '@/lib/alarmAudio';
import { useDashboardStore } from '@/store/dashboardStore';
import { Play, Pause, Square, Check, BellRing, Flame, Coffee } from 'lucide-react';
import ConfirmationModal from './ConfirmationModal';
import { getDeviceId } from '@/utils/deviceId';
import Tooltip from './Tooltip';
import { forcePushTimerState } from '@/store/dashboardStore/sync';
import { broadcastOverlayMessage } from '@/lib/desktopOverlay';
import { markIdleActivity } from '@/lib/idleState';
import { processStopwatchChunks } from '@/lib/timerSession';

const STOPWATCH_LAST_TICK_KEY = 'stopwatch_last_tick';

export default function Stopwatch({
  isOverlayMode = false,
  forceVisible = false,
  onStopwatchStarted,
}: {
  isOverlayMode?: boolean;
  forceVisible?: boolean;
  onStopwatchStarted?: () => void;
} = {}) {
  const store = useDashboardStore();
  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSecs, setElapsedSecs] = useState(0);
  const [showStartPrompt, setShowStartPrompt] = useState(false);
  const isIntervalRinging = isOverlayMode ? false : store.isStopwatchIntervalRinging;
  const showStillWorkingPrompt = isOverlayMode ? false : store.stopwatchDeadmanActive;
  const stopConfirmLockRef = useRef(false);

  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; title: string; message: React.ReactNode; isDestructive?: boolean; onConfirm: () => void; }>({ isOpen: false, title: '', message: '', onConfirm: () => {} });

  useEffect(() => {
    if (isOverlayMode) return;
    attachGlobalAudioUnlockListeners();
  }, [isOverlayMode]);

  const stopIntervalBeep = () => {
    if (isOverlayMode) return;
    store.setIsStopwatchIntervalRinging(false);
    stopIntervalChime('stopwatch');
  };

  const updateInteraction = () => { if (typeof window !== 'undefined') localStorage.setItem('stopwatch_last_active', Date.now().toString()); };

  useEffect(() => {
    const pausedSecs = typeof window !== 'undefined' ? localStorage.getItem('stopwatch_paused_secs') : null;
    if (store.stopwatchStartTime) {
      const elapsed = Math.max(0, Math.floor((Date.now() - store.stopwatchStartTime) / 1000));
      setIsRunning(true);
      setElapsedSecs(elapsed);
    } else if (pausedSecs) {
      setIsRunning(false);
      setElapsedSecs(Math.max(0, parseInt(pausedSecs, 10) || 0));
    } else {
      setIsRunning(false);
      setElapsedSecs(0);
    }
  }, [store.stopwatchStartTime]);

  useEffect(() => {
    if (!isRunning || !store.stopwatchStartTime) return;
    const startMs = store.stopwatchStartTime;
    const interval = setInterval(() => {
      setElapsedSecs(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }, 250);
    return () => clearInterval(interval);
  }, [isRunning, store.stopwatchStartTime]);

  const handleStartClick = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!isRunning) {
      if ((store.enableAlarmSound ?? true) && typeof window !== 'undefined') {
        unlockAlarmAudio(store.alarmSound);
      }
      setShowStartPrompt(true);
    }
  };

  const confirmStart = (addToStats: boolean) => {
    setShowStartPrompt(false);
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'START_STOPWATCH', addToStats });
      onStopwatchStarted?.();
      return;
    }
    store.setStopwatchAddToStats(addToStats);

    if (elapsedSecs === 0) {
      store.setStopwatchLastSavedChunks(0);
    }

    store.setStopwatchDeadmanActive(false);
    store.setStopwatchStartTime(Date.now() - elapsedSecs * 1000);
    store.setStopwatchDeviceId(getDeviceId());
    setIsRunning(true);
    if (typeof window !== 'undefined') {
      markIdleActivity();
    }
    if (typeof window !== 'undefined') {
      localStorage.removeItem('stopwatch_paused_secs');
      localStorage.setItem(STOPWATCH_LAST_TICK_KEY, Date.now().toString());
    }
    updateInteraction();
    forcePushTimerState();
    onStopwatchStarted?.();
    if (!forceVisible && typeof window !== 'undefined' && window.innerWidth < 768) {
      setTimeout(() => useDashboardStore.setState({ isStopwatchOpen: false }), 3000);
    }

    if ((store.enableAlarmSound ?? true) && typeof window !== 'undefined') {
      unlockAlarmAudio(store.alarmSound);
    }
  };

  const handlePause = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'PAUSE_STOPWATCH' });
      return;
    }
    if (isRunning) {
      setIsRunning(false); store.setStopwatchStartTime(null);
      if (typeof window !== 'undefined') {
        localStorage.setItem('stopwatch_paused_secs', elapsedSecs.toString());
        localStorage.removeItem(STOPWATCH_LAST_TICK_KEY);
      }
      stopIntervalBeep();
      forcePushTimerState();
    }
  };

  const handleStop = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!store.stopwatchAddToStats && elapsedSecs >= 300) {
      if (stopConfirmLockRef.current || confirmModal.isOpen) return;
      stopConfirmLockRef.current = true;
      setConfirmModal({
        isOpen: true,
        title: 'Discard Break Session?',
        message: 'This rest/break stopwatch session will be discarded without adding to focus hours.',
        isDestructive: true,
        onConfirm: () => {
          stopConfirmLockRef.current = false;
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
          finalizeStop(false);
        },
      });
    } else {
      finalizeStop(store.stopwatchAddToStats);
    }
  };

  const finalizeStop = (saveToStats: boolean) => {
    stopConfirmLockRef.current = false;
    if (isOverlayMode) {
      setIsRunning(false);
      setElapsedSecs(0);
      broadcastOverlayMessage({ type: 'STOP_STOPWATCH', saveToStats });
      return;
    }
    const currentSt = useDashboardStore.getState();

    const liveElapsedSecs = currentSt.stopwatchStartTime
      ? Math.max(0, Math.floor((Date.now() - currentSt.stopwatchStartTime) / 1000))
      : elapsedSecs;

    if (liveElapsedSecs >= 300 && saveToStats && currentSt.stopwatchDeviceId === getDeviceId()) {
      processStopwatchChunks(liveElapsedSecs, true);
    }

    setIsRunning(false); setElapsedSecs(0);
    currentSt.setStopwatchStartTime(null);
    currentSt.setStopwatchDeviceId(null);
    currentSt.setStopwatchLastSavedChunks(0);
    currentSt.setStopwatchDeadmanActive(false);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('grindboard-stopwatch-reset'));
      localStorage.removeItem('stopwatch_paused_secs');
      localStorage.removeItem('stopwatch_last_active');
      localStorage.removeItem(STOPWATCH_LAST_TICK_KEY);
      localStorage.removeItem('stopwatch_tainted');
    }
    stopIntervalBeep();

    forcePushTimerState();
  };

  const formatTime = (secs: number) => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    return secs >= 3600 ? `${pad(Math.floor(secs/3600))}:${pad(Math.floor((secs%3600)/60))}:${pad(secs%60)}` : `${pad(Math.floor(secs/60))}:${pad(secs%60)}`;
  };

  const isInlineDrawer = isOverlayMode || forceVisible;

  return (
    <div className={`relative pointer-events-auto select-none ${forceVisible ? 'w-full flex flex-col items-center justify-center' : ''} ${forceVisible || store.isStopwatchOpen ? '' : 'hidden'}`}>
      <div className={`${forceVisible ? 'w-full rounded-2xl bg-transparent border-0 shadow-none items-center' : 'md:min-w-[160px] w-[160px] rounded-3xl glass-panel border border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.4)]'} text-white flex flex-col overflow-hidden relative`}>
        
        {!forceVisible && (
          <div className="pt-1 pb-1 flex justify-center items-center w-full border-b border-white/10 bg-black/40" onPointerDown={updateInteraction}>
            <span className="px-2 py-0.5 rounded-md text-[10px] sm:text-[10.5px] font-black tracking-widest text-blue-400 uppercase text-center flex items-center justify-center">
              Stopwatch
            </span>
          </div>
        )}

        <div className={`${forceVisible ? 'w-full py-2.5 px-3 justify-center gap-3.5' : 'p-3'} flex flex-row items-center cursor-default`} onPointerDown={(e) => { e.stopPropagation(); updateInteraction(); }}>
          
          <div className={`${forceVisible ? 'items-center text-center' : 'items-start flex-1'} flex flex-col justify-center min-w-0`}>
            <div className={`${forceVisible ? 'text-2xl sm:text-3xl leading-none' : 'text-3xl sm:text-4xl'} font-light tracking-tighter tabular-nums drop-shadow-md transition-opacity ${isRunning ? 'opacity-100' : 'opacity-90'}`}>
              {formatTime(elapsedSecs)}
            </div>
            
            <span className={`text-[7px] sm:text-[8px] uppercase tracking-wider font-bold mt-1 px-1.5 py-0.5 rounded border transition-colors truncate max-w-full ${store.stopwatchAddToStats ? 'text-white bg-blue-500/80 border-blue-500/30' : 'text-white bg-red-500/80 border-amber-500/30'}`}>
              {isRunning? (store.stopwatchAddToStats ? 'Adding to Focus' : 'Focus / Break Time') : 'Focus / Break'}
            </span>
          </div>
          <div className={`flex ${forceVisible ? 'flex-row gap-1.5 justify-center' : 'flex-col gap-1.5 sm:gap-2 justify-end'} items-center shrink-0`}>
            {!isRunning ? (
              <Tooltip text="Start Stopwatch" position="top">
                <button onClick={handleStartClick} className="w-8 h-8 flex items-center justify-center rounded-xl bg-blue-500 hover:bg-blue-600 text-white shadow-lg transition-all hover:scale-105 active:scale-95">
                  <Play fill="currentColor" size={14} className="ml-0.5" />
                </button>
              </Tooltip>
            ) : (
              <Tooltip text="Pause Stopwatch" position="top">
                <button onClick={handlePause} className="w-8 h-8 flex items-center justify-center rounded-xl bg-yellow-500 hover:bg-yellow-600 text-white shadow-lg transition-all hover:scale-105 active:scale-95">
                  <Pause fill="currentColor" size={14} />
                </button>
              </Tooltip>
            )}
            <Tooltip text="Stop & Save" position="top">
              <button onClick={handleStop} disabled={elapsedSecs === 0} className="w-8 h-8 flex items-center justify-center rounded-xl bg-red-600/40 hover:bg-red-600/80 text-white transition-all hover:scale-105 active:scale-95 disabled:opacity-50 disabled:hover:scale-100 disabled:cursor-not-allowed">
                <Square fill="currentColor" size={12} />
              </button>
            </Tooltip>
          </div>

        </div>

        {isIntervalRinging && (
          <div className="w-full px-3 pb-3">
            <button onClick={stopIntervalBeep} className="w-full h-8 flex flex-row items-center justify-center gap-2 bg-sky-500 hover:bg-sky-400 rounded-xl animate-pulse shadow-lg active:scale-95 border border-sky-300/40">
              <span className="text-[10px] uppercase tracking-wider font-semibold text-sky-100/90">{store.stopwatchIntervalMins || 5}m</span>
              <span className="text-sm font-bold tracking-wide flex items-center gap-1 text-white"><Check size={16} strokeWidth={2.5} /> Okay</span>
            </button>
          </div>
        )}

        <div className={`flex items-center ${forceVisible ? 'justify-center gap-4 py-1.5 px-3' : 'justify-between gap-1 pt-1.5 pb-1.5 px-3'} mt-auto bg-black/40 border-t border-white/10 w-full`}>
          <div className="flex items-center gap-1 cursor-pointer" onClick={() => {
            if (isOverlayMode) broadcastOverlayMessage({ type: 'TOGGLE_STOPWATCH_INTERVAL' });
            else store.setIsStopwatchIntervalEnabled(!store.isStopwatchIntervalEnabled);
          }}>
            <BellRing size={12} className={store.isStopwatchIntervalEnabled ? "text-sky-400" : "text-white/40"} />
            <span className="text-[10px] font-bold text-white/70 tracking-wide">Interval</span>
            <button className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ml-1 ${store.isStopwatchIntervalEnabled ? 'bg-sky-500' : 'bg-white/20'}`}>
              <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${store.isStopwatchIntervalEnabled ? 'translate-x-3' : 'translate-x-0.5'}`} />
            </button>
          </div>
          {store.isStopwatchIntervalEnabled ? (
            <div className="flex items-center gap-1">
              <input 
                  type="number" 
                  value={store.stopwatchIntervalMins || ''} 
                  onChange={e => {
                    const val = e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value) || 0);
                    if (isOverlayMode) broadcastOverlayMessage({ type: 'SET_STOPWATCH_INTERVAL_MINS', mins: val });
                    else store.setStopwatchIntervalMins(val);
                  }} 
                  className="w-8 bg-black/50 border border-white/20 rounded px-1 py-0.5 text-[12px] text-center font-bold text-sky-300 outline-none focus:border-sky-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none shadow-inner" 
                  min="1" 
                />
            </div>
          ) : <span className="text-[10px] md:text-[9px] font-bold text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded shadow-sm uppercase tracking-wide whitespace-nowrap">Beep Off</span>}
        </div>

        {/* Compact single-row session picker inside pill drawer (no vertical expansion) */}
        {isInlineDrawer && showStartPrompt && (
          <div className="w-full px-2 py-1.5 bg-[#111216] border-t border-white/15 flex items-center justify-center gap-1.5 animate-in fade-in duration-150">
            <button
              type="button"
              onClick={() => confirmStart(true)}
              className="flex-1 py-1 px-2 bg-blue-500/25 hover:bg-blue-500 border border-blue-400/40 text-blue-100 hover:text-white font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Flame size={11} className="text-orange-400 shrink-0" /> Focus
            </button>
            <button
              type="button"
              onClick={() => confirmStart(false)}
              className="flex-1 py-1 px-2 bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 font-bold rounded-lg text-[10.5px] flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Coffee size={11} className="text-amber-200 shrink-0" /> Break
            </button>
            <button
              type="button"
              onClick={() => setShowStartPrompt(false)}
              aria-label="Cancel"
              className="px-1.5 py-1 text-[10px] font-bold text-white/50 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        onClose={() => {
          stopConfirmLockRef.current = false;
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        }}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        isDestructive={confirmModal.isDestructive}
        confirmText="Discard Session"
        closeOnConfirm={false}
      />

      {/* 3-Hour Deadman Switch: "Are you still working?" */}
      {showStillWorkingPrompt && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-transparent animate-in fade-in">
          <div className="bg-zinc-900 border border-amber-500/40 ring-1 ring-amber-500/20 rounded-2xl p-6 max-w-sm w-full mx-4">
            <div className="text-center mb-4">
              <div className="text-3xl mb-2">⏳</div>
              <h3 className="text-white font-bold text-lg">Are you still working?</h3>
              <p className="text-white/60 text-sm mt-1">Your stopwatch has reached a major milestone! Just checking in to ensure you aren't away.</p>
              <p className="text-white/40 text-xs mt-2">Auto-stops and saves in 5 minutes if no response.</p>
            </div>
            <button
              onClick={() => {
                window.dispatchEvent(new CustomEvent('grindboard-deadman-ack', { detail: 'stopwatch' }));
              }}
              className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-black font-bold rounded-xl transition-all active:scale-95 text-sm"
            >
              ✅ Yes, I'm here — Keep going!
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* Start Confirmation Prompt Portal (standalone desktop widget) */}
      {!isInlineDrawer && showStartPrompt && typeof document !== 'undefined' && createPortal(
        <div data-pill-keep-open="true" className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-transparent animate-in fade-in" onPointerDown={(e) => e.stopPropagation()}>
          <div className="bg-[#0f0f13] border border-white/15 ring-1 ring-white/10 rounded-2xl p-6 max-w-xs w-full flex flex-col items-center text-center gap-4">
            <div className="text-center w-full">
              <h3 className="text-white font-bold text-base mb-1">Select Session Type</h3>
              <p className="text-white/60 text-[11px] leading-relaxed">How do you want to track this stopwatch session?</p>
            </div>
            <div className="flex flex-col gap-2.5 mt-1 w-full">
              <button onClick={() => confirmStart(true)} className="w-full py-2.5 bg-blue-500/20 border border-blue-500/40 hover:bg-blue-500 hover:border-blue-400 text-blue-200 hover:text-white font-bold rounded-xl transition-all active:scale-95 flex items-center justify-center gap-2 text-[11px] sm:text-xs shadow-md">
                <Flame size={14} className="text-orange-400"/> Add to Focus Hours
              </button>
              <button onClick={() => confirmStart(false)} className="w-full py-2.5 bg-white/5 border border-white/10 hover:bg-white/10 text-white/80 hover:text-white font-bold rounded-xl transition-all active:scale-95 flex items-center justify-center gap-2 text-[11px] sm:text-xs shadow-sm">
                <Coffee size={14} className="text-amber-200/80" /> Count Rest / Break Time
              </button>
            </div>
            <button onClick={() => setShowStartPrompt(false)} className="w-full mt-2 py-1.5 text-white/40 hover:text-white text-[10px] uppercase tracking-wider font-bold text-center transition-colors">Cancel</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
