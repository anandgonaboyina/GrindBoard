"use client";

import { useState, useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useWallpaperUrl, useIsMobile, preloadWallpaperSource } from '@/hooks';
import { getWallpaperFromDB } from '@/lib/indexedDB';
import { useWallpaperOccluded } from '@/lib/desktopOverlay';

export default function VideoBackground() {
  const isPanicHidden = useDashboardStore((state) => state.isPanicHidden);
  const isHidden = useDashboardStore((state) => state.isHidden);
  const panicWallpaperSwitch = useDashboardStore((state) => state.panicWallpaperSwitch);
  const peekModeWallpaper = useDashboardStore((state) => state.peekModeWallpaper);
  const customDesktopWallpapers = useDashboardStore((state) => state.customDesktopWallpapers);
  const activeDesktopCustomIndex = useDashboardStore((state) => state.activeDesktopCustomIndex);
  const customMobileWallpapers = useDashboardStore((state) => state.customMobileWallpapers);
  const activeMobileCustomIndex = useDashboardStore((state) => state.activeMobileCustomIndex);
  const wallpaper = useDashboardStore((state) => state.wallpaper);

  const isMobile = useIsMobile(769);
  const [hasMounted, setHasMounted] = useState(false);
  const [isWallpaperPaused, setIsWallpaperPaused] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isOccluded = useWallpaperOccluded();

  useEffect(() => {
    setHasMounted(true);
    const onPauseChanged = (ev: Event) => {
      const paused = Boolean((ev as CustomEvent<boolean>).detail);
      setIsWallpaperPaused(paused);
    };
    window.addEventListener('grindboard-wallpaper-paused', onPauseChanged);
    return () => window.removeEventListener('grindboard-wallpaper-paused', onPauseChanged);
  }, []);

  // Determine standard active source cleanly after breakpoint hydration.
  // Mobile strictly uses custom mobile wallpapers or the dedicated mobile default, never PC wallpapers.
  let bgSrc = isMobile
    ? '/wallpapers/defaultWallpaper2.jpeg'
    : (wallpaper || '/wallpapers/naruto.webp');

  if (isMobile && activeMobileCustomIndex !== null && customMobileWallpapers[activeMobileCustomIndex]) {
    bgSrc = customMobileWallpapers[activeMobileCustomIndex];
  } else if (!isMobile && activeDesktopCustomIndex !== null && customDesktopWallpapers[activeDesktopCustomIndex]) {
    bgSrc = customDesktopWallpapers[activeDesktopCustomIndex];
  }

  // Handle Peek / Panic Mode Wallpaper Fallback
  const isPeekActive = isHidden || isPanicHidden;
  let activePeekWallpaper: string | null = null;

  if (isPeekActive) {
    if (peekModeWallpaper && peekModeWallpaper.trim() !== '') {
      activePeekWallpaper = peekModeWallpaper;
    } else if (panicWallpaperSwitch) {
      activePeekWallpaper = isMobile
        ? '/wallpapers/defaultWallpaper2.jpeg'
        : '/wallpapers/naruto.webp';
    }
  }

  const effectiveBgSrc = activePeekWallpaper || bgSrc;
  const { resolvedUrl, isVideo, isMissing } = useWallpaperUrl(hasMounted ? effectiveBgSrc : null);
  const localSafeFallback = isMobile ? '/wallpapers/defaultWallpaper2.jpeg' : '/wallpapers/naruto.webp';
  const fallbackUrl = localSafeFallback;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // Pre-warm peek wallpaper or next custom slideshow wallpaper softly once mounted
  useEffect(() => {
    if (!hasMounted) return;
    if (peekModeWallpaper) preloadWallpaperSource(peekModeWallpaper);
  }, [hasMounted, peekModeWallpaper]);

  // Auto-fallback: If an active custom-* IndexedDB wallpaper belongs to another device, switch cleanly
  useEffect(() => {
    if (!isMissing || isPeekActive) return;
    const arr = isMobile ? customMobileWallpapers : customDesktopWallpapers;
    const currentIndex = isMobile ? activeMobileCustomIndex : activeDesktopCustomIndex;

    if (currentIndex !== null && currentIndex >= 0 && currentIndex < arr.length) {
      const findValidIndex = async () => {
        try {
          for (let i = 0; i < arr.length; i++) {
            if (i === currentIndex || !arr[i]?.startsWith('custom-')) continue;
            try {
              const exists = await getWallpaperFromDB(arr[i]);
              if (exists) {
                if (isMobile) useDashboardStore.getState().setActiveMobileCustomIndex(i);
                else useDashboardStore.getState().setActiveDesktopCustomIndex(i);
                return;
              }
            } catch {
              /* ignore per-entry read errors */
            }
          }
        } catch {
          /* ignore */
        }
      };
      findValidIndex();
    }
  }, [isMissing, isPeekActive, isMobile, activeMobileCustomIndex, activeDesktopCustomIndex, customMobileWallpapers, customDesktopWallpapers]);

  useEffect(() => {
    if (!isMissing || !isPeekActive) return;
    const arr = isMobile ? customMobileWallpapers : customDesktopWallpapers;

    const findValidPeekFallback = async () => {
      try {
        for (const item of arr) {
          if (item && typeof item === 'string' && item.startsWith('custom-') && item !== peekModeWallpaper) {
            try {
              const exists = await getWallpaperFromDB(item);
              if (exists) {
                useDashboardStore.getState().setPeekModeWallpaper(item);
                return;
              }
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* ignore */
      }
    };
    findValidPeekFallback();
  }, [isMissing, isPeekActive, peekModeWallpaper, isMobile, customMobileWallpapers, customDesktopWallpapers]);

  const isResolvingCustom = effectiveBgSrc.startsWith('custom-') && !resolvedUrl && !isMissing;
  const candidateUrl = isMissing || !resolvedUrl ? fallbackUrl : resolvedUrl;
  const useSafeFallback = Boolean(failedSrc && failedSrc === candidateUrl && candidateUrl !== localSafeFallback);
  const finalUrl = useSafeFallback ? localSafeFallback : candidateUrl;
  const finalIsVideo = useSafeFallback ? false : (isMissing || !resolvedUrl ? Boolean(/\.(mp4|webm)$/i.test(finalUrl)) : isVideo);

  useEffect(() => {
    if (!hasMounted || isResolvingCustom) return;
    const el = videoRef.current;
    if (!el || !finalIsVideo) return;
    if (isOccluded || isWallpaperPaused) {
      try {
        el.pause();
      } catch {}
    } else {
      el.play().catch(() => {});
    }
  }, [hasMounted, isResolvingCustom, isOccluded, isWallpaperPaused, finalIsVideo, finalUrl]);

  if (!hasMounted) {
    return <div className="fixed inset-0 -z-20 bg-[#05070d]" />;
  }

  // Wait cleanly for IndexedDB custom blob resolution instead of briefly downloading a fallback wallpaper
  if (isResolvingCustom) {
    return <div className="fixed inset-0 -z-20 bg-[#05070d]" />;
  }

  return (
    <div
      className="fixed inset-0 -z-20 bg-[#05070d] bg-cover bg-center"
      style={{ backgroundImage: `url(${localSafeFallback})` }}
    >
      {finalIsVideo ? (
        <video
          ref={videoRef}
          key={finalUrl}
          src={finalUrl}
          poster={localSafeFallback}
          autoPlay={!isOccluded && !isWallpaperPaused}
          muted
          loop
          playsInline
          onError={() => setFailedSrc(candidateUrl)}
          className="w-full h-full object-cover transition-opacity duration-500 opacity-100"
        />
      ) : (
        <img
          key={finalUrl}
          src={finalUrl}
          alt="Wallpaper"
          decoding="async"
          fetchPriority="high"
          onError={() => setFailedSrc(candidateUrl)}
          className="w-full h-full object-cover transition-opacity duration-500 opacity-100"
        />
      )}
    </div>
  );
}
