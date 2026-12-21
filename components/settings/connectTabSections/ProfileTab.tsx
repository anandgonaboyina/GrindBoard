'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  LogOut,
  Receipt,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import AuthModal from '@/components/auth/AuthModal';
import GrindBotAvatar from '@/components/GrindBotAvatar';
import { AVAILABLE_GRINDBOT_CHARACTERS, getCompanionMeta } from '@/lib/grindBotCharacters';
import { isDemoSessionActive } from '@/lib/demoSession';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import { useDashboardStore } from '@/store/dashboardStore';
import { useBillingStore } from '@/store/billingStore';
import type { GrindCompanionSkin } from '@/store/dashboardStore/types';
import { getLocalDateString } from '@/utils/date';
import {
  disableFastUnlock,
  isFastUnlockEnabled,
  saveFastUnlockVerifier,
} from '@/lib/fastUnlock';

interface ProfileTabProps {
  username: string;
  handleLogout: () => void;
  setConfirmModal: (modal: any) => void;
  setSelectedImageOverlay: (overlay: any) => void;
}

function formatMinsCompact(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export default function ProfileTab({
  username,
  handleLogout,
  setConfirmModal,
  setSelectedImageOverlay,
}: ProfileTabProps) {
  const {
    isDemoMode,
    demoDisplayName,
    setDemoDisplayName,
    grindBotSkin,
    setGrindBotSkin,
    history,
    hideYouInLeaderboard,
    setHideYouInLeaderboard,
  } = useDashboardStore();

  const effectiveDemoMode = isDemoMode || isDemoSessionActive();
  const billingEntitlement = useBillingStore((s) => s.userEntitlement);
  const openUpgradeModal = useBillingStore((s) => s.openUpgradeModal);

  const [alias, setAlias] = useState('');
  const [profilePicture, setProfilePicture] = useState('');
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [profilePictureLoading, setProfilePictureLoading] = useState(false);
  const [profilePictureSuccess, setProfilePictureSuccess] = useState('');
  const [aliasLoading, setAliasLoading] = useState(false);
  const [aliasSuccess, setAliasSuccess] = useState('');

  // Demo inline editing + signup conversion modal
  const [demoNameInput, setDemoNameInput] = useState(demoDisplayName || username || 'Guest Grinder');
  const [demoNameSaved, setDemoNameSaved] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Authenticated account lock state (bypassed cleanly in Demo Mode)
  const [isProfileUnlocked, setIsProfileUnlocked] = useState<boolean>(() => isDemoSessionActive());
  const [aliasPassword, setAliasPassword] = useState('');
  const [showAliasPassword, setShowAliasPassword] = useState(false);
  const [aliasUnlockLoading, setAliasUnlockLoading] = useState(false);
  const [aliasUnlockError, setAliasUnlockError] = useState('');
  const [pastOrders, setPastOrders] = useState<any[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [showBillingHistory, setShowBillingHistory] = useState(false);

  // Fast Unlock (PBKDF2-HMAC-SHA256 verifier derived from GrindBoard account password)
  const [fastUnlockOn, setFastUnlockOn] = useState<boolean>(() => isFastUnlockEnabled());
  const [showFastUnlockSetup, setShowFastUnlockSetup] = useState(false);
  const [fastUnlockPass, setFastUnlockPass] = useState('');
  const [fastUnlockBusy, setFastUnlockBusy] = useState(false);
  const [fastUnlockMsg, setFastUnlockMsg] = useState<string | null>(null);
  const [isOAuthOnlyAccount, setIsOAuthOnlyAccount] = useState(false);

  const openAdminConsole = () => {
    useDashboardStore.setState({ isSettingsOpen: false });
    if (isTauriDesktop()) {
      void tauriInvoke('open_admin_window');
    } else if (typeof window !== 'undefined') {
      window.location.assign('/admin');
    }
  };

  useEffect(() => {
    setDemoNameInput(demoDisplayName || username || 'Guest Grinder');
  }, [demoDisplayName, username]);

  useEffect(() => {
    if (effectiveDemoMode) {
      setIsProfileUnlocked(true);
      return;
    }
    fetchProfile();
    void useBillingStore.getState().fetchBillingPlans();
    void fetchPastOrders();
  }, [effectiveDemoMode]);

  const fetchPastOrders = async () => {
    if (effectiveDemoMode) return;
    const token = localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token');
    if (!token) return;
    setOrdersLoading(true);
    try {
      const res = await fetch('/api/billing/orders', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setPastOrders(Array.isArray(data.orders) ? data.orders : []);
      }
    } catch {
      // Fail silently
    } finally {
      setOrdersLoading(false);
    }
  };

  const statsSummary = useMemo(() => {
    const h = history || {};
    const todayKey = getLocalDateString();
    const todayMins = h[todayKey] || 0;
    const totalMins = Object.values(h).reduce((sum, val) => sum + (Number(val) || 0), 0);

    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let streak = 0;
    const cursor = new Date();
    if ((h[todayKey] || 0) < 60) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while ((h[fmt(cursor)] || 0) >= 60) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return { todayMins, totalMins, streak };
  }, [history]);

  const fetchProfile = async () => {
    if (effectiveDemoMode) return;
    const cachedAlias = localStorage.getItem('dashboard_alias');
    const cachedPic = localStorage.getItem('dashboard_profile_picture');
    if (cachedAlias) setAlias(cachedAlias);
    if (cachedPic) setProfilePicture(cachedPic);

    try {
      const token = localStorage.getItem('dashboard_sync_token');
      const res = await fetch('/api/users', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (res.ok && data.users) {
        const storedUsername = localStorage.getItem('dashboard_username');
        const me = data.users.find((u: any) => u.username === storedUsername);
        if (me) {
          if (me.alias) {
            setAlias(me.alias);
            localStorage.setItem('dashboard_alias', me.alias);
          } else {
            localStorage.removeItem('dashboard_alias');
            setAlias('');
          }
          if (me.profilePicture) {
            setProfilePicture(me.profilePicture);
            localStorage.setItem('dashboard_profile_picture', me.profilePicture);
          } else {
            localStorage.removeItem('dashboard_profile_picture');
            setProfilePicture('');
          }
          if (me.isAdmin === true || me.isAdmin === 'true') setIsAdminUser(true);
        }
      }
    } catch {
      /* keep cached values */
    }
  };

  const updateProfilePicture = async (url: string, publicId?: string | null) => {
    if (effectiveDemoMode) return;
    setProfilePictureLoading(true);
    setProfilePictureSuccess('');
    try {
      const oldUrl =
        typeof window !== 'undefined' ? localStorage.getItem('dashboard_profile_picture') : null;
      const token = localStorage.getItem('dashboard_sync_token');

      if (oldUrl && oldUrl.includes('res.cloudinary.com') && oldUrl !== url) {
        try {
          const formData = new FormData();
          formData.append('action', 'delete');
          formData.append('oldUrl', oldUrl);
          await fetch('/api/upload/avatar', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          });
        } catch (err) {
          console.error('Failed to cleanup old Cloudinary avatar:', err);
        }
      }

      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          profilePicture: url,
          ...(publicId !== undefined ? { profilePicturePublicId: publicId } : {}),
        }),
      });
      if (res.ok) {
        setProfilePicture(url);
        if (url) localStorage.setItem('dashboard_profile_picture', url);
        else localStorage.removeItem('dashboard_profile_picture');
        setProfilePictureSuccess('Saved');
        setTimeout(() => setProfilePictureSuccess(''), 2500);
      }
    } catch {
      /* ignore */
    } finally {
      setProfilePictureLoading(false);
    }
  };

  const handleAvatarFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (effectiveDemoMode) return;
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      alert('Image must be smaller than 10MB');
      return;
    }

    setProfilePictureLoading(true);
    setProfilePictureSuccess('');

    try {
      let finalFile = file;

      if (file.size > 1024 * 1024 && file.type.startsWith('image/')) {
        const compressedFile = await new Promise<File | null>((resolve) => {
          const reader = new FileReader();
          reader.readAsDataURL(file);
          reader.onload = (event) => {
            const img = new Image();
            img.src = event.target?.result as string;
            img.onload = () => {
              const canvas = document.createElement('canvas');
              const ctx = canvas.getContext('2d');
              const MAX_DIM = 800;
              let { width, height } = img;
              if (width > height && width > MAX_DIM) {
                height *= MAX_DIM / width;
                width = MAX_DIM;
              } else if (height > MAX_DIM) {
                width *= MAX_DIM / height;
                height = MAX_DIM;
              }
              canvas.width = width;
              canvas.height = height;
              ctx?.drawImage(img, 0, 0, width, height);
              canvas.toBlob(
                (blob) => resolve(blob ? new File([blob], file.name, { type: 'image/jpeg' }) : null),
                'image/jpeg',
                0.7,
              );
            };
          };
        });
        if (compressedFile) finalFile = compressedFile;
      }

      const token = localStorage.getItem('dashboard_sync_token');
      const formData = new FormData();
      formData.append('file', finalFile);
      formData.append('action', 'upload');

      const res = await fetch('/api/upload/avatar', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.url) {
        await updateProfilePicture(data.url, data.publicId || null);
      } else {
        alert('Upload failed: ' + (data.error || 'Unknown error'));
      }
    } catch (err) {
      console.error(err);
      alert('Error uploading image');
    } finally {
      setProfilePictureLoading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleRemoveAvatarCloudinary = async () => {
    await updateProfilePicture('');
  };

  const handleDeleteAccount = async () => {
    if (effectiveDemoMode) return;
    const token = localStorage.getItem('dashboard_sync_token');
    if (!token) return;
    try {
      const res = await fetch('/api/auth/delete', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setConfirmModal({
          isOpen: true,
          title: 'Account Deleted',
          message: 'Your account has been deleted successfully.',
          hideCancel: true,
          confirmText: 'Done',
          onConfirm: handleLogout,
        });
      }
    } catch {
      /* ignore */
    }
  };

  const handleUnlockProfile = async () => {
    if (effectiveDemoMode) {
      setIsProfileUnlocked(true);
      return;
    }
    if (!aliasPassword || aliasUnlockLoading) return;
    setAliasUnlockLoading(true);
    setAliasUnlockError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: aliasPassword }),
      });
      if (res.ok) {
        setIsProfileUnlocked(true);
        setAliasPassword('');
      } else {
        setAliasUnlockError('Incorrect password. Please try again.');
      }
    } catch {
      setAliasUnlockError('Connection error. Please try again.');
    } finally {
      setAliasUnlockLoading(false);
    }
  };

  const activeHero = getCompanionMeta(grindBotSkin);
  const displayHandle = effectiveDemoMode ? demoDisplayName || 'Guest Grinder' : username || 'Account';

  // ── LOCKED GATE (Authenticated accounts only; never shown in Demo Mode) ──
  if (!isProfileUnlocked && !effectiveDemoMode) {
    return (
      <div className="w-full max-w-md mx-auto py-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-6 sm:p-7 flex flex-col items-center gap-5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-center">
            <Lock className="w-5 h-5 text-sky-400" />
          </div>

          <div className="space-y-1">
            <h3 className="text-lg font-bold tracking-tight text-white">Profile Locked</h3>
            <p className="text-xs text-slate-400">
              Verify your password to manage avatar, alias, and account settings.
            </p>
          </div>

          <div className="w-full space-y-3">
            {aliasUnlockError && (
              <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs px-3 py-2 rounded-xl flex items-center gap-2 text-left">
                <Info className="w-4 h-4 shrink-0" />
                <span>{aliasUnlockError}</span>
              </div>
            )}

            <div className="relative">
              <input
                type={showAliasPassword ? 'text' : 'password'}
                placeholder="Enter password..."
                value={aliasPassword}
                onChange={(e) => {
                  setAliasPassword(e.target.value);
                  if (aliasUnlockError) setAliasUnlockError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleUnlockProfile();
                }}
                className={`w-full bg-slate-950 border ${
                  aliasUnlockError
                    ? 'border-rose-500/60 focus:border-rose-400'
                    : 'border-slate-800 focus:border-sky-400'
                } rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white placeholder:text-slate-500 outline-none transition-colors`}
              />
              <button
                type="button"
                onClick={() => setShowAliasPassword((v) => !v)}
                aria-label={showAliasPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors p-1 cursor-pointer"
              >
                {showAliasPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="button"
              onClick={handleUnlockProfile}
              disabled={!aliasPassword || aliasUnlockLoading}
              className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {aliasUnlockLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <span>Unlock Profile</span>
              )}
            </button>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-xs">
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    isOpen: true,
                    title: 'Reset Password',
                    message: 'You will be signed out to reset your password. Continue?',
                    confirmText: 'Sign Out & Reset',
                    isDestructive: true,
                    onConfirm: handleLogout,
                  })
                }
                className="text-slate-400 hover:text-sky-400 transition-colors cursor-pointer"
              >
                Forgot password?
              </button>

              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    isOpen: true,
                    title: 'Sign Out',
                    message: 'Are you sure you want to sign out?',
                    confirmText: 'Sign Out',
                    isDestructive: true,
                    onConfirm: handleLogout,
                  })
                }
                className="inline-flex items-center gap-1.5 text-slate-300 hover:text-rose-300 font-medium transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col gap-4 pb-6">
      {/* ── IDENTITY HEADER ── */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!effectiveDemoMode && profilePicture) {
                    setSelectedImageOverlay({ url: profilePicture, title: displayHandle });
                  }
                }}
                className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-slate-800 bg-slate-950 flex items-center justify-center overflow-hidden text-xl font-bold text-white ${
                  !effectiveDemoMode && profilePicture ? 'cursor-pointer hover:border-sky-400/60' : 'cursor-default'
                }`}
              >
                {!effectiveDemoMode && profilePicture ? (
                  <img src={profilePicture} alt={displayHandle} className="w-full h-full object-cover" />
                ) : effectiveDemoMode ? (
                  <GrindBotAvatar skin={grindBotSkin} mood="focused" size={52} showEmote={false} />
                ) : (
                  <span>{displayHandle.charAt(0).toUpperCase()}</span>
                )}
              </button>
              {!effectiveDemoMode && (
                <div
                  title={`Companion: ${activeHero.name}`}
                  className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-slate-950 border border-slate-800 flex items-center justify-center shadow-md"
                >
                  <GrindBotAvatar skin={grindBotSkin} mood="focused" size={22} showEmote={false} />
                </div>
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-bold tracking-tight text-white truncate max-w-[200px] sm:max-w-[280px]">
                  {displayHandle}
                </h3>
                {effectiveDemoMode ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-[10px] font-mono font-semibold text-sky-300 uppercase tracking-wider shrink-0">
                    Demo Session
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-mono font-semibold text-emerald-400 uppercase tracking-wider shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Sync Active
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                {effectiveDemoMode
                  ? `Grinding live with ${activeHero.name}`
                  : alias
                    ? `Leaderboard alias: ${alias}`
                    : `Companion: ${activeHero.name}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!effectiveDemoMode && (isAdminUser || billingEntitlement.isAdmin) && (
              <button
                type="button"
                onClick={openAdminConsole}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-bold text-sky-300 transition-colors cursor-pointer"
                title="Open Admin Console"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Admin Console</span>
              </button>
            )}
            {!effectiveDemoMode && (
              <button
                type="button"
                onClick={() => setIsProfileUnlocked(false)}
                title="Lock Profile"
                className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                effectiveDemoMode
                  ? handleLogout()
                  : setConfirmModal({
                      isOpen: true,
                      title: 'Sign Out',
                      message: 'Are you sure you want to sign out?',
                      isDestructive: true,
                      confirmText: 'Sign Out',
                      onConfirm: handleLogout,
                    })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{effectiveDemoMode ? 'Exit Demo' : 'Sign Out'}</span>
            </button>
          </div>
        </div>

        {/* Clean tabular-nums Stats Bar */}
        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-800/80 text-left">
          <div>
            <span className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Today
            </span>
            <span className="text-sm sm:text-base font-mono font-bold tabular-nums text-white inline-flex items-center gap-1 mt-0.5">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              {formatMinsCompact(statsSummary.todayMins)}
            </span>
          </div>
          <div>
            <span className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Streak
            </span>
            <span className="text-sm sm:text-base font-mono font-bold tabular-nums text-white inline-flex items-center gap-1 mt-0.5">
              <Flame className="w-3.5 h-3.5 text-orange-400" />
              {statsSummary.streak}d
            </span>
          </div>
          <div>
            <span className="block text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Total Logged
            </span>
            <span className="text-sm sm:text-base font-mono font-bold tabular-nums text-emerald-400 mt-0.5 block">
              {formatMinsCompact(statsSummary.totalMins)}
            </span>
          </div>
        </div>
      </section>

      {effectiveDemoMode ? (
        /* ── DEMO MODE SETTINGS & CONVERSION CARD ── */
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/80">
          {/* Edit Demo Display Name */}
          <div className="p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="profile-demo-name"
                className="text-xs font-semibold text-slate-200 flex items-center gap-1.5"
              >
                <User className="w-3.5 h-3.5 text-sky-400" />
                <span>Demo Display Name</span>
              </label>
              {demoNameSaved && (
                <span className="text-[11px] font-semibold text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3 h-3" /> Updated
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                id="profile-demo-name"
                type="text"
                maxLength={28}
                value={demoNameInput}
                onChange={(e) => setDemoNameInput(e.target.value)}
                placeholder="Guest Grinder"
                className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-sky-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-500 outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => {
                  setDemoDisplayName(demoNameInput);
                  setDemoNameSaved(true);
                  setTimeout(() => setDemoNameSaved(false), 2000);
                }}
                className="px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0"
              >
                Update
              </button>
            </div>
          </div>

          {/* Swap Companion Hero */}
          <div className="p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">Companion Hero</span>
              <span className="text-xs text-sky-400 font-medium">{activeHero.name}</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1.5 custom-scrollbar">
              {AVAILABLE_GRINDBOT_CHARACTERS.map((char) => {
                const active = grindBotSkin === char.id;
                return (
                  <button
                    key={char.id}
                    type="button"
                    onClick={() => setGrindBotSkin(char.id as GrindCompanionSkin)}
                    style={
                      active
                        ? { borderColor: char.accentHex, boxShadow: `0 0 14px ${char.glowRgba}` }
                        : undefined
                    }
                    className={`shrink-0 w-[70px] py-2 px-1 rounded-xl border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <GrindBotAvatar skin={char.id} mood="focused" size={38} showEmote={false} />
                    <span className="text-[10px] font-medium truncate w-full text-center">
                      {char.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Leaderboard Stealth */}
          <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-200">Leaderboard Stealth</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Hide the &ldquo;(You)&rdquo; marker on your local leaderboard view.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setHideYouInLeaderboard(!hideYouInLeaderboard)}
              aria-pressed={hideYouInLeaderboard}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                hideYouInLeaderboard ? 'bg-sky-400' : 'bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  hideYouInLeaderboard ? 'translate-x-4.5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Save Progress CTA */}
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-950/40 rounded-b-2xl">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">Save your workflow permanently</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Create a free account to unlock cloud sync, custom avatars, and Focus Circles.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Create Free Account</span>
            </button>
          </div>
        </div>
      ) : (
        /* ── AUTHENTICATED ACCOUNT SETTINGS ── */
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 divide-y divide-slate-800/80">
          {/* Prepaid Pass & Billing History Section */}
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-200">GrindBoard Pass</span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/35 text-sky-300 text-[10px] font-bold uppercase tracking-wider">
                    {billingEntitlement.effectivePlan}
                    {billingEntitlement.isLifetime ? ' · Lifetime' : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {billingEntitlement.isLifetime
                    ? 'Lifetime access unlocked across Web & Desktop.'
                    : billingEntitlement.planExpiresAt
                      ? `Active until ${new Date(billingEntitlement.planExpiresAt).toLocaleDateString()}.`
                      : 'Upgrade to unlock unlimited cloud Notes, Roadmaps & Pro companions.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {(isAdminUser || billingEntitlement.isAdmin) && (
                  <button
                    type="button"
                    onClick={openAdminConsole}
                    className="px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-sky-500/35 text-xs font-bold text-sky-400 transition-colors cursor-pointer"
                  >
                    Admin Console
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowBillingHistory((v) => !v);
                    if (!showBillingHistory) void fetchPastOrders();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5 text-slate-400" />
                  <span>Receipts{pastOrders.length > 0 ? ` (${pastOrders.length})` : ''}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openUpgradeModal('pro')}
                  className="px-3.5 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
                >
                  {billingEntitlement.effectivePlan === 'free' ? 'Upgrade Pass' : 'Manage Pass'}
                </button>
              </div>
            </div>

            {showBillingHistory && (
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">Billing &amp; Past Passes</span>
                  <a
                    href="mailto:anandgonaboyina@gmail.com?subject=GrindBoard%20Billing%20Support"
                    className="text-[11px] text-sky-400 hover:underline"
                  >
                    Billing support: anandgonaboyina@gmail.com
                  </a>
                </div>

                {ordersLoading ? (
                  <div className="flex items-center gap-2 py-3 text-slate-400 text-[11px]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading receipts...</span>
                  </div>
                ) : pastOrders.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-2">
                    No prepaid pass receipts recorded on this account yet.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar pr-1">
                    {pastOrders.map((o) => (
                      <div
                        key={o.id}
                        className="rounded-lg bg-slate-900/90 border border-slate-800 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="uppercase font-bold text-white">
                              {o.planId} · {o.durationKey}
                            </span>
                            <span className="font-semibold text-slate-200 tabular-nums">
                              {o.currency === 'USD' ? `$${o.finalAmount}` : `₹${o.finalAmount}`}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                o.status === 'paid'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : o.status === 'failed'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {o.status}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono truncate">
                            Order: {o.providerOrderId}
                            {o.providerPaymentId ? ` · Pay: ${o.providerPaymentId}` : ''}
                          </div>
                        </div>
                        <div className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {o.createdAt ? new Date(o.createdAt).toLocaleDateString() : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Avatar Section */}
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                <span>Avatar Image</span>
              </span>
              {profilePictureSuccess && (
                <span className="text-[11px] font-semibold text-emerald-400">
                  {profilePictureSuccess}
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <input
                type="url"
                placeholder="Paste direct image URL..."
                value={profilePicture}
                onChange={(e) => setProfilePicture(e.target.value)}
                className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-sky-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-500 outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => updateProfilePicture(profilePicture)}
                disabled={profilePictureLoading}
                className="px-3.5 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              >
                {profilePictureLoading ? '...' : 'Save URL'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                onClick={() => {
                  ensureGlobalFilePickerListeners();
                  markFilePickerOpen();
                }}
                className="relative overflow-hidden inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 transition-colors cursor-pointer flex-1 min-w-[140px]"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                <span>Upload Image</span>
                <input
                  type="file"
                  accept="image/*"
                  onClick={() => {
                    ensureGlobalFilePickerListeners();
                    markFilePickerOpen();
                  }}
                  onChange={handleAvatarFileSelect}
                  disabled={profilePictureLoading}
                  className="absolute inset-0 opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    isOpen: true,
                    title: 'Remove Avatar',
                    message: 'Remove your profile picture?',
                    isDestructive: true,
                    onConfirm: handleRemoveAvatarCloudinary,
                  })
                }
                disabled={profilePictureLoading || !profilePicture}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-rose-500/15 border border-slate-800 hover:border-rose-500/35 text-xs font-semibold text-rose-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            </div>
          </div>

          {/* Anonymous Alias & Stealth */}
          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-200">Leaderboard Stealth</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Hide the &ldquo;(You)&rdquo; highlight on your device&apos;s leaderboard.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHideYouInLeaderboard(!hideYouInLeaderboard)}
                aria-pressed={hideYouInLeaderboard}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
                  hideYouInLeaderboard ? 'bg-sky-400' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    hideYouInLeaderboard ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2 pt-3 border-t border-slate-800/60">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="profile-alias" className="text-xs font-semibold text-slate-200">
                  Public Leaderboard Alias
                </label>
                {aliasSuccess && (
                  <span className="text-[11px] font-semibold text-emerald-400">{aliasSuccess}</span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="profile-alias"
                  type="text"
                  placeholder="Optional public alias..."
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-sky-400 rounded-xl px-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-500 outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setAliasLoading(true);
                    setAliasSuccess('');
                    try {
                      const token = localStorage.getItem('dashboard_sync_token');
                      const res = await fetch('/api/users', {
                        method: 'PATCH',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({ alias }),
                      });
                      if (res.ok) {
                        if (alias.trim()) localStorage.setItem('dashboard_alias', alias.trim());
                        else localStorage.removeItem('dashboard_alias');
                        setAliasSuccess('Saved');
                        setTimeout(() => setAliasSuccess(''), 2500);
                      }
                    } finally {
                      setAliasLoading(false);
                    }
                  }}
                  disabled={aliasLoading}
                  className="px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {aliasLoading ? '...' : 'Save'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Displayed on global rankings instead of User10XX or your username.
              </p>
            </div>
          </div>

          {/* Fast Unlock (Account Password PBKDF2 Verifier — Offline & Online) */}
          <div className="p-4 sm:p-5 border-b border-slate-800/80 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col min-w-0">
                <h4 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-sky-400" />
                  <span>Fast Unlock (Lock Screen)</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {isOAuthOnlyAccount
                    ? 'Password Fast Unlock is unavailable for Google/OAuth-only accounts with no password.'
                    : 'Uses your GrindBoard account password (salted PBKDF2-HMAC-SHA256, 600k iterations, stored locally only—works offline).'}
                </p>
              </div>
              <button
                type="button"
                disabled={isOAuthOnlyAccount}
                onClick={() => {
                  if (fastUnlockOn) {
                    disableFastUnlock();
                    setFastUnlockOn(false);
                    setShowFastUnlockSetup(false);
                    setFastUnlockMsg('Fast Unlock disabled.');
                  } else {
                    setShowFastUnlockSetup((v) => !v);
                    setFastUnlockMsg(null);
                    setFastUnlockPass('');
                  }
                }}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
                  isOAuthOnlyAccount ? 'bg-slate-800 opacity-50 cursor-not-allowed' : fastUnlockOn ? 'bg-sky-500 cursor-pointer' : 'bg-slate-700 cursor-pointer'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                    fastUnlockOn ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            {showFastUnlockSetup && !fastUnlockOn && !isOAuthOnlyAccount && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
                <input
                  type="password"
                  value={fastUnlockPass}
                  onChange={(e) => {
                    setFastUnlockPass(e.target.value);
                    setFastUnlockMsg(null);
                  }}
                  placeholder="Verify your GrindBoard account password"
                  className="flex-1 min-w-0 bg-slate-900 border border-slate-700 focus:border-sky-400 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                />
                <button
                  type="button"
                  disabled={fastUnlockBusy || !fastUnlockPass}
                  onClick={async () => {
                    setFastUnlockBusy(true);
                    setFastUnlockMsg(null);
                    try {
                      const acctUser = localStorage.getItem('dashboard_username')?.trim() || username;
                      const res = await fetch('/api/auth/login', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ username: acctUser, password: fastUnlockPass }),
                      });
                      if (!res.ok) {
                        const err = await res.json().catch(() => null);
                        if (String(err?.error || '').toLowerCase().includes('oauth')) {
                          setIsOAuthOnlyAccount(true);
                        }
                        setFastUnlockMsg(err?.error || 'Incorrect account password.');
                        return;
                      }
                      await saveFastUnlockVerifier(fastUnlockPass, true);
                      setFastUnlockOn(true);
                      setShowFastUnlockSetup(false);
                      setFastUnlockPass('');
                      setFastUnlockMsg('Fast Unlock enabled.');
                    } catch {
                      setFastUnlockMsg('Reconnect once to verify and enable Fast Unlock.');
                    } finally {
                      setFastUnlockBusy(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {fastUnlockBusy ? 'Verifying…' : 'Verify & Enable'}
                </button>
              </div>
            )}
            {fastUnlockMsg && (
              <p className="text-[11px] text-sky-300">{fastUnlockMsg}</p>
            )}
          </div>

          {/* Account Maintenance & Danger Zone */}
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-[11px] text-slate-400 min-w-0">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <p>
                Your account and data remain saved unless deleted manually. Export backups regularly.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {(isAdminUser || billingEntitlement.isAdmin) && (
                <button
                  type="button"
                  onClick={openAdminConsole}
                  className="px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-sky-400 cursor-pointer"
                >
                  Admin Console
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    isOpen: true,
                    title: 'Delete Account',
                    message:
                      'Are you sure you want to delete your account? This action cannot be undone.',
                    isDestructive: true,
                    requireText: 'DELETE',
                    onConfirm: handleDeleteAccount,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-semibold text-rose-300 transition-colors cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Account</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode="register"
        onClose={() => setAuthModalOpen(false)}
      />
    </div>
  );
}
