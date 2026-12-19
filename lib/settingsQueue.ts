'use client';

import { isDemoSessionActive } from '@/lib/demoSession';

export const SETTINGS_OFFLINE_QUEUE_KEY = 'settings_offline_queue';

export interface SettingsQueueAction {
  type: 'UPDATE_SETTINGS';
  updates: Record<string, any>;
}

export interface FlushSettingsQueueOptions {
  isExcluded?: () => boolean;
  getIsBootSynced: () => boolean;
  ensureBootSynced?: () => Promise<boolean>;
  getBaseLastModified: () => number;
  sanitizeAction?: (action: SettingsQueueAction) => SettingsQueueAction;
  onSuccess?: (lastModified: number | null, queueEmpty: boolean) => void;
  onConflict?: (cloudData: Record<string, any> | null, cloudLastModified: number | null) => void;
}

let isFlushingSettingsQueue = false;

function readQueue(): SettingsQueueAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SETTINGS_OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Removes only the acknowledged snapshot items from localStorage,
 * preserving any new edits appended or merged mid-flight.
 */
function pruneAcknowledgedItems(sentSerialized: string[]): boolean {
  const current = readQueue();
  const remaining: SettingsQueueAction[] = [];

  for (let i = 0; i < current.length; i++) {
    if (i < sentSerialized.length && JSON.stringify(current[i]) === sentSerialized[i]) {
      continue;
    }
    remaining.push(current[i]);
  }

  if (remaining.length === 0) {
    localStorage.removeItem(SETTINGS_OFFLINE_QUEUE_KEY);
    return true;
  }

  localStorage.setItem(SETTINGS_OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
  return false;
}

/**
 * Single shared flusher for `settings_offline_queue` with one in-flight lock.
 * - On 200 OK: removes only acknowledged items and returns remaining queue state.
 * - On 409 Conflict: preserves the queue, notifies caller to update its cloud baseline,
 *   and retries once with the fresh server `lastModified` so pending local edits merge cleanly.
 */
export async function flushSettingsOfflineQueue(
  opts: FlushSettingsQueueOptions,
): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine || isDemoSessionActive()) return;
  if (opts.isExcluded?.()) return;
  if (isFlushingSettingsQueue) return;

  const token = localStorage.getItem('dashboard_sync_token');
  if (!token) return;

  if (!opts.getIsBootSynced()) {
    if (!opts.ensureBootSynced) return;
    const synced = await opts.ensureBootSynced();
    if (!synced) return;
  }

  const initialQueue = readQueue();
  if (initialQueue.length === 0) return;

  isFlushingSettingsQueue = true;
  try {
    let retriedAfterConflict = false;
    let baseLastModified = Number(opts.getBaseLastModified() || 0);

    while (true) {
      const snapshot = readQueue();
      if (snapshot.length === 0) return;

      const sentSerialized = snapshot.map((item) => JSON.stringify(item));
      const payloadActions = opts.sanitizeAction
        ? snapshot.map(opts.sanitizeAction)
        : snapshot;

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          actions: payloadActions,
          clientBootSynced: opts.getIsBootSynced(),
          baseLastModified,
        }),
      });

      if (res.ok) {
        const json = await res.json().catch(() => null);
        const lm = json?.lastModified ? Number(json.lastModified) : null;
        if (lm) {
          localStorage.setItem('dashboard_last_modified', String(lm));
        }
        const queueEmpty = pruneAcknowledgedItems(sentSerialized);
        opts.onSuccess?.(lm, queueEmpty);
        return;
      }

      if (res.status === 409) {
        const json = await res.json().catch(() => null);
        const cloudData = json?.data && typeof json.data === 'object' ? json.data : null;
        const cloudLmRaw = json?.cloudLastModified ?? cloudData?.lastModified;
        const cloudLm = Number.isFinite(Number(cloudLmRaw)) ? Number(cloudLmRaw) : null;

        if (cloudLm !== null) {
          localStorage.setItem('dashboard_last_modified', String(cloudLm));
          baseLastModified = cloudLm;
        }

        // Preserve queue — let caller refresh its baseline, then retry once to re-apply local updates
        opts.onConflict?.(cloudData, cloudLm);

        if (!retriedAfterConflict && cloudLm !== null) {
          retriedAfterConflict = true;
          continue;
        }
        return;
      }

      return;
    }
  } catch (e) {
    console.warn('[SettingsQueue] Failed to push offline queue. Will retry later.', e);
  } finally {
    isFlushingSettingsQueue = false;
  }
}
