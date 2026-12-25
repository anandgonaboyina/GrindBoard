'use client';

import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { clearDemoSessionStorage, isDemoSessionActive } from '@/lib/demoSession';

export const FAST_UNLOCK_STORAGE_KEY = 'grindboard_fast_unlock_v1';
export const PBKDF2_ITERATIONS = 50_000;

export interface FastUnlockRecord {
  enabled: boolean;
  saltHex: string;
  hashHex: string;
  iterations: number;
  updatedAt: number;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function readFastUnlockRecord(): FastUnlockRecord | null {
  if (typeof window === 'undefined' || isDemoSessionActive()) return null;
  try {
    const raw = localStorage.getItem(FAST_UNLOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FastUnlockRecord>;
    if (
      !parsed ||
      typeof parsed.saltHex !== 'string' ||
      typeof parsed.hashHex !== 'string' ||
      !parsed.saltHex ||
      !parsed.hashHex
    ) {
      return null;
    }
    return {
      enabled: Boolean(parsed.enabled),
      saltHex: parsed.saltHex,
      hashHex: parsed.hashHex,
      iterations: Math.max(10_000, Math.min(600_000, Number(parsed.iterations) || PBKDF2_ITERATIONS)),
      updatedAt: Number(parsed.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function isFastUnlockEnabled(): boolean {
  const rec = readFastUnlockRecord();
  return Boolean(rec?.enabled && rec.saltHex && rec.hashHex);
}

export async function derivePbkdf2Verifier(
  password: string,
  saltBytes?: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<{ saltHex: string; hashHex: string; iterations: number }> {
  const salt = saltBytes ? new Uint8Array(saltBytes) : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(new Uint8Array(derived)),
    iterations,
  };
}

/**
 * Derives and stores ONLY salt + PBKDF2-HMAC-SHA256 derived hash locally.
 * Never stores plaintext password, never uses JWT_SECRET, never syncs to MongoDB.
 */
export async function saveFastUnlockVerifier(
  password: string,
  enabled: boolean,
): Promise<FastUnlockRecord | null> {
  if (typeof window === 'undefined' || isDemoSessionActive() || !password) return null;
  if (!window.crypto?.subtle) return null;
  const derived = await derivePbkdf2Verifier(password, undefined, PBKDF2_ITERATIONS);
  const record: FastUnlockRecord = {
    enabled,
    saltHex: derived.saltHex,
    hashHex: derived.hashHex,
    iterations: derived.iterations,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(FAST_UNLOCK_STORAGE_KEY, JSON.stringify(record));
  } catch {}
  if (isTauriDesktop()) {
    void tauriInvoke('sync_fast_unlock_verifier', {
      verifier: enabled ? record : null,
    }).catch(() => {});
  }
  return record;
}

export async function verifyFastUnlockPassword(password: string): Promise<boolean> {
  const rec = readFastUnlockRecord();
  if (!rec || !rec.enabled || !password || !window.crypto?.subtle) return false;
  const derived = await derivePbkdf2Verifier(
    password,
    hexToBytes(rec.saltHex),
    rec.iterations,
  );
  if (derived.hashHex.length !== rec.hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.hashHex.length; i++) {
    diff |= derived.hashHex.charCodeAt(i) ^ rec.hashHex.charCodeAt(i);
  }
  return diff === 0;
}

export function disableFastUnlock(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(FAST_UNLOCK_STORAGE_KEY);
  } catch {}
  if (isTauriDesktop()) {
    void tauriInvoke('sync_fast_unlock_verifier', { verifier: null }).catch(() => {});
  }
}

/**
 * Clears all local cached user auth/account state and Fast Unlock verifier
 * so "Forgot password? Reset & Sign in" lands cleanly on the Login screen
 * with zero stale state or lock-screen loop.
 */
export function clearLocalUserDataForLockReset(): void {
  if (typeof window === 'undefined') return;
  clearDemoSessionStorage();
  const keysToRemove = [
    FAST_UNLOCK_STORAGE_KEY,
    'dashboard_token',
    'dashboard_sync_token',
    'dashboard_username',
    'dashboard_alias',
    'dashboard_role',
    'dashboard-storage',
    'dashboard-storage.bak',
    'settings-storage',
    'settings-storage.bak',
    'settings-storage.preconflict.bak',
    'tasks-storage',
    'tasks-storage.bak',
    'notes-storage',
    'notes-storage.bak',
    'timetable-storage',
    'timetable-storage.bak',
    'settings_offline_queue',
    'tasks_offline_queue',
    'notes_offline_queue',
    'timetable_offline_queue',
    'deadlines_offline_queue',
    'countdowns_offline_queue',
    'daily_routine_offline_queue',
    'roadmaps_offline_queue',
    'unsaved_focus_mins',
    'dashboard_last_modified',
    'dashboard_sync_last_modified',
  ];
  for (const k of keysToRemove) {
    try {
      localStorage.removeItem(k);
    } catch {}
  }
  if (isTauriDesktop()) {
    void tauriInvoke('sync_fast_unlock_verifier', { verifier: null }).catch(() => {});
  }
}
