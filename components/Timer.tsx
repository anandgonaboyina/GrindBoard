'use client';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, Square, VolumeX, Check, ChevronUp, ChevronDown, BellRing, Clock, X } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  attachGlobalAudioUnlockListeners,
  stopAlarmPlayback,
  stopIntervalChime,
  unlockAlarmAudio,
} from '@/lib/alarmAudio';
import { getDeviceId } from '@/utils/deviceId';
import { forcePushTimerState } from '@/store/dashboardStore/sync';
import {
  saveAndClearActiveTaskTimer,
  scheduleTimerNotification,
  startTimerSession,
} from '@/lib/timerSession';
import Tooltip from './Tooltip';
import ConfirmationModal from './ConfirmationModal';
import { broadcastOverlayMessage } from '@/lib/desktopOverlay';
import { markIdleActivity } from '@/lib/idleState';

export default function Timer({
  isOverlayMode = false,
  forceVisible = false,
  overlayAlarmPlaying,
  onTimerStarted,
}: {
  isOverlayMode?: boolean;
  forceVisible?: boolean;
  overlayAlarmPlaying?: boolean;
  onTimerStarted?: () => void;
} = {}) {
  const store = useDashboardStore();
  const effectiveAlarmPlaying = isOverlayMode
    ? Boolean(overlayAlarmPlaying ?? store.isAlarmPlaying)
    : store.isAlarmPlaying;
  const isIntervalRinging = isOverlayMode ? false : store.isTimerIntervalRinging;
  const showStillWorkingPrompt = isOverlayMode ? false : store.timerDeadmanActive;

  const [customMins, setCustomMins] = useState<string>('');
  const [localTimeLeft, setLocalTimeLeft] = useState(0);

  const [isEditingTime, setIsEditingTime] = useState(false);
  const [editHours, setEditHours] = useState('00');
  const [editMins, setEditMins] = useState('25');
  const [selectedHr, setSelectedHr] = useState('12');
  const [selectedMin, setSelectedMin] = useState('00');
  const [selectedAmPm, setSelectedAmPm] = useState('AM');
  const [highlightedField, setHighlightedField] = useState<'clock' | 'minutes' | null>(null);
  const [isClockModalOpen, setIsClockModalOpen] = useState(false);

  const [showContinuePrompt, setShowContinuePrompt] = useState(false);
  const [showResumeModal, setShowResumeModal] = useState(false);
  const [pausedAtString, setPausedAtString] = useState<string>('');

  useEffect(() => {
    const d = new Date();
    const h = d.getHours();
    setSelectedAmPm(h >= 12 ? 'PM' : 'AM');
    setSelectedHr((h % 12 || 12).toString().padStart(2, '0'));
    setSelectedMin(d.getMinutes().toString().padStart(2, '0'));
  }, []);

  useEffect(() => {
    if (isOverlayMode) return;
    attachGlobalAudioUnlockListeners();
    const onRemoteStop = () => {
      setShowContinuePrompt(true);
      setPausedAtString('another device');
    };
    window.addEventListener('grindboard-timer-stopped-remotely', onRemoteStop);
    return () => {
      window.removeEventListener('grindboard-timer-stopped-remotely', onRemoteStop);
    };
  }, [isOverlayMode]);

  useEffect(() => {
    const computeRemaining = () => {
      if (store.timerEndAt) {
        return Math.max(0, Math.floor((store.timerEndAt - Date.now()) / 1000));
      }
      return store.timerPausedLeft || 0;
    };

    setLocalTimeLeft(computeRemaining());
    if (!store.timerEndAt) return;

    const interval = setInterval(() => {
      setLocalTimeLeft(computeRemaining());
    }, 250);
    return () => clearInterval(interval);
  }, [store.timerEndAt, store.timerPausedLeft]);

  const updateInteraction = () => {
    const now = Date.now();
    if (typeof window !== 'undefined') localStorage.setItem('timer_last_active', now.toString());
  };

  const stopAlarm = async () => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'STOP_ALARM' });
      return;
    }
    store.setIsAlarmPlaying(false);
    stopAlarmPlayback('timer');
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        (await navigator.serviceWorker.ready)
          .getNotifications({ tag: 'alarm-alert' } as NotificationOptions)
          .then((n) => n.forEach((x) => x.close()));
      } catch {}
    }
  };

  const stopIntervalBeep = () => {
    if (isOverlayMode) return;
    store.setIsTimerIntervalRinging(false);
    stopIntervalChime('timer');
  };

  const startTimer = (seconds: number, isTask = false) => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'START_CUSTOM_TIMER', seconds });
      onTimerStarted?.();
      return;
    }
    window.dispatchEvent(new CustomEvent('grindboard-timer-reset'));
    startTimerSession(seconds, {
      isTask,
      closeMobileDrawer: true,
      caller: forceVisible ? 'TopPillTimerUI' : 'DashboardTimerUI',
    });
    onTimerStarted?.();
  };

  const togglePause = () => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'TOGGLE_TIMER_PAUSE' });
      return;
    }
    if (store.timerEndAt) {
      store.setTimerPausedLeft(localTimeLeft);
      store.setTimerEndAt(null);
      stopIntervalBeep();
      forcePushTimerState();
      if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker.ready.then(async (r) => {
          try {
            (await r.getNotifications({ tag: 'alarm-alert', includeTriggered: true } as NotificationOptions)).forEach((n) => n.close());
          } catch {}
        });
      }
    } else if (store.timerPausedLeft !== null) {
      const newEndAt = Date.now() + store.timerPausedLeft * 1000;
      if (store.enableAlarmSound ?? true) unlockAlarmAudio(store.alarmSound);
      markIdleActivity();
      store.setTimerEndAt(newEndAt);
      store.setTimerPausedLeft(null);
      store.setTimerDeviceId(getDeviceId());
      updateInteraction();
      forcePushTimerState();
      void scheduleTimerNotification(newEndAt);
    }
  };

  const handleStopClick = async () => {
    if (isOverlayMode) {
      broadcastOverlayMessage({ type: 'STOP_TIMER' });
      return;
    }
    window.dispatchEvent(new CustomEvent('grindboard-timer-reset'));
    if (!store.timerInitialMins || typeof window === 'undefined') {
      saveAndClearActiveTaskTimer();
      store.clearTimerState();
      await stopAlarm();
      return;
    }
    saveAndClearActiveTaskTimer();
    store.clearTimerState();
    await stopAlarm();
    stopIntervalBeep();
    store.setTimerDeadmanActive(false);
  };

  const handleCustomStart = () => {
    let m = parseInt(customMins);
    if (!isNaN(m) && m > 0) { startTimer(Math.min(m, 720) * 60); setCustomMins(''); }
  };

  const formatTime = (sec: number) => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    return sec >= 3600 ? `${pad(Math.floor(sec/3600))}:${pad(Math.floor((sec%3600)/60))}:${pad(sec%60)}` : `${pad(Math.floor(sec/60))}:${pad(sec%60)}`;
  };

  const adjustEditTime = (t: 'h' | 'm', d: number) => {
    let h = parseInt(editHours) || 0, m = parseInt(editMins) || 0;
    if (t === 'h') h = Math.max(0, Math.min(99, h + d));
    else { m += d; if (m >= 60) { h += Math.floor(m/60); m = m%60; } else if (m < 0) { if (h > 0) { h -= 1; m = 60 + (m%60); } else m = 0; } }
    setEditHours(h.toString().padStart(2, '0')); setEditMins(m.toString().padStart(2, '0'));
    setCustomMins((h * 60 + m) > 0 ? (h * 60 + m).toString() : '');
  };

  const handleEditChange = (val: string, t: 'h' | 'm') => {
    let n = parseInt(val); if (isNaN(n)) return t==='h' ? setEditHours('') : setEditMins('');
    if (t === 'h') setEditHours(Math.max(0, Math.min(99, n)).toString().padStart(2, '0'));
    else { let h = parseInt(editHours) || 0; if (n >= 60) { h += Math.floor(n/60); n = n%60; setEditHours(h.toString().padStart(2, '0')); } setEditMins(n.toString().padStart(2, '0')); }
    setCustomMins((parseInt(editHours||'0') * 60 + parseInt(editMins||'0')) > 0 ? (parseInt(editHours||'0') * 60 + parseInt(editMins||'0')).toString() : '');
  };

  const saveEditor = () => {
    const newRem = (parseInt(editHours) || 0) * 3600 + (parseInt(editMins) || 0) * 60;
    if (store.timerInitialMins) store.setTimerInitialMins(Math.max(0, Math.round((((store.timerInitialMins * 60) - localTimeLeft) + newRem) / 60)));
    store.setTimerPausedLeft(newRem); 
    setIsEditingTime(false);
    forcePushTimerState();
  };

  const updateTargetTime = (hStr: string, mStr: string, ampm: string) => {
    let h = parseInt(hStr); if (ampm === 'PM' && h < 12) h += 12; if (ampm === 'AM' && h === 12) h = 0;
    const t = new Date(); t.setHours(h, parseInt(mStr), 0, 0); if (t < new Date()) t.setDate(t.getDate() + 1);
    const m = Math.min(720, Math.floor((t.getTime() - Date.now()) / 60000));
    setCustomMins(m.toString()); setEditHours(Math.floor(m/60).toString().padStart(2,'0')); setEditMins((m%60).toString().padStart(2,'0'));
    setHighlightedField('minutes'); setTimeout(() => setHighlightedField(null), 1800);
  };

  const handleCustomMinsChange = (v: string) => {
    let m = parseInt(v); if (!isNaN(m) && m > 720) m = 720; setCustomMins(isNaN(m) ? '' : m.toString());
    if (!isNaN(m) && m > 0) {
      setEditHours(Math.floor(m/60).toString().padStart(2,'0')); setEditMins((m%60).toString().padStart(2,'0'));
      const t = new Date(Date.now() + m * 60000); let h = t.getHours(); setSelectedAmPm(h >= 12 ? 'PM' : 'AM');
      setSelectedHr((h % 12 || 12).toString().padStart(2, '0')); setSelectedMin(t.getMinutes().toString().padStart(2, '0'));
      setHighlightedField('clock'); setTimeout(() => setHighlightedField(null), 1800);
    }
  };

  const doneMins = Math.floor((store.timerInitialMins ? Math.max(0, (store.timerInitialMins * 60) - localTimeLeft) : 0) / 60);
  const displayTaskTitle = store.activeTaskTitle ? store.activeTaskTitle.replace(/^👥\s*\[Group:[^\]]+\]\s*/i, '') : null;

  return (
    <>
      <div onPointerDown={updateInteraction} className={`relative pointer-events-auto select-none ${forceVisible ? 'w-full' : ''} ${forceVisible || store.isTimerOpen || effectiveAlarmPlaying || isIntervalRinging ? '' : 'hidden'}`}>
        <div className={`${forceVisible ? 'w-full rounded-2xl bg-transparent border-0 shadow-none' : 'w-64 rounded-3xl glass-panel border border-white/20 shadow-2xl'} text-white flex flex-col overflow-hidden relative`}>
          
          {!forceVisible && (
            <div className="pt-1 px-3 pb-1 flex justify-center items-center w-full border-b border-white/10 bg-black/40">
              <Tooltip text={displayTaskTitle || 'Timer'} position="bottom">
                <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold tracking-wider text-blue-300 uppercase max-w-full text-center flex items-center justify-center gap-1.5 whitespace-normal break-words leading-tight">
                  {displayTaskTitle ? <><span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse shrink-0"></span><span>{displayTaskTitle}</span></> : <span className="font-black text-blue-400 tracking-widest">Timer</span>}
                </span>
              </Tooltip>
            </div>
          )}

          <div className={`${forceVisible ? 'p-2 sm:p-2.5 flex flex-col gap-1.5' : 'p-3 flex flex-col gap-2'} cursor-default`}>
            <div className={`text-center ${forceVisible ? 'min-h-[34px] gap-1' : 'min-h-[60px]'} flex flex-col items-center justify-center relative`}>
              <div className="flex items-center justify-center w-full relative">
                {!forceVisible && !store.timerEndAt && !store.timerPausedLeft && localTimeLeft === 0 && !isEditingTime && !effectiveAlarmPlaying && (
                  <div className="absolute right-1 top-1 mt-[18px] ml-[5px] -translate-y-1/2 flex flex-col gap-1">
                    {[5, 15, 25].map(p => <button key={p} onClick={() => startTimer(p * 60)} className="w-8 py-0.5 text-xs bg-white/10 hover:bg-white/20 rounded-lg transition-colors border border-white/20 font-medium">{p}m</button>)}
                  </div>
                )}
                {isEditingTime ? (
                  <div className="flex items-center justify-center gap-1">
                    <div className="flex flex-col items-center">
                      <button onClick={() => adjustEditTime('h', 1)} className="hover:text-blue-400 p-0.5 active:scale-90"><ChevronUp size={20} /></button>
                      <input type="number" value={editHours} onChange={e => handleEditChange(e.target.value, 'h')} onKeyDown={e => e.key === 'Enter' && saveEditor()} className="w-14 bg-transparent text-4xl sm:text-5xl font-light tabular-nums text-center outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none selection:bg-white/20" min="0" max="99" />
                      <button onClick={() => adjustEditTime('h', -1)} className="hover:text-blue-400 p-0.5 active:scale-90"><ChevronDown size={20} /></button>
                      <span className="text-[10px] font-bold text-blue-300/70 uppercase tracking-widest mt-0.5">hr</span>
                    </div>
                    <span className="text-4xl sm:text-5xl font-light opacity-50 mb-4">:</span>
                    <div className="flex flex-col items-center">
                      <button onClick={() => adjustEditTime('m', 1)} className="hover:text-blue-400 p-0.5 active:scale-90"><ChevronUp size={20} /></button>
                      <input type="number" value={editMins} onChange={e => handleEditChange(e.target.value, 'm')} onKeyDown={e => e.key === 'Enter' && saveEditor()} className="w-14 bg-transparent text-4xl sm:text-5xl font-light tabular-nums text-center outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none selection:bg-white/20" min="0" />
                      <button onClick={() => adjustEditTime('m', -1)} className="hover:text-blue-400 p-0.5 active:scale-90"><ChevronDown size={20} /></button>
                      <span className="text-[10px] font-bold text-blue-300/70 uppercase tracking-widest mt-0.5">min</span>
                    </div>
                    <button onClick={saveEditor} className="ml-2 p-2 bg-sky-500 hover:bg-sky-400 rounded-xl transition-all shadow-md active:scale-95 text-white flex items-center justify-center self-center"><Check size={18} /></button>
                  </div>
                ) : <div className={`${forceVisible ? 'text-3xl sm:text-4xl leading-none' : 'text-5xl'} font-light tracking-widest tabular-nums drop-shadow-md`}>{formatTime(localTimeLeft)}</div>}
              </div>
              {forceVisible && !store.timerEndAt && !store.timerPausedLeft && localTimeLeft === 0 && !isEditingTime && !effectiveAlarmPlaying && (
                <div className="flex items-center justify-center gap-1.5 mt-1">
                  {[5, 15, 25].map(p => (
                    <button key={p} onClick={() => startTimer(p * 60)} className="px-2.5 py-0.5 text-[11px] bg-white/10 hover:bg-white/20 rounded-lg transition-colors border border-white/20 font-semibold cursor-pointer">
                      {p}m
                    </button>
                  ))}
                </div>
              )}
            </div>

            {isIntervalRinging && (
              <div className="w-full my-2">
                <button onClick={stopIntervalBeep} className="w-full py-2 px-3 flex flex-col items-center justify-center gap-0.5 bg-sky-500 hover:bg-sky-400 rounded-xl animate-pulse shadow-lg active:scale-95 border border-sky-300/40">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-sky-100/90">{store.timerIntervalMins || 5}m Span ({doneMins >= 60 ? Math.floor(doneMins / 60) + "h " + (doneMins % 60) + "m" : doneMins + "m"} / {(store.timerInitialMins || 0) >= 60 ? Math.floor((store.timerInitialMins || 0) / 60) + "h " + ((store.timerInitialMins || 0) % 60) + "m" : (store.timerInitialMins || 0) + "m"})</span>
                  <span className="text-base font-bold tracking-wide flex items-center gap-1 text-white"><Check size={18} strokeWidth={2.5} /> Okay</span>
                </button>
              </div>
            )}

            {effectiveAlarmPlaying && (
              showContinuePrompt ? (
                <div className="flex flex-col items-center gap-3 w-full py-2">
                  <p className="text-sm font-semibold text-amber-300">Session paused (Away)</p>
                  <div className="flex gap-2 w-full">
                    <button onClick={() => { store.setIsAlarmPlaying(false); setShowResumeModal(true); }} className="flex-1 py-1.5 bg-amber-500 hover:bg-amber-600 rounded-lg text-xs font-bold transition-colors">I was away</button>
                    <button onClick={() => { setShowContinuePrompt(false); store.setIsAlarmPlaying(false); }} className="flex-1 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold transition-colors">Stop</button>
                  </div>
                </div>
              ) : <button onClick={stopAlarm} className="w-full py-2 flex items-center justify-center gap-2 bg-red-500/80 hover:bg-red-500 rounded-xl font-medium transition-colors animate-pulse"><VolumeX size={20} /> STOP TIMER</button>
            )}

            {!isIntervalRinging && !effectiveAlarmPlaying && !isEditingTime && (store.timerEndAt || store.timerPausedLeft) && (
              <div className="flex justify-center gap-2">
                <Tooltip text={store.timerEndAt ? "Pause" : "Resume"} position="top">
                  <button onClick={togglePause} className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors border border-white/10 shadow-sm">{store.timerEndAt ? <Pause size={20} /> : <Play size={20} />}</button>
                </Tooltip>
                <Tooltip text="Stop Timer" position="top">
                  <button onClick={handleStopClick} className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors border border-white/10 shadow-sm"><Square size={20} className="fill-current" /></button>
                </Tooltip>
              </div>
            )}

            {!store.timerEndAt && !store.timerPausedLeft && localTimeLeft === 0 && !isEditingTime && !effectiveAlarmPlaying && (
              <div className={`flex flex-col gap-1 border-t border-white/10 ${forceVisible ? 'pt-1' : 'pt-1.5'}`}>
                <div className="flex items-center gap-1.5">
                  {!isOverlayMode && (
                    <>
                      <Tooltip text="Set target end clock time" position="top" className="flex-1">
                        <button onClick={() => setIsClockModalOpen(true)} className={`w-full border rounded-xl px-2 ${forceVisible ? 'py-1 text-[11px]' : 'py-1.5 text-xs'} font-black flex items-center justify-center gap-1 transition-all shadow-inner shrink-0 truncate cursor-pointer ${highlightedField === 'clock' ? 'ring-2 ring-sky-400 border-sky-400 bg-sky-500/40 text-white shadow-[0_0_15px_rgba(56,189,248,0.8)] animate-pulse' : 'bg-white/10 hover:bg-white/20 border-white/20 hover:border-sky-400/60 text-sky-200'}`}>
                          <Clock size={forceVisible ? 12 : 13} className={highlightedField === 'clock' ? 'text-white shrink-0' : 'text-sky-300 shrink-0'} />
                          <span className="truncate tracking-wide">{selectedHr}:{selectedMin} {selectedAmPm}</span>
                        </button>
                      </Tooltip>
                      <span className="text-[10px] font-black text-white/70 uppercase px-0.5 shrink-0 select-none tracking-wider">OR</span>
                    </>
                  )}
                  <input type="number" placeholder="Mins" value={customMins} onChange={e => handleCustomMinsChange(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleCustomStart()} className={`${isOverlayMode ? 'flex-1' : 'w-14 sm:w-16'} border rounded-xl px-1.5 ${forceVisible ? 'py-1' : 'py-1.5'} text-xs font-black text-center outline-none transition-all placeholder:text-white/40 text-white shadow-inner [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none ${highlightedField === 'minutes' ? 'ring-2 ring-sky-400 border-sky-400 bg-sky-500/40 text-white shadow-[0_0_15px_rgba(56,189,248,0.8)] animate-pulse' : 'bg-white/10 border-white/20 focus:border-sky-400'}`} min="1" />
                  <Tooltip text="Start timer" position="top">
                    <button onClick={handleCustomStart} className="p-1.5 bg-sky-500 hover:bg-sky-400 rounded-lg text-white transition-all active:scale-95 shadow-md shrink-0 flex items-center justify-center border border-sky-400/30"><Play className="w-3.5 h-3.5 fill-current" /></button>
                  </Tooltip>
                </div>
              </div>
            )}

            {!isEditingTime && !effectiveAlarmPlaying && !isIntervalRinging && (
              <div className={`flex items-center justify-between gap-1 bg-black/40 border-t border-white/10 ${forceVisible ? 'pt-1 pb-1 px-2.5 mt-0.5 -mx-2 sm:-mx-2.5 -mb-2 sm:-mb-2.5 rounded-b-2xl' : 'pt-1 pb-1 px-3 mt-1 -mx-3 -mb-3'}`}>
                <div className="flex items-center gap-1.5 cursor-pointer" onClick={() => {
                  if (isOverlayMode) broadcastOverlayMessage({ type: 'TOGGLE_TIMER_INTERVAL' });
                  else store.setIsTimerIntervalEnabled(!store.isTimerIntervalEnabled);
                }}>
                  <BellRing size={12} className={store.isTimerIntervalEnabled ? "text-sky-400" : "text-white/40"} />
                  <span className="text-[10px] font-bold text-white/70 tracking-wide">Interval</span>
                  <button className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ml-1 ${store.isTimerIntervalEnabled ? 'bg-sky-500' : 'bg-white/20'}`}>
                    <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${store.isTimerIntervalEnabled ? 'translate-x-3' : 'translate-x-0.5'}`} />
                  </button>
                </div>
                {store.isTimerIntervalEnabled ? (
                  <div className="flex items-center gap-1">
                  <input 
                    type="number" 
                    value={store.timerIntervalMins || ''} 
                    onChange={e => {
                      const val = e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value) || 0);
                      if (isOverlayMode) broadcastOverlayMessage({ type: 'SET_TIMER_INTERVAL_MINS', mins: val });
                      else store.setTimerIntervalMins(val);
                    }} 
                    className="w-8 bg-black/50 border border-white/20 rounded px-1 py-0.5 text-[12px] text-center font-bold text-sky-300 outline-none focus:border-sky-400 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none shadow-inner" 
                    min="1" 
                  />
                    <span className="text-[12px] font-bold text-white/50 uppercase tracking-widest">Min</span>
                  </div>
                ) : <span className="text-[12px] font-bold text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded shadow-sm uppercase tracking-wide">Beep Off</span>}
              </div>
            )}
          </div>

          {/* Audio playback handled via direct Audio() instance in useEffect */}
        </div>
      </div>

      <TargetClockModal isOpen={isClockModalOpen} onClose={() => setIsClockModalOpen(false)} initialHr={selectedHr} initialMin={selectedMin} initialAmPm={selectedAmPm} onConfirm={(h: string, m: string, ampm: string) => { setSelectedHr(h); setSelectedMin(m); setSelectedAmPm(ampm); updateTargetTime(h, m, ampm); }} />

      <ConfirmationModal
        isOpen={showResumeModal}
        onClose={() => setShowResumeModal(false)}
        title="Resume Session"
        message={<div className="flex flex-col gap-2"><p className="text-white/80">You were away for an extended period of time.</p><p className="text-white">Your session paused automatically at <strong className="text-blue-300">({pausedAtString || 'your last active time'})</strong>, <strong className="text-amber-400 font-bold">no extra hours added</strong> while away.</p><p className="text-white/80 mt-2">Do you want to continue your session from exactly where you left off?</p></div>}
        confirmText="Yes, Continue" cancelText="Cancel"
        onConfirm={() => { setShowContinuePrompt(false); setShowResumeModal(false); if (store.timerPausedLeft !== null) { if (store.enableAlarmSound ?? true) unlockAlarmAudio(store.alarmSound); markIdleActivity(); store.setTimerEndAt(Date.now() + store.timerPausedLeft * 1000); store.setTimerPausedLeft(null); store.setTimerDeviceId(getDeviceId()); updateInteraction(); forcePushTimerState(); } }}
      />

      {/* 3-Hour Deadman Switch */}
      {showStillWorkingPrompt && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-transparent">
          <div className="bg-zinc-900 border border-amber-500/40 ring-1 ring-amber-500/20 rounded-2xl p-6 max-w-sm w-full mx-4">
            <div className="text-center mb-4">
              <div className="text-3xl mb-2">⏳</div>
              <h3 className="text-white font-bold text-lg">Are you still working?</h3>
              <p className="text-white/60 text-sm mt-1">Your timer has been running for <strong className="text-amber-400">3 hours</strong>. Just checking in!</p>
              <p className="text-white/40 text-xs mt-2">Auto-stops in 5 minutes if no response.</p>
            </div>
        <button
          onClick={() => {
            window.dispatchEvent(new CustomEvent('grindboard-deadman-ack', { detail: 'timer' }));
          }}
          className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-black font-bold rounded-xl transition-all active:scale-95 text-sm"
        >
          ✅ Yes, I'm here — Keep going!
        </button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

const Column = ({ val, lbl, onUp, onDown, isPeriod, onTog }: any) => (
  <div className="flex flex-col items-center">
    <button onClick={onUp} className="p-1 hover:text-sky-400 text-white/70 active:scale-90 transition-colors"><ChevronUp size={22} /></button>
    {isPeriod ? <button onClick={onTog} className="px-2.5 py-1 my-1 text-xs font-bold rounded-lg bg-sky-500 text-white shadow-md transition-all active:scale-95">{val}</button> : <span className="text-2xl font-mono font-bold text-white my-1 tabular-nums">{val}</span>}
    <button onClick={onDown} className="p-1 hover:text-sky-400 text-white/70 active:scale-90 transition-colors"><ChevronDown size={22} /></button>
    <span className="text-[9px] font-bold text-white/40 uppercase mt-0.5">{lbl}</span>
  </div>
);

function TargetClockModal({ isOpen, onClose, initialHr, initialMin, initialAmPm, onConfirm }: any) {
  const [hr, setHr] = useState(initialHr); const [min, setMin] = useState(initialMin); const [ampm, setAmPm] = useState(initialAmPm);
  useEffect(() => { if (isOpen) { const d = new Date(); let h = d.getHours(); setAmPm(h >= 12 ? 'PM' : 'AM'); setHr((h % 12 || 12).toString().padStart(2, '0')); setMin(d.getMinutes().toString().padStart(2, '0')); } }, [isOpen]);
  if (!isOpen || typeof document === 'undefined') return null;

  const adjH = (d: number) => { let h = parseInt(hr) + d; if (h > 12) h = 1; if (h < 1) h = 12; setHr(h.toString().padStart(2, '0')); };
  const adjM = (d: number) => { let m = parseInt(min) + d; if (m > 59) m = 0; if (m < 0) m = 59; setMin(m.toString().padStart(2, '0')); };

  let h = parseInt(hr); if (ampm === 'PM' && h < 12) h += 12; if (ampm === 'AM' && h === 12) h = 0;
  const t = new Date(); t.setHours(h, parseInt(min), 0, 0); if (t < new Date()) t.setDate(t.getDate() + 1);
  const diff = Math.min(720, Math.floor((t.getTime() - Date.now()) / 60000));

  return createPortal(
    <div data-pill-keep-open="true" className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-transparent animate-fadeIn select-none">
      <div className="bg-[#121218] border border-sky-500/35 ring-1 ring-white/10 w-full max-w-xs rounded-2xl p-4 text-white flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-white/10 pb-2">
          <div className="flex items-center gap-2"><Clock size={18} className="text-sky-400" /><h3 className="text-sm font-black uppercase tracking-wider text-white">Set Target End Time</h3></div>
          <button onClick={onClose} className="p-1 text-white/50 hover:text-white rounded-lg"><X size={16} /></button>
        </div>
        <div className="grid grid-cols-3 gap-2 bg-black/40 p-3 rounded-xl border border-white/10 items-center">
          <Column val={hr} lbl="Hour" onUp={() => adjH(1)} onDown={() => adjH(-1)} />
          <Column val={min} lbl="Min" onUp={() => adjM(1)} onDown={() => adjM(-1)} />
          <Column val={ampm} lbl="Period" onUp={() => setAmPm(ampm === 'AM' ? 'PM' : 'AM')} onDown={() => setAmPm(ampm === 'AM' ? 'PM' : 'AM')} isPeriod onTog={() => setAmPm(ampm === 'AM' ? 'PM' : 'AM')} />
        </div>
        <div className="text-center bg-sky-500/10 border border-sky-500/20 py-2 px-3 rounded-xl text-xs font-bold text-sky-300">Duration: {diff >= 60 ? `${Math.floor(diff/60)}h ${diff%60}m` : `${diff}m`} (Target: {hr}:{min} {ampm})</div>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-bold transition-colors">Cancel</button>
          <button onClick={() => { onConfirm(hr, min, ampm); onClose(); }} className="flex-1 py-2 bg-sky-500 hover:bg-sky-600 rounded-xl text-xs font-bold text-white shadow-lg">Set Target</button>
        </div>
      </div>
    </div>, document.body
  );
}