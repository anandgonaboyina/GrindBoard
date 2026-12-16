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

type AdminTab = 'plans' | 'offer' | 'coupons' | 'users' | 'news';

const DURATION_KEYS = ['1m', '6m', '12m', 'lifetime'] as const;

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
    offerSubtext: 'Limited-time prepaid pass discount across 6M, 1Y & Lifetime passes.',
    offerEndsAt: '',
    offerBannerPngUrl: '',
    offerBannerPublicId: null as string | null,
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
          const dtVal = holder.offerEndsAt
            ? new Date(holder.offerEndsAt).toISOString().slice(0, 16)
            : '';
          setOfferForm({
            offerActive: Boolean(holder.offerActive),
            offerTargetPlan: holder.offerTargetPlan === 'plus' ? 'plus' : 'pro',
            offerLabel: holder.offerLabel || 'Launch Offer',
            offerHeadline: holder.offerHeadline || 'Special Offer',
            offerSubtext: holder.offerSubtext || '',
            offerEndsAt: dtVal,
            offerBannerPngUrl: holder.offerBannerPngUrl || '',
            offerBannerPublicId: holder.offerBannerPublicId || null,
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
        setRecentOrders(ud.recentOrders || []);
      }
    } catch {
      showToast('err', 'Failed to load admin console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAdminData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            offerEndsAt: offerForm.offerEndsAt ? new Date(offerForm.offerEndsAt).toISOString() : null,
            offerBannerPngUrl: offerForm.offerBannerPngUrl || null,
            offerBannerPublicId: offerForm.offerBannerPublicId || null,
            bumpCampaignId: offerForm.bumpCampaignId,
            durations: offerForm.durations,
          },
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        showToast('ok', 'Flash offer & campaign spotlight saved!');
      } else {
        showToast('err', data.error || 'Failed to save flash offer.');
      }
    } finally {
      setSavingOffer(false);
    }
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

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>
            <h1 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-sky-400" />
              <span>GrindBoard Admin Console</span>
            </h1>
          </div>

          <Link
            href="/pricing"
            className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-semibold text-sky-300"
          >
            View Live /pricing
          </Link>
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

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* TAB 1: PLANS & QUOTAS */}
        {activeTab === 'plans' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-900/70 border border-slate-800 px-4 py-3">
              <div className="text-xs text-slate-300">
                Recommended student pricing: Plus (₹49 / ₹249 / ₹399 / ₹799) &amp; Pro (₹99 / ₹499 / ₹799 / ₹1,499)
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

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {plans.map((plan, pIdx) => (
              <div
                key={plan.planId}
                className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4"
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
        {activeTab === 'offer' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">Active Flash Offer &amp; Spotlight</h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offerForm.offerActive}
                    onChange={(e) => setOfferForm((p) => ({ ...p, offerActive: e.target.checked }))}
                  />
                  <span className={offerForm.offerActive ? 'text-emerald-400' : 'text-slate-400'}>
                    {offerForm.offerActive ? 'Offer Live' : 'Inactive'}
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">Target Tier</span>
                  <select
                    value={offerForm.offerTargetPlan}
                    onChange={(e) =>
                      setOfferForm((p) => ({
                        ...p,
                        offerTargetPlan: e.target.value === 'plus' ? 'plus' : 'pro',
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  >
                    <option value="pro">Pro Pass</option>
                    <option value="plus">Plus Pass</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-400">Offer Badge Label</span>
                  <input
                    type="text"
                    value={offerForm.offerLabel}
                    onChange={(e) => setOfferForm((p) => ({ ...p, offerLabel: e.target.value }))}
                    placeholder="Launch Offer"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-400">Spotlight Headline</span>
                  <input
                    type="text"
                    value={offerForm.offerHeadline}
                    onChange={(e) => setOfferForm((p) => ({ ...p, offerHeadline: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-400">Spotlight Subtext</span>
                  <textarea
                    rows={2}
                    value={offerForm.offerSubtext}
                    onChange={(e) => setOfferForm((p) => ({ ...p, offerSubtext: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-400">Offer Ends At</span>
                  <input
                    type="datetime-local"
                    value={offerForm.offerEndsAt}
                    onChange={(e) => setOfferForm((p) => ({ ...p, offerEndsAt: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </label>
              </div>

              {/* Offer Prices */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <div className="text-xs font-bold text-slate-300">
                  Discounted Offer Prices ({offerForm.offerTargetPlan.toUpperCase()})
                </div>
                {DURATION_KEYS.map((dk) => (
                  <div key={dk} className="grid grid-cols-3 gap-2 items-center text-xs">
                    <span className="font-mono text-slate-400 uppercase">{dk}</span>
                    <input
                      type="number"
                      placeholder="Offer INR ₹"
                      value={offerForm.durations[dk]?.offerPriceInr ?? ''}
                      onChange={(e) =>
                        setOfferForm((p) => ({
                          ...p,
                          durations: {
                            ...p.durations,
                            [dk]: { ...p.durations[dk], offerPriceInr: e.target.value },
                          },
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                    <input
                      type="number"
                      placeholder="Offer USD $"
                      value={offerForm.durations[dk]?.offerPriceUsd ?? ''}
                      onChange={(e) =>
                        setOfferForm((p) => ({
                          ...p,
                          durations: {
                            ...p.durations,
                            [dk]: { ...p.durations[dk], offerPriceUsd: e.target.value },
                          },
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white"
                    />
                  </div>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={offerForm.bumpCampaignId}
                  onChange={(e) => setOfferForm((p) => ({ ...p, bumpCampaignId: e.target.checked }))}
                />
                <span>Generate new campaign ID (re-enables 1-time spotlight for users)</span>
              </label>

              <button
                type="button"
                disabled={savingOffer}
                onClick={handleSaveOffer}
                className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm cursor-pointer disabled:opacity-50"
              >
                {savingOffer ? 'Saving Offer...' : 'Launch / Update Offer'}
              </button>
            </div>

            {/* Transparent PNG Upload & Live Dark Surface Preview */}
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-white">Transparent Offer Artwork (.png)</h2>
                  <p className="text-xs text-slate-400">
                    Blends natively onto the dark spotlight modal with zero opaque background box.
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
                    className="p-2 rounded-xl bg-slate-950 hover:bg-rose-500/20 border border-slate-800 text-slate-400 hover:text-rose-300 cursor-pointer"
                    title="Clear PNG"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <label className="flex flex-col items-center justify-center gap-2 p-5 rounded-2xl border-2 border-dashed border-slate-700 hover:border-sky-400 bg-slate-950/60 cursor-pointer transition-colors text-xs text-slate-300">
                {uploadingPng ? (
                  <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                ) : (
                  <Upload className="w-5 h-5 text-sky-400" />
                )}
                <span>{uploadingPng ? 'Uploading transparent PNG...' : 'Click to upload transparent .png (max 5 MB)'}</span>
                <input type="file" accept="image/png" className="hidden" onChange={handlePngUpload} />
              </label>

              <div className="rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-800 p-6 flex flex-col items-center justify-center min-h-[240px] text-center">
                {offerForm.offerBannerPngUrl ? (
                  <img
                    src={offerForm.offerBannerPngUrl}
                    alt="Transparent offer preview"
                    className="max-h-48 w-auto bg-transparent object-contain drop-shadow-[0_14px_32px_rgba(56,189,248,0.28)]"
                  />
                ) : (
                  <span className="text-xs text-slate-500">
                    No PNG uploaded yet — spotlight preview will appear here cleanly.
                  </span>
                )}
                <div className="mt-4 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[10px] font-bold uppercase">
                  {offerForm.offerLabel || 'Offer'}
                </div>
                <div className="mt-2 text-base font-bold text-white">
                  {offerForm.offerHeadline || 'Offer Headline'}
                </div>
              </div>
            </div>
          </div>
        )}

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
              {usersList.map((u) => {
                const sel = grantState[u.userId] || { planId: 'pro', durationKey: '1m' };
                return (
                  <div
                    key={u.userId}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white flex items-center gap-2">
                        <span>{u.username}</span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 uppercase text-[10px]">
                          {u.effectivePlan}
                          {u.isLifetime ? ' · Lifetime' : ''}
                        </span>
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
              })}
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
