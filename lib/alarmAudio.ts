'use client';

import { getAudioFromDB } from '@/lib/indexedDB';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

const DEFAULT_RINGTONE_URL = '/ringtones/narutoBGM.mp3';

// Tiny valid 1-sample silent PCM WAV data URI for instant, zero-network gesture unlocking.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export type AlarmSource = 'timer' | 'sound-test';
export type IntervalChannel = 'timer' | 'stopwatch';
type ActivePlaybackKind =
  | 'alarm'
  | 'interval-timer'
  | 'interval-stopwatch'
  | 'preview'
  | null;

export function normalizeAlarmUrl(url: string | null | undefined): string {
  if (!url || !url.trim() || url === '/ringtones/alarm.mp3') {
    return DEFAULT_RINGTONE_URL;
  }
  return url;
}

export async function resolveAlarmAssetUrl(url: string | null | undefined): Promise<string> {
  const normalized = normalizeAlarmUrl(url);
  if (normalized.startsWith('custom-audio-')) {
    const cached = getSingleton().customUrlCache.get(normalized);
    if (cached) return cached;
    try {
      const blob = await getAudioFromDB(normalized);
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        getSingleton().customUrlCache.set(normalized, objUrl);
        return objUrl;
      }
    } catch {}
    return DEFAULT_RINGTONE_URL;
  }
  return normalized;
}

function clampVolume(rawVolume: number | null | undefined): number {
  const v =
    rawVolume === undefined || rawVolume === null || Number.isNaN(rawVolume) ? 1 : rawVolume;
  const scaled = v > 1 ? v / 100 : v;
  return Math.max(0.05, Math.min(1, scaled));
}

interface AlarmSingletonState {
  audioEl: HTMLAudioElement | null;
  audioCtx: AudioContext | null;
  unlocked: boolean;
  priming: boolean;
  token: number;
  lastSrc: string;
  activeKind: ActivePlaybackKind;
  alarmOwner: AlarmSource | null;
  usingNativeAudio: boolean;
  listenersAttached: boolean;
  synthTimer: ReturnType<typeof setInterval> | null;
  synthTimeout: ReturnType<typeof setTimeout> | null;
  previewEndedCb: (() => void) | null;
  customUrlCache: Map<string, string>;
}

const g = globalThis as unknown as { __grindboardAudioSingletonV3?: AlarmSingletonState };

function getSingleton(): AlarmSingletonState {
  if (!g.__grindboardAudioSingletonV3) {
    g.__grindboardAudioSingletonV3 = {
      audioEl: null,
      audioCtx: null,
      unlocked: false,
      priming: false,
      token: 0,
      lastSrc: '',
      activeKind: null,
      alarmOwner: null,
      usingNativeAudio: false,
      listenersAttached: false,
      synthTimer: null,
      synthTimeout: null,
      previewEndedCb: null,
      customUrlCache: new Map(),
    };
  }
  return g.__grindboardAudioSingletonV3;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const s = getSingleton();
  if (!s.audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      try {
        s.audioCtx = new Ctx();
      } catch {}
    }
  }
  if (s.audioCtx && s.audioCtx.state === 'suspended') {
    s.audioCtx.resume().catch(() => {});
  }
  return s.audioCtx;
}

function ensureSingletonAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  const s = getSingleton();
  if (!s.audioEl) {
    const el = new Audio();
    el.preload = 'auto';
    s.audioEl = el;
  }
  return s.audioEl;
}

function preloadUrlIntoSingleton(srcUrl: string): void {
  const s = getSingleton();
  const el = ensureSingletonAudioElement();
  if (!el || s.activeKind !== null || s.priming) return;
  if (!srcUrl || srcUrl === SILENT_WAV_DATA_URI) return;
  if (s.lastSrc === srcUrl && el.src && !el.error) return;

  s.lastSrc = srcUrl;
  el.src = srcUrl;
  el.preload = 'auto';
  try {
    el.load();
  } catch {}
}

function primeSingletonElement(preferredSoundUrl?: string | null): void {
  const s = getSingleton();
  const el = ensureSingletonAudioElement();
  if (!el) return;

  // Never interfere if real playback is active on the singleton element.
  if (s.activeKind !== null || (!el.paused && s.token > 0)) {
    s.unlocked = true;
    return;
  }

  const normalized = preferredSoundUrl ? normalizeAlarmUrl(preferredSoundUrl) : null;
  const cachedOrDirect =
    normalized && !normalized.startsWith('custom-audio-')
      ? normalized
      : normalized
        ? s.customUrlCache.get(normalized) ?? null
        : null;

  if (s.unlocked) {
    if (cachedOrDirect) {
      preloadUrlIntoSingleton(cachedOrDirect);
    }
    return;
  }

  if (s.priming) return;

  const startToken = s.token;
  s.priming = true;

  try {
    el.muted = true;
    el.volume = 0;
    el.loop = false;
    el.src = SILENT_WAV_DATA_URI;
    s.lastSrc = SILENT_WAV_DATA_URI;

    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        s.priming = false;
        s.unlocked = true;
        // If real playback started while priming was in-flight, do not pause or overwrite its state.
        if (s.token !== startToken || s.activeKind !== null) return;
        try {
          el.pause();
          el.currentTime = 0;
        } catch {}
        el.muted = false;
        el.volume = 1;
        if (cachedOrDirect) {
          preloadUrlIntoSingleton(cachedOrDirect);
        }
      }).catch(() => {
        s.priming = false;
        if (s.token !== startToken || s.activeKind !== null) return;
        el.muted = false;
        el.volume = 1;
      });
    } else {
      s.priming = false;
      s.unlocked = true;
      el.muted = false;
      el.volume = 1;
      if (cachedOrDirect) {
        preloadUrlIntoSingleton(cachedOrDirect);
      }
    }
  } catch {
    s.priming = false;
    if (s.token === startToken && s.activeKind === null) {
      el.muted = false;
      el.volume = 1;
    }
  }
}

/**
 * Call synchronously inside user gesture handlers (Start/Resume/Preview/click) so browsers
 * and WebView2 permanently unlock the singleton AudioContext and HTMLAudioElement.
 */
export function unlockAlarmAudio(preferredSoundUrl?: string | null): void {
  if (typeof window === 'undefined') return;
  const s = getSingleton();

  const ctx = getOrCreateAudioContext();
  if (ctx) {
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {}
  }

  primeSingletonElement(preferredSoundUrl);

  // Pre-warm custom IndexedDB blob URL in the background so future play() needs zero await.
  if (preferredSoundUrl) {
    const normalized = normalizeAlarmUrl(preferredSoundUrl);
    if (normalized.startsWith('custom-audio-') && !s.customUrlCache.has(normalized)) {
      void resolveAlarmAssetUrl(normalized).then((resolved) => {
        if (s.activeKind === null) {
          preloadUrlIntoSingleton(resolved);
        }
      });
    }
  }
}

export function attachGlobalAudioUnlockListeners(): void {
  if (typeof window === 'undefined') return;
  const s = getSingleton();
  if (s.listenersAttached) return;
  s.listenersAttached = true;

  const handler = () => {
    unlockAlarmAudio();
    if (s.unlocked && s.audioCtx?.state === 'running') {
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('click', handler, true);
      window.removeEventListener('touchend', handler, true);
      window.removeEventListener('keydown', handler, true);
    }
  };
  window.addEventListener('pointerdown', handler, true);
  window.addEventListener('click', handler, true);
  window.addEventListener('touchend', handler, true);
  window.addEventListener('keydown', handler, true);
}

function stopSynth(): void {
  const s = getSingleton();
  if (s.synthTimer) {
    clearInterval(s.synthTimer);
    s.synthTimer = null;
  }
  if (s.synthTimeout) {
    clearTimeout(s.synthTimeout);
    s.synthTimeout = null;
  }
}

function triggerSingleSynthChime(vol: number): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const playNotes = () => {
    try {
      const now = ctx.currentTime;
      const freqs = [880, 1108.73, 1318.51];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(
          Math.max(0.08, vol * 0.35),
          now + idx * 0.11 + 0.02,
        );
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.48);
      });
    } catch {}
  };

  if (ctx.state === 'suspended') {
    ctx.resume().then(playNotes).catch(() => {});
  } else {
    playNotes();
  }
}

function startSynthLoop(vol: number, loop: boolean, durationMs?: number): void {
  const s = getSingleton();
  stopSynth();
  triggerSingleSynthChime(vol);
  if (loop) {
    s.synthTimer = setInterval(() => triggerSingleSynthChime(vol), 1200);
  } else if (durationMs && durationMs > 1200) {
    s.synthTimer = setInterval(() => triggerSingleSynthChime(vol), 1200);
    s.synthTimeout = setTimeout(() => stopSynth(), durationMs);
  }
}

function stopNativeTauriAudioIfActive(caller: string): void {
  const s = getSingleton();
  if (!s.usingNativeAudio) return;
  console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
    outcome: 'paused',
    method: 'tauri-native',
    caller,
  });
  s.usingNativeAudio = false;
  if (isTauriDesktop()) {
    void tauriInvoke('stop_alarm_sound');
  }
}

function stopSingletonPlayback(caller: string): void {
  const s = getSingleton();
  stopSynth();
  stopNativeTauriAudioIfActive(caller);
  s.previewEndedCb = null;
  if (s.audioEl) {
    s.audioEl.onerror = null;
    s.audioEl.onended = null;
    const wasPlaying = !s.audioEl.paused;
    try {
      s.audioEl.pause();
      s.audioEl.currentTime = 0;
    } catch {}
    if (wasPlaying) {
      console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
        outcome: 'paused',
        method: 'html-audio',
        caller,
      });
    }
  }
}

async function tryNativeTauriAlarm(opts: {
  token: number;
  soundUrl: string;
  volume: number;
  loop: boolean;
  durationMs?: number;
}): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  const s = getSingleton();
  if (opts.token !== s.token) return false;
  // Native Rust bundler only ships built-in /ringtones/* files (not IndexedDB blob: URLs)
  if (!opts.soundUrl || opts.soundUrl.startsWith('blob:') || opts.soundUrl.startsWith('custom-audio-')) {
    return false;
  }

  console.log('[ALARM-TRACE]', '4_AUDIO_ELEMENT_PLAY', {
    path: 'tauri-native',
    src: opts.soundUrl,
    volume: opts.volume,
    loop: opts.loop,
    durationMs: opts.durationMs ?? null,
    isTauri: true,
  });

  const res = await tauriInvoke<boolean>('play_alarm_sound', {
    soundUrl: opts.soundUrl,
    volume: opts.volume,
    loopAudio: opts.loop,
    durationMs: opts.durationMs ?? null,
  });

  if (opts.token !== s.token) {
    if (res) void tauriInvoke('stop_alarm_sound');
    console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
      outcome: 'paused',
      method: 'tauri-native',
      caller: 'token-superseded',
    });
    return false;
  }

  if (res === true) {
    s.usingNativeAudio = true;
    console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
      outcome: 'resolved',
      method: 'tauri-native',
      src: opts.soundUrl,
    });
    return true;
  }
  console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
    outcome: 'rejected',
    method: 'tauri-native',
    src: opts.soundUrl,
    error: 'play_alarm_sound returned non-true (falling back to WebView2 Audio)',
  });
  return false;
}

async function resolvePlayableUrlSyncOrAsync(
  soundUrl: string | null | undefined,
  token: number,
): Promise<string | null> {
  const s = getSingleton();
  const normalized = normalizeAlarmUrl(soundUrl);
  if (!normalized.startsWith('custom-audio-')) {
    return normalized;
  }
  const cached = s.customUrlCache.get(normalized);
  if (cached) return cached;

  const resolved = await resolveAlarmAssetUrl(normalized);
  if (token !== s.token) return null;
  return resolved;
}

async function playOnSingleton(opts: {
  token: number;
  rawSoundUrl: string | null | undefined;
  srcUrl: string;
  loop: boolean;
  volume: number;
  durationMs?: number;
  allowFallback: boolean;
  preferNativeInTauri: boolean;
  retryAbort?: boolean;
  onEnded?: () => void;
}): Promise<void> {
  const s = getSingleton();
  const {
    token,
    rawSoundUrl,
    srcUrl,
    loop,
    volume,
    durationMs,
    allowFallback,
    preferNativeInTauri,
    retryAbort = true,
    onEnded,
  } = opts;
  if (token !== s.token) return;

  stopSynth();
  stopNativeTauriAudioIfActive('playOnSingleton_restart');

  // In Tauri desktop .exe, play built-in ringtones directly via native Rust rodio
  // so Windows plays clearly even when WebView2 is occluded in WorkerW or suspended.
  if (preferNativeInTauri && isTauriDesktop()) {
    const rawNormalized = normalizeAlarmUrl(rawSoundUrl);
    if (!rawNormalized.startsWith('custom-audio-')) {
      const nativeOk = await tryNativeTauriAlarm({
        token,
        soundUrl: rawNormalized,
        volume,
        loop,
        durationMs,
      });
      if (nativeOk) {
        if (s.audioEl) {
          try {
            s.audioEl.pause();
            s.audioEl.currentTime = 0;
          } catch {}
        }
        return;
      }
    }
  }

  if (token !== s.token) return;

  const el = ensureSingletonAudioElement();
  if (!el) {
    console.log('[ALARM-TRACE]', '4_AUDIO_ELEMENT_PLAY', {
      path: 'web-audio-synth',
      src: srcUrl,
      volume,
      muted: false,
      readyState: 0,
      reason: 'no-HTMLAudioElement',
    });
    startSynthLoop(volume, loop, durationMs);
    return;
  }

  // Cancel any in-flight silent priming on this element so it cannot pause/mute real playback.
  s.priming = false;
  s.previewEndedCb = onEnded ?? null;

  const needsSrcUpdate = s.lastSrc !== srcUrl || !el.src || el.error !== null;
  if (needsSrcUpdate) {
    s.lastSrc = srcUrl;
    el.src = srcUrl;
    try {
      el.load();
    } catch {}
  }

  el.loop = loop;
  el.muted = false;
  el.volume = volume;
  try {
    el.currentTime = 0;
  } catch {}

  el.onended = () => {
    if (token !== s.token) return;
    if (!loop) {
      const cb = s.previewEndedCb;
      s.previewEndedCb = null;
      if (s.activeKind === 'preview') {
        s.activeKind = null;
      }
      cb?.();
    }
  };

  const handlePlaybackFailure = async (err?: unknown) => {
    if (token !== s.token) return;
    const errName = (err as { name?: string })?.name || '';
    console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
      outcome: 'rejected',
      method: 'html-audio',
      src: srcUrl,
      error: errName || String(err || el.error?.message || 'unknown'),
    });
    console.warn('Singleton audio playback failed, trying fallback:', err);

    if (retryAbort && errName === 'AbortError') {
      await new Promise((r) => setTimeout(r, 120));
      if (token !== s.token) return;
      await playOnSingleton({
        token,
        rawSoundUrl,
        srcUrl,
        loop,
        volume,
        durationMs,
        allowFallback,
        preferNativeInTauri,
        retryAbort: false,
        onEnded,
      });
      return;
    }

    if (allowFallback && srcUrl !== DEFAULT_RINGTONE_URL) {
      await playOnSingleton({
        token,
        rawSoundUrl: DEFAULT_RINGTONE_URL,
        srcUrl: DEFAULT_RINGTONE_URL,
        loop,
        volume,
        durationMs,
        allowFallback: false,
        preferNativeInTauri,
        retryAbort: false,
        onEnded,
      });
      return;
    }

    if (isTauriDesktop()) {
      const nativeOk = await tryNativeTauriAlarm({
        token,
        soundUrl: DEFAULT_RINGTONE_URL,
        volume,
        loop,
        durationMs,
      });
      if (nativeOk) return;
    }

    if (token === s.token) {
      console.log('[ALARM-TRACE]', '4_AUDIO_ELEMENT_PLAY', {
        path: 'web-audio-synth',
        src: srcUrl,
        volume,
        muted: false,
        readyState: el.readyState,
      });
      startSynthLoop(volume, loop, durationMs);
    }
  };

  el.onerror = () => {
    void handlePlaybackFailure(el.error);
  };

  console.log('[ALARM-TRACE]', '4_AUDIO_ELEMENT_PLAY', {
    path: 'html-audio',
    src: srcUrl,
    volume: el.volume,
    muted: el.muted,
    readyState: el.readyState,
    loop: el.loop,
    unlocked: s.unlocked,
    activeKind: s.activeKind,
    alarmOwner: s.alarmOwner,
    isTauri: isTauriDesktop(),
  });

  try {
    await el.play();
    if (token === s.token) {
      s.unlocked = true;
      console.log('[ALARM-TRACE]', '5_AUDIO_OUTCOME', {
        outcome: 'resolved',
        method: 'html-audio',
        src: srcUrl,
        pausedAfterPlay: el.paused,
        currentTime: el.currentTime,
      });
    }
  } catch (err) {
    await handlePlaybackFailure(err);
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'playing';
    } catch {}
  }
}

export async function startAlarmLoop(opts: {
  soundUrl?: string | null;
  volume?: number;
  isOverlayWindow?: boolean;
  source?: AlarmSource;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  console.log('[ALARM-TRACE]', '3_ALARM_TRIGGER_ENTER', {
    caller: `startAlarmLoop(${opts.source ?? 'timer'})`,
    isOverlayWindow: Boolean(opts.isOverlayWindow),
    isOverlayRoute: window.location.pathname.startsWith('/overlay'),
    soundUrl: opts.soundUrl,
    volume: opts.volume,
    isTauri: isTauriDesktop(),
  });
  // Only the persistent main window owns audio playback; /overlay never plays or suppresses main.
  if (opts.isOverlayWindow) return;

  const s = getSingleton();
  const token = ++s.token;
  s.activeKind = 'alarm';
  s.alarmOwner = opts.source ?? 'timer';

  const vol = clampVolume(opts.volume);
  const srcUrl = await resolvePlayableUrlSyncOrAsync(opts.soundUrl, token);
  if (!srcUrl || token !== s.token) return;

  await playOnSingleton({
    token,
    rawSoundUrl: opts.soundUrl,
    srcUrl,
    loop: true,
    volume: vol,
    allowFallback: true,
    preferNativeInTauri: true,
  });
}

export function stopAlarmPlayback(source?: AlarmSource): void {
  const s = getSingleton();
  if (source && s.alarmOwner && s.alarmOwner !== source) {
    return;
  }
  if (s.activeKind !== 'alarm' && s.alarmOwner === null) {
    return;
  }
  s.alarmOwner = null;
  if (s.activeKind === 'alarm') {
    s.activeKind = null;
    s.token += 1;
    stopSingletonPlayback(`stopAlarmPlayback(${source ?? 'any'})`);
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none';
    } catch {}
  }
}

export async function playIntervalChime(opts: {
  soundUrl?: string | null;
  volume?: number;
  durationMs?: number;
  isOverlayWindow?: boolean;
  channel?: IntervalChannel;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  if (opts.isOverlayWindow) return;

  const s = getSingleton();
  // Never let an interval chime override a ringing completion alarm.
  if (s.activeKind === 'alarm') return;

  const token = ++s.token;
  s.activeKind = opts.channel === 'stopwatch' ? 'interval-stopwatch' : 'interval-timer';

  const vol = clampVolume(opts.volume) * 0.65;
  const srcUrl = await resolvePlayableUrlSyncOrAsync(opts.soundUrl, token);
  if (!srcUrl || token !== s.token) return;

  await playOnSingleton({
    token,
    rawSoundUrl: opts.soundUrl,
    srcUrl,
    loop: false,
    volume: vol,
    durationMs: opts.durationMs,
    allowFallback: true,
    preferNativeInTauri: true,
  });
}

export function stopIntervalChime(channel?: IntervalChannel): void {
  const s = getSingleton();
  if (s.activeKind === 'alarm') {
    return;
  }
  const targetKind: ActivePlaybackKind | null =
    channel === 'stopwatch'
      ? 'interval-stopwatch'
      : channel === 'timer'
        ? 'interval-timer'
        : null;

  if (targetKind) {
    if (s.activeKind !== targetKind) return;
  } else if (s.activeKind !== 'interval-timer' && s.activeKind !== 'interval-stopwatch') {
    return;
  }

  s.activeKind = null;
  s.token += 1;
  stopSingletonPlayback(`stopIntervalChime(${channel ?? 'all'})`);
}

export async function startPreviewAudio(opts: {
  soundUrl: string;
  volume?: number;
  onEnded?: () => void;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const s = getSingleton();
  unlockAlarmAudio(opts.soundUrl);

  const token = ++s.token;
  s.activeKind = 'preview';
  s.alarmOwner = null;

  const vol = clampVolume(opts.volume);
  const srcUrl = await resolvePlayableUrlSyncOrAsync(opts.soundUrl, token);
  if (!srcUrl || token !== s.token) return;

  await playOnSingleton({
    token,
    rawSoundUrl: opts.soundUrl,
    srcUrl,
    loop: false,
    volume: vol,
    allowFallback: true,
    preferNativeInTauri: false,
    onEnded: opts.onEnded,
  });
}

export function stopPreviewAudioPlayback(): void {
  const s = getSingleton();
  if (s.activeKind !== 'preview') return;
  s.activeKind = null;
  s.token += 1;
  stopSingletonPlayback('stopPreviewAudioPlayback');
}
