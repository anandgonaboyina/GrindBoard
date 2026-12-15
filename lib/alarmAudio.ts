'use client';

import { getAudioFromDB } from '@/lib/indexedDB';

const DEFAULT_RINGTONE_URL = '/ringtones/narutoBGM.mp3';
const SOUND_LEADER_KEY = 'grindboard_alarm_sound_leader';

// Tiny valid 1-sample silent PCM WAV data URI for instant, zero-network gesture unlocking.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export type AlarmSource = 'timer' | 'sound-test';
export type IntervalChannel = 'timer' | 'stopwatch';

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
  const v = rawVolume === undefined || rawVolume === null || Number.isNaN(rawVolume) ? 1 : rawVolume;
  const scaled = v > 1 ? v / 100 : v;
  return Math.max(0.05, Math.min(1, scaled));
}

interface ChannelState {
  el: HTMLAudioElement | null;
  unlocked: boolean;
  priming: boolean;
  token: number;
  lastSrc: string;
  synthTimer: ReturnType<typeof setInterval> | null;
  synthTimeout: ReturnType<typeof setTimeout> | null;
}

interface AlarmSingletonState {
  alarm: ChannelState;
  alarmOwner: AlarmSource | null;
  intervalTimer: ChannelState;
  intervalStopwatch: ChannelState;
  audioCtx: AudioContext | null;
  listenersAttached: boolean;
  customUrlCache: Map<string, string>;
}

function createChannelState(): ChannelState {
  return {
    el: null,
    unlocked: false,
    priming: false,
    token: 0,
    lastSrc: '',
    synthTimer: null,
    synthTimeout: null,
  };
}

const g = globalThis as unknown as { __grindboardAudioSingletonV2?: AlarmSingletonState };

function getSingleton(): AlarmSingletonState {
  if (!g.__grindboardAudioSingletonV2) {
    g.__grindboardAudioSingletonV2 = {
      alarm: createChannelState(),
      alarmOwner: null,
      intervalTimer: createChannelState(),
      intervalStopwatch: createChannelState(),
      audioCtx: null,
      listenersAttached: false,
      customUrlCache: new Map(),
    };
  }
  return g.__grindboardAudioSingletonV2;
}

function getIntervalChannel(channel: IntervalChannel): ChannelState {
  const s = getSingleton();
  return channel === 'stopwatch' ? s.intervalStopwatch : s.intervalTimer;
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

function ensureChannelElement(ch: ChannelState, loop: boolean): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!ch.el) {
    const el = new Audio();
    el.preload = 'auto';
    el.loop = loop;
    ch.el = el;
  }
  return ch.el;
}

function primeChannel(ch: ChannelState, loop: boolean): void {
  const el = ensureChannelElement(ch, loop);
  if (!el || ch.unlocked || ch.priming) return;

  // Never interfere if real playback is currently active on this channel.
  if (ch.token > 0 && !el.paused) {
    ch.unlocked = true;
    return;
  }

  const startToken = ch.token;
  ch.priming = true;

  try {
    el.muted = true;
    el.volume = 0;
    el.loop = false;
    el.src = SILENT_WAV_DATA_URI;
    ch.lastSrc = SILENT_WAV_DATA_URI;

    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        ch.priming = false;
        ch.unlocked = true;
        // If real playback started while priming was in-flight, do not pause or overwrite its state.
        if (ch.token !== startToken) return;
        try {
          el.pause();
          el.currentTime = 0;
        } catch {}
        el.muted = false;
        el.volume = 1;
        el.loop = loop;
      }).catch(() => {
        ch.priming = false;
        if (ch.token !== startToken) return;
        el.muted = false;
        el.volume = 1;
        el.loop = loop;
      });
    } else {
      ch.priming = false;
      ch.unlocked = true;
      el.muted = false;
      el.volume = 1;
      el.loop = loop;
    }
  } catch {
    ch.priming = false;
    if (ch.token === startToken) {
      el.muted = false;
      el.volume = 1;
      el.loop = loop;
    }
  }
}

/**
 * Call synchronously inside user gesture handlers (Start/Resume/Test/click) so browsers
 * permanently unlock the AudioContext and all dedicated HTMLAudioElement channels.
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

  primeChannel(s.alarm, true);
  primeChannel(s.intervalTimer, false);
  primeChannel(s.intervalStopwatch, false);

  // Pre-warm custom IndexedDB blob URL in the background so future play() needs zero await.
  if (preferredSoundUrl) {
    const normalized = normalizeAlarmUrl(preferredSoundUrl);
    if (normalized.startsWith('custom-audio-') && !s.customUrlCache.has(normalized)) {
      void resolveAlarmAssetUrl(normalized);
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
    if (
      s.alarm.unlocked &&
      s.intervalTimer.unlocked &&
      s.intervalStopwatch.unlocked &&
      s.audioCtx?.state === 'running'
    ) {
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

export function claimMainSoundLeader(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SOUND_LEADER_KEY, JSON.stringify({ role: 'main', ts: Date.now() }));
  } catch {}
}

export function isMainSoundLeaderAlive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(SOUND_LEADER_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { role?: string; ts?: number };
    return parsed?.role === 'main' && typeof parsed.ts === 'number' && Date.now() - parsed.ts < 15000;
  } catch {
    return false;
  }
}

function stopChannelSynth(ch: ChannelState): void {
  if (ch.synthTimer) {
    clearInterval(ch.synthTimer);
    ch.synthTimer = null;
  }
  if (ch.synthTimeout) {
    clearTimeout(ch.synthTimeout);
    ch.synthTimeout = null;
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
        gain.gain.exponentialRampToValueAtTime(Math.max(0.08, vol * 0.35), now + idx * 0.11 + 0.02);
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

function startChannelSynthLoop(
  ch: ChannelState,
  vol: number,
  loop: boolean,
  durationMs?: number
): void {
  stopChannelSynth(ch);
  triggerSingleSynthChime(vol);
  if (loop) {
    ch.synthTimer = setInterval(() => triggerSingleSynthChime(vol), 1200);
  } else if (durationMs && durationMs > 1200) {
    ch.synthTimer = setInterval(() => triggerSingleSynthChime(vol), 1200);
    ch.synthTimeout = setTimeout(() => stopChannelSynth(ch), durationMs);
  }
}

function stopChannelElement(ch: ChannelState): void {
  stopChannelSynth(ch);
  if (ch.el) {
    ch.el.onerror = null;
    try {
      ch.el.pause();
      ch.el.currentTime = 0;
    } catch {}
  }
}

async function resolvePlayableUrlSyncOrAsync(
  ch: ChannelState,
  soundUrl: string | null | undefined,
  token: number
): Promise<string | null> {
  const normalized = normalizeAlarmUrl(soundUrl);
  if (!normalized.startsWith('custom-audio-')) {
    return normalized;
  }
  const cached = getSingleton().customUrlCache.get(normalized);
  if (cached) return cached;

  const resolved = await resolveAlarmAssetUrl(normalized);
  if (token !== ch.token) return null;
  return resolved;
}

function playOnChannelElement(opts: {
  ch: ChannelState;
  token: number;
  srcUrl: string;
  loop: boolean;
  volume: number;
  durationMs?: number;
  allowFallback: boolean;
}): void {
  const { ch, token, srcUrl, loop, volume, durationMs, allowFallback } = opts;
  if (token !== ch.token) return;

  const el = ensureChannelElement(ch, loop);
  if (!el) {
    startChannelSynthLoop(ch, volume, loop, durationMs);
    return;
  }

  // Cancel any in-flight silent priming on this element so it cannot pause/mute real playback.
  ch.priming = false;
  stopChannelSynth(ch);

  const needsSrcUpdate = ch.lastSrc !== srcUrl || !el.src || el.error !== null;
  if (needsSrcUpdate) {
    ch.lastSrc = srcUrl;
    el.src = srcUrl;
    try {
      el.load();
    } catch {}
  }

  el.loop = loop;
  el.muted = false;
  el.volume = volume;
  try {
    if (el.readyState > 0) {
      el.currentTime = 0;
    }
  } catch {}

  el.onerror = () => {
    if (token !== ch.token) return;
    if (allowFallback && srcUrl !== DEFAULT_RINGTONE_URL) {
      playOnChannelElement({
        ch,
        token,
        srcUrl: DEFAULT_RINGTONE_URL,
        loop,
        volume,
        durationMs,
        allowFallback: false,
      });
    } else {
      startChannelSynthLoop(ch, volume, loop, durationMs);
    }
  };

  const playPromise = el.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch((err) => {
      if (token !== ch.token) return;
      console.warn('Audio play rejected, trying fallback:', err?.name || err);
      if (allowFallback && srcUrl !== DEFAULT_RINGTONE_URL) {
        playOnChannelElement({
          ch,
          token,
          srcUrl: DEFAULT_RINGTONE_URL,
          loop,
          volume,
          durationMs,
          allowFallback: false,
        });
      } else {
        // Try a fresh Audio instance once (works when user activation allows new elements), else synth chime.
        try {
          const fresh = new Audio(srcUrl);
          fresh.loop = loop;
          fresh.volume = volume;
          fresh.play().then(() => {
            if (token !== ch.token) {
              try { fresh.pause(); } catch {}
              return;
            }
            ch.el = fresh;
            ch.lastSrc = srcUrl;
            ch.unlocked = true;
          }).catch(() => {
            if (token === ch.token) {
              startChannelSynthLoop(ch, volume, loop, durationMs);
            }
          });
        } catch {
          startChannelSynthLoop(ch, volume, loop, durationMs);
        }
      }
    });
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
  if (opts.isOverlayWindow && isMainSoundLeaderAlive()) {
    return;
  }

  const s = getSingleton();
  const ch = s.alarm;
  const token = ++ch.token;
  s.alarmOwner = opts.source ?? 'timer';

  const vol = clampVolume(opts.volume);
  const srcUrl = await resolvePlayableUrlSyncOrAsync(ch, opts.soundUrl, token);
  if (!srcUrl || token !== ch.token) return;

  playOnChannelElement({
    ch,
    token,
    srcUrl,
    loop: true,
    volume: vol,
    allowFallback: true,
  });
}

export function stopAlarmPlayback(source?: AlarmSource): void {
  const s = getSingleton();
  if (source && s.alarmOwner && s.alarmOwner !== source) {
    return;
  }
  s.alarmOwner = null;
  s.alarm.token += 1;
  stopChannelElement(s.alarm);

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
  if (opts.isOverlayWindow && isMainSoundLeaderAlive()) {
    return;
  }

  const ch = getIntervalChannel(opts.channel ?? 'timer');
  const token = ++ch.token;
  const vol = clampVolume(opts.volume) * 0.45;
  const srcUrl = await resolvePlayableUrlSyncOrAsync(ch, opts.soundUrl, token);
  if (!srcUrl || token !== ch.token) return;

  playOnChannelElement({
    ch,
    token,
    srcUrl,
    loop: false,
    volume: vol,
    durationMs: opts.durationMs,
    allowFallback: true,
  });
}

export function stopIntervalChime(channel?: IntervalChannel): void {
  const s = getSingleton();
  if (!channel) {
    s.intervalTimer.token += 1;
    stopChannelElement(s.intervalTimer);
    s.intervalStopwatch.token += 1;
    stopChannelElement(s.intervalStopwatch);
    return;
  }
  const ch = getIntervalChannel(channel);
  ch.token += 1;
  stopChannelElement(ch);
}
