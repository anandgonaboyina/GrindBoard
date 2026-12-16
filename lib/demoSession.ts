'use client';

import { createJSONStorage, type StateStorage } from 'zustand/middleware';

export const DEMO_SESSION_META_KEY = 'grindboard_demo_session';
export const DEMO_INSTANT_FLAG_KEY = 'grindboard_instant_demo';
export const DEMO_TOUR_PENDING_KEY = 'grindboard_demo_tour_pending';
export const DEMO_WELCOME_ACK_KEY = 'grindboard_demo_welcome_ack';

export const DEMO_STORAGE_KEYS = {
  dashboard: 'dashboard-storage-demo',
  notes: 'notes-storage-demo',
  tasks: 'tasks-storage-demo',
  timetable: 'timetable-storage-demo',
  settings: 'settings-storage-demo',
} as const;

export interface DemoSessionMeta {
  isDemoMode: true;
  demoDisplayName: string;
  demoCompanionSkin: string;
  demoExpiresAt: number;
  startedAt: number;
}

export function getDemoSessionMeta(): DemoSessionMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(DEMO_SESSION_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.isDemoMode !== true) return null;
    return parsed as DemoSessionMeta;
  } catch {
    return null;
  }
}

export function isDemoSessionActive(): boolean {
  if (typeof window === 'undefined') return false;
  return getDemoSessionMeta() !== null;
}

export function setDemoSessionMeta(meta: DemoSessionMeta): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(DEMO_SESSION_META_KEY, JSON.stringify(meta));
  } catch {
    /* ignore quota errors */
  }
}

export function updateDemoSessionMeta(
  patch: Partial<Pick<DemoSessionMeta, 'demoDisplayName' | 'demoCompanionSkin' | 'demoExpiresAt'>>,
): DemoSessionMeta | null {
  const current = getDemoSessionMeta();
  if (!current) return null;
  const next: DemoSessionMeta = { ...current, ...patch };
  setDemoSessionMeta(next);
  return next;
}

export function clearDemoSessionStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(DEMO_SESSION_META_KEY);
    window.sessionStorage.removeItem(DEMO_INSTANT_FLAG_KEY);
    window.sessionStorage.removeItem(DEMO_TOUR_PENDING_KEY);
    window.sessionStorage.removeItem(DEMO_WELCOME_ACK_KEY);
    Object.values(DEMO_STORAGE_KEYS).forEach((k) => {
      window.sessionStorage.removeItem(k);
    });
  } catch {
    /* ignore */
  }
}

/**
 * Zustand StateStorage wrapper that transparently isolates all Demo Mode reads/writes
 * into sessionStorage so a real user's localStorage is never overwritten.
 */
export function createDemoAwareStorage(realKey: string, demoKey: string) {
  const storage: StateStorage = {
    getItem: (name: string): string | null => {
      if (typeof window === 'undefined') return null;
      if (isDemoSessionActive()) {
        try {
          return window.sessionStorage.getItem(demoKey);
        } catch {
          return null;
        }
      }
      try {
        return window.localStorage.getItem(name || realKey);
      } catch {
        return null;
      }
    },
    setItem: (name: string, value: string): void => {
      if (typeof window === 'undefined') return;
      if (isDemoSessionActive()) {
        try {
          window.sessionStorage.setItem(demoKey, value);
        } catch {
          /* ignore */
        }
        return;
      }
      try {
        window.localStorage.setItem(name || realKey, value);
      } catch {
        /* ignore */
      }
    },
    removeItem: (name: string): void => {
      if (typeof window === 'undefined') return;
      if (isDemoSessionActive()) {
        try {
          window.sessionStorage.removeItem(demoKey);
        } catch {
          /* ignore */
        }
        return;
      }
      try {
        window.localStorage.removeItem(name || realKey);
      } catch {
        /* ignore */
      }
    },
  };
  return createJSONStorage(() => storage);
}
