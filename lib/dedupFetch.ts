'use client';

interface CacheEntry {
  data: any;
  fetchedAt: number;
}

const inFlightRequests = new Map<string, Promise<any>>();
const responseCache = new Map<string, CacheEntry>();

/**
 * Deduplicates concurrent identical client fetches and serves a short fresh TTL cache
 * so parallel component mounts + React Strict Mode double-effects share one HTTP request.
 */
export async function dedupJsonFetch<T = any>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs: number = 15_000,
  force: boolean = false,
): Promise<T> {
  const now = Date.now();
  if (!force && ttlMs > 0) {
    const cached = responseCache.get(key);
    if (cached && now - cached.fetchedAt < ttlMs) {
      return cached.data as T;
    }
  }

  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = (async () => {
    try {
      const data = await fetcher();
      if (data !== undefined && data !== null && ttlMs > 0) {
        responseCache.set(key, { data, fetchedAt: Date.now() });
      }
      return data;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

export function invalidateDedupCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    responseCache.clear();
    return;
  }
  for (const k of Array.from(responseCache.keys())) {
    if (k.startsWith(keyPrefix)) {
      responseCache.delete(k);
    }
  }
}
