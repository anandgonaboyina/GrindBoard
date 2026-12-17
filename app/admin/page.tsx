'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  Crown,
  Loader2,
  Newspaper,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import AdminNewsManager from '@/components/admin/News/AdminNewsManager';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

type AdminTab = 'plans' | 'offer' | 'coupons' | 'users' | 'news';

const DURATION_KEYS = ['1m', '6m', '12m', 'lifetime'] as const;

function toLocalDateTimeInput(dateVal?: string | Date | null): string {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getTodayEndLocalInput(): string {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  return toLocalDateTimeInput(d);
}

export default function AdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>('plans');
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Plans & Quotas state
  const [plans, setPlans] = useState<any[]>([]);
  const [savingPlanId, setSavingPlanId] = useState<string | null>(null);

  // Flash Offer state
  const [offerForm, setOfferForm] = useState({
    offerActive: false,
    offerTargetPlan: 'pro' as 'plus' | 'pro',
    offerLabel: 'Launch Offer',
    offerHeadline: 'Unlock Unlimited Sync & Focus Insights',
    offerSubtext: 'Limited-time one-time prepaid pass discount — ends tonight!',
    offerEndsAt: '',
    offerBannerPngUrl: '',
    offerBannerPublicId: null as string | null,
    offerCouponCode: '',
    offerCouponDiscountPercent: '20',
    bumpCampaignId: true,
    durations: {
      '1m': { offerPriceInr: '', offerPriceUsd: '' },
      '6m': { offerPriceInr: '', offerPriceUsd: '' },
      '12m': { offerPriceInr: '', offerPriceUsd: '' },
      lifetime: { offerPriceInr: '', offerPriceUsd: '' },
    } as Record<string, { offerPriceInr: string; offerPriceUsd: string }>,
  });
  const [uploadingPng, setUploadingPng] = useState(false);
  const [savingOffer, setSavingOffer] = useState(false);
  const [deletingOffer, setDeletingOffer] = useState(false);

  // Coupons state
  const [coupons, setCoupons] = useState<any[]>([]);
  const [newCoupon, setNewCoupon] = useState({
    code: '',
    discountType: 'percent' as 'percent' | 'flat',
    discountValue: '20',
    applicablePlans: ['plus', 'pro'] as ('plus' | 'pro')[],
    maxUses: '',
    expiresAt: '',
  });
  const [creatingCoupon, setCreatingCoupon] = useState(false);

  // Users state
  const [userQuery, setUserQuery] = useState('');
  const [usersList, setUsersList] = useState<any[]>([]);
  const [tierCounts, setTierCounts] = useState({ pro: 0, plus: 0, free: 0, activeToday: 0, onlineNow: 0 });
  const [userTierFilter, setUserTierFilter] = useState<'all' | 'active' | 'pro' | 'plus' | 'free'>('all');
  const [userSortBy, setUserSortBy] = useState<'tier_active' | 'recent'>('tier_active');
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [grantState, setGrantState] = useState<Record<string, { planId: string; durationKey: string }>>({});

  const getToken = () =>
    typeof window !== 'undefined'
      ? localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token') || ''
      : '';

  const showToast = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3800);
  };

  const loadAdminData = async () => {
    const token = getToken();
    if (!token) {
      setIsAdmin(false);
      setLoading(false);
      return;
    }

    try {
      const meRes = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const meData = await meRes.json();
      if (!meRes.ok || !meData.user?.isAdmin) {
        setIsAdmin(false);
        setLoading(false);
        return;
      }

      setIsAdmin(true);
      const [plansRes, couponsRes, usersRes] = await Promise.all([
        fetch('/api/admin/billing/plans', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/billing/coupons', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/billing/users', { headers: { Authorization: `Bearer ${token}` } }),
      ]);

      if (plansRes.ok) {
        const pd = await plansRes.json();
        const loadedPlans = pd.plans || [];
        setPlans(loadedPlans);
        const holder =
          loadedPlans.find((p: any) => p.offerActive) ||
          loadedPlans.find((p: any) => p.planId === 'pro') ||
          loadedPlans[1];
        if (holder) {
          const dtVal = holder.offerEndsAt ? toLocalDateTimeInput(holder.offerEndsAt) : getTodayEndLocalInput();
          setOfferForm({
            offerActive: Boolean(holder.offerActive),
            offerTargetPlan: holder.offerTargetPlan === 'plus' ? 'plus' : 'pro',
            offerLabel: holder.offerLabel || 'Launch Offer',
            offerHeadline: holder.offerHeadline || 'Special Offer',
            offerSubtext: holder.offerSubtext || '',
            offerEndsAt: dtVal,
            offerBannerPngUrl: holder.offerBannerPngUrl || '',
            offerBannerPublicId: holder.offerBannerPublicId || null,
            offerCouponCode: holder.offerCouponCode || '',
            offerCouponDiscountPercent:
              holder.offerCouponDiscountPercent != null
                ? String(holder.offerCouponDiscountPercent)
                : '20',
            bumpCampaignId: true,
            durations: {
              '1m': {
                offerPriceInr: holder.durations?.['1m']?.offerPriceInr ?? '',
                offerPriceUsd: holder.durations?.['1m']?.offerPriceUsd ?? '',
              },
              '6m': {
                offerPriceInr: holder.durations?.['6m']?.offerPriceInr ?? '',
                offerPriceUsd: holder.durations?.['6m']?.offerPriceUsd ?? '',
              },
              '12m': {
                offerPriceInr: holder.durations?.['12m']?.offerPriceInr ?? '',
                offerPriceUsd: holder.durations?.['12m']?.offerPriceUsd ?? '',
              },
              lifetime: {
                offerPriceInr: holder.durations?.lifetime?.offerPriceInr ?? '',
                offerPriceUsd: holder.durations?.lifetime?.offerPriceUsd ?? '',
              },
            },
          });
        }
      }

      if (couponsRes.ok) {
        const cd = await couponsRes.json();
        setCoupons(cd.coupons || []);
      }

      if (usersRes.ok) {
        const ud = await usersRes.json();
        setUsersList(ud.users || []);
        if (ud.tierCounts) setTierCounts(ud.tierCounts);
        setRecentOrders(ud.recentOrders || []);
      }
    } catch {
      showToast('err', 'Failed to load admin console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const tauriMeta = (
        window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }
      ).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
      if (tauriMeta === 'overlay') {
        void tauriInvoke('open_admin_window');
        window.location.replace('/overlay');
        return;
      }
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
      document.documentElement.style.background = '#020617';
      document.body.style.background = '#020617';
      document.documentElement.style.overflowX = 'hidden';
      document.body.style.overflowX = 'hidden';
      document.body.style.overflowY = 'auto';
      document.body.style.margin = '0';
    }
    void loadAdminData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      const label = (
        window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }
      ).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
      if (isTauriDesktop() && label === 'admin') {
        void tauriInvoke('close_admin_window');
      } else {
        window.location.assign('/dashboard');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSavePlan = async (plan: any) => {
    setSavingPlanId(plan.planId);
    try {
      const res = await fetch('/api/admin/billing/plans', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ planId: plan.planId, updates: plan }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        showToast('ok', `${plan.displayName} tier updated.`);
      } else {
        showToast('err', data.error || 'Failed to update tier.');
      }
    } finally {
      setSavingPlanId(null);
    }
  };

  const handlePngUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPng(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/billing/upload-offer-png', {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}` },
        body: fd,
      });
      const data = await res.json();
      if (res.ok && data.url) {
        setOfferForm((prev) => ({
          ...prev,
          offerBannerPngUrl: data.url,
          offerBannerPublicId: data.publicId || null,
        }));
        showToast('ok', 'Transparent PNG uploaded to grindboard/offers.');
      } else {
        showToast('err', data.error || 'PNG upload failed.');
      }
    } finally {
      setUploadingPng(false);
      e.target.value = '';
    }
  };

  const handleSaveOffer = async () => {
    setSavingOffer(true);
    try {
      const res = await fetch('/api/admin/billing/plans', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          flashOffer: {
            offerActive: offerForm.offerActive,
            offerTargetPlan: offerForm.offerTargetPlan,
            offerLabel: offerForm.offerLabel,
            offerHeadline: offerForm.offerHeadline,
            offerSubtext: offerForm.offerSubtext,
            offerEndsAt: offerForm.offerEndsAt
              ? new Date(offerForm.offerEndsAt).toISOString()
              : new Date(getTodayEndLocalInput()).toISOString(),
            offerBannerPngUrl: offerForm.offerBannerPngUrl || null,
            offerBannerPublicId: offerForm.offerBannerPublicId || null,
            offerCouponCode: offerForm.offerCouponCode.trim().toUpperCase() || null,
            offerCouponDiscountPercent: offerForm.offerCouponCode.trim()
              ? Number(offerForm.offerCouponDiscountPercent || 20)
              : null,
            bumpCampaignId: offerForm.bumpCampaignId,
            durations: offerForm.durations,
          },
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        const updatedHolder = (data.plans || []).find((p: any) => p.offerActive);
        if (updatedHolder?.offerCampaignId) {
          try {
            window.localStorage.removeItem(`grindboard_dismissed_offer_${updatedHolder.offerCampaignId}`);
          } catch {}
        }
        const couponsRes = await fetch('/api/admin/billing/coupons', {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (couponsRes.ok) {
          const cd = await couponsRes.json();
          setCoupons(cd.coupons || []);
        }
        showToast('ok', offerForm.offerActive ? 'Special Offer saved & activated!' : 'Offer settings saved.');
      } else {
        showToast('err', data.error || 'Failed to save flash offer.');
      }
    } finally {
      setSavingOffer(false);
    }
  };

  const handleDeleteOffer = async () => {
    setDeletingOffer(true);
    try {
      const res = await fetch('/api/admin/billing/plans', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ clearFlashOffer: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        setOfferForm({
          offerActive: false,
          offerTargetPlan: offerForm.offerTargetPlan,
          offerLabel: 'Launch Offer',
          offerHeadline: 'Unlock Unlimited Sync & Focus Insights',
          offerSubtext: 'Limited-time one-time prepaid pass discount — ends tonight!',
          offerEndsAt: getTodayEndLocalInput(),
          offerBannerPngUrl: '',
          offerBannerPublicId: null,
          offerCouponCode: '',
          offerCouponDiscountPercent: '',
          bumpCampaignId: true,
          durations: {
            '1m': { offerPriceInr: '', offerPriceUsd: '' },
            '6m': { offerPriceInr: '', offerPriceUsd: '' },
            '12m': { offerPriceInr: '', offerPriceUsd: '' },
            lifetime: { offerPriceInr: '', offerPriceUsd: '' },
          },
        });
        const couponsRes = await fetch('/api/admin/billing/coupons', {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (couponsRes.ok) {
          const cd = await couponsRes.json();
          setCoupons(cd.coupons || []);
        }
        showToast('ok', 'Special offer, prices, token & PNG deleted.');
      } else {
        showToast('err', data.error || 'Failed to remove offer.');
      }
    } finally {
      setDeletingOffer(false);
    }
  };

  const handleSwitchOfferTargetPlan = (nextTarget: 'plus' | 'pro') => {
    const planObj = plans.find((p: any) => p.planId === nextTarget);
    setOfferForm((prev) => ({
      ...prev,
      offerTargetPlan: nextTarget,
      durations: {
        '1m': {
          offerPriceInr: planObj?.durations?.['1m']?.offerPriceInr ?? '',
          offerPriceUsd: planObj?.durations?.['1m']?.offerPriceUsd ?? '',
        },
        '6m': {
          offerPriceInr: planObj?.durations?.['6m']?.offerPriceInr ?? '',
          offerPriceUsd: planObj?.durations?.['6m']?.offerPriceUsd ?? '',
        },
        '12m': {
          offerPriceInr: planObj?.durations?.['12m']?.offerPriceInr ?? '',
          offerPriceUsd: planObj?.durations?.['12m']?.offerPriceUsd ?? '',
        },
        lifetime: {
          offerPriceInr: planObj?.durations?.lifetime?.offerPriceInr ?? '',
          offerPriceUsd: planObj?.durations?.lifetime?.offerPriceUsd ?? '',
        },
      },
    }));
  };

  const handleAutoFillOfferPrices = () => {
    const pct = Math.max(1, Math.min(95, Number(offerForm.offerCouponDiscountPercent) || 20));
    const planObj = plans.find((p: any) => p.planId === offerForm.offerTargetPlan);
    if (!planObj?.durations) return;
    const nextDurations: Record<string, { offerPriceInr: string; offerPriceUsd: string }> = {
      ...offerForm.durations,
    };
    for (const dk of DURATION_KEYS) {
      const baseInr = Number(planObj.durations?.[dk]?.basePriceInr || 0);
      const baseUsd = Number(planObj.durations?.[dk]?.basePriceUsd || 0);
      nextDurations[dk] = {
        offerPriceInr: baseInr > 0 ? String(Math.max(1, Math.round(baseInr * (1 - pct / 100)))) : '',
        offerPriceUsd: baseUsd > 0 ? String(Math.max(1, Math.round(baseUsd * (1 - pct / 100) * 100) / 100)) : '',
      };
    }
    setOfferForm((prev) => ({
      ...prev,
      offerCouponDiscountPercent: prev.offerCouponDiscountPercent || String(pct),
      durations: nextDurations,
    }));
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCoupon(true);
    try {
      const res = await fetch('/api/admin/billing/coupons', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          code: newCoupon.code,
          discountType: newCoupon.discountType,
          discountValue: Number(newCoupon.discountValue),
          applicablePlans: newCoupon.applicablePlans,
          maxUses: newCoupon.maxUses ? Number(newCoupon.maxUses) : null,
          expiresAt: newCoupon.expiresAt || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.coupon) {
        setCoupons((prev) => [data.coupon, ...prev]);
        setNewCoupon({
          code: '',
          discountType: 'percent',
          discountValue: '20',
          applicablePlans: ['plus', 'pro'],
          maxUses: '',
          expiresAt: '',
        });
        showToast('ok', `Coupon ${data.coupon.code} created.`);
      } else {
        showToast('err', data.error || 'Failed to create coupon.');
      }
    } finally {
      setCreatingCoupon(false);
    }
  };

  const handleSearchUsers = async (q = userQuery) => {
    setSearchingUsers(true);
    try {
      const res = await fetch(`/api/admin/billing/users?q=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (res.ok) {
        setUsersList(data.users || []);
        if (data.tierCounts) setTierCounts(data.tierCounts);
        setRecentOrders(data.recentOrders || []);
      }
    } finally {
      setSearchingUsers(false);
    }
  };

  const handleGrantUserPass = async (userId: string) => {
    const sel = grantState[userId] || { planId: 'pro', durationKey: '1m' };
    const res = await fetch('/api/admin/billing/users', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        targetUserId: userId,
        planId: sel.planId,
        durationKey: sel.durationKey,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast('ok', 'User pass updated.');
      void handleSearchUsers();
    } else {
      showToast('err', data.error || 'Failed to update user.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 mb-4">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold">Admin Access Required</h1>
        <p className="text-sm text-slate-400 mt-1 max-w-md">
          Only accounts with <code className="text-sky-300">role = &apos;admin&apos;</code> or listed in{' '}
          <code className="text-sky-300">ADMIN_EMAILS</code> can access this console.
        </p>
        <Link
          href="/dashboard"
          className="mt-5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-white"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const isStandaloneAdminWin =
    isTauriDesktop() &&
    typeof window !== 'undefined' &&
    (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
      .__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'admin';

  const handleCloseOrReturn = () => {
    if (isStandaloneAdminWin) {
      void tauriInvoke('close_admin_window');
    } else if (typeof window !== 'undefined') {
      window.location.assign('/dashboard');
    }
  };

  return (
    <div className="min-h-screen w-full min-w-0 box-border bg-slate-950 text-slate-100 flex flex-col overflow-x-hidden">
      <header className="sticky top-0 z-40 w-full border-b border-slate-800 bg-slate-950/95 backdrop-blur-xl">
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 box-border">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleCloseOrReturn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isStandaloneAdminWin ? 'Close' : 'Dashboard'}</span>
            </button>
            <h1 className="text-base sm:text-lg font-bold text-white flex items-center gap-2 min-w-0 truncate">
              <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="truncate">GrindBoard Admin Console</span>
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/pricing"
              className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-semibold text-sky-300"
            >
              View Live /pricing
            </Link>
            <button
              type="button"
              onClick={handleCloseOrReturn}
              aria-label="Close Admin Console"
              title="Close (Esc)"
              className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-Nav Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-3 flex flex-wrap gap-1.5">
          {[
            { id: 'plans', label: 'Plans & Quotas', icon: Crown },
            { id: 'offer', label: 'Flash Offer & PNG', icon: Sparkles },
            { id: 'coupons', label: 'Coupons', icon: Tag },
            { id: 'users', label: 'Users & Passes', icon: Users },
            { id: 'news', label: 'News Broadcasts', icon: Newspaper },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as AdminTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl border text-xs font-semibold shadow-2xl ${
            toast.type === 'ok'
              ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-950/95 border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.text}
        </div>
      )}

      <main className="flex-1 w-full min-w-0 max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 box-border">
        {/* TAB 1: PLANS & QUOTAS */}
        {activeTab === 'plans' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900/70 border border-slate-800 px-4 py-3">
              <div className="text-xs text-slate-300">
                Recommended student pricing: Plus (₹30 / ₹149 / ₹249 / ₹499) &amp; Pro (₹59 / ₹279 / ₹499 / ₹999)
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/admin/billing/plans', {
                    method: 'PATCH',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${getToken()}`,
                    },
                    body: JSON.stringify({ loadRecommendedPrices: true }),
                  });
                  const data = await res.json();
                  if (res.ok && data.plans) {
                    setPlans(data.plans);
                    showToast('ok', 'Loaded recommended student-friendly INR & USD prices.');
                  } else {
                    showToast('err', data.error || 'Failed to load recommended prices.');
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-bold text-emerald-300 transition-colors cursor-pointer"
              >
                Load Recommended Prices
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 min-w-0">
            {plans.map((plan, pIdx) => (
              <div
                key={plan.planId}
                className="min-w-0 rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[10px] uppercase tracking-widest text-sky-400 font-bold">
                      {plan.planId}
                    </span>
                    <h2 className="text-lg font-bold text-white">{plan.displayName}</h2>
                  </div>
                  <button
                    type="button"
                    disabled={savingPlanId === plan.planId}
                    onClick={() => handleSavePlan(plan)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {savingPlanId === plan.planId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Save Tier</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-slate-400">Synced Notes (-1=∞)</span>
                    <input
                      type="number"
                      value={plan.maxSyncedNotes}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, maxSyncedNotes: Number(e.target.value) };
                        setPlans(next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Synced Roadmaps (-1=∞)</span>
                    <input
                      type="number"
                      value={plan.maxSyncedRoadmaps}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, maxSyncedRoadmaps: Number(e.target.value) };
                        setPlans(next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">Max Size (KB)</span>
                    <input
                      type="number"
                      value={plan.maxItemSizeKb}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, maxItemSizeKb: Number(e.target.value) };
                        setPlans(next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">History Days (-1=all)</span>
                    <input
                      type="number"
                      value={plan.analyticsHistoryDays}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, analyticsHistoryDays: Number(e.target.value) };
                        setPlans(next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-3 pt-1 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(plan.allowCustomCompanion)}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, allowCustomCompanion: e.target.checked };
                        setPlans(next);
                      }}
                    />
                    <span>Custom PNG Companion</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(plan.allowCloudAudioWallpaper)}
                      onChange={(e) => {
                        const next = [...plans];
                        next[pIdx] = { ...plan, allowCloudAudioWallpaper: e.target.checked };
                        setPlans(next);
                      }}
                    />
                    <span>Cloud Audio / URLs</span>
                  </label>
                </div>

                {plan.planId !== 'free' && (
                  <div className="pt-3 border-t border-slate-800 space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Base Prices (INR / USD)
                    </div>
                    {DURATION_KEYS.map((dk) => (
                      <div key={dk} className="grid grid-cols-3 gap-2 items-center text-xs">
                        <span className="font-mono text-slate-300 uppercase">{dk}</span>
                        <input
                          type="number"
                          placeholder="INR"
                          value={plan.durations?.[dk]?.basePriceInr ?? 0}
                          onChange={(e) => {
                            const next = [...plans];
                            next[pIdx] = {
                              ...plan,
                              durations: {
                                ...plan.durations,
                                [dk]: { ...plan.durations?.[dk], basePriceInr: Number(e.target.value) },
                              },
                            };
                            setPlans(next);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-white"
                        />
                        <input
                          type="number"
                          placeholder="USD"
                          value={plan.durations?.[dk]?.basePriceUsd ?? 0}
                          onChange={(e) => {
                            const next = [...plans];
                            next[pIdx] = {
                              ...plan,
                              durations: {
                                ...plan.durations,
                                [dk]: { ...plan.durations?.[dk], basePriceUsd: Number(e.target.value) },
                              },
                            };
                            setPlans(next);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-white"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          </div>
        )}

        {/* TAB 2: FLASH OFFER & TRANSPARENT PNG SPOTLIGHT */}
        {activeTab === 'offer' && (() => {
          const livePlanInDb = plans.find((p: any) => p.offerActive);
          const targetPlanObj = plans.find((p: any) => p.planId === offerForm.offerTargetPlan);
          const hasAnySpecialPrices = DURATION_KEYS.some(
            (dk) =>
              String(offerForm.durations[dk]?.offerPriceInr ?? '').trim() !== '' ||
              String(offerForm.durations[dk]?.offerPriceUsd ?? '').trim() !== '',
          );

          return (
            <div className="space-y-5">
              {/* Top Live Offer Status & Quick Delete Bar */}
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                      livePlanInDb
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${livePlanInDb ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`}
                    />
                    {livePlanInDb ? `Live on ${livePlanInDb.displayName}` : 'No Active Offer in DB'}
                  </span>
                  {livePlanInDb?.offerCouponCode && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 text-xs font-mono font-bold">
                      Token: {livePlanInDb.offerCouponCode}
                      {livePlanInDb.offerCouponDiscountPercent ? ` (-${livePlanInDb.offerCouponDiscountPercent}%)` : ''}
                    </span>
                  )}
                  {livePlanInDb?.offerEndsAt && (
                    <span className="text-xs text-slate-400">
                      Ends {new Date(livePlanInDb.offerEndsAt).toLocaleString()}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('grindboard-preview-offer'))}
                    className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Preview Popup
                  </button>
                  <button
                    type="button"
                    disabled={deletingOffer}
                    onClick={handleDeleteOffer}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-bold text-rose-300 cursor-pointer disabled:opacity-50"
                  >
                    {deletingOffer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    <span>Delete Entire Offer</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: Structured Offer Configuration */}
                <div className="lg:col-span-7 space-y-5">
                  {/* Card 1: Campaign Status, Copy & Timer */}
                  <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-white">1. Campaign Details &amp; Timer</h2>
                        <p className="text-[11px] text-slate-400">Configure spotlight text, target pass, and loss countdown.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={offerForm.offerActive}
                        onClick={() => setOfferForm((p) => ({ ...p, offerActive: !p.offerActive }))}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          offerForm.offerActive
                            ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${offerForm.offerActive ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                        <span>{offerForm.offerActive ? 'Offer Live' : 'Paused / Draft'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-400 font-medium">Target Tier</span>
                        <select
                          value={offerForm.offerTargetPlan}
                          onChange={(e) =>
                            handleSwitchOfferTargetPlan(e.target.value === 'plus' ? 'plus' : 'pro')
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        >
                          <option value="pro">Pro Pass</option>
                          <option value="plus">Plus Pass</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-slate-400 font-medium">Badge Label</span>
                        <input
                          type="text"
                          value={offerForm.offerLabel}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerLabel: e.target.value }))}
                          placeholder="Flash Offer"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>

                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-slate-400 font-medium">Headline</span>
                        <input
                          type="text"
                          value={offerForm.offerHeadline}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerHeadline: e.target.value }))}
                          placeholder="e.g. Midnight Focus Sale"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>

                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-slate-400 font-medium">Subtext</span>
                        <textarea
                          rows={2}
                          value={offerForm.offerSubtext}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerSubtext: e.target.value }))}
                          placeholder="Short benefit line shown inside spotlight & pricing banner..."
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none resize-none"
                        />
                      </label>

                      <div className="space-y-1.5 sm:col-span-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-400 font-medium">Offer Expiry Time</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setOfferForm((p) => ({ ...p, offerEndsAt: getTodayEndLocalInput() }))}
                              className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] font-semibold text-sky-400 cursor-pointer"
                            >
                              Today 11:59 PM
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOfferForm((p) => ({
                                  ...p,
                                  offerEndsAt: toLocalDateTimeInput(new Date(Date.now() + 24 * 3600 * 1000)),
                                }))
                              }
                              className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] font-semibold text-slate-300 cursor-pointer"
                            >
                              +24h
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOfferForm((p) => ({
                                  ...p,
                                  offerEndsAt: toLocalDateTimeInput(new Date(Date.now() + 72 * 3600 * 1000)),
                                }))
                              }
                              className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] font-semibold text-slate-300 cursor-pointer"
                            >
                              +3 Days
                            </button>
                          </div>
                        </div>
                        <input
                          type="datetime-local"
                          value={offerForm.offerEndsAt}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerEndsAt: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card 2: Special Promo Token (Coupon) & Discount % */}
                  <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-white">2. Special Offer Token (Auto-Coupon)</h2>
                        <p className="text-[11px] text-slate-400">
                          Shown prominently on Pricing &amp; Spotlight when Offer is Live. Works across Plus &amp; Pro.
                        </p>
                      </div>
                      {(offerForm.offerCouponCode || offerForm.offerCouponDiscountPercent) && (
                        <button
                          type="button"
                          onClick={() =>
                            setOfferForm((p) => ({
                              ...p,
                              offerCouponCode: '',
                              offerCouponDiscountPercent: '',
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove Token</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-400 font-medium">Token Code</span>
                        <input
                          type="text"
                          placeholder="e.g. TODAY30"
                          value={offerForm.offerCouponCode}
                          onChange={(e) =>
                            setOfferForm((p) => ({ ...p, offerCouponCode: e.target.value.toUpperCase() }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white uppercase font-mono outline-none"
                        />
                      </label>

                      <label className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400 font-medium">Discount (%)</span>
                          <div className="flex items-center gap-1">
                            {['10', '20', '30', '50'].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() =>
                                  setOfferForm((p) => ({ ...p, offerCouponDiscountPercent: pct }))
                                }
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                  offerForm.offerCouponDiscountPercent === pct
                                    ? 'bg-sky-400 text-slate-950'
                                    : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-white'
                                }`}
                              >
                                {pct}%
                              </button>
                            ))}
                          </div>
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={95}
                          placeholder="20"
                          value={offerForm.offerCouponDiscountPercent}
                          onChange={(e) =>
                            setOfferForm((p) => ({ ...p, offerCouponDiscountPercent: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Card 3: Special Offer Prices Table with Clear Controls */}
                  <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-white">
                          3. Direct Special Offer Prices ({offerForm.offerTargetPlan.toUpperCase()})
                        </h2>
                        <p className="text-[11px] text-slate-400">
                          Optional per-duration override prices shown crossed-out against Base Price.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleAutoFillOfferPrices}
                          className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[11px] font-semibold text-sky-300 cursor-pointer"
                        >
                          Fill from {offerForm.offerCouponDiscountPercent || 20}% Off
                        </button>
                        {hasAnySpecialPrices && (
                          <button
                            type="button"
                            onClick={() =>
                              setOfferForm((p) => ({
                                ...p,
                                durations: {
                                  '1m': { offerPriceInr: '', offerPriceUsd: '' },
                                  '6m': { offerPriceInr: '', offerPriceUsd: '' },
                                  '12m': { offerPriceInr: '', offerPriceUsd: '' },
                                  lifetime: { offerPriceInr: '', offerPriceUsd: '' },
                                },
                              }))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Clear All</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      {DURATION_KEYS.map((dk) => {
                        const baseInr = Number(targetPlanObj?.durations?.[dk]?.basePriceInr || 0);
                        const baseUsd = Number(targetPlanObj?.durations?.[dk]?.basePriceUsd || 0);
                        const curInr = offerForm.durations[dk]?.offerPriceInr ?? '';
                        const curUsd = offerForm.durations[dk]?.offerPriceUsd ?? '';
                        const pctOffInr =
                          curInr !== '' && baseInr > 0 && Number(curInr) < baseInr
                            ? Math.round(((baseInr - Number(curInr)) / baseInr) * 100)
                            : null;
                        const hasRowVal = String(curInr).trim() !== '' || String(curUsd).trim() !== '';

                        return (
                          <div
                            key={dk}
                            className="grid grid-cols-12 gap-2 items-center rounded-xl bg-slate-950/70 border border-slate-800/80 px-3 py-2 text-xs"
                          >
                            <div className="col-span-3 sm:col-span-3 min-w-0">
                              <div className="font-mono font-bold text-slate-200 uppercase">{dk}</div>
                              <div className="text-[10px] text-slate-500 truncate">
                                Base ₹{baseInr} / ${baseUsd}
                              </div>
                            </div>
                            <div className="col-span-4">
                              <input
                                type="number"
                                min={0}
                                placeholder={`₹ (<${baseInr})`}
                                value={curInr}
                                onChange={(e) =>
                                  setOfferForm((p) => ({
                                    ...p,
                                    durations: {
                                      ...p.durations,
                                      [dk]: { ...p.durations[dk], offerPriceInr: e.target.value },
                                    },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-sky-400 text-white outline-none"
                              />
                            </div>
                            <div className="col-span-3">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                placeholder={`$ (<${baseUsd})`}
                                value={curUsd}
                                onChange={(e) =>
                                  setOfferForm((p) => ({
                                    ...p,
                                    durations: {
                                      ...p.durations,
                                      [dk]: { ...p.durations[dk], offerPriceUsd: e.target.value },
                                    },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-sky-400 text-white outline-none"
                              />
                            </div>
                            <div className="col-span-2 flex items-center justify-end gap-1">
                              {pctOffInr !== null && (
                                <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                                  -{pctOffInr}%
                                </span>
                              )}
                              {hasRowVal && (
                                <button
                                  type="button"
                                  title={`Clear ${dk} offer prices`}
                                  onClick={() =>
                                    setOfferForm((p) => ({
                                      ...p,
                                      durations: {
                                        ...p.durations,
                                        [dk]: { offerPriceInr: '', offerPriceUsd: '' },
                                      },
                                    }))
                                  }
                                  className="p-1 rounded-md hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-2 flex flex-col gap-3">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={offerForm.bumpCampaignId}
                          onChange={(e) => setOfferForm((p) => ({ ...p, bumpCampaignId: e.target.checked }))}
                        />
                        <span>Generate fresh campaign ID (re-shows 1-time popup spotlight to users)</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={savingOffer}
                          onClick={handleSaveOffer}
                          className="flex-1 min-w-[180px] py-2.5 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm cursor-pointer disabled:opacity-50"
                        >
                          {savingOffer
                            ? 'Saving Offer...'
                            : offerForm.offerActive
                              ? 'Save & Launch Offer'
                              : 'Save Offer Settings'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Transparent PNG Artwork & Live Modal Preview */}
                <div className="lg:col-span-5 rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4 lg:sticky lg:top-20">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-white">4. Offer Artwork (.png) &amp; Preview</h2>
                      <p className="text-[11px] text-slate-400">
                        Transparent PNG rendered cleanly on dark glass.
                      </p>
                    </div>
                    {offerForm.offerBannerPngUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setOfferForm((p) => ({
                            ...p,
                            offerBannerPngUrl: '',
                            offerBannerPublicId: null,
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete PNG</span>
                      </button>
                    )}
                  </div>

                  <label
                    onClick={() => {
                      ensureGlobalFilePickerListeners();
                      markFilePickerOpen();
                    }}
                    className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-slate-700 hover:border-sky-400 bg-slate-950/60 cursor-pointer transition-colors text-xs text-slate-300"
                  >
                    {uploadingPng ? (
                      <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                    ) : (
                      <Upload className="w-5 h-5 text-sky-400" />
                    )}
                    <span>{uploadingPng ? 'Uploading transparent PNG...' : 'Upload transparent .png (max 5 MB)'}</span>
                    <input type="file" accept="image/png" className="hidden" onClick={() => markFilePickerOpen()} onChange={handlePngUpload} />
                  </label>

                  <div className="rounded-3xl bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-800 p-6 flex flex-col items-center justify-center min-h-[260px] text-center space-y-2.5">
                    {offerForm.offerBannerPngUrl ? (
                      <img
                        src={offerForm.offerBannerPngUrl}
                        alt="Transparent offer preview"
                        className="max-h-40 w-auto bg-transparent object-contain drop-shadow-[0_14px_32px_rgba(56,189,248,0.28)]"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
                        <Sparkles className="w-6 h-6" />
                      </div>
                    )}
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[10px] font-bold uppercase">
                      {offerForm.offerLabel || 'Special Offer'}
                    </div>
                    <div className="text-base font-bold text-white">
                      {offerForm.offerHeadline || 'Offer Headline'}
                    </div>
                    {offerForm.offerSubtext && (
                      <p className="text-xs text-slate-400 max-w-xs">{offerForm.offerSubtext}</p>
                    )}
                    {offerForm.offerCouponCode && (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-400/15 border border-amber-400/40 text-xs font-mono font-bold text-amber-300">
                        <Tag className="w-3.5 h-3.5" />
                        <span>
                          {offerForm.offerCouponCode}
                          {offerForm.offerCouponDiscountPercent ? ` (-${offerForm.offerCouponDiscountPercent}%)` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB 3: COUPONS */}
        {activeTab === 'coupons' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCreateCoupon}
              className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3 h-fit"
            >
              <h2 className="text-base font-bold text-white">Create Promo Coupon</h2>
              <input
                type="text"
                required
                placeholder="CODE (e.g. LAUNCH25)"
                value={newCoupon.code}
                onChange={(e) => setNewCoupon((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white uppercase"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newCoupon.discountType}
                  onChange={(e) =>
                    setNewCoupon((p) => ({
                      ...p,
                      discountType: e.target.value === 'flat' ? 'flat' : 'percent',
                    }))
                  }
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                >
                  <option value="percent">Percent (%)</option>
                  <option value="flat">Flat Off</option>
                </select>
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Value"
                  value={newCoupon.discountValue}
                  onChange={(e) => setNewCoupon((p) => ({ ...p, discountValue: e.target.value }))}
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  placeholder="Max Uses (blank=∞)"
                  value={newCoupon.maxUses}
                  onChange={(e) => setNewCoupon((p) => ({ ...p, maxUses: e.target.value }))}
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                />
                <input
                  type="date"
                  value={newCoupon.expiresAt}
                  onChange={(e) => setNewCoupon((p) => ({ ...p, expiresAt: e.target.value }))}
                  className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={creatingCoupon}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Coupon</span>
              </button>
            </form>

            <div className="lg:col-span-2 rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-3">
              <h2 className="text-base font-bold text-white">Existing Coupons ({coupons.length})</h2>
              <div className="space-y-2">
                {coupons.map((c) => (
                  <div
                    key={c._id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-sky-400 text-sm">{c.code}</span>
                      <span className="ml-2 text-slate-300">
                        {c.discountType === 'percent' ? `${c.discountValue}% off` : `${c.discountValue} flat off`}
                      </span>
                      <span className="ml-2 text-slate-500">
                        Used: {c.usedCount}/{c.maxUses ?? '∞'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch('/api/admin/billing/coupons', {
                            method: 'PATCH',
                            headers: {
                              'Content-Type': 'application/json',
                              Authorization: `Bearer ${getToken()}`,
                            },
                            body: JSON.stringify({ id: c._id, active: !c.active }),
                          });
                          setCoupons((prev) =>
                            prev.map((item) => (item._id === c._id ? { ...item, active: !item.active } : item)),
                          );
                        }}
                        className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                          c.active
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400 border border-slate-700'
                        }`}
                      >
                        {c.active ? 'Active' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/admin/billing/coupons?id=${c._id}`, {
                            method: 'DELETE',
                            headers: { Authorization: `Bearer ${getToken()}` },
                          });
                          setCoupons((prev) => prev.filter((item) => item._id !== c._id));
                        }}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
                {coupons.length === 0 && (
                  <p className="text-xs text-slate-500 py-4 text-center">No promo coupons yet.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: USERS & PASSES */}
        {activeTab === 'users' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                  Online Now: {tierCounts.onlineNow}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-200 font-semibold">
                  Active Today: {tierCounts.activeToday}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-400/35 text-sky-300 font-bold">
                  Pro: {tierCounts.pro}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-300 font-bold">
                  Plus: {tierCounts.plus}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 font-semibold">
                  Free: {tierCounts.free}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(['all', 'active', 'pro', 'plus', 'free'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setUserTierFilter(f)}
                    className={`px-2.5 py-1 rounded-lg font-semibold uppercase cursor-pointer border ${
                      userTierFilter === f
                        ? 'bg-sky-400 text-slate-950 border-sky-300 font-bold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {f === 'active' ? 'Active' : f}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setUserSortBy((s) => (s === 'tier_active' ? 'recent' : 'tier_active'))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-sky-300 font-semibold cursor-pointer"
                >
                  {userSortBy === 'tier_active' ? 'Sort: Tier (Pro→Free)' : 'Sort: Recent'}
                </button>
              </div>
            </div>

            <div className="flex gap-2 max-w-lg">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search user by username or email..."
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchUsers(userQuery);
                  }}
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => handleSearchUsers(userQuery)}
                className="px-4 py-2 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
              >
                {searchingUsers ? '...' : 'Search'}
              </button>
            </div>

            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5">
              {(() => {
                const weight: Record<string, number> = { pro: 3, plus: 2, free: 1 };
                const filtered = usersList.filter((u) => {
                  if (userTierFilter === 'active') return Boolean(u.isActiveToday || u.isOnlineNow);
                  if (userTierFilter === 'all') return true;
                  return u.effectivePlan === userTierFilter;
                });
                const sorted = [...filtered].sort((a, b) => {
                  if (userSortBy === 'tier_active') {
                    const tw = (weight[b.effectivePlan] || 1) - (weight[a.effectivePlan] || 1);
                    if (tw !== 0) return tw;
                  }
                  return (b.latestActivityMs || 0) - (a.latestActivityMs || 0);
                });
                return sorted.map((u) => {
                const sel = grantState[u.userId] || { planId: 'pro', durationKey: '1m' };
                return (
                  <div
                    key={u.userId}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white flex items-center gap-2 flex-wrap">
                        <span>{u.username}</span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 uppercase text-[10px]">
                          {u.effectivePlan}
                          {u.isLifetime ? ' · Lifetime' : ''}
                        </span>
                        {u.isOnlineNow ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-bold">
                            Active Now
                          </span>
                        ) : u.isActiveToday ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-200 text-[10px]">
                            Active Today
                          </span>
                        ) : null}
                      </div>
                      <div className="text-slate-400 truncate">{u.email || 'No email'}</div>
                      {u.planExpiresAt && !u.isLifetime && (
                        <div className="text-[11px] text-slate-500">
                          Expires: {new Date(u.planExpiresAt).toLocaleString()}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={sel.planId}
                        onChange={(e) =>
                          setGrantState((prev) => ({
                            ...prev,
                            [u.userId]: { ...sel, planId: e.target.value },
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white"
                      >
                        <option value="plus">Plus</option>
                        <option value="pro">Pro</option>
                        <option value="free">Free (Revoke)</option>
                      </select>

                      <select
                        value={sel.durationKey}
                        onChange={(e) =>
                          setGrantState((prev) => ({
                            ...prev,
                            [u.userId]: { ...sel, durationKey: e.target.value },
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white"
                      >
                        <option value="1m">1 Month</option>
                        <option value="6m">6 Months</option>
                        <option value="12m">1 Year</option>
                        <option value="lifetime">Lifetime</option>
                        <option value="revoke">Revoke</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => handleGrantUserPass(u.userId)}
                        className="px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold cursor-pointer"
                      >
                        Apply Pass
                      </button>
                    </div>
                  </div>
                );
              });
              })()}
            </div>

            {recentOrders.length > 0 && (
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-2">
                <h3 className="text-sm font-bold text-white">Recent Orders ({recentOrders.length})</h3>
                {recentOrders.map((o) => (
                  <div
                    key={o._id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                  >
                    <span className="font-mono text-slate-300">{o.providerOrderId}</span>
                    <span className="uppercase font-bold text-sky-400">
                      {o.planId} · {o.durationKey}
                    </span>
                    <span className="tabular-nums text-white">
                      {o.currency} {o.finalAmount}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-bold uppercase text-[10px] ${
                        o.status === 'paid'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {o.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: NEWS */}
        {activeTab === 'news' && (
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4">
            <AdminNewsManager />
          </div>
        )}
      </main>
    </div>
  );
}
