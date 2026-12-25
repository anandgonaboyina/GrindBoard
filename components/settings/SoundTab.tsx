'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  Info,
  Music,
  Music2,
  Mail,
  Play,
  Pause,
  Upload,
  Trash2,
  Volume2,
  VolumeX,
  Bell,
  Vibrate,
  Clock,
  Check,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { saveAudioToDB, deleteAudioFromDB } from '@/lib/indexedDB';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import { useBillingStore } from '@/store/billingStore';
import { isDemoSessionActive } from '@/lib/demoSession';
import {
  startAlarmLoop,
  startPreviewAudio,
  stopAlarmPlayback,
  stopPreviewAudioPlayback,
  unlockAlarmAudio,
  updateLiveAudioVolume,
} from '@/lib/alarmAudio';
import { broadcastOverlayMessage } from '@/lib/desktopOverlay';

const DEFAULT_ALARM_SOUNDS = [
  { id: 'naruto', name: 'Naruto BGM', tag: 'Default', url: '/ringtones/narutoBGM.mp3' },
  { id: 'demonslayer', name: 'Demon Slayer', tag: 'OST', url: '/ringtones/Demon Slayer.mp3' },
  { id: 'fightsong', name: 'Fight Song', tag: 'Anthem', url: '/ringtones/Fight Song.mp3' },
  { id: 'heartbroken', name: 'Heart Broken', tag: 'Ambient', url: '/ringtones/Heart broken.mp3' },
  { id: 'moneyheist', name: 'Money Heist', tag: 'OST', url: '/ringtones/Moneyheist.mp3' },
  { id: 'onmyway', name: 'On My Way', tag: 'Upbeat', url: '/ringtones/On My Way.mp3' },
  { id: 'unstoppable', name: 'Unstoppable', tag: 'Anthem', url: '/ringtones/Unstoppable.mp3' },
];

const MUSIC_CREDITS = [
  { title: 'Naruto BGM', credit: 'Naruto OST • Original Composers' },
  { title: 'Demon Slayer', credit: 'Kimetsu no Yaiba OST • Original Composers' },
  { title: 'Fight Song', credit: 'Rachel Platten • Original Artist' },
  { title: 'Heart Broken', credit: 'Ambient Track • Original Creator' },
  { title: 'Money Heist', credit: 'La Casa de Papel OST • Original Artists' },
  { title: 'On My Way', credit: 'Alan Walker, Sabrina Carpenter & Farruko' },
  { title: 'Unstoppable', credit: 'Sia • Original Artist' },
];

interface SoundTabProps {
  setInfoModalKey: (key: string) => void;
  showAlertModal: (title: string, message: React.ReactNode, onConfirm?: () => void) => void;
}

export default React.memo(function SoundTab({ setInfoModalKey, showAlertModal }: SoundTabProps) {
  const {
    alarmSound,
    setAlarmSound,
    customAlarmSounds,
    addCustomAlarmSound,
    deleteCustomAlarmSound,
    alarmDurationSecs,
    setAlarmDurationSecs,
    alarmVolume,
    setAlarmVolume,
    enableAlarmSound,
    setEnableAlarmSound,
    enableAlarmVibration,
    setEnableAlarmVibration,
    taskIntervalRingSecs,
    setTaskIntervalRingSecs,
  } = useDashboardStore();
  const effectiveEnableAlarmSound = enableAlarmSound ?? true;
  const volumePct = Math.round((alarmVolume ?? 0.8) * 100);
  const isAudioMuted = !effectiveEnableAlarmSound || volumePct === 0;

  const billingPlans = useBillingStore((s) => s.plans);
  const effectivePlan = useBillingStore((s) => s.userEntitlement.effectivePlan);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const allowCustomAudio =
    isDemoMode ||
    isDemoSessionActive() ||
    Boolean((billingPlans.find((p) => p.planId === effectivePlan) || billingPlans[0])?.allowCloudAudioWallpaper);

  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const [previewingAudioUrl, setPreviewingAudioUrl] = useState<string | null>(null);
  const [isTestingAlarm, setIsTestingAlarm] = useState(false);
  const [showCredits, setShowCredits] = useState(false);
  const testAlarmTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPreviewAudio = () => {
    stopPreviewAudioPlayback();
    setPreviewingAudioUrl(null);
  };

  const handleTogglePreviewAudio = (url: string) => {
    if (previewingAudioUrl === url) {
      stopPreviewAudio();
    } else {
      stopPreviewAudio();
      setPreviewingAudioUrl(url);
      void startPreviewAudio({
        soundUrl: url,
        volume: alarmVolume ?? 1,
        onEnded: () => setPreviewingAudioUrl(null),
      });
    }
  };

  useEffect(() => {
    ensureGlobalFilePickerListeners();
    return () => {
      stopPreviewAudio();
      if (testAlarmTimeoutRef.current) clearTimeout(testAlarmTimeoutRef.current);
      stopAlarmPlayback('sound-test');
    };
  }, []);

  const handleTestActiveAlarm = () => {
    stopPreviewAudio();
    if (testAlarmTimeoutRef.current) {
      clearTimeout(testAlarmTimeoutRef.current);
      testAlarmTimeoutRef.current = null;
    }
    if (isTestingAlarm) {
      stopAlarmPlayback('sound-test');
      setIsTestingAlarm(false);
      return;
    }
    unlockAlarmAudio(alarmSound);
    setIsTestingAlarm(true);
    void startAlarmLoop({
      soundUrl: alarmSound,
      volume: alarmVolume ?? 1,
      isOverlayWindow: false,
      source: 'sound-test',
    });
    testAlarmTimeoutRef.current = setTimeout(() => {
      stopAlarmPlayback('sound-test');
      setIsTestingAlarm(false);
      testAlarmTimeoutRef.current = null;
    }, 4000);
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if ((customAlarmSounds || []).length >= 3) {
      showAlertModal('Limit Reached', 'Maximum 3 custom ringtones allowed. Please delete an existing custom ringtone first.');
      return;
    }

    if (!file.type.startsWith('audio/') && !file.name.match(/\.(mp3|wav|ogg|m4a|aac)$/i)) {
      showAlertModal('Invalid File', 'Please select a valid audio file (MP3, WAV, OGG, M4A).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showAlertModal('File Too Large', 'Please select an audio file under 10MB.');
      return;
    }

    const audioKey = 'custom-audio-' + Date.now();
    await saveAudioToDB(audioKey, file);
    const nameWithoutExt = file.name.replace(/\.[^/.]+$/, '');
    addCustomAlarmSound(nameWithoutExt, audioKey);

    if (e.target) {
      e.target.value = '';
    }
  };

  const activeTrackName =
    DEFAULT_ALARM_SOUNDS.find(
      (s) => s.url === alarmSound || (s.url === '/ringtones/narutoBGM.mp3' && alarmSound === '/ringtones/alarm.mp3'),
    )?.name ||
    (customAlarmSounds || []).find((s) => s.url === alarmSound)?.name ||
    'Naruto BGM';

  return (
    <div className="flex flex-col gap-3 md:gap-3.5 pb-6 animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5 px-0.5">
        <div className="min-w-0">
          <h3 className="text-sm md:text-base font-black text-white tracking-tight flex items-center gap-2">
            <span>Alarms &amp; Audio</span>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-500/15 border border-amber-400/30 text-amber-200 truncate max-w-[160px]">
              {activeTrackName}
            </span>
          </h3>
          <p className="text-white/50 text-[10px] md:text-[11px] leading-snug mt-0.5">
            Control alarm ringtones, volume, auto-stop duration, and focus interval chimes.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleTestActiveAlarm}
            className={`px-2.5 py-1.5 rounded-xl border text-[10px] md:text-[10.5px] font-bold flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
              isTestingAlarm
                ? 'bg-red-500/20 border-red-400/50 text-red-200 animate-pulse'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
            }`}
          >
            {isTestingAlarm ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isTestingAlarm ? 'Stop Test' : 'Test'}</span>
          </button>
          <button
            type="button"
            onClick={() => setInfoModalKey('sound')}
            aria-label="Alarms & Audio help"
            className="hidden md:flex p-1.5 text-white/40 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl transition-all shrink-0 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Red warning banner when alarm sound is turned OFF or master volume is 0% */}
      {isAudioMuted && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-500/15 border border-red-400/45 text-red-200 text-[10.5px] font-bold">
          <VolumeX className="w-3.5 h-3.5 shrink-0 text-red-300" />
          <span>
            {!effectiveEnableAlarmSound && volumePct === 0
              ? 'Sound is turned OFF and Master Volume is 0% — timers and interval chimes are muted.'
              : !effectiveEnableAlarmSound
                ? 'Sound is turned OFF — timers and interval chimes will stay silent until you enable it below.'
                : 'Master Volume is at 0% (Muted) — raise the volume slider below to hear alarms and interval chimes.'}
          </span>
        </div>
      )}

      {/* CARD 0: AUDIO & MUSIC CREDITS (Clean collapsible card at top) */}
      <section className="rounded-2xl border border-sky-500/20 bg-sky-500/[0.04] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCredits((v) => !v)}
          className="w-full px-3 md:px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 text-[10.5px] font-bold text-sky-100/90">
            <Music2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Audio &amp; Music Credits</span>
          </span>
          {showCredits ? (
            <ChevronUp className="w-3.5 h-3.5 text-sky-300/70 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-sky-300/70 shrink-0" />
          )}
        </button>

        {showCredits && (
          <div className="px-3 md:px-3.5 pb-3 pt-1.5 border-t border-sky-500/15 flex flex-col gap-2.5">
            <p className="text-[10px] text-white/65 leading-relaxed">
              Built-in tracks are included purely for non-commercial focus experience. Full credit belongs to their original artists and composers.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {MUSIC_CREDITS.map((track) => (
                <div key={track.title} className="rounded-xl bg-black/35 border border-white/8 px-2.5 py-1.5">
                  <div className="text-[10.5px] font-bold text-sky-100">{track.title}</div>
                  <div className="text-[8.5px] text-white/45">{track.credit}</div>
                </div>
              ))}
            </div>
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-[9.5px] text-amber-100/85 leading-snug">
                <strong className="text-amber-300">Rights Holders:</strong> Reach out for updated attribution or prompt removal.
              </p>
              <a
                href="mailto:anandgonaboyina@gmail.com?subject=Grind%20Board%20Audio%20Credit%20/%20Removal%20Request"
                className="inline-flex items-center gap-1.5 text-[9.5px] font-mono font-bold text-amber-200 hover:text-white bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/35 px-2.5 py-1 rounded-lg shrink-0 w-fit transition-colors"
              >
                <Mail className="w-3 h-3 text-amber-300" />
                <span>anandgonaboyina@gmail.com</span>
              </a>
            </div>
          </div>
        )}
      </section>

      {/* CARD 1: PLAYBACK & ALERTS */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-3 md:p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-white/5 pb-2">
          <h4 className="text-[10.5px] md:text-[11px] font-black uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5" /> Playback &amp; Alerts
          </h4>
          <span className="text-[9.5px] font-mono font-bold text-white/40">
            {effectiveEnableAlarmSound ? `${volumePct}%` : 'MUTED'}
          </span>
        </div>

        {/* Toggle Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setEnableAlarmSound(!effectiveEnableAlarmSound)}
            className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              effectiveEnableAlarmSound
                ? 'bg-sky-500/10 border-sky-400/35 hover:bg-sky-500/15'
                : 'bg-black/30 border-white/8 hover:border-white/15'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`p-1.5 rounded-lg border shrink-0 ${
                  effectiveEnableAlarmSound
                    ? 'bg-sky-500/20 border-sky-400/35 text-sky-300'
                    : 'bg-white/5 border-white/10 text-white/40'
                }`}
              >
                <Music className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-white leading-tight">Alarm Sound</div>
                <div className="text-[9.5px] text-white/45 leading-tight mt-0.5">Play audio on completion</div>
              </div>
            </div>
            <span
              className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors shrink-0 ${
                effectiveEnableAlarmSound ? 'bg-sky-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  effectiveEnableAlarmSound ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setEnableAlarmVibration(!enableAlarmVibration)}
            className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              enableAlarmVibration
                ? 'bg-sky-500/10 border-sky-400/35 hover:bg-sky-500/15'
                : 'bg-black/30 border-white/8 hover:border-white/15'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`p-1.5 rounded-lg border shrink-0 ${
                  enableAlarmVibration
                    ? 'bg-sky-500/20 border-sky-400/35 text-sky-300'
                    : 'bg-white/5 border-white/10 text-white/40'
                }`}
              >
                <Vibrate className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-white leading-tight">Device Vibration</div>
                <div className="text-[9.5px] text-white/45 leading-tight mt-0.5">Haptic buzz on supported devices</div>
              </div>
            </div>
            <span
              className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors shrink-0 ${
                enableAlarmVibration ? 'bg-sky-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  enableAlarmVibration ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </span>
          </button>
        </div>

        {/* Sliders Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Volume */}
          <div className="rounded-xl bg-black/30 border border-white/8 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10.5px] font-bold text-white/90 flex items-center gap-1.5">
                {volumePct === 0 ? (
                  <VolumeX className="w-3 h-3 text-red-400" />
                ) : (
                  <Volume2 className="w-3 h-3 text-amber-400" />
                )}
                Master Volume
              </label>
              <span
                className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${
                  volumePct === 0
                    ? 'bg-red-500/15 border-red-400/35 text-red-200'
                    : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                }`}
              >
                {volumePct === 0 ? 'Muted (0%)' : `${volumePct}%`}
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={volumePct}
              onChange={(e) => {
                const nextVol = parseInt(e.target.value, 10) / 100;
                setAlarmVolume(nextVol);
                updateLiveAudioVolume(nextVol);
                broadcastOverlayMessage({ type: 'SET_ALARM_VOLUME', volume: nextVol });
              }}
              className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-amber-400"
            />
            <div className="flex justify-between text-[8.5px] font-bold text-white/30">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>

          {/* Auto-Stop Duration */}
          <div className="rounded-xl bg-black/30 border border-white/8 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10.5px] font-bold text-white/90 flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-amber-400" /> Auto-Stop Alarm
              </label>
              <div className="flex items-center bg-amber-500/15 border border-amber-400/30 rounded-md overflow-hidden focus-within:border-amber-400/80">
                <input
                  type="number"
                  value={alarmDurationSecs === undefined ? 60 : alarmDurationSecs}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (!isNaN(val) && val >= 5 && val <= 120) setAlarmDurationSecs(val);
                  }}
                  onBlur={(e) => {
                    const val = parseInt(e.target.value, 10);
                    if (isNaN(val) || val < 5) setAlarmDurationSecs(5);
                    else if (val > 120) setAlarmDurationSecs(120);
                  }}
                  className="w-8 h-5 bg-transparent text-[10px] text-amber-200 font-mono font-bold text-center outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="text-[9px] text-amber-400 font-bold font-mono pr-1.5 select-none">s</span>
              </div>
            </div>
            <input
              type="range"
              min="5"
              max="120"
              step="5"
              value={alarmDurationSecs || 60}
              onChange={(e) => setAlarmDurationSecs(parseInt(e.target.value, 10))}
              className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-amber-400"
            />
            <div className="flex justify-between text-[8.5px] font-bold text-white/30">
              <span>5s</span>
              <span>60s</span>
              <span>120s</span>
            </div>
          </div>
        </div>
      </section>

      {/* CARD 2: INTERVAL FOCUS CHIMES */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-3 md:p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-white/5 pb-2 gap-2">
          <h4 className="text-[10.5px] md:text-[11px] font-black uppercase tracking-widest text-cyan-300 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5" /> Interval Focus Chimes
          </h4>
          <span className="text-[9.5px] text-white/40 font-medium hidden sm:inline">
            Shown inside the Focus Pill — never interrupts
          </span>
        </div>

        {/* Chime Duration */}
        <div className="rounded-xl bg-black/30 border border-white/8 p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label className="text-[10.5px] font-bold text-white/90 block">Auto-Stop Chime</label>
              <span className="text-[9px] text-white/45">Duration before the interval chime stops automatically (set interval spacing inside each timer)</span>
            </div>
            <div className="flex items-center bg-cyan-500/15 border border-cyan-400/30 rounded-md overflow-hidden focus-within:border-cyan-400/80 shrink-0">
              <input
                type="number"
                value={taskIntervalRingSecs === undefined ? 10 : taskIntervalRingSecs}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setTaskIntervalRingSecs(isNaN(val) ? 0 : val);
                }}
                onBlur={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (isNaN(val) || val < 1) setTaskIntervalRingSecs(1);
                  else if (val > 30) setTaskIntervalRingSecs(30);
                }}
                className="w-8 h-5 bg-transparent text-[10px] text-cyan-200 font-mono font-bold text-center outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="text-[9px] text-cyan-400 font-bold font-mono pr-1.5 select-none">s</span>
            </div>
          </div>
          <input
            type="range"
            min="1"
            max="30"
            step="1"
            value={taskIntervalRingSecs || 10}
            onChange={(e) => setTaskIntervalRingSecs(parseInt(e.target.value, 10))}
            className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-cyan-400"
          />
          <div className="flex justify-between text-[8.5px] font-bold text-white/30">
            <span>1s</span>
            <span>15s</span>
            <span>30s</span>
          </div>
        </div>
      </section>

      {/* CARD 3: RINGTONE LIBRARY (Built-in + Custom) */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-3 md:p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-white/5 pb-2 gap-2">
          <h4 className="text-[10.5px] md:text-[11px] font-black uppercase tracking-widest text-sky-300 flex items-center gap-1.5">
            <Music className="w-3.5 h-3.5" /> Built-in Ringtones
          </h4>
          <span className="text-[9.5px] text-white/40 font-medium">
            {DEFAULT_ALARM_SOUNDS.length} tracks
          </span>
        </div>

        {/* Built-in Ringtones Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {DEFAULT_ALARM_SOUNDS.map((sound) => {
            const isActive =
              alarmSound === sound.url ||
              (sound.url === '/ringtones/narutoBGM.mp3' && alarmSound === '/ringtones/alarm.mp3');
            const isPreviewing = previewingAudioUrl === sound.url;

            return (
              <div
                key={sound.id}
                onClick={() => {
                  stopPreviewAudio();
                  setAlarmSound(sound.url);
                }}
                className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition-all select-none cursor-pointer ${
                  isActive
                    ? 'bg-sky-500/15 border-sky-400/45 text-white shadow-sm'
                    : 'bg-black/30 border-white/6 hover:border-white/15 hover:bg-white/[0.04] text-white/75 hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      isActive ? 'bg-sky-500 border-sky-400 text-slate-950' : 'border-white/25 group-hover:border-white/45'
                    }`}
                  >
                    {isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold truncate leading-tight">{sound.name}</div>
                    <div className={`text-[9px] leading-tight mt-0.5 ${isActive ? 'text-sky-300/85' : 'text-white/35'}`}>
                      {sound.tag}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePreviewAudio(sound.url);
                  }}
                  aria-label={isPreviewing ? `Pause ${sound.name}` : `Preview ${sound.name}`}
                  className={`p-1.5 rounded-lg border transition-all shrink-0 cursor-pointer ${
                    isPreviewing
                      ? 'bg-amber-500/25 border-amber-400/45 text-amber-200'
                      : 'bg-white/5 border-white/10 hover:bg-white/15 text-white/75 hover:text-white'
                  }`}
                >
                  {isPreviewing ? <Pause className="w-3 h-3 animate-pulse" /> : <Play className="w-3 h-3" />}
                </button>
              </div>
            );
          })}
        </div>

        {/* Custom Ringtones Sub-section */}
        <div className="border-t border-white/5 pt-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h5 className="text-[10.5px] md:text-[11px] font-black uppercase tracking-widest text-purple-300 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" /> Custom Ringtones ({(customAlarmSounds || []).length}/3)
              </h5>
              <p className="text-[9.5px] text-white/45 mt-0.5">
                Upload your own MP3, WAV, OGG, or M4A audio under 10 MB.
              </p>
            </div>
            <input ref={audioFileInputRef} type="file" onChange={handleAudioUpload} accept="audio/*" className="hidden" />
            <button
              type="button"
              onClick={() => {
                if (!allowCustomAudio) {
                  openUpgradeModal('pro');
                  return;
                }
                markFilePickerOpen();
                audioFileInputRef.current?.click();
              }}
              disabled={allowCustomAudio && (customAlarmSounds || []).length >= 3}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-bold border transition-all shrink-0 cursor-pointer ${
                !allowCustomAudio
                  ? 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/40 text-sky-200'
                  : (customAlarmSounds || []).length >= 3
                    ? 'bg-white/5 border-white/10 text-white/30 cursor-not-allowed'
                    : 'bg-purple-500/20 hover:bg-purple-500/30 border-purple-400/45 text-purple-100 active:scale-95'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{allowCustomAudio ? 'Upload Audio' : 'Upgrade (PRO)'}</span>
            </button>
          </div>

          {(customAlarmSounds || []).length === 0 ? (
            <button
              type="button"
              onClick={() => {
                if (!allowCustomAudio) {
                  openUpgradeModal('pro');
                  return;
                }
                markFilePickerOpen();
                audioFileInputRef.current?.click();
              }}
              className="w-full py-4 px-3 flex flex-col items-center justify-center gap-1.5 border border-dashed border-purple-400/30 hover:border-purple-400/60 rounded-xl text-white/60 hover:text-purple-100 bg-purple-500/[0.04] hover:bg-purple-500/[0.08] transition-all cursor-pointer"
            >
              <Upload className="w-4 h-4 text-purple-300" />
              <span className="text-[11px] font-bold">
                {allowCustomAudio ? 'Click to upload a custom ringtone' : 'Upgrade to PRO to upload custom ringtones'}
              </span>
              <span className="text-[9.5px] text-white/40">Max 3 files • MP3, WAV, OGG, M4A (under 10 MB)</span>
            </button>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {(customAlarmSounds || []).map((sound) => {
                const isActive = alarmSound === sound.url;
                const isPreviewing = previewingAudioUrl === sound.url;
                return (
                  <div
                    key={sound.id}
                    className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition-all ${
                      isActive
                        ? 'bg-purple-500/15 border-purple-400/45 text-white'
                        : 'bg-black/30 border-white/6 hover:border-white/15'
                    }`}
                  >
                    <div
                      onClick={() => {
                        stopPreviewAudio();
                        setAlarmSound(sound.url);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
                    >
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          isActive ? 'bg-purple-500 border-purple-400 text-white' : 'border-white/25'
                        }`}
                      >
                        {isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span className="text-[11px] font-bold truncate">{sound.name}</span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePreviewAudio(sound.url)}
                        aria-label={isPreviewing ? `Pause ${sound.name}` : `Preview ${sound.name}`}
                        className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                          isPreviewing
                            ? 'bg-amber-500/25 border-amber-400/45 text-amber-200'
                            : 'bg-white/5 border-white/10 hover:bg-white/15 text-white/75'
                        }`}
                      >
                        {isPreviewing ? <Pause className="w-3 h-3 animate-pulse" /> : <Play className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          stopPreviewAudio();
                          if (sound.url.startsWith('custom-audio-')) deleteAudioFromDB(sound.url);
                          deleteCustomAlarmSound(sound.id);
                        }}
                        aria-label={`Delete ${sound.name}`}
                        className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/25 border border-red-500/25 text-red-400 hover:text-red-200 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
});
