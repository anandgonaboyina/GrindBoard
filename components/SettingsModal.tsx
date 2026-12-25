'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  Menu, X, Settings as SettingsIcon, Sliders, Monitor, MonitorPlay,
  RefreshCw, MessageSquare, Bell, EyeOff, Database, Globe,
  BookOpen, Info, Newspaper, Loader2, Crown, Sparkles, Download
} from 'lucide-react';
import { useBillingStore } from '@/store/billingStore';
import { ensureGlobalFilePickerListeners, isFilePickerActive } from '@/lib/filePickerGuard';
import { broadcastOverlayMessage, isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { triggerInstantSave } from '@/store/dashboardStore/sync';

// Global Modals
import ConnectTab from '@/components/settings/ConnectTab';
import UserManualModal from './UserManualModal';
import ScrollableWithArrows from './ScrollableWithArrows';
import ConfirmationModal from './ConfirmationModal';
import WallpaperTutorialModal from './WallpaperTutorialModal';

// Subcomponents
import PreferencesTab from './settings/PreferencesTab';
import WindowsTab from './settings/WindowsTab';
import CompanionTab from './settings/CompanionTab';
import SoundTab from './settings/SoundTab';
import FocusPeekTab from './settings/FocusPeekTab';
import WallpaperTab from './settings/WallpaperTab';
import DataBackupTab from './settings/DataBackupTab';
import QuotesTab from './settings/QuotesTab';
import AboutTab from './settings/AboutTab';
import { getInstalledAppVersion, type UpdateCheckDetail } from './StartupUpdateChecker';
import pkgJson from '@/package.json';

const TAB_LABELS: Record<string, string> = {
  preferences: 'Preferences',
  windows: 'Windows',
  companion: 'Companion',
  wallpaper: 'Wallpapers',
  quotes: 'Quote Settings',
  sound: 'Alarms & Audio',
  focus: 'Focus / Peek',
  data: 'Data & Backup',
  connect: 'Connect & Ranks',
  update: 'Update App',
  about: 'About Developer',
};

const TAB_INFO_KEY: Record<string, string> = {
  preferences: 'preferences',
  sound: 'sound',
  focus: 'panic',
  wallpaper: 'wallpapers',
  data: 'backup',
};

export default function SettingsModal() {
  const {
    settingsActiveTab,
    setSettingsActiveTab,
    isSettingsOpen,
    toggleSettings,
    connectInitialTab,
    hasUnreadNews,
  } = useDashboardStore();

  const modalCardRef = useRef<HTMLDivElement>(null);

  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isWallpaperTutorialOpen, setIsWallpaperTutorialOpen] = useState(false);
  const [isUserManualOpen, setIsUserManualOpen] = useState(false);
  const [infoModalKey, setInfoModalKey] = useState<string | null>(null);
  const [isRedirectingToRegister, setIsRedirectingToRegister] = useState(false);
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const [appVersion, setAppVersion] = useState(pkgJson.version);
  const [updateCheckState, setUpdateCheckState] = useState<UpdateCheckDetail | null>(null);
  const settingsUpdateHandleRef = useRef<{ version: string; body?: string; downloadAndInstall: (onEvent?: (ev: any) => void) => Promise<void> } | null>(null);
  const [settingsInstalling, setSettingsInstalling] = useState(false);
  const [settingsInstallPct, setSettingsInstallPct] = useState<number | null>(null);
  const [settingsInstallNote, setSettingsInstallNote] = useState('');

  const handleSettingsCheckUpdate = async () => {
    if (!isTauriDesktop() || updateCheckState?.status === 'checking') return;
    const ver = await getInstalledAppVersion();
    setAppVersion(ver);
    setUpdateCheckState({ status: 'checking', currentVersion: ver });
    setSettingsInstallNote('');
    void tauriInvoke('log_updater_event', { line: `[updater] checking v${ver} (settings)` }).catch(() => {});
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const result = await Promise.race([
        check({ timeout: 8000 }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Update check timed out')), 10000)),
      ]);
      if (result && typeof result.version === 'string') {
        settingsUpdateHandleRef.current = result as unknown as { version: string; body?: string; downloadAndInstall: (onEvent?: (ev: any) => void) => Promise<void> };
        void tauriInvoke('log_updater_event', { line: `[updater] available v${result.version} (settings)` }).catch(() => {});
        setUpdateCheckState({
          status: 'available',
          currentVersion: ver,
          version: result.version,
          body: typeof result.body === 'string' ? result.body : undefined,
        });
      } else {
        settingsUpdateHandleRef.current = null;
        void tauriInvoke('log_updater_event', { line: `[updater] up-to-date (v${ver}, settings)` }).catch(() => {});
        setUpdateCheckState({ status: 'up-to-date', currentVersion: ver, version: ver });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      void tauriInvoke('log_updater_event', { line: `[updater] error (settings): ${msg}` }).catch(() => {});
      setUpdateCheckState({ status: 'error', currentVersion: ver, message: msg });
    }
  };

  const handleSettingsInstallUpdate = async () => {
    const active = settingsUpdateHandleRef.current;
    if (!active || settingsInstalling) return;
    setSettingsInstalling(true);
    setSettingsInstallPct(0);
    setSettingsInstallNote('Downloading update…');
    let downloaded = 0;
    let total = 0;
    try {
      await active.downloadAndInstall((event: any) => {
        if (!event || !event.event) return;
        if (event.event === 'Started') {
          total = Number(event.data?.contentLength) || 0;
          setSettingsInstallPct(0);
        } else if (event.event === 'Progress') {
          downloaded += Number(event.data?.chunkLength) || 0;
          if (total > 0) setSettingsInstallPct(Math.min(100, Math.round((downloaded / total) * 100)));
        } else if (event.event === 'Finished') {
          setSettingsInstallPct(100);
          setSettingsInstallNote('Launching installer… GrindBoard will restart briefly.');
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSettingsInstalling(false);
      setSettingsInstallNote(`Download failed: ${msg}`);
    }
  };
  useEffect(() => {
    const dt = isTauriDesktop();
    setIsDesktopApp(dt);
    if (dt) {
      void getInstalledAppVersion().then(setAppVersion);
    }
    const onResult = (ev: Event) => {
      const detail = (ev as CustomEvent<UpdateCheckDetail>).detail;
      if (detail) {
        setUpdateCheckState(detail);
        if (detail.currentVersion) setAppVersion(detail.currentVersion);
      }
    };
    window.addEventListener('grindboard-update-check-result', onResult);
    return () => window.removeEventListener('grindboard-update-check-result', onResult);
  }, []);
  const isDemoUser = useDashboardStore((s) => s.isDemoMode);
  const billingEntitlement = useBillingStore((s) => s.userEntitlement);
  const fetchBillingPlans = useBillingStore((s) => s.fetchBillingPlans);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);
  useEffect(() => {
    if (isSettingsOpen && !isDemoUser) {
      void fetchBillingPlans();
    }
  }, [isSettingsOpen, isDemoUser, fetchBillingPlans]);
  useEffect(() => {
  if (isSettingsOpen) {
    if (connectInitialTab) {
      setSettingsActiveTab('connect');
      setIsMobileDrawerOpen(false);
    } else {
      setIsMobileDrawerOpen(true);
    }
  }
}, [isSettingsOpen, connectInitialTab, setSettingsActiveTab]);

  // Global Confirmation Modal State
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    requireText?: string;
    isDestructive?: boolean;
    isPrompt?: boolean;
    promptPlaceholder?: string;
    confirmText?: string;
    cancelText?: string;
    hideCancel?: boolean;
    onConfirm: (val?: string) => void;
    onCancel?: () => void;
  }>({ isOpen: false, title: '', message: '', onConfirm: () => {} });

  const showAlertModal = (title: string, message: React.ReactNode, onConfirm?: () => void) => {
    setConfirmModal({
      isOpen: true,
      title,
      message,
      confirmText: 'Done',
      hideCancel: true,
      onConfirm: () => {
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        if (onConfirm) onConfirm();
      },
    });
  };

  const handleRefreshApp = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isRefreshing) return;
    setIsRefreshing(true);

    if (isTauriDesktop()) {
      const reloaded = await tauriInvoke<void>('reload_grindboard');
      if (reloaded !== null) {
        return;
      }
    }

    try {
      if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
        await Promise.race([
          navigator.serviceWorker.getRegistrations().then((regs) =>
            Promise.all(regs.map((reg) => reg.update().catch(() => {}))),
          ),
          new Promise<void>((resolve) => setTimeout(resolve, 400)),
        ]);
      }
    } catch (err) {
      console.warn('ServiceWorker refresh error:', err);
    }

    try {
      window.location.reload();
    } catch {
      window.location.replace(
        window.location.origin + window.location.pathname + '?r=' + Date.now(),
      );
    }

    setTimeout(() => {
      window.location.replace(
        window.location.origin + window.location.pathname + '?refresh=' + Date.now(),
      );
    }, 600);
  };

  useEffect(() => {
    if (isSettingsOpen && connectInitialTab) {
      setSettingsActiveTab('connect');
      setIsMobileDrawerOpen(false);
    }
  }, [isSettingsOpen, connectInitialTab, setSettingsActiveTab]);

  // Close when clicking outside modal card (unless a child modal is open)
  useEffect(() => {
    if (!isSettingsOpen) return;
    ensureGlobalFilePickerListeners();

    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (isFilePickerActive() || confirmModal.isOpen || infoModalKey || isUserManualOpen || isWallpaperTutorialOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (modalCardRef.current && modalCardRef.current.contains(target)) return;
      // Do not close Settings when interacting with any portaled modal (e.g. ConnectTab / ProfileTab / WallpaperTutorialModal)
      if (
        target.closest('[data-confirmation-modal="true"]') ||
        target.closest('[data-portal-modal="true"]') ||
        target.closest('[data-companion-trigger="true"]')
      ) {
        return;
      }
      if (target.closest('[data-tour="settings-btn"]') || target.closest('[data-settings-toggle]')) return;

      setIsMobileDrawerOpen(false);
      toggleSettings();
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [isSettingsOpen, confirmModal.isOpen, infoModalKey, isUserManualOpen, isWallpaperTutorialOpen, toggleSettings]);

  const handleTabClick = (tab: string) => {
    setSettingsActiveTab(tab as any);
    setIsMobileDrawerOpen(false);
  };

  const SETTINGS_INFO: Record<string, { title: string; content: React.ReactNode }> = {
    preferences: {
      title: 'General Preferences',
      content: (
        <div className="space-y-3 text-sm text-white/80 pb-2">
          <h4 className="font-bold text-white text-[13px]">Widget Visibility</h4>
          <p className="text-[11px] leading-relaxed">
            Customize your workspace by toggling any widget on or off. Hidden widgets are completely removed from the dashboard, giving you a cleaner view when you want fewer distractions.
          </p>
          <h4 className="font-bold text-white text-[13px]">Widget Drag Locking</h4>
          <p className="text-[11px] leading-relaxed">
            When unlocked, all widgets can be freely dragged anywhere on the screen. Toggle the lock for specific widgets to freeze them in place so they aren&apos;t accidentally moved. If your layout gets messy, use the &apos;Reset Default Positions&apos; button to snap everything back to their original layout.
          </p>
          <h4 className="font-bold text-white text-[13px]">Display Options</h4>
          <p className="text-[11px] leading-relaxed mb-1">
            <strong>24-Hour Clock:</strong> Toggle the big dashboard clock between a standard 12-hour AM/PM format and a 24-hour military time format.
          </p>
          <p className="text-[11px] leading-relaxed">
            <strong>Deadline Alert Days:</strong> Configure how many days in advance the dashboard should warn you about an upcoming deadline on your calendar. If a deadline falls within this threshold, a prominent red warning banner will appear automatically when you open the app.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Widget Drag Controls</h4>
          <p className="text-[11px] leading-relaxed">
            Many widgets can be controlled using swipe gestures instead of buttons for a faster experience:
          </p>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Countdowns:</strong> Swipe left or right on the widget to switch between your countdowns. Swipe <strong>UP</strong> directly on the widget to close/hide it. You can also do a right or left swipe on the top Focus Pill to toggle the Countdowns widget open or closed.</li>
            <li><strong>Calendar:</strong> Swipe left or right near top-left edge on screen to show or hide calendar quickly without calendar button. You can hide it from settings if you want.</li>
            <li><strong>Task Manager:</strong> Swipe left or right near top-right edge on screen to show or hide the tasks quickly without calendar button. You can hide it from settings if you want.</li>
            <li><strong>Menus &amp; Modals:</strong> You can use mouse click and drag (or swipe on touch screens) to close or navigate the Settings side menu.</li>
            <li><strong>Edge Panels:</strong> The Right Toolbar hides at the screen edges. Click or hover the exposed edge to expand them. Swipe right on the Toolbar to hide it.</li>
          </ul>
        </div>
      ),
    },
    sound: {
      title: 'Alarms & Audio',
      content: (
        <div className="space-y-3 text-sm text-white/80 pb-2">
          <p className="text-[11px] leading-relaxed">
            Configure the behavior of alarms when your Focus Timer finishes its countdown.
          </p>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Enable Alarm Sound:</strong> Triggers your selected audio ringtone when the timer finishes.</li>
            <li><strong>Enable Device Vibrate:</strong> Specifically for mobile devices, physically vibrates the phone when the timer ends.</li>
            <li><strong>Auto Stop Timer:</strong> A slider that controls how long the alarm is allowed to ring before it automatically silences itself (ranging from 5 seconds to 2 minutes).</li>
            <li><strong>Select Alarm Sound:</strong> Pick from a list of curated ringtone options.</li>
          </ul>
          <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg mt-4">
            <h4 className="font-bold text-blue-300 mb-1 text-[12px]">Background Alarm via MacroDroid (Android)</h4>
            <p className="text-[10px] mb-2 leading-relaxed">
              Because mobile operating systems aggressively suspend background web apps, your browser may fail to continuously play a looping alarm sound if you lock your screen or minimize the app. To bypass this and guarantee a full, blaring alarm, you can use the free automation app <strong>MacroDroid</strong> to intercept the app&apos;s push notification and trigger a native alarm.
            </p>
            <p className="text-[10px] mb-1 font-bold text-white">MacroDroid &quot;Notification Present&quot; Triggers to watch for:</p>
            <ul className="list-disc pl-4 text-[10px] space-y-1.5 font-mono">
              <li className="text-pink-300 break-words leading-tight">
                PWA_ALARM_RING_VIBRATE
                <span className="font-sans text-white/80 block mt-0.5">Use this exact text if you have BOTH sound and vibration enabled in these settings.</span>
              </li>
              <li className="text-pink-300 break-words leading-tight">
                PWA_ALARM_RING
                <span className="font-sans text-white/80 block mt-0.5">Use this exact text if you ONLY have sound enabled.</span>
              </li>
              <li className="text-pink-300 break-words leading-tight">
                PWA_ALARM_VIBRATE
                <span className="font-sans text-white/80 block mt-0.5">Use this exact text if you ONLY have vibration enabled.</span>
              </li>
              <li className="text-pink-300 break-words leading-tight">
                PWA_ALARM_TRIGGER
                <span className="font-sans text-white/80 block mt-0.5">A fallback title just in case.</span>
              </li>
            </ul>
          </div>
        </div>
      ),
    },
    panic: {
      title: 'Focus / Peek Mode',
      content: (
        <div className="space-y-3 text-sm text-white/80 pb-2">
          <p className="text-[11px] leading-relaxed">
            Configure how to instantly hide your dashboard or specific widgets.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Desktop Controls</h4>
          <p className="text-[11px] leading-relaxed">
            On Desktop, there is no Eye icon. Instead, you use Keyboard Shortcuts (configured below) or simply click on the <strong>Today Focus top pill</strong> to toggle your hidden state. You can set separate shortcuts for <strong>Focus Mode</strong> (hides only selected widgets) and <strong>Peek Mode</strong> (hides everything).
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Mobile Controls</h4>
          <p className="text-[11px] leading-relaxed">
            On Mobile, use the <strong>👁️ Eye icon</strong> on the right side of the screen. Tap the Eye icon to hide all and click on the same place to bring everything back. You can configure this icon below to act as either a Peek button (hide all) or a Focus button (hide selected).
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Peek Actions</h4>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Hide UI:</strong> Makes all widgets instantly disappear, leaving a blank screen.</li>
          </ul>
        </div>
      ),
    },
    wallpapers: {
      title: 'Wallpapers',
      content: (
        <div className="space-y-3 text-sm text-white/80 pb-2">
          <h4 className="font-bold text-white text-[13px]">Built-in Wallpapers</h4>
          <p className="text-[11px] leading-relaxed">
            Choose from a curated selection of static images and animated video backgrounds. Click any thumbnail to apply it instantly.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Custom URL Wallpapers</h4>
          <p className="text-[11px] leading-relaxed">
            You can add your own custom images or video loops (like .mp4 or .webm) by pasting a direct URL to the file.
          </p>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Desktop vs Mobile:</strong> The app stores up to 4 custom wallpapers specifically for your Desktop, and 4 completely separate ones for your Mobile device. This ensures your phone gets appropriately sized vertical backgrounds while your PC gets widescreen ones.</li>
            <li><strong>Selection:</strong> The currently active custom wallpaper will have a checkmark on it.</li>
            <li><strong>Removal:</strong> Click the trash can icon on any custom wallpaper to delete it and free up one of your 4 slots.</li>
          </ul>
        </div>
      ),
    },
    backup: {
      title: 'Data & Backup',
      content: (
        <div className="space-y-3 text-sm text-white/80 pb-2">
          <p className="text-[11px] leading-relaxed">
            Your data automatically syncs to the cloud in real-time. You can also manage offline backups, restore data, or clear history here.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Cloud Real-Time Sync</h4>
          <p className="text-[11px] leading-relaxed">
            All changes (tasks, focus logs, timetable, daily routines, settings) are continuously saved to your account in the cloud. Logging in on any device restores your full data.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Export Data (.json)</h4>
          <p className="text-[11px] leading-relaxed">
            Downloads a complete <code>.json</code> backup file containing your entire history, tasks, roadmap, calendar deadlines, notes, and preferences.
          </p>
          <h4 className="font-bold text-white text-[13px] mt-2">Import Data (.json)</h4>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Merge:</strong> Upload a backup file and safely combine it with your existing data without losing anything.</li>
            <li><strong>Overwrite:</strong> Replaces your current dashboard data entirely with the backup file contents.</li>
          </ul>
          <h4 className="font-bold text-white text-[13px] mt-2">Reset &amp; Data Clearing</h4>
          <ul className="list-disc pl-4 space-y-1 text-[11px]">
            <li><strong>Reset Timetable:</strong> Resets your weekly schedule and custom slot colors back to defaults.</li>
            <li><strong>Factory Reset Profile:</strong> Permanently wipes all local and cloud tasks, notes, history, and settings (requires typing <em>delete all</em>).</li>
          </ul>
        </div>
      ),
    },
  };

  if (!isSettingsOpen) return null;

  const activeInfoKey = TAB_INFO_KEY[settingsActiveTab];

  // Shared sidebar navigation content for both Desktop Sidebar and Mobile Slide-Over Drawer
  const renderSidebarContent = (isMobileDrawer = false) => (
    <>
      <div className="p-3 md:p-4 border-b border-slate-800 bg-[#0f172a] flex justify-between items-center shrink-0">
        <h2 className="text-sm md:text-base font-black uppercase tracking-wider text-white flex items-center gap-2">
          <SettingsIcon className="text-blue-400 w-4 h-4" /> Settings
        </h2>
        {isMobileDrawer && (
          <button
            onClick={() => setIsMobileDrawerOpen(false)}
            className="p-1.5 rounded-lg transition-colors text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Close Menu"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="relative flex-1 overflow-hidden flex flex-col">
        <ScrollableWithArrows className="flex-1 p-2.5 flex flex-col gap-1.5 pb-6 custom-scrollbar">
          <button
            onClick={() => handleTabClick('preferences')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'preferences'
                ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <Sliders className="w-4 h-4 shrink-0" /> Preferences
          </button>

          {isDesktopApp && (
            <button
              onClick={() => handleTabClick('windows')}
              className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
                settingsActiveTab === 'windows'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <Monitor className="w-4 h-4 shrink-0" /> Windows
            </button>
          )}

          <button
            onClick={() => handleTabClick('companion')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'companion'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" /> Companion
          </button>

          <button
            onClick={() => handleTabClick('wallpaper')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'wallpaper'
                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <MonitorPlay className="w-4 h-4 shrink-0" /> Wallpapers
          </button>

          <button
            onClick={() => handleTabClick('quotes')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'quotes'
                ? 'bg-pink-500/20 text-pink-300 border border-pink-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" /> Quotes Settings
          </button>

          <button
            onClick={() => handleTabClick('sound')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'sound'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <Bell className="w-4 h-4 shrink-0" /> Alarms &amp; Audio
          </button>

          <button
            onClick={() => handleTabClick('focus')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'focus'
                ? 'bg-red-500/20 text-red-300 border border-red-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <EyeOff className="w-4 h-4 shrink-0" /> Focus / Peek
          </button>

          <button
            onClick={() => handleTabClick('data')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'data'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shadow-sm'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <Database className="w-4 h-4 shrink-0" /> Data &amp; Backup
          </button>

          <button
            onClick={() => handleTabClick('connect')}
            className={`flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
              settingsActiveTab === 'connect'
                ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30 shadow-[0_0_15px_rgba(59,130,246,0.2)]'
                : 'text-slate-400 hover:bg-white/5 hover:text-white border border-transparent'
            }`}
          >
            <Globe className={`w-4 h-4 shrink-0 ${settingsActiveTab === 'connect' ? 'text-blue-400 animate-pulse' : ''}`} /> Connect &amp; Ranks
          </button>

          <div className="my-1.5 border-t border-slate-800" />

          {isDesktopApp && (
            <button
              type="button"
              onClick={() => handleTabClick('update')}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 rounded-xl transition-all text-xs font-bold ${
                settingsActiveTab === 'update'
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40 shadow-sm'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Download className={`w-4 h-4 shrink-0 ${updateCheckState?.status === 'available' ? 'text-emerald-400 animate-bounce' : 'text-sky-400'}`} />
                Update App
              </span>
              <span className="text-[10px] font-mono text-white/50">v{appVersion}</span>
            </button>
          )}

          <button
            onClick={() => handleTabClick('about')}
            className={`relative overflow-hidden group flex flex-row w-full items-center gap-2.5 px-2.5 py-2 rounded-xl transition-all ${
              settingsActiveTab === 'about'
                ? 'bg-gradient-to-br from-blue-500/20 to-purple-500/20 text-white border border-blue-500/30 shadow-lg'
                : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white border border-white/5'
            }`}
          >
            <div
              className="absolute top-0 bottom-0 w-[200%] bg-gradient-to-r from-transparent via-white/20 to-transparent pointer-events-none glass-sweep-anim"
              style={{ left: '-100%' }}
            />
            <img
              src="/branding/author.jpeg"
              alt="Developer"
              className="w-12 h-12 md:w-16 md:h-16 rounded-full object-cover shadow-sm border border-white/30 shrink-0"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <div className="flex flex-col items-start text-left min-w-0">
              <p className="text-[9px] md:text-[12px] text-yellow-300 font-bold">[Suggestions / Bugs?]</p>
              <span className="text-xs md:text-[16px] font-bold text-white/95 truncate">Anand Kumar </span>
              <span className="text-[9px] text-blue-300 font-bold uppercase tracking-wider">About Developer</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsMobileDrawerOpen(false);
              if (typeof window !== 'undefined') triggerInstantSave();
              useDashboardStore.setState({ isSettingsOpen: false, isNewsOpen: true });
              if (isTauriDesktop()) {
                broadcastOverlayMessage({ type: 'OPEN_NEWS' });
              }
            }}
            className="flex relative w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold text-slate-400 hover:bg-white/5 hover:text-white border border-transparent"
          >
            <div className="relative">
              <Newspaper className="w-4 h-4 text-blue-400 shrink-0" />
              {hasUnreadNews && (
                <span className="absolute -top-1 -right-1.5 w-1.5 h-1.5 bg-blue-500 rounded-full animate-pulse shadow-[0_0_5px_rgba(59,130,246,0.8)] z-10" />
              )}
            </div>
            What&apos;s New
          </button>

          <button
            onClick={() => {
              setIsMobileDrawerOpen(false);
              setIsUserManualOpen(true);
            }}
            className="flex w-full items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-xs font-bold text-slate-400 hover:bg-white/5 hover:text-white border border-transparent"
          >
            <BookOpen className="w-4 h-4 text-blue-400 shrink-0" /> User Manual
          </button>
        </ScrollableWithArrows>
      </div>
    </>
  );

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 pointer-events-none bg-transparent animate-in fade-in duration-200">
      <style
        dangerouslySetInnerHTML={{
          __html: `
          @keyframes continuous-glass-sweep {
            0% { left: -100%; }
            100% { left: 200%; }
          }
          .glass-sweep-anim {
            animation: continuous-glass-sweep 3s infinite cubic-bezier(0.4, 0, 0.2, 1);
          }
          .custom-scrollbar::-webkit-scrollbar {
            width: 4px;
          }
          .custom-scrollbar::-webkit-scrollbar-thumb {
            background: rgba(255,255,255,0.2);
            border-radius: 4px;
          }
        `,
        }}
      />

      {/* Main Fixed-Size Settings Modal Card */}
      <div
        ref={modalCardRef}
        data-overlay-interactive="true"
        className="pointer-events-auto relative w-full max-w-6xl h-[85vh] md:h-[88vh] flex flex-col md:flex-row rounded-2xl md:rounded-3xl bg-[#0f172a] border border-slate-700/90 overflow-hidden text-white animate-in zoom-in-95 fade-in duration-200"
      >
        {/* Desktop Left Sidebar */}
        <div className="hidden md:flex relative w-64 lg:w-72 shrink-0 h-full bg-[#090e17] border-r border-slate-800 flex-col">
          {renderSidebarContent(false)}
        </div>

        {/* Mobile Slide-Over Drawer (Exact same height as Settings Modal Card via absolute inset-0) */}
        {isMobileDrawerOpen && (
          <div className="md:hidden absolute inset-0 z-40 flex">
            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
              onClick={() => setIsMobileDrawerOpen(false)}
            />
            <div className="relative z-10 w-64 max-w-[82%] h-full flex flex-col bg-[#090e17] border-r border-slate-800 shadow-2xl animate-in slide-in-from-left duration-200">
              {renderSidebarContent(true)}
            </div>
          </div>
        )}

        {/* Right / Main Content Pane */}
        <div className="flex-1 flex flex-col relative min-h-0 w-full bg-[#0f172a]">
          {/* Top Header */}
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-800 bg-[#0f172a] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {/* Mobile 3-Horizontal-Lines Menu Button */}
              <button
                onClick={() => setIsMobileDrawerOpen(true)}
                title="Switch Settings Category"
                className="md:hidden p-1.5 rounded-lg transition-colors shrink-0 hover:bg-slate-800 text-slate-200 active:scale-95"
              >
                <Menu className="w-5 h-5" />
              </button>

              <span className="hidden sm:inline-block shrink-0 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400">
                Settings
              </span>

              <h2 className="text-sm sm:text-base font-bold tracking-wide text-white truncate">
                {TAB_LABELS[settingsActiveTab] || 'Dashboard Settings'}
              </h2>

              {activeInfoKey && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setInfoModalKey(activeInfoKey);
                  }}
                  className="p-1 text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 rounded-full transition-colors shrink-0 active:scale-95"
                  title="View Section Info"
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!isDemoUser && (
                <button
                  type="button"
                  onClick={() => openUpgradeModal('pro')}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-300 font-bold text-[10px] sm:text-xs transition-colors whitespace-nowrap cursor-pointer"
                  title="View & Upgrade GrindBoard Plans"
                >
                  <Crown className="w-3.5 h-3.5 text-sky-400" />
                  <span className="uppercase">{billingEntitlement.effectivePlan}</span>
                </button>
              )}
              {isDemoUser && (
                <button
                  disabled={isRedirectingToRegister}
                  onClick={() => {
                    setIsRedirectingToRegister(true);
                    import('@/lib/authLogout').then(({ performSignOut }) => {
                      void performSignOut('/?mode=register');
                    });
                  }}
                  className={`flex items-center gap-1 md:gap-1.5 px-2.5 py-1.5 ${
                    isRedirectingToRegister
                      ? 'bg-indigo-700 opacity-70'
                      : 'bg-indigo-500 hover:bg-indigo-600 animate-pulse'
                  } text-white font-bold text-[10px] sm:text-xs rounded-lg transition-colors border border-indigo-400 shadow-sm whitespace-nowrap active:scale-95`}
                >
                  {isRedirectingToRegister ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" /> Wait...
                    </>
                  ) : (
                    'Register Now'
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleRefreshApp}
                disabled={isRefreshing}
                className="group flex flex-row items-center justify-center gap-1.5 px-2.5 py-1.5 hover:bg-blue-500/20 hover:border-blue-500/50 active:scale-95 rounded-lg transition-all border border-slate-700 bg-slate-800/60 shrink-0 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                title="Refresh the app to apply changes or fix wallpaper bugs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-blue-400 shrink-0 ${
                    isRefreshing ? 'animate-spin' : 'group-hover:rotate-180 transition-transform duration-500'
                  }`}
                />
                <span className="hidden sm:inline text-[11px] font-bold text-slate-200 leading-none whitespace-nowrap">
                  {isRefreshing ? 'Refreshing...' : 'Refresh App'}
                </span>
              </button>

              <button
                onClick={() => {
                  setIsMobileDrawerOpen(false);
                  toggleSettings();
                }}
                title="Close Settings"
                className="p-1.5 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white active:scale-95"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>

          {/* Scrollable Settings Tab Body */}
          <div className="relative flex-1 overflow-hidden flex flex-col min-h-0">
            <ScrollableWithArrows className="flex-1 p-3 sm:p-5 pb-10 h-full custom-scrollbar">
              {settingsActiveTab === 'connect' && <ConnectTab />}
              {settingsActiveTab === 'update' && isDesktopApp && (
                <div className="min-h-full w-full flex items-center justify-center p-4">
                  <div className="w-full max-w-md rounded-2xl border border-sky-400/35 bg-[#0b1220]/90 p-6 flex flex-col items-center text-center gap-4 shadow-2xl">
                    <div className="w-14 h-14 rounded-2xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-300 shadow-inner">
                      <Download className="w-7 h-7" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-lg font-extrabold text-white">Desktop App Updates</h3>
                      <p className="text-xs text-white/60">
                        Installed version: <span className="font-mono font-bold text-sky-300">v{appVersion}</span>
                      </p>
                    </div>

                    {updateCheckState?.status === 'up-to-date' && (
                      <div className="w-full rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200 font-medium">
                        You&apos;re up to date on <strong>v{appVersion}</strong>.
                      </div>
                    )}
                    {updateCheckState?.status === 'available' && (
                      <div className="w-full rounded-xl border border-amber-400/35 bg-amber-500/10 p-3.5 flex flex-col gap-2.5 text-left">
                        <div className="text-xs font-bold text-amber-200 text-center">
                          New version available: v{appVersion} → v{updateCheckState.version}
                        </div>
                        {updateCheckState.body && (
                          <div className="max-h-28 overflow-y-auto rounded-lg bg-black/40 border border-white/10 p-2.5 text-[11px] text-white/80 whitespace-pre-wrap leading-relaxed">
                            {updateCheckState.body}
                          </div>
                        )}
                      </div>
                    )}
                    {updateCheckState?.status === 'error' && (
                      <div className="w-full rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200 break-words">
                        {updateCheckState.message || 'Offline or unreachable'}
                      </div>
                    )}

                    {(settingsInstalling || settingsInstallNote) && (
                      <div className="w-full flex flex-col gap-1.5">
                        <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-sky-400 to-indigo-400 transition-all duration-200"
                            style={{ width: `${settingsInstallPct ?? 0}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-white/70">
                          <span>{settingsInstallNote}</span>
                          {settingsInstallPct !== null && <span className="font-mono">{settingsInstallPct}%</span>}
                        </div>
                      </div>
                    )}

                    <div className="w-full flex flex-col gap-2 pt-1">
                      {updateCheckState?.status === 'available' ? (
                        <button
                          type="button"
                          disabled={settingsInstalling}
                          onClick={() => { void handleSettingsInstallUpdate(); }}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs px-4 py-2.5 cursor-pointer disabled:opacity-60"
                        >
                          <Download className="w-4 h-4" />
                          <span>{settingsInstalling ? 'Downloading & Installing…' : `Download & Install v${updateCheckState.version}`}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={updateCheckState?.status === 'checking'}
                          onClick={() => { void handleSettingsCheckUpdate(); }}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs px-4 py-2.5 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-4 h-4 ${updateCheckState?.status === 'checking' ? 'animate-spin' : ''}`} />
                          <span>{updateCheckState?.status === 'checking' ? 'Checking…' : 'Check for Updates'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {settingsActiveTab === 'preferences' && (
                <PreferencesTab
                  setInfoModalKey={setInfoModalKey}
                  setIsWallpaperTutorialOpen={setIsWallpaperTutorialOpen}
                />
              )}
              {settingsActiveTab === 'companion' && <CompanionTab />}
              {settingsActiveTab === 'sound' && (
                <SoundTab
                  setInfoModalKey={setInfoModalKey}
                  showAlertModal={showAlertModal}
                />
              )}
              {settingsActiveTab === 'windows' && isDesktopApp && (
                <WindowsTab setIsWallpaperTutorialOpen={setIsWallpaperTutorialOpen} />
              )}
              {settingsActiveTab === 'quotes' && (
                <QuotesTab showAlertModal={showAlertModal} />
              )}
              {settingsActiveTab === 'wallpaper' && (
                <WallpaperTab
                  setConfirmModal={setConfirmModal}
                  showAlertModal={showAlertModal}
                  setIsWallpaperTutorialOpen={setIsWallpaperTutorialOpen}
                />
              )}
              {settingsActiveTab === 'focus' && (
                <FocusPeekTab
                  setConfirmModal={setConfirmModal}
                  setInfoModalKey={setInfoModalKey}
                  showAlertModal={showAlertModal}
                />
              )}
              {settingsActiveTab === 'data' && (
                <DataBackupTab
                  setInfoModalKey={setInfoModalKey}
                  showAlertModal={showAlertModal}
                  setConfirmModal={setConfirmModal}
                />
              )}
              {settingsActiveTab === 'about' && <AboutTab />}
            </ScrollableWithArrows>
          </div>
        </div>
      </div>

      {/* User Manual Modal */}
      <UserManualModal isOpen={isUserManualOpen} onClose={() => setIsUserManualOpen(false)} />

      {/* Section Info Modal */}
      {infoModalKey && SETTINGS_INFO[infoModalKey] && (
        <div data-portal-modal="true" className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center p-4 bg-transparent">
          <div data-overlay-interactive="true" className="bg-[#0f172a] border border-slate-700 ring-1 ring-white/10 rounded-2xl w-full max-w-md flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center p-4 border-b border-slate-800 bg-[#090e17]">
              <h3 className="font-bold text-sm text-white flex items-center gap-2">
                <Info className="w-4 h-4 text-blue-400" />
                {SETTINGS_INFO[infoModalKey].title}
              </h3>
              <button
                onClick={() => setInfoModalKey(null)}
                className="text-slate-400 hover:text-white p-1.5 bg-slate-800/60 hover:bg-slate-800 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto custom-scrollbar">
              {SETTINGS_INFO[infoModalKey].content}
            </div>
            <div className="p-3 border-t border-slate-800 bg-[#090e17]">
              <button
                onClick={() => setInfoModalKey(null)}
                className="w-full py-2 bg-slate-800 hover:bg-slate-700 rounded-xl text-white text-xs font-semibold transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false, onCancel: undefined, isPrompt: false })}
        onConfirm={confirmModal.onConfirm}
        onCancel={confirmModal.onCancel}
        title={confirmModal.title}
        message={confirmModal.message}
        requireText={confirmModal.requireText}
        isDestructive={confirmModal.isDestructive}
        isPrompt={confirmModal.isPrompt}
        promptPlaceholder={confirmModal.promptPlaceholder}
        confirmText={confirmModal.confirmText}
        cancelText={confirmModal.cancelText}
        hideCancel={confirmModal.hideCancel}
      />

      {/* PC Desktop Wallpaper Tutorial Modal */}
      <WallpaperTutorialModal
        isOpen={isWallpaperTutorialOpen}
        onClose={() => setIsWallpaperTutorialOpen(false)}
      />
    </div>
  );
}