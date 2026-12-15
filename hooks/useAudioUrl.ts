'use client';

import { useState, useEffect } from 'react';
import { getAudioFromDB } from '@/lib/indexedDB';

export function normalizeAlarmUrl(url: string | null | undefined): string {
  if (!url || !url.trim() || url === '/ringtones/alarm.mp3') {
    return '/ringtones/narutoBGM.mp3';
  }
  return url;
}

export function useAudioUrl(url: string | null | undefined) {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');

  useEffect(() => {
    let objectUrl = '';
    const normalized = normalizeAlarmUrl(url);

    if (normalized.startsWith('custom-audio-')) {
      getAudioFromDB(normalized).then(blob => {
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setResolvedUrl(objectUrl);
        } else {
          // Fallback to default ringtone if missing on local device
          setResolvedUrl('/ringtones/narutoBGM.mp3');
        }
      });
    } else {
      setResolvedUrl(normalized);
    }

    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  return resolvedUrl;
}

export async function getResolvedAudioUrl(url: string | null | undefined): Promise<string> {
  const normalized = normalizeAlarmUrl(url);
  if (normalized.startsWith('custom-audio-')) {
    try {
      const blob = await getAudioFromDB(normalized);
      if (blob) {
        return URL.createObjectURL(blob);
      }
    } catch (_) {}
    return '/ringtones/narutoBGM.mp3';
  }
  return normalized;
}
