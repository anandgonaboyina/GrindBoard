'use client';

import { useState, useEffect } from 'react';
import { getWallpaperFromDB } from '@/lib/indexedDB';

interface CachedWallpaperEntry {
  objectUrl: string;
  isVideo: boolean;
}

const wallpaperBlobCache = new Map<string, CachedWallpaperEntry>();
const pendingBlobLoads = new Map<string, Promise<CachedWallpaperEntry | null>>();

export async function resolveCustomWallpaperCached(key: string): Promise<CachedWallpaperEntry | null> {
  if (!key || !key.startsWith('custom-')) return null;

  const hit = wallpaperBlobCache.get(key);
  if (hit) return hit;

  const inflight = pendingBlobLoads.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      let blob = await getWallpaperFromDB(key);
      if (!blob) {
        await new Promise((r) => setTimeout(r, 120));
        blob = await getWallpaperFromDB(key);
      }
      if (!blob) return null;
      const entry: CachedWallpaperEntry = {
        objectUrl: URL.createObjectURL(blob),
        isVideo: blob.type.startsWith('video/'),
      };
      wallpaperBlobCache.set(key, entry);
      return entry;
    } catch {
      return null;
    } finally {
      pendingBlobLoads.delete(key);
    }
  })();

  pendingBlobLoads.set(key, promise);
  return promise;
}

export function preloadWallpaperSource(url: string | null | undefined): void {
  if (!url || typeof window === 'undefined') return;
  if (url.startsWith('custom-')) {
    void resolveCustomWallpaperCached(url);
    return;
  }
  if (/\.(mp4|webm)(\?.*)?$/i.test(url)) return;
  const img = new window.Image();
  img.decoding = 'async';
  img.src = url;
}

export function useWallpaperUrl(url: string | null | undefined) {
  const initialCached = url && url.startsWith('custom-') ? wallpaperBlobCache.get(url) : undefined;
  const [resolvedUrl, setResolvedUrl] = useState<string>(() => {
    if (!url) return '';
    if (initialCached) return initialCached.objectUrl;
    if (url.startsWith('custom-')) return '';
    return url;
  });
  const [isVideo, setIsVideo] = useState<boolean>(() => {
    if (!url) return false;
    if (initialCached) return initialCached.isVideo;
    return url.startsWith('data:video/') || /\.(mp4|webm)$/i.test(url);
  });
  const [isMissing, setIsMissing] = useState<boolean>(false);

  useEffect(() => {
    let isSubscribed = true;

    if (!url) {
      setResolvedUrl('');
      setIsVideo(false);
      setIsMissing(false);
      return;
    }

    if (url.startsWith('data:') || url.startsWith('blob:')) {
      setResolvedUrl(url);
      setIsVideo(url.startsWith('data:video/'));
      setIsMissing(false);
      return;
    }

    if (url.startsWith('custom-')) {
      const cached = wallpaperBlobCache.get(url);
      if (cached) {
        setResolvedUrl(cached.objectUrl);
        setIsVideo(cached.isVideo);
        setIsMissing(false);
        return;
      }

      setIsMissing(false);
      resolveCustomWallpaperCached(url).then((entry) => {
        if (!isSubscribed) return;
        if (entry) {
          setResolvedUrl(entry.objectUrl);
          setIsVideo(entry.isVideo);
          setIsMissing(false);
        } else {
          setResolvedUrl('');
          setIsVideo(false);
          setIsMissing(true);
        }
      });

      return () => {
        isSubscribed = false;
      };
    }

    setResolvedUrl(url);
    setIsVideo(/\.(mp4|webm)$/i.test(url));
    setIsMissing(false);

    return () => {
      isSubscribed = false;
    };
  }, [url]);

  return { resolvedUrl, isVideo, isMissing };
}
