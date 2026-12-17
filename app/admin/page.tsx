'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Crown,
  Loader2,
  Newspaper,
  Plus,
  Power,
  Receipt,
  Search,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import AdminNewsManager from '@/components/admin/News/AdminNewsManager';
import { ensureGlobalFilePickerListeners, markFilePickerOpen } from '@/lib/filePickerGuard';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { formatCurrencyAmount, formatOfferCountdownParts } from '@/lib/billingClient';

type AdminTab = 'plans' | 'offer' | 'coupons' | 'orders' | 'users' | 'news';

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
  const [turningOffOffer, setTurningOffOffer] = useState(false);
  const [removingOfferImg, setRemovingOfferImg] = useState(false);
  const [deletingOffer, setDeletingOffer] = useState(false);
  const [adminNowMs, setAdminNowMs] = useState(() => Date.now());
  const [previewImgFailed, setPreviewImgFailed] = useState(false);
  const [copiedCouponId, setCopiedCouponId] = useState<string | null>(null);

  // Coupons state
  const [coupons, setCoupons] = useState<any[]>([]);
  const [newCoupon, setNewCoupon] = useState({
    code: '',
    discountType: 'percent' as 'percent' | 'flat',
    discountValue: '25',
    applicablePlans: ['plus', 'pro'] as ('plus' | 'pro')[],
    unlimitedUses: true,
    maxUses: '50',
    expiresAt: '',
    active: true,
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

  // Orders Reconciliation state
  const [ordersList, setOrdersList] = useState<any[]>([]);
  const [ordersCounts, setOrdersCounts] = useState({ all: 0, paid: 0, pending: 0, failed: 0 });
  const [ordersStatusFilter, setOrdersStatusFilter] = useState<'all' | 'paid' | 'pending' | 'failed'>('all');
  const [ordersQuery, setOrdersQuery] = useState('');
  const [ordersLoading, setOrdersLoading] = useState(false);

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
      const [plansRes, couponsRes, usersRes, ordersRes] = await Promise.all([
        fetch('/api/admin/billing/plans', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/billing/coupons', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/billing/users', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/billing/orders', { headers: { Authorization: `Bearer ${token}` } }),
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
            ? toLocalDateTimeInput(holder.offerEndsAt)
            : toLocalDateTimeInput(new Date(Date.now() + 24 * 3600 * 1000));
          setOfferForm({
            offerActive: Boolean(holder.offerActive),
            offerTargetPlan: holder.offerTargetPlan === 'plus' ? 'plus' : 'pro',
            offerLabel: holder.offerLabel || 'EXAM WEEK',
            offerHeadline: holder.offerHeadline || '40% Off Pro Pass',
            offerSubtext: holder.offerSubtext || '',
            offerEndsAt: dtVal,
            offerBannerPngUrl: holder.offerBannerPngUrl || '',
            offerBannerPublicId: holder.offerBannerPublicId || null,
            offerCouponCode: holder.offerCouponCode || '',
            offerCouponDiscountPercent:
              holder.offerCouponDiscountPercent != null
                ? String(holder.offerCouponDiscountPercent)
                : '',
            bumpCampaignId: false,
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

      if (ordersRes.ok) {
        const od = await ordersRes.json();
        setOrdersList(od.orders || []);
        if (od.counts) setOrdersCounts(od.counts);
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

  useEffect(() => {
    const id = setInterval(() => setAdminNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setPreviewImgFailed(false);
  }, [offerForm.offerBannerPngUrl]);

  const handleSaveOffer = async (publishActiveOverride?: boolean) => {
    const shouldPublish =
      publishActiveOverride !== undefined ? publishActiveOverride : true;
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
            offerActive: shouldPublish,
            offerTargetPlan: offerForm.offerTargetPlan,
            offerLabel: offerForm.offerLabel,
            offerHeadline: offerForm.offerHeadline,
            offerSubtext: offerForm.offerSubtext,
            offerEndsAt: offerForm.offerEndsAt
              ? new Date(offerForm.offerEndsAt).toISOString()
              : new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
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
        setOfferForm((p) => ({ ...p, offerActive: shouldPublish }));
        if (Array.isArray(data.coupons)) setCoupons(data.coupons);
        const updatedHolder = (data.plans || []).find((p: any) => p.offerActive);
        if (updatedHolder?.offerCampaignId) {
          try {
            window.localStorage.removeItem(`grindboard_dismissed_offer_${updatedHolder.offerCampaignId}`);
          } catch {}
        }
        showToast('ok', shouldPublish ? 'Flash Offer published live!' : 'Offer saved as draft.');
      } else {
        showToast('err', data.error || 'Failed to publish flash offer.');
      }
    } finally {
      setSavingOffer(false);
    }
  };

  const handleTurnOffOffer = async () => {
    setTurningOffOffer(true);
    try {
      const res = await fetch('/api/admin/billing/plans', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ deactivateFlashOffer: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        if (Array.isArray(data.coupons)) setCoupons(data.coupons);
        setOfferForm((p) => ({ ...p, offerActive: false }));
        showToast('ok', 'Offer turned off. All pricing returned to normal.');
      } else {
        showToast('err', data.error || 'Failed to turn off offer.');
      }
    } finally {
      setTurningOffOffer(false);
    }
  };

  const handleRemoveOfferImage = async () => {
    setRemovingOfferImg(true);
    try {
      const res = await fetch('/api/admin/billing/plans', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ removeOfferImage: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setPlans(data.plans || plans);
        setOfferForm((p) => ({
          ...p,
          offerBannerPngUrl: '',
          offerBannerPublicId: null,
        }));
        showToast('ok', 'Offer artwork removed from Cloudinary.');
      } else {
        showToast('err', data.error || 'Failed to remove artwork.');
      }
    } finally {
      setRemovingOfferImg(false);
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
    if (newCoupon.applicablePlans.length === 0) {
      showToast('err', 'Select at least one tier (Plus or Pro) for this promo code.');
      return;
    }
    setCreatingCoupon(true);
    try {
      const res = await fetch('/api/admin/billing/coupons', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          code: newCoupon.code.trim().toUpperCase(),
          discountType: newCoupon.discountType,
          discountValue: Number(newCoupon.discountValue),
          applicablePlans: newCoupon.applicablePlans,
          maxUses: newCoupon.unlimitedUses ? null : newCoupon.maxUses ? Number(newCoupon.maxUses) : null,
          expiresAt: newCoupon.expiresAt || null,
          active: newCoupon.active,
        }),
      });
      const data = await res.json();
      if (res.ok && data.coupon) {
        setCoupons((prev) => [data.coupon, ...prev]);
        setNewCoupon({
          code: '',
          discountType: 'percent',
          discountValue: '25',
          applicablePlans: ['plus', 'pro'],
          unlimitedUses: true,
          maxUses: '50',
          expiresAt: '',
          active: true,
        });
        showToast('ok', `Promo code ${data.coupon.code} created.`);
      } else {
        showToast('err', data.error || 'Failed to create promo code.');
      }
    } finally {
      setCreatingCoupon(false);
    }
  };

  const generatePromoCode = () => {
    const val = Math.max(5, Math.min(95, Math.round(Number(newCoupon.discountValue) || 25)));
    const prefixes = ['GRIND', 'FOCUS', 'PASS', 'BOOST', 'DEEP'];
    const p = prefixes[Math.floor(Math.random() * prefixes.length)];
    setNewCoupon((prev) => ({ ...prev, code: `${p}${val}` }));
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

  const handleSearchOrders = async (
    nextStatus: 'all' | 'paid' | 'pending' | 'failed' = ordersStatusFilter,
    nextQ: string = ordersQuery,
  ) => {
    setOrdersLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('status', nextStatus);
      if (nextQ.trim()) params.set('q', nextQ.trim());
      const res = await fetch(`/api/admin/billing/orders?${params.toString()}`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (res.ok) {
        setOrdersList(data.orders || []);
        if (data.counts) setOrdersCounts(data.counts);
      }
    } finally {
      setOrdersLoading(false);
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
            { id: 'offer', label: 'Flash Offer', icon: Sparkles },
            { id: 'coupons', label: 'Promo Codes', icon: Tag },
            { id: 'orders', label: 'Orders', icon: Receipt },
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
          const liveCountdown = livePlanInDb?.offerEndsAt
            ? formatOfferCountdownParts(livePlanInDb.offerEndsAt, adminNowMs)
            : null;
          const dbOfferIsReallyLive = Boolean(livePlanInDb && liveCountdown && !liveCountdown.expired);

          // Inline validation across sale prices & end date
          const rowDiagnostics = DURATION_KEYS.map((dk) => {
            const baseInr = Number(targetPlanObj?.durations?.[dk]?.basePriceInr || 0);
            const baseUsd = Number(targetPlanObj?.durations?.[dk]?.basePriceUsd || 0);
            const rawInr = String(offerForm.durations[dk]?.offerPriceInr ?? '').trim();
            const rawUsd = String(offerForm.durations[dk]?.offerPriceUsd ?? '').trim();
            const nInr = rawInr === '' ? null : Number(rawInr);
            const nUsd = rawUsd === '' ? null : Number(rawUsd);
            const errInr =
              nInr !== null && (!Number.isFinite(nInr) || nInr <= 0 || nInr >= baseInr)
                ? `INR sale price must be between ₹1 and ₹${Math.max(1, baseInr - 1)}`
                : null;
            const errUsd =
              nUsd !== null && (!Number.isFinite(nUsd) || nUsd <= 0 || nUsd >= baseUsd)
                ? `USD sale price must be between $0.01 and $${Math.max(0.01, baseUsd - 0.01)}`
                : null;
            const validInr = nInr !== null && !errInr;
            const validUsd = nUsd !== null && !errUsd;
            const pctOffInr = validInr && baseInr > 0 ? Math.round(((baseInr - nInr!) / baseInr) * 100) : null;
            const pctOffUsd = validUsd && baseUsd > 0 ? Math.round(((baseUsd - nUsd!) / baseUsd) * 100) : null;
            return {
              dk,
              baseInr,
              baseUsd,
              rawInr,
              rawUsd,
              nInr,
              nUsd,
              errInr,
              errUsd,
              validInr,
              validUsd,
              pctOffInr,
              pctOffUsd,
            };
          });

          const hasAnyPriceError = rowDiagnostics.some((r) => Boolean(r.errInr || r.errUsd));
          const hasAtLeastOneSalePrice = rowDiagnostics.some((r) => r.validInr || r.validUsd);
          const endsAtMs = offerForm.offerEndsAt ? new Date(offerForm.offerEndsAt).getTime() : NaN;
          const endDateInvalid = !Number.isFinite(endsAtMs) || endsAtMs <= adminNowMs;
          const canPublish = !hasAnyPriceError && hasAtLeastOneSalePrice && !endDateInvalid;

          // Pick primary preview duration (1m if discounted, else first discounted row, else 1m)
          const previewRow =
            rowDiagnostics.find((r) => r.dk === '1m' && (r.validInr || r.validUsd)) ||
            rowDiagnostics.find((r) => r.validInr || r.validUsd) ||
            rowDiagnostics[0];
          const previewPct = previewRow.pctOffInr ?? previewRow.pctOffUsd ?? 0;
          const previewCountdown = formatOfferCountdownParts(
            offerForm.offerEndsAt ? new Date(offerForm.offerEndsAt).toISOString() : null,
            adminNowMs,
          );
          const hasAnySpecialPrices = rowDiagnostics.some((r) => r.rawInr !== '' || r.rawUsd !== '');

          return (
            <div className="space-y-5">
              {/* Top Live Status Bar */}
              <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold tracking-wide border tabular-nums ${
                      dbOfferIsReallyLive
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        dbOfferIsReallyLive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                      }`}
                    />
                    {dbOfferIsReallyLive
                      ? `LIVE NOW · Ends in ${liveCountdown?.verbose} (${livePlanInDb.displayName})`
                      : 'OFF / HIDDEN'}
                  </span>

                  {livePlanInDb?.offerLabel && dbOfferIsReallyLive && (
                    <span className="text-xs text-slate-400">
                      Showing <strong className="text-white">{livePlanInDb.offerLabel}</strong>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {dbOfferIsReallyLive && (
                    <button
                      type="button"
                      disabled={turningOffOffer}
                      onClick={handleTurnOffOffer}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-bold text-amber-300 cursor-pointer disabled:opacity-50"
                    >
                      {turningOffOffer ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Power className="w-3.5 h-3.5" />
                      )}
                      <span>Turn Off Offer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={deletingOffer}
                    onClick={handleDeleteOffer}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-bold text-rose-300 cursor-pointer disabled:opacity-50"
                  >
                    {deletingOffer ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Reset All</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: 5-Step Plain-English Offer Builder */}
                <div className="lg:col-span-7 space-y-5">
                  {/* Step 1: Which tier & short label */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
                    <div>
                      <h2 className="text-sm font-bold text-white">1. Which tier &amp; short label?</h2>
                      <p className="text-[11px] text-slate-400">
                        Pick who gets the discount and write short copy users immediately understand.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-300 font-medium">Tier on Sale</span>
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
                        <span className="text-slate-300 font-medium">Badge (short)</span>
                        <input
                          type="text"
                          value={offerForm.offerLabel}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerLabel: e.target.value }))}
                          placeholder="e.g. EXAM WEEK"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>

                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-slate-300 font-medium">Headline</span>
                        <input
                          type="text"
                          value={offerForm.offerHeadline}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerHeadline: e.target.value }))}
                          placeholder="e.g. 40% Off Pro Pass"
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>

                      <label className="space-y-1 sm:col-span-2">
                        <span className="text-slate-300 font-medium">Optional 1-Line Subtext</span>
                        <input
                          type="text"
                          value={offerForm.offerSubtext}
                          onChange={(e) => setOfferForm((p) => ({ ...p, offerSubtext: e.target.value }))}
                          placeholder="e.g. Unlimited cloud sync & all-time focus analytics — one-time pass."
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Step 2: Sale Prices (INR & USD) */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-white">
                          2. Sale Prices ({offerForm.offerTargetPlan.toUpperCase()})
                        </h2>
                        <p className="text-[11px] text-slate-400">
                          Leave blank to keep a duration at regular price. Must be &gt; 0 and below normal price.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {[20, 30, 40, 50].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              const nextDurations: Record<string, { offerPriceInr: string; offerPriceUsd: string }> = {
                                ...offerForm.durations,
                              };
                              for (const dk of DURATION_KEYS) {
                                const bInr = Number(targetPlanObj?.durations?.[dk]?.basePriceInr || 0);
                                const bUsd = Number(targetPlanObj?.durations?.[dk]?.basePriceUsd || 0);
                                nextDurations[dk] = {
                                  offerPriceInr: bInr > 1 ? String(Math.max(1, Math.round(bInr * (1 - pct / 100)))) : '',
                                  offerPriceUsd:
                                    bUsd > 0.1
                                      ? String(Math.max(0.5, Math.round(bUsd * (1 - pct / 100) * 100) / 100))
                                      : '',
                                };
                              }
                              setOfferForm((p) => ({ ...p, durations: nextDurations }));
                            }}
                            className="px-2 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-sky-300 cursor-pointer"
                          >
                            Apply {pct}% off
                          </button>
                        ))}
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
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[10px] font-semibold text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Clear</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {rowDiagnostics.map((row) => {
                        const rowErr = row.errInr || row.errUsd;
                        const labelMap: Record<string, string> = {
                          '1m': '1 Month',
                          '6m': '6 Months',
                          '12m': '1 Year',
                          lifetime: 'Lifetime',
                        };
                        return (
                          <div
                            key={row.dk}
                            className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 ${
                              rowErr
                                ? 'bg-rose-950/20 border-rose-500/40'
                                : 'bg-slate-950/70 border-slate-800'
                            }`}
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                              <div className="sm:col-span-3 min-w-0">
                                <div className="font-bold text-white">{labelMap[row.dk]}</div>
                                <div className="text-[10px] text-slate-500 tabular-nums">
                                  Normal ₹{row.baseInr} / ${row.baseUsd}
                                </div>
                              </div>

                              <div className="sm:col-span-3">
                                <div className="relative">
                                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">₹</span>
                                  <input
                                    type="number"
                                    min={1}
                                    placeholder={String(row.baseInr)}
                                    value={row.rawInr}
                                    onChange={(e) =>
                                      setOfferForm((p) => ({
                                        ...p,
                                        durations: {
                                          ...p.durations,
                                          [row.dk]: { ...p.durations[row.dk], offerPriceInr: e.target.value },
                                        },
                                      }))
                                    }
                                    className="w-full pl-6 pr-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-sky-400 text-white tabular-nums outline-none"
                                  />
                                </div>
                              </div>

                              <div className="sm:col-span-3">
                                <div className="relative">
                                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="0.01"
                                    placeholder={String(row.baseUsd)}
                                    value={row.rawUsd}
                                    onChange={(e) =>
                                      setOfferForm((p) => ({
                                        ...p,
                                        durations: {
                                          ...p.durations,
                                          [row.dk]: { ...p.durations[row.dk], offerPriceUsd: e.target.value },
                                        },
                                      }))
                                    }
                                    className="w-full pl-6 pr-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-sky-400 text-white tabular-nums outline-none"
                                  />
                                </div>
                              </div>

                              <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-1.5">
                                {row.validInr ? (
                                  <span className="text-[11px] font-semibold text-emerald-300 tabular-nums">
                                    ₹{row.baseInr} → ₹{row.nInr} ({row.pctOffInr}% off)
                                  </span>
                                ) : row.validUsd ? (
                                  <span className="text-[11px] font-semibold text-emerald-300 tabular-nums">
                                    ${row.baseUsd} → ${row.nUsd} ({row.pctOffUsd}% off)
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-slate-500">Regular price</span>
                                )}
                                {(row.rawInr !== '' || row.rawUsd !== '') && (
                                  <button
                                    type="button"
                                    title={`Reset ${labelMap[row.dk]} to regular price`}
                                    onClick={() =>
                                      setOfferForm((p) => ({
                                        ...p,
                                        durations: {
                                          ...p.durations,
                                          [row.dk]: { offerPriceInr: '', offerPriceUsd: '' },
                                        },
                                      }))
                                    }
                                    className="p-1 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {rowErr && <p className="text-[11px] text-rose-400 font-medium">{rowErr}</p>}
                          </div>
                        );
                      })}
                    </div>

                    {!hasAtLeastOneSalePrice && (
                      <p className="text-[11px] text-amber-300">
                        Enter at least one sale price above (or click &ldquo;Apply 30% off&rdquo;) before publishing.
                      </p>
                    )}
                  </div>

                  {/* Step 3: When does it end? */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-white">3. When does it end?</h2>
                        <p className="text-[11px] text-slate-400">
                          When the timer reaches 00:00:00, the floating widget hides automatically.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[
                          { label: '+24 Hours', hours: 24 },
                          { label: '+3 Days', hours: 72 },
                          { label: '+7 Days', hours: 168 },
                          { label: '+30 Days', hours: 720 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setOfferForm((p) => ({
                                ...p,
                                offerEndsAt: toLocalDateTimeInput(
                                  new Date(Date.now() + preset.hours * 3600 * 1000),
                                ),
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-semibold text-sky-300 cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <input
                      type="datetime-local"
                      value={offerForm.offerEndsAt}
                      onChange={(e) => setOfferForm((p) => ({ ...p, offerEndsAt: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white outline-none"
                    />
                    {endDateInvalid && (
                      <p className="text-[11px] text-rose-400 font-medium">
                        Choose a date &amp; time in the future.
                      </p>
                    )}
                  </div>

                  {/* Step 4: Floating Offer Artwork (Optional Transparent PNG) */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-white">
                          4. Floating Offer Artwork (Optional Transparent PNG)
                        </h2>
                        <p className="text-[11px] text-slate-400">
                          Stored in Cloudinary (<code className="text-slate-300">grindboard/offers</code>). Leave blank for the default sparkle icon.
                        </p>
                      </div>
                      {offerForm.offerBannerPngUrl && (
                        <button
                          type="button"
                          disabled={removingOfferImg}
                          onClick={handleRemoveOfferImage}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] font-semibold text-rose-300 cursor-pointer disabled:opacity-50"
                        >
                          {removingOfferImg ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>Remove Image</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                      <label
                        onClick={() => {
                          ensureGlobalFilePickerListeners();
                          markFilePickerOpen();
                        }}
                        className="sm:col-span-7 flex flex-col items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-slate-700 hover:border-sky-400 bg-slate-950/60 cursor-pointer transition-colors text-center text-slate-300"
                      >
                        {uploadingPng ? (
                          <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                        ) : (
                          <Upload className="w-5 h-5 text-sky-400" />
                        )}
                        <span>
                          {uploadingPng ? 'Uploading transparent PNG...' : 'Click to upload transparent .png (max 5 MB)'}
                        </span>
                        <input
                          type="file"
                          accept="image/png"
                          className="hidden"
                          onClick={() => markFilePickerOpen()}
                          onChange={handlePngUpload}
                        />
                      </label>

                      <div
                        className="sm:col-span-5 h-28 rounded-xl border border-slate-800 bg-slate-950 flex items-center justify-center p-2 overflow-hidden"
                        style={{
                          backgroundImage:
                            'radial-gradient(rgba(148,163,184,0.2) 1px, transparent 1px)',
                          backgroundSize: '12px 12px',
                        }}
                      >
                        {offerForm.offerBannerPngUrl && !previewImgFailed ? (
                          <img
                            src={offerForm.offerBannerPngUrl}
                            alt="Offer transparency preview"
                            onError={() => setPreviewImgFailed(true)}
                            className="max-h-24 w-auto bg-transparent object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-500">Checkerboard preview</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Step 5: User Visibility & Publish */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
                    <div>
                      <h2 className="text-sm font-bold text-white">5. User Visibility &amp; Optional Offer Code</h2>
                      <p className="text-[11px] text-slate-400">
                        Control whether dismissed users see this update again, or attach an optional offer coupon.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-400">Optional Bonus Token Code</span>
                        <input
                          type="text"
                          placeholder="Leave blank if prices are already discounted"
                          value={offerForm.offerCouponCode}
                          onChange={(e) =>
                            setOfferForm((p) => ({ ...p, offerCouponCode: e.target.value.toUpperCase() }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white uppercase font-mono outline-none"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-400">Extra Token Discount (%)</span>
                        <input
                          type="number"
                          min={1}
                          max={95}
                          placeholder="e.g. 10"
                          value={offerForm.offerCouponDiscountPercent}
                          onChange={(e) =>
                            setOfferForm((p) => ({ ...p, offerCouponDiscountPercent: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white outline-none"
                        />
                      </label>
                    </div>

                    <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer p-3 rounded-xl bg-slate-950 border border-slate-800">
                      <input
                        type="checkbox"
                        checked={offerForm.bumpCampaignId}
                        onChange={(e) => setOfferForm((p) => ({ ...p, bumpCampaignId: e.target.checked }))}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="block text-white">Notify everyone again (starts a new campaign)</strong>
                        <span className="text-[11px] text-slate-400">
                          Checked: users who dismissed an earlier offer will see this floating widget. Unchecked: silently updates prices/typos without re-showing to dismissed users.
                        </span>
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={savingOffer || !canPublish}
                        onClick={() => handleSaveOffer(true)}
                        className="flex-1 min-w-[180px] py-2.5 px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        {savingOffer ? 'Publishing...' : 'Publish Offer'}
                      </button>

                      <button
                        type="button"
                        disabled={savingOffer}
                        onClick={() => handleSaveOffer(false)}
                        className="px-4 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 cursor-pointer disabled:opacity-50"
                      >
                        Save as Draft
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Column: Live Previews */}
                <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
                  {/* Preview 1: Floating Active Offer Widget */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Live Preview · Floating Offer Widget
                      </h3>
                      <span className="text-[10px] text-emerald-300 font-semibold">Dashboard Corner</span>
                    </div>

                    <div className="rounded-2xl bg-slate-950/70 border border-slate-800/80 p-5 flex items-center justify-center">
                      <div className="relative w-full max-w-[276px] rounded-2xl bg-slate-950/95 border border-emerald-400/30 px-3 py-2.5 text-white">
                        <span className="absolute top-1.5 right-1.5 p-1 text-slate-500">
                          <X className="w-3.5 h-3.5" />
                        </span>
                        <div className="flex items-center gap-2.5 pr-5 min-w-0">
                          {offerForm.offerBannerPngUrl && !previewImgFailed ? (
                            <img
                              src={offerForm.offerBannerPngUrl}
                              alt="Floating preview"
                              onError={() => setPreviewImgFailed(true)}
                              className="w-10 h-10 shrink-0 bg-transparent object-contain"
                            />
                          ) : (
                            <div className="w-9 h-9 shrink-0 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
                              <Sparkles className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-emerald-400/15 border border-emerald-400/30 text-emerald-300 text-[9px] font-bold uppercase truncate max-w-[110px]">
                                {offerForm.offerLabel || 'LIMITED OFFER'}
                              </span>
                              {previewPct > 0 && (
                                <span className="text-[11px] font-extrabold text-sky-300 tabular-nums">
                                  {previewPct}% Off
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-bold text-white truncate">
                              {offerForm.offerHeadline || `${targetPlanObj?.displayName} Offer`}
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-baseline gap-1.5 tabular-nums">
                                <span className="font-extrabold text-white">
                                  {previewRow.validInr
                                    ? `₹${previewRow.nInr}`
                                    : previewRow.validUsd
                                      ? `$${previewRow.nUsd}`
                                      : `₹${previewRow.baseInr}`}
                                </span>
                                {(previewRow.validInr || previewRow.validUsd) && (
                                  <span className="text-[10px] text-slate-500 line-through">
                                    {previewRow.validInr ? `₹${previewRow.baseInr}` : `$${previewRow.baseUsd}`}
                                  </span>
                                )}
                              </div>
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold tabular-nums text-emerald-300">
                                <Clock className="w-2.5 h-2.5 text-emerald-400" />
                                <span>
                                  {previewCountdown.expired
                                    ? 'Set future time'
                                    : previewCountdown.under24h
                                      ? previewCountdown.hms
                                      : `Ends in ${previewCountdown.compact}`}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Preview 2: Plan Card Price Block */}
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Live Preview · Plan Card Price Block
                    </h3>

                    <div className="rounded-2xl bg-slate-950 border border-emerald-400/50 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-400">
                            <Crown className="w-3.5 h-3.5" />
                          </span>
                          <span className="text-sm font-bold text-white">
                            {targetPlanObj?.displayName || offerForm.offerTargetPlan.toUpperCase()}
                          </span>
                        </div>
                        {previewPct > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold uppercase tabular-nums">
                            -{previewPct}% Off
                          </span>
                        )}
                      </div>

                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-extrabold text-white tabular-nums">
                          {previewRow.validInr
                            ? `₹${previewRow.nInr}`
                            : previewRow.validUsd
                              ? `$${previewRow.nUsd}`
                              : `₹${previewRow.baseInr}`}
                        </span>
                        {(previewRow.validInr || previewRow.validUsd) && (
                          <span className="text-xs text-slate-500 line-through tabular-nums">
                            {previewRow.validInr ? `₹${previewRow.baseInr}` : `$${previewRow.baseUsd}`}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">/ {previewRow.dk.toUpperCase()}</span>
                      </div>

                      <div className="pt-2 border-t border-slate-800/80 grid grid-cols-2 gap-1.5 text-[11px] text-slate-400">
                        {rowDiagnostics.map((r) => (
                          <div key={r.dk} className="flex items-center justify-between bg-slate-900/70 rounded-lg px-2 py-1 tabular-nums">
                            <span className="uppercase font-mono text-[10px] text-slate-500">{r.dk}</span>
                            <span className={r.validInr ? 'text-emerald-300 font-semibold' : 'text-slate-400'}>
                              {r.validInr ? `₹${r.nInr}` : `₹${r.baseInr}`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB 3: PROMO CODES / COUPONS */}
        {activeTab === 'coupons' && (() => {
          const sampleTierId = newCoupon.applicablePlans.includes('pro')
            ? 'pro'
            : newCoupon.applicablePlans[0] || 'pro';
          const samplePlan = plans.find((p: any) => p.planId === sampleTierId);
          const sampleBaseInr = Number(samplePlan?.durations?.['1m']?.basePriceInr || 59);
          const rawVal = Math.max(0, Number(newCoupon.discountValue) || 0);
          const exampleOffInr =
            newCoupon.discountType === 'percent'
              ? Math.round((sampleBaseInr * Math.min(100, rawVal)) / 100 * 100) / 100
              : Math.min(sampleBaseInr, rawVal);
          const examplePayInr = Math.max(0, Math.round((sampleBaseInr - exampleOffInr) * 100) / 100);

          return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Form */}
              <form
                onSubmit={handleCreateCoupon}
                className="lg:col-span-5 rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4 text-xs"
              >
                <div>
                  <h2 className="text-base font-bold text-white">Create Promo Code</h2>
                  <p className="text-[11px] text-slate-400">
                    Shareable discount codes applied at checkout.
                  </p>
                </div>

                {/* Promo Code + Generate */}
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">Promo Code</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      placeholder="e.g. GRIND50"
                      value={newCoupon.code}
                      onChange={(e) => setNewCoupon((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white uppercase font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={generatePromoCode}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-sky-300 font-semibold cursor-pointer shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>Generate</span>
                    </button>
                  </div>
                </label>

                {/* Discount Type Toggle Pills */}
                <div className="space-y-1">
                  <span className="text-slate-300 font-medium block">Discount Type</span>
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
                    {[
                      { key: 'percent' as const, label: '% Percent Off' },
                      { key: 'flat' as const, label: '₹/$ Flat Off' },
                    ].map((opt) => {
                      const active = newCoupon.discountType === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setNewCoupon((p) => ({ ...p, discountType: opt.key }))}
                          className={`py-2 rounded-lg font-semibold cursor-pointer transition-colors ${
                            active ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Amount */}
                <label className="block space-y-1">
                  <span className="text-slate-300 font-medium">
                    Amount ({newCoupon.discountType === 'percent' ? '%' : '₹ / $ flat'})
                  </span>
                  <div className="relative">
                    <input
                      type="number"
                      required
                      min={1}
                      max={newCoupon.discountType === 'percent' ? 100 : undefined}
                      placeholder="25"
                      value={newCoupon.discountValue}
                      onChange={(e) => setNewCoupon((p) => ({ ...p, discountValue: e.target.value }))}
                      className="w-full px-3 py-2 pr-12 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-white tabular-nums outline-none"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">
                      {newCoupon.discountType === 'percent' ? '%' : 'INR/USD'}
                    </span>
                  </div>
                </label>

                {/* Applies To Checkboxes */}
                <div className="space-y-1.5">
                  <span className="text-slate-300 font-medium block">Applies To</span>
                  <div className="flex items-center gap-3">
                    {(['plus', 'pro'] as const).map((tierId) => {
                      const checked = newCoupon.applicablePlans.includes(tierId);
                      return (
                        <label
                          key={tierId}
                          className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer ${
                            checked
                              ? 'bg-sky-500/10 border-sky-400/40 text-white'
                              : 'bg-slate-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setNewCoupon((p) => {
                                const next = e.target.checked
                                  ? Array.from(new Set([...p.applicablePlans, tierId]))
                                  : p.applicablePlans.filter((t) => t !== tierId);
                                return { ...p, applicablePlans: next as ('plus' | 'pro')[] };
                              })
                            }
                          />
                          <span className="font-semibold capitalize">{tierId} Pass</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Usage Limit & Expiry */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300 font-medium">Usage Limit</span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newCoupon.unlimitedUses}
                          onChange={(e) =>
                            setNewCoupon((p) => ({ ...p, unlimitedUses: e.target.checked }))
                          }
                        />
                        <span>Unlimited</span>
                      </label>
                    </div>
                    <input
                      type="number"
                      min={1}
                      disabled={newCoupon.unlimitedUses}
                      placeholder="e.g. 50"
                      value={newCoupon.unlimitedUses ? '' : newCoupon.maxUses}
                      onChange={(e) => setNewCoupon((p) => ({ ...p, maxUses: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white disabled:opacity-45 outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-300 font-medium">Expiry Date</span>
                      <div className="flex items-center gap-1">
                        {[
                          { label: '+7d', days: 7 },
                          { label: '+30d', days: 30 },
                        ].map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => {
                              const d = new Date(Date.now() + chip.days * 86400000);
                              setNewCoupon((p) => ({
                                ...p,
                                expiresAt: d.toISOString().slice(0, 10),
                              }));
                            }}
                            className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-sky-300 cursor-pointer"
                          >
                            {chip.label}
                          </button>
                        ))}
                        {newCoupon.expiresAt && (
                          <button
                            type="button"
                            onClick={() => setNewCoupon((p) => ({ ...p, expiresAt: '' }))}
                            className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400 hover:text-white cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="date"
                      value={newCoupon.expiresAt}
                      onChange={(e) => setNewCoupon((p) => ({ ...p, expiresAt: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white outline-none"
                    />
                  </div>
                </div>

                {/* Status Toggle */}
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800">
                  <span className="text-slate-300 font-medium">Initial Status</span>
                  <button
                    type="button"
                    onClick={() => setNewCoupon((p) => ({ ...p, active: !p.active }))}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                      newCoupon.active
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {newCoupon.active ? 'Active' : 'Paused'}
                  </button>
                </div>

                {/* Live Example Receipt Preview */}
                <div className="rounded-xl bg-slate-950 border border-emerald-400/25 p-3 text-[11px] text-slate-300 leading-relaxed">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 block mb-1">
                    Live Example Receipt Preview
                  </span>
                  Example: On <strong className="text-white">{sampleTierId === 'pro' ? 'Pro' : 'Plus'} 1 Month</strong>{' '}
                  ({formatCurrencyAmount(sampleBaseInr, 'INR')}),{' '}
                  <code className="font-mono font-bold text-sky-300">
                    {newCoupon.code || 'YOURCODE'}
                  </code>{' '}
                  takes <strong className="text-emerald-300">{formatCurrencyAmount(exampleOffInr, 'INR')}</strong> off
                  {' → '}user pays <strong className="text-white">{formatCurrencyAmount(examplePayInr, 'INR')}</strong>.
                </div>

                <button
                  type="submit"
                  disabled={creatingCoupon}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{creatingCoupon ? 'Creating...' : 'Create Promo Code'}</span>
                </button>
              </form>

              {/* Right List: Existing Codes */}
              <div className="lg:col-span-7 rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-white">Existing Promo Codes ({coupons.length})</h2>
                  <span className="text-[11px] text-slate-400">
                    {coupons.filter((c) => c.active).length} active
                  </span>
                </div>

                <div className="space-y-2.5">
                  {coupons.map((c) => {
                    const plansList =
                      Array.isArray(c.applicablePlans) && c.applicablePlans.length > 0
                        ? c.applicablePlans.map((p: string) => (p === 'pro' ? 'Pro' : 'Plus')).join(' & ')
                        : 'Plus & Pro';
                    return (
                      <div
                        key={c._id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-sky-400 text-sm">{c.code}</span>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-bold text-[11px]">
                              {c.discountType === 'percent' ? `${c.discountValue}% off` : `₹/$${c.discountValue} flat off`}
                            </span>
                            <span className="text-slate-400">{plansList}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 tabular-nums">
                            <span>
                              Used: <strong className="text-slate-300">{c.usedCount}</strong> / {c.maxUses ?? '∞'}
                            </span>
                            <span>
                              Expires:{' '}
                              {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString() : 'Never'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                navigator.clipboard?.writeText(c.code);
                                setCopiedCouponId(c._id);
                                setTimeout(() => setCopiedCouponId(null), 1600);
                              } catch {}
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                            title="Copy promo code"
                          >
                            {copiedCouponId === c._id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span className="text-emerald-300">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>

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
                            className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                              c.active
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                                : 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'
                            }`}
                          >
                            {c.active ? 'Pause' : 'Resume'}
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
                            aria-label={`Delete ${c.code}`}
                            className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {coupons.length === 0 && (
                    <p className="text-xs text-slate-500 py-8 text-center">No promo codes yet.</p>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB 4: ORDERS & RECONCILIATION */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { key: 'all', label: `All (${ordersCounts.all})` },
                    { key: 'paid', label: `Paid (${ordersCounts.paid})` },
                    { key: 'pending', label: `Pending (${ordersCounts.pending})` },
                    { key: 'failed', label: `Failed (${ordersCounts.failed})` },
                  ] as const
                ).map((pill) => {
                  const active = ordersStatusFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => {
                        setOrdersStatusFilter(pill.key);
                        void handleSearchOrders(pill.key, ordersQuery);
                      }}
                      className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-sky-400 text-slate-950 font-bold'
                          : 'bg-slate-950 text-slate-300 border border-slate-800 hover:text-white'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-80">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search email, order_id, payment_id..."
                    value={ordersQuery}
                    onChange={(e) => setOrdersQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSearchOrders(ordersStatusFilter, ordersQuery);
                    }}
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-xs text-white outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={ordersLoading}
                  onClick={() => void handleSearchOrders(ordersStatusFilter, ordersQuery)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  {ordersLoading ? '...' : 'Search'}
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
              {ordersList.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  No payment orders match the current filter.
                </p>
              ) : (
                ordersList.map((o) => (
                  <div
                    key={o.id}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-white">{o.username}</span>
                        <span className="text-slate-400 truncate">{o.email || o.userId}</span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 uppercase text-[10px] font-bold">
                          {o.planId} · {o.durationKey}
                        </span>
                        {o.couponCode && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-amber-300 font-mono text-[10px] font-bold">
                            {o.couponCode}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
                        <span>Order: {o.providerOrderId}</span>
                        {o.providerPaymentId && <span>Payment: {o.providerPaymentId}</span>}
                        <span>Provider: {o.provider}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                      <div className="text-left md:text-right">
                        <div className="text-sm font-extrabold text-white tabular-nums">
                          {o.currency === 'USD' ? `$${o.finalAmount}` : `₹${o.finalAmount}`}
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          {o.createdAt ? new Date(o.createdAt).toLocaleString() : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg font-bold uppercase text-[10px] ${
                          o.status === 'paid'
                            ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300'
                            : o.status === 'failed'
                              ? 'bg-rose-500/15 border border-rose-500/35 text-rose-300'
                              : 'bg-amber-500/15 border border-amber-400/35 text-amber-300'
                        }`}
                      >
                        {o.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 5: USERS & PASSES */}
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
                        onChange={(e) => {
                          const nextPlan = e.target.value;
                          setGrantState((prev) => ({
                            ...prev,
                            [u.userId]: {
                              planId: nextPlan,
                              durationKey:
                                nextPlan === 'free'
                                  ? 'revoke'
                                  : sel.durationKey === 'revoke'
                                    ? '1m'
                                    : sel.durationKey,
                            },
                          }));
                        }}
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
