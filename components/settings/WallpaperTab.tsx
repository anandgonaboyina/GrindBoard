'use client';

import React, { useEffect, useState } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useBillingStore } from '@/store/billingStore';
import { isDemoSessionActive } from '@/lib/demoSession';
import { MonitorPlay, Monitor, Smartphone, Mail, Trash2, Plus, LinkIcon, X, RefreshCw, Clock, Download } from 'lucide-react';
import { saveWallpaperToDB, deleteWallpaperFromDB, getWallpaperFromDB } from '@/lib/indexedDB';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import { CustomWallpaperPreview } from '../CustomWallpaperPreview';
import { cycleNextWallpaper } from '@/hooks/useDashboardLogic';
import {
  readStartupLockPrefs,
  writeStartupLockPrefs,
  STARTUP_LOCK_WALLPAPER_IDB_KEY,
  type StartupLockPrefs,
} from '@/components/PreStartLockScreen';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

interface WallpaperTabProps {
  setConfirmModal: (modal: any) => void;
  showAlertModal: (title: string, message: React.ReactNode, onConfirm?: () => void) => void;
  setIsWallpaperTutorialOpen: (isOpen: boolean) => void;
}

export default React.memo(function WallpaperTab({ setConfirmModal, showAlertModal, setIsWallpaperTutorialOpen }: WallpaperTabProps) {
  useEffect(() => {
    ensureGlobalFilePickerListeners();
  }, []);
  const {
    customDesktopWallpapers, setCustomDesktopWallpapers,
    activeDesktopCustomIndex, setActiveDesktopCustomIndex,
    customMobileWallpapers, setCustomMobileWallpapers,
    activeMobileCustomIndex, setActiveMobileCustomIndex,
    isSlideshowEnabled, setIsSlideshowEnabled,
    slideshowIntervalMins, setSlideshowIntervalMins,
  } = useDashboardStore();

  const [intervalDraft, setIntervalDraft] = useState<string>(String(slideshowIntervalMins || 5));
  useEffect(() => {
    setIntervalDraft(String(slideshowIntervalMins || 5));
  }, [slideshowIntervalMins]);
  const presetMinutes = [1, 3, 5, 10, 15, 30];
  const [lockWallpaperCustom, setLockWallpaperCustom] = useState<boolean>(() => readStartupLockPrefs().hasCustomWallpaper);
  const [lockWallpaperPreviewUrl, setLockWallpaperPreviewUrl] = useState<string | null>(null);
  const [isTauriRuntime, setIsTauriRuntime] = useState(false);

  const syncLockWallpaperFileToTauri = async (file: Blob, fileName = 'lock-wallpaper.png') => {
    let outBlob: Blob = file;
    let ext = (fileName.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!['png', 'jpg', 'jpeg', 'bmp'].includes(ext)) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const converted = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        if (converted) {
          outBlob = converted;
          ext = 'png';
        }
      }
      bitmap.close();
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(outBlob);
    });
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    await tauriInvoke('save_lock_wallpaper', { dataBase64: base64, ext });
  };

  useEffect(() => {
    const dt = isTauriDesktop();
    setIsTauriRuntime(dt);
    let objUrl: string | null = null;
    let cancelled = false;
    void getWallpaperFromDB(STARTUP_LOCK_WALLPAPER_IDB_KEY)
      .then(async (blob) => {
        if (cancelled) return;
        if (blob) {
          objUrl = URL.createObjectURL(blob);
          setLockWallpaperPreviewUrl(objUrl);
          setLockWallpaperCustom(true);
          // Auto-migrate existing IndexedDB lock wallpaper into app_data_dir() if native Rust doesn't have it yet
          if (dt) {
            const status = await tauriInvoke<{ hasCustomWallpaper?: boolean }>('get_lock_wallpaper_status').catch(() => null);
            if (!status?.hasCustomWallpaper) {
              await syncLockWallpaperFileToTauri(blob, 'lock-wallpaper.png').catch(() => {});
            }
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, []);
  const currentMins = slideshowIntervalMins || 5;
  const isDemoMode = useDashboardStore((s) => s.isDemoMode);
  const billingPlans = useBillingStore((s) => s.plans);
  const effectivePlan = useBillingStore((s) => s.userEntitlement.effectivePlan);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  const allowCloudUrlWallpaper =
    isDemoMode ||
    isDemoSessionActive() ||
    Boolean((billingPlans.find((p) => p.planId === effectivePlan) || billingPlans[0])?.allowCloudAudioWallpaper);

  const isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 768;
  const activePoolCount = isMobileViewport
    ? (customMobileWallpapers.length > 0 ? customMobileWallpapers.length : 4)
    : (customDesktopWallpapers.length > 0 ? customDesktopWallpapers.length : 4);

  return (
    <div className="flex flex-col gap-3 md:gap-4 h-full pb-2">
      <div className="flex items-start justify-between gap-2 px-1">
        <div className="flex flex-col">
          <h3 className="text-sm md:text-base font-bold text-white/90">Wallpapers</h3>
          <p className="text-white/50 text-[10px] md:text-[11px] leading-snug break-words mt-0.5">Customize backgrounds for desktop and mobile layouts.</p>
        </div>
      </div>
    
      {/* GrindBoard Windows Wallpaper App Download Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 rounded-xl bg-gradient-to-r from-sky-900/30 to-indigo-900/20 border border-sky-500/25 gap-2 shadow-sm shrink-0">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/25 shrink-0">
            <MonitorPlay className="w-4 h-4 text-sky-400" />
          </div>
          <div className="flex flex-col min-w-0">
            <h4 className="text-[11px] md:text-xs font-bold text-white/90 flex items-center gap-1.5 flex-wrap">
              <span className="break-words">GrindBoard Windows Wallpaper App</span>
              <span className="text-[8px] bg-sky-500/25 text-sky-200 border border-sky-400/40 px-1.5 py-0.5 rounded font-bold">Direct App</span>
            </h4>
            <p className="text-[9px] md:text-[10px] text-white/60 leading-snug mt-0.5 break-words">
              Run GrindBoard directly as your live PC desktop wallpaper with floating Companion &amp; Focus Pill.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto">
          <a
            href={process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || "https://github.com/anandgonaboyina/GrindBoard/releases/latest/download/GrindBoard-Setup.exe"}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 sm:flex-initial px-3 py-1.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white rounded-lg font-bold text-[10px] shadow-sm active:scale-95 transition-all text-center flex justify-center items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>Download .exe</span>
          </a>
          <button
            type="button"
            onClick={() => setIsWallpaperTutorialOpen(true)}
            className="px-2.5 py-1.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white/90 rounded-lg font-bold text-[10px] active:scale-95 transition-all shrink-0 cursor-pointer"
          >
            Details / .msi
          </button>
        </div>
      </div>

      {/* Lock Screen Wallpaper (moved from Preferences — Tauri desktop, synced to app_data_dir() for native sleep) */}
      {isTauriRuntime && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-sky-400/25 shadow-sm shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={lockWallpaperPreviewUrl || '/wallpapers/defaultWallpaper2.jpeg'}
              alt="Lock Screen Wallpaper preview"
              className="w-12 h-9 rounded-lg object-cover border border-white/15 shrink-0"
            />
            <div className="flex flex-col min-w-0">
              <h4 className="text-[11px] md:text-xs font-bold text-sky-200">Lock Screen Wallpaper</h4>
              <p className="text-[9.5px] text-white/55 mt-0.5">
                {lockWallpaperCustom
                  ? 'Using your custom local image (saved in app data for instant zero-WebView sleep display).'
                  : 'Using built-in lightweight static wallpaper for instant low-RAM startup.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <label className="px-3 py-1.5 rounded-lg text-[10px] font-bold bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 cursor-pointer">
              Upload Image
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    await saveWallpaperToDB(STARTUP_LOCK_WALLPAPER_IDB_KEY, file);
                    if (isTauriDesktop()) {
                      await syncLockWallpaperFileToTauri(file, file.name);
                    }
                    setLockWallpaperPreviewUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev);
                      return URL.createObjectURL(file);
                    });
                    const prefs = readStartupLockPrefs();
                    writeStartupLockPrefs({ ...prefs, hasCustomWallpaper: true });
                    setLockWallpaperCustom(true);
                  } catch {}
                }}
              />
            </label>
            {lockWallpaperCustom && (
              <button
                type="button"
                onClick={async () => {
                  await deleteWallpaperFromDB(STARTUP_LOCK_WALLPAPER_IDB_KEY).catch(() => {});
                  if (isTauriDesktop()) {
                    await tauriInvoke('clear_lock_wallpaper').catch(() => {});
                  }
                  setLockWallpaperPreviewUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                  });
                  const prefs = readStartupLockPrefs();
                  writeStartupLockPrefs({ ...prefs, hasCustomWallpaper: false });
                  setLockWallpaperCustom(false);
                }}
                className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-white/10 hover:bg-white/15 border border-white/15 text-white/75 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* Auto-Rotate Wallpapers (Slideshow Rollover) */}
      <div className="flex flex-col gap-2.5 p-3 rounded-xl bg-gradient-to-r from-emerald-950/30 via-teal-950/20 to-cyan-950/20 border border-emerald-500/20 shadow-sm shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0">
              <RefreshCw className={`w-4 h-4 ${isSlideshowEnabled ? 'animate-spin' : ''}`} style={isSlideshowEnabled ? { animationDuration: '6s' } : undefined} />
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="text-[11px] md:text-xs font-bold text-white/95">Auto-Switch Wallpaper Rollover</h4>
                <span className="text-[8px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                  Default: 5 min
                </span>
              </div>
              <p className="text-[9px] md:text-[10px] text-white/55 leading-snug mt-0.5">
                Automatically cycle through your {activePoolCount} available {(isMobileViewport ? customMobileWallpapers.length : customDesktopWallpapers.length) > 0 ? 'custom' : 'built-in'} wallpapers on an interval.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsSlideshowEnabled(!isSlideshowEnabled)}
            aria-label="Toggle Auto-Switch Wallpaper Rollover"
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${isSlideshowEnabled ? 'bg-emerald-500' : 'bg-white/20'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${isSlideshowEnabled ? 'translate-x-4.5' : 'translate-x-1'}`} />
          </button>
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 transition-opacity ${isSlideshowEnabled ? 'opacity-100' : 'opacity-70'}`}>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] text-white/60 font-semibold flex items-center gap-1 mr-1">
              <Clock className="w-3 h-3 text-emerald-400" /> Every:
            </span>
            {presetMinutes.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => {
                  setSlideshowIntervalMins(mins);
                  setIntervalDraft(String(mins));
                }}
                className={`px-2 py-1 rounded-md text-[10px] font-bold transition-all cursor-pointer border ${
                  currentMins === mins
                    ? 'bg-emerald-500/30 border-emerald-400/60 text-emerald-200 shadow-sm'
                    : 'bg-black/30 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                }`}
              >
                {mins}m
              </button>
            ))}
            <div className="flex items-center gap-1 ml-1 bg-black/40 border border-white/15 rounded-md px-1.5 py-0.5">
              <input
                type="number"
                min={1}
                max={1440}
                value={intervalDraft}
                onChange={(e) => {
                  setIntervalDraft(e.target.value);
                  const parsed = parseInt(e.target.value, 10);
                  if (!isNaN(parsed) && parsed >= 1 && parsed <= 1440) {
                    setSlideshowIntervalMins(parsed);
                  }
                }}
                onBlur={() => {
                  const parsed = parseInt(intervalDraft, 10);
                  const clamped = isNaN(parsed) ? 5 : Math.max(1, Math.min(1440, parsed));
                  setSlideshowIntervalMins(clamped);
                  setIntervalDraft(String(clamped));
                }}
                className="w-11 bg-transparent text-[10px] font-bold text-white text-center focus:outline-none"
                title="Custom rollover interval in minutes"
              />
              <span className="text-[9px] text-white/45 font-semibold">min</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => cycleNextWallpaper(isMobileViewport)}
            className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-[10px] font-bold text-white/85 hover:text-white transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            title="Switch to the next available wallpaper right now"
          >
            <RefreshCw className="w-3 h-3 text-emerald-300" /> Switch Now
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-4">
        {/* Desktop Wallpapers */}
        <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3 md:p-4 flex flex-col gap-2.5 shadow-sm">
          <div className="flex items-center justify-between border-b border-white/5 pb-2">
            <h4 className="font-bold text-[11px] md:text-xs text-blue-300 uppercase tracking-wider flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5" /> Desktop
            </h4>
            {customDesktopWallpapers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setConfirmModal({
                    isOpen: true,
                    title: 'Delete All Desktop Wallpapers',
                    message: 'Are you sure you want to delete all custom desktop wallpapers?',
                    isDestructive: true,
                    onConfirm: async () => {
                      for (const url of customDesktopWallpapers) {
                        if (url.startsWith('custom-')) await deleteWallpaperFromDB(url).catch(() => { });
                      }
                      setCustomDesktopWallpapers([]);
                      setActiveDesktopCustomIndex(null);
                    }
                  });
                }}
                className="flex items-center gap-1 text-[9px] px-2 py-1 rounded-md bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors border border-red-500/20 cursor-pointer font-bold"
              >
                <Trash2 className="w-3 h-3" /> Delete All
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 mt-1">
            {customDesktopWallpapers.map((url, i) => (
              <CustomWallpaperPreview
                key={`desktop-wp-${i}`}
                url={url}
                isActive={activeDesktopCustomIndex === i}
                onClick={() => setActiveDesktopCustomIndex(i)}
                onShowAlert={showAlertModal}
                onDelete={async (e: React.MouseEvent) => {
                  e.stopPropagation();
                  setConfirmModal({
                    isOpen: true,
                    title: 'Remove Wallpaper',
                    message: 'Are you sure you want to remove this wallpaper?',
                    isDestructive: true,
                    onConfirm: async () => {
                      const newUrls = [...customDesktopWallpapers];
                      newUrls.splice(i, 1);
                      setCustomDesktopWallpapers(newUrls);
                      if (activeDesktopCustomIndex === i) setActiveDesktopCustomIndex(null);
                      else if (activeDesktopCustomIndex !== null && activeDesktopCustomIndex > i) setActiveDesktopCustomIndex(activeDesktopCustomIndex - 1);
                      if (url.startsWith('custom-')) await deleteWallpaperFromDB(url);
                    }
                  });
                }}
                label={url.startsWith('custom-') ? 'Local File' : (url.split('/').pop() || 'image')}
                aspectClass="aspect-video"
              />
            ))}
          </div>

          {customDesktopWallpapers.length < 8 && (
            <div className="flex gap-2 w-full mt-1">
              <label
                onClick={() => markFilePickerOpen()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-black/40 hover:bg-black/60 border border-white/10 border-dashed rounded-lg text-[9px] md:text-[10px] text-white/60 hover:text-white cursor-pointer transition-colors font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> File
                <input
                  type="file" accept="image/*,video/*" className="hidden"
                  onClick={() => markFilePickerOpen()}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 25 * 1024 * 1024) {
                      showAlertModal('File Too Large', 'Maximum allowed file size is 25MB.');
                      return;
                    }
                    const id = `custom-desktop-${Date.now()}`;
                    await saveWallpaperToDB(id, file);
                    setCustomDesktopWallpapers([...customDesktopWallpapers, id]);
                    if (activeDesktopCustomIndex === null) setActiveDesktopCustomIndex(customDesktopWallpapers.length);
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                onClick={() => {
                  if (!allowCloudUrlWallpaper) {
                    openUpgradeModal('pro');
                    return;
                  }
                  setConfirmModal({
                    isOpen: true, title: 'Add Wallpaper URL', message: 'Enter direct image or video URL (https://...):', isPrompt: true, promptPlaceholder: 'https://...',
                    onConfirm: (url?: string) => {
                      if (url && url.trim().startsWith('http')) {
                        setCustomDesktopWallpapers([...customDesktopWallpapers, url.trim()]);
                        if (activeDesktopCustomIndex === null) setActiveDesktopCustomIndex(customDesktopWallpapers.length);
                      }
                    }
                  });
                }}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 border rounded-lg text-[9px] md:text-[10px] transition-colors font-semibold ${
                  allowCloudUrlWallpaper
                    ? 'bg-black/40 hover:bg-black/60 border-white/10 text-white/60 hover:text-white'
                    : 'bg-sky-500/10 hover:bg-sky-500/20 border-sky-400/35 text-sky-300'
                }`}
              >
                <LinkIcon className="w-3.5 h-3.5" /> {allowCloudUrlWallpaper ? 'URL' : 'PRO URL'}
              </button>
            </div>
          )}
        </div>

        {/* Mobile Wallpapers */}
        <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3 md:p-4 flex flex-col gap-2.5 shadow-sm">
          <div className="flex items-center justify-between border-b border-white/5 pb-2">
            <h4 className="font-bold text-[11px] md:text-xs text-pink-300 uppercase tracking-wider flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5" /> Mobile
            </h4>
            {customMobileWallpapers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setConfirmModal({
                    isOpen: true,
                    title: 'Delete All Mobile Wallpapers',
                    message: 'Are you sure you want to delete all custom mobile wallpapers?',
                    isDestructive: true,
                    onConfirm: async () => {
                      for (const url of customMobileWallpapers) {
                        if (url.startsWith('custom-')) await deleteWallpaperFromDB(url).catch(() => { });
                      }
                      setCustomMobileWallpapers([]);
                      setActiveMobileCustomIndex(null);
                    }
                  });
                }}
                className="flex items-center gap-1 text-[9px] px-2 py-1 rounded-md bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors border border-red-500/20 cursor-pointer font-bold"
              >
                <Trash2 className="w-3 h-3" /> Delete All
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 mt-1">
            {customMobileWallpapers.map((url, i) => (
              <CustomWallpaperPreview
                key={`mobile-wp-${i}`}
                url={url}
                isActive={activeMobileCustomIndex === i}
                onClick={() => setActiveMobileCustomIndex(i)}
                onShowAlert={showAlertModal}
                onDelete={async (e: React.MouseEvent) => {
                  e.stopPropagation();
                  setConfirmModal({
                    isOpen: true,
                    title: 'Remove Wallpaper',
                    message: 'Are you sure you want to remove this wallpaper?',
                    isDestructive: true,
                    onConfirm: async () => {
                      const newUrls = [...customMobileWallpapers];
                      newUrls.splice(i, 1);
                      setCustomMobileWallpapers(newUrls);
                      if (activeMobileCustomIndex === i) setActiveMobileCustomIndex(null);
                      else if (activeMobileCustomIndex !== null && activeMobileCustomIndex > i) setActiveMobileCustomIndex(activeMobileCustomIndex - 1);
                      if (url.startsWith('custom-')) await deleteWallpaperFromDB(url);
                    }
                  });
                }}
                label={url.startsWith('custom-') ? 'Local File' : (url.split('/').pop() || 'image')}
                aspectClass="aspect-[9/16]"
              />
            ))}
          </div>

          {customMobileWallpapers.length < 8 && (
            <div className="flex gap-2 w-full mt-1">
              <label
                onClick={() => markFilePickerOpen()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-black/40 hover:bg-black/60 border border-white/10 border-dashed rounded-lg text-[9px] md:text-[10px] text-white/60 hover:text-white cursor-pointer transition-colors font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> File
                <input
                  type="file" accept="image/*,video/*" className="hidden"
                  onClick={() => markFilePickerOpen()}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 25 * 1024 * 1024) {
                      showAlertModal('File Too Large', 'Maximum allowed file size is 25MB.');
                      return;
                    }
                    const id = `custom-mobile-${Date.now()}`;
                    await saveWallpaperToDB(id, file);
                    setCustomMobileWallpapers([...customMobileWallpapers, id]);
                    if (activeMobileCustomIndex === null) setActiveMobileCustomIndex(customMobileWallpapers.length);
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                onClick={() => {
                  setConfirmModal({
                    isOpen: true, title: 'Add Wallpaper URL', message: 'Enter direct image or video URL (https://...):', isPrompt: true, promptPlaceholder: 'https://...',
                    onConfirm: (url?: string) => {
                      if (url && url.trim().startsWith('http')) {
                        setCustomMobileWallpapers([...customMobileWallpapers, url.trim()]);
                        if (activeMobileCustomIndex === null) setActiveMobileCustomIndex(customMobileWallpapers.length);
                      }
                    }
                  });
                }}
                className="flex items-center justify-center gap-1.5 px-3 py-2 bg-black/40 hover:bg-black/60 border border-white/10 rounded-lg text-[9px] md:text-[10px] text-white/60 hover:text-white transition-colors font-semibold"
              >
                <LinkIcon className="w-3.5 h-3.5" /> URL
              </button>
            </div>
          )}
          
        </div>
      </div>

      {/* Reset selection */}
      {(activeDesktopCustomIndex !== null || activeMobileCustomIndex !== null) && (
        <div className="flex justify-center mt-2">
          <button
            onClick={() => {
              setActiveDesktopCustomIndex(null);
              setActiveMobileCustomIndex(null);
            }}
            className="px-4 py-2 bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/20 rounded-lg text-[10px] md:text-[11px] font-bold transition-all shadow-sm flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" /> Clear Active Selections
          </button>
        </div>
      )}
    </div>
  );
});