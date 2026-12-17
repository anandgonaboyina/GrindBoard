'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Crown,
  Loader2,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import AuthModal from '@/components/auth/AuthModal';
import { isDemoSessionActive } from '@/lib/demoSession';
import { useBillingStore, type ClientPlanConfig } from '@/store/billingStore';
import type { BillingDurationKey } from '@/models/PlanConfig';

const DURATION_OPTIONS: Array<{ key: BillingDurationKey; label: string; sub?: string }> = [
  { key: '1m', label: '1 Month' },
  { key: '6m', label: '6 Months' },
  { key: '12m', label: '1 Year', sub: 'Best Value' },
  { key: 'lifetime', label: 'Lifetime', sub: 'One-time' },
];

interface QuoteResponse {
  planId: 'plus' | 'pro';
  durationKey: BillingDurationKey;
  currency: 'INR' | 'USD';
  originalAmount: number;
  offerAmount: number;
  offerApplied: boolean;
  couponCode: string | null;
  validCoupon: boolean;
  couponDiscount: number;
  finalAmount: number;
  message: string;
}

interface PricingSectionProps {
  initialPlan?: 'plus' | 'pro';
  compact?: boolean;
  onUpgradeComplete?: () => void;
}

function formatCurrency(amount: number, currency: 'INR' | 'USD'): string {
  if (currency === 'INR') return `₹${amount.toLocaleString('en-IN')}`;
  return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

function buildPlanFeatures(plan: ClientPlanConfig): string[] {
  const notesText =
    plan.maxSyncedNotes === -1
      ? 'Unlimited cloud-synced Notes'
      : `${plan.maxSyncedNotes} cloud-synced Note${plan.maxSyncedNotes === 1 ? '' : 's'} (unlimited local)`;
  const roadmapsText =
    plan.maxSyncedRoadmaps === -1
      ? 'Unlimited cloud-synced Roadmaps'
      : `${plan.maxSyncedRoadmaps} cloud-synced Roadmap${plan.maxSyncedRoadmaps === 1 ? '' : 's'} (unlimited local)`;
  const sizeText =
    plan.maxItemSizeKb >= 1024
      ? `Up to ${Math.round(plan.maxItemSizeKb / 1024)} MB per cloud item`
      : `Up to ${plan.maxItemSizeKb} KB per cloud item`;
  const historyText =
    plan.analyticsHistoryDays === -1
      ? 'All-time focus history & heatmaps'
      : `${plan.analyticsHistoryDays}-day analytics & heatmap window`;

  const items = [notesText, roadmapsText, sizeText, historyText, 'All 22+ built-in Companion skins free'];
  if (plan.allowCustomCompanion) items.push('Upload your own Custom Transparent PNG Companion');
  if (plan.allowCloudAudioWallpaper) items.push('Custom alarm uploads & cloud wallpaper URLs');
  return items;
}

export default function PricingSection({
  initialPlan = 'pro',
  compact = false,
  onUpgradeComplete,
}: PricingSectionProps) {
  const { plans, spotlight, userEntitlement, fetchBillingPlans, setEntitlement } = useBillingStore();

  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [durationKey, setDurationKey] = useState<BillingDurationKey>('1m');
  const [selectedPlan, setSelectedPlan] = useState<'plus' | 'pro'>(initialPlan);
  const [couponInput, setCouponInput] = useState('');
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const couponTouchedRef = useRef(false);

  const inDemo = typeof window !== 'undefined' && isDemoSessionActive();

  useEffect(() => {
    setSelectedPlan(initialPlan);
  }, [initialPlan]);

  useEffect(() => {
    if (!inDemo) {
      void fetchBillingPlans(true);
    }
  }, [fetchBillingPlans, inDemo]);

  const activeSpotlightLive =
    Boolean(spotlight) &&
    (!spotlight?.offerEndsAt || new Date(spotlight.offerEndsAt).getTime() > Date.now());

  // Automatically apply active special-offer token when pricing opens (unless user manually cleared/edited)
  useEffect(() => {
    if (
      activeSpotlightLive &&
      spotlight?.offerCouponCode &&
      !couponTouchedRef.current &&
      !couponInput.trim()
    ) {
      setCouponInput(spotlight.offerCouponCode.toUpperCase());
    }
  }, [activeSpotlightLive, spotlight?.offerCouponCode, couponInput]);

  const activePaidPlanConfig = useMemo(
    () => plans.find((p) => p.planId === selectedPlan) || plans.find((p) => p.planId === 'pro') || plans[0],
    [plans, selectedPlan],
  );

  // Compute server quote cleanly whenever selection or plans/spotlight change
  const refreshServerQuote = async (codeOverride?: string) => {
    setQuoteLoading(true);
    try {
      const res = await fetch('/api/billing/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: selectedPlan,
          durationKey,
          currency,
          couponCode: codeOverride !== undefined ? codeOverride : couponInput,
        }),
      });
      const data = await res.json();
      if (res.ok && data.quote) {
        setQuote(data.quote);
      }
    } catch {
      // Fall back silently to plan card values
    } finally {
      setQuoteLoading(false);
    }
  };

  useEffect(() => {
    if (!inDemo) {
      const activeCode =
        couponInput.trim() ||
        (!couponTouchedRef.current && activeSpotlightLive && spotlight?.offerCouponCode
          ? spotlight.offerCouponCode
          : '');
      void refreshServerQuote(activeCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlan, durationKey, currency, plans, activeSpotlightLive, spotlight?.offerCouponCode]);

  const handleTestModeUpgrade = async () => {
    setStatusMessage(null);
    if (inDemo) {
      setAuthModalOpen(true);
      return;
    }

    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('dashboard_sync_token') || localStorage.getItem('token')
        : null;
    if (!token) {
      setAuthModalOpen(true);
      return;
    }

    setCheckoutLoading(true);
    try {
      const checkoutRes = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          planId: selectedPlan,
          durationKey,
          currency,
          couponCode: quote?.validCoupon ? quote.couponCode : couponInput.trim() || null,
          provider: 'mock',
        }),
      });

      const checkoutData = await checkoutRes.json();
      if (!checkoutRes.ok || !checkoutData.order?.id) {
        setStatusMessage({ type: 'err', text: checkoutData.error || 'Checkout failed.' });
        return;
      }

      const confirmRes = await fetch('/api/billing/mock-confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orderId: checkoutData.order.id }),
      });

      const confirmData = await confirmRes.json();
      if (!confirmRes.ok || !confirmData.success) {
        setStatusMessage({ type: 'err', text: confirmData.error || 'Test confirmation failed.' });
        return;
      }

      if (confirmData.entitlement) {
        setEntitlement({
          effectivePlan: confirmData.entitlement.plan,
          rawPlan: confirmData.entitlement.plan,
          planExpiresAt: confirmData.entitlement.planExpiresAt,
          isLifetime: confirmData.entitlement.isLifetime,
          isSupporter: confirmData.entitlement.isSupporter,
        });
      }
      await fetchBillingPlans(true);
      setStatusMessage({
        type: 'ok',
        text: `${selectedPlan.toUpperCase()} Pass (${DURATION_OPTIONS.find((d) => d.key === durationKey)?.label}) activated in Test Mode!`,
      });
      onUpgradeComplete?.();
    } catch {
      setStatusMessage({ type: 'err', text: 'Network error during Test Mode upgrade.' });
    } finally {
      setCheckoutLoading(false);
    }
  };

  return (
    <div className="w-full space-y-6">
      {activeSpotlightLive && spotlight && (
        <div className="rounded-2xl bg-gradient-to-r from-amber-500/15 via-sky-500/10 to-slate-900 border border-amber-400/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black uppercase tracking-wider">
                {spotlight.offerLabel}
              </span>
              <span className="text-sm font-bold text-white">{spotlight.offerHeadline}</span>
              {spotlight.offerCouponDiscountPercent ? (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
                  {spotlight.offerCouponDiscountPercent}% OFF
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-300 flex flex-wrap items-center gap-1.5">
              <span>{spotlight.offerSubtext}</span>
              {spotlight.offerEndsAt && (
                <span className="inline-flex items-center gap-1 text-rose-300 font-semibold">
                  <Clock className="w-3 h-3" />
                  Ends {new Date(spotlight.offerEndsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </p>
          </div>
          {spotlight.offerCouponCode && (
            <button
              type="button"
              onClick={() => {
                const code = spotlight.offerCouponCode!;
                couponTouchedRef.current = false;
                setCouponInput(code);
                void refreshServerQuote(code);
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-extrabold text-xs cursor-pointer transition-colors ${
                couponInput.trim().toUpperCase() === spotlight.offerCouponCode.toUpperCase() && quote?.validCoupon
                  ? 'bg-emerald-400 text-slate-950'
                  : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span>
                {couponInput.trim().toUpperCase() === spotlight.offerCouponCode.toUpperCase() && quote?.validCoupon
                  ? `Applied: ${spotlight.offerCouponCode}`
                  : `Apply Token: ${spotlight.offerCouponCode}`}
                {spotlight.offerCouponDiscountPercent ? ` (-${spotlight.offerCouponDiscountPercent}%)` : ''}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Top Controls: Currency Toggle & Duration Pills */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-2xl p-2.5 sm:p-3">
        <div
          role="tablist"
          aria-label="Pass Duration"
          className="flex flex-wrap items-center justify-center gap-1.5"
        >
          {DURATION_OPTIONS.map((opt) => {
            const active = durationKey === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDurationKey(opt.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  active
                    ? 'bg-sky-400 text-slate-950 font-bold shadow-[0_0_20px_rgba(56,189,248,0.25)]'
                    : 'bg-slate-950/60 text-slate-300 hover:text-white border border-slate-800 hover:border-slate-700'
                }`}
              >
                <span>{opt.label}</span>
                {opt.sub && (
                  <span
                    className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-md font-bold ${
                      active ? 'bg-slate-950/15 text-slate-950' : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {opt.sub}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-slate-950 border border-slate-800 shrink-0">
          {(['INR', 'USD'] as const).map((cur) => {
            const active = currency === cur;
            return (
              <button
                key={cur}
                type="button"
                onClick={() => setCurrency(cur)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {cur === 'INR' ? 'INR ₹' : 'USD $'}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3 Plan Cards Grid */}
      <div className={`grid grid-cols-1 md:grid-cols-3 gap-4 ${compact ? '' : 'lg:gap-6'}`}>
        {plans.map((plan) => {
          const isFree = plan.planId === 'free';
          const isPro = plan.planId === 'pro';
          const isSelected = !isFree && selectedPlan === plan.planId;
          const isCurrent = userEntitlement.authenticated && userEntitlement.effectivePlan === plan.planId;
          const isHighlighted =
            (spotlight?.offerTargetPlan === plan.planId && spotlight) ||
            (plan.recommended && !spotlight);

          const priceObj = plan.durations?.[durationKey] || {
            basePriceInr: 0,
            offerPriceInr: null,
            basePriceUsd: 0,
            offerPriceUsd: null,
          };
          const basePrice = currency === 'INR' ? priceObj.basePriceInr : priceObj.basePriceUsd;
          const offerPrice = currency === 'INR' ? priceObj.offerPriceInr : priceObj.offerPriceUsd;
          const hasManualOffer =
            !isFree &&
            plan.offerActive &&
            offerPrice !== null &&
            offerPrice !== undefined &&
            offerPrice < basePrice;

          const tierCouponCode =
            !isFree && plan.offerActive && plan.offerCouponCode
              ? plan.offerCouponCode
              : !isFree && activeSpotlightLive && spotlight?.offerCouponCode
                ? spotlight.offerCouponCode
                : null;
          const tierCouponPct =
            !isFree && plan.offerActive && plan.offerCouponDiscountPercent
              ? Number(plan.offerCouponDiscountPercent)
              : !isFree && activeSpotlightLive && spotlight?.offerCouponDiscountPercent
                ? Number(spotlight.offerCouponDiscountPercent)
                : 0;

          const offerStagePrice = hasManualOffer ? offerPrice! : basePrice;
          const isCouponMatchingCard =
            Boolean(tierCouponCode) &&
            tierCouponPct > 0 &&
            (couponInput.trim().toUpperCase() === tierCouponCode!.toUpperCase() ||
              (plan.offerActive && !couponTouchedRef.current));

          const effectivePrice = isCouponMatchingCard
            ? currency === 'INR'
              ? Math.max(0, Math.round(offerStagePrice * (1 - tierCouponPct / 100)))
              : Math.max(0, Math.round(offerStagePrice * (1 - tierCouponPct / 100) * 100) / 100)
            : offerStagePrice;

          const hasOffer = !isFree && effectivePrice < basePrice;
          const offerPctOff =
            hasOffer && basePrice > 0
              ? Math.max(1, Math.round(((basePrice - effectivePrice) / basePrice) * 100))
              : 0;
          const features = buildPlanFeatures(plan);
          const oneMonthBase =
            currency === 'INR'
              ? plan.durations?.['1m']?.basePriceInr || 0
              : plan.durations?.['1m']?.basePriceUsd || 0;
          const monthsCount = durationKey === '6m' ? 6 : durationKey === '12m' ? 12 : 1;
          const savingsPct =
            !isFree && monthsCount > 1 && oneMonthBase > 0
              ? Math.max(0, Math.round((1 - effectivePrice / (oneMonthBase * monthsCount)) * 100))
              : 0;
          const perMonthVal =
            !isFree && monthsCount > 1
              ? Math.round((effectivePrice / monthsCount) * (currency === 'USD' ? 10 : 1)) /
                (currency === 'USD' ? 10 : 1)
              : null;

          return (
            <div
              key={plan.planId}
              className={`relative flex flex-col justify-between rounded-2xl border p-5 transition-all ${
                isSelected
                  ? 'bg-slate-900 border-sky-400 ring-1 ring-sky-400/50 shadow-[0_0_40px_rgba(56,189,248,0.14)]'
                  : isHighlighted
                    ? 'bg-slate-900/95 border-sky-500/50 shadow-[0_12px_40px_rgba(0,0,0,0.5)]'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-8 h-8 rounded-xl flex items-center justify-center border ${
                        isPro
                          ? 'bg-sky-500/15 border-sky-400/40 text-sky-400'
                          : plan.planId === 'plus'
                            ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-400'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                      }`}
                    >
                      {isPro ? (
                        <Crown className="w-4 h-4" />
                      ) : plan.planId === 'plus' ? (
                        <Zap className="w-4 h-4" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                    </span>
                    <h3 className="text-lg font-bold text-white tracking-tight">
                      {plan.displayName}
                    </h3>
                  </div>

                  {hasOffer ? (
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
                        -{offerPctOff}% OFF
                      </span>
                      {plan.offerActive && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                          {plan.offerLabel || 'Offer'}
                        </span>
                      )}
                    </div>
                  ) : isPro ? (
                    <span className="px-2 py-0.5 rounded-full bg-sky-400/15 border border-sky-400/35 text-sky-300 text-[10px] font-bold uppercase tracking-wider">
                      Popular
                    </span>
                  ) : null}
                </div>

                <p className="text-xs text-slate-400 leading-relaxed min-h-[34px]">
                  {plan.tagline}
                </p>

                <div className="mt-4 pb-4 border-b border-slate-800/80 flex flex-col gap-1.5">
                  <div className="flex items-baseline gap-2">
                  {isFree ? (
                    <>
                      <span className="text-3xl font-extrabold text-white tabular-nums">
                        {formatCurrency(0, currency)}
                      </span>
                      <span className="text-xs text-slate-500">forever free</span>
                    </>
                  ) : (
                    <>
                      <span className="text-3xl font-extrabold text-white tabular-nums">
                        {formatCurrency(effectivePrice, currency)}
                      </span>
                      {hasOffer && (
                        <span className="text-sm text-slate-500 line-through tabular-nums">
                          {formatCurrency(basePrice, currency)}
                        </span>
                      )}
                      <span className="text-xs text-slate-400">
                        / {DURATION_OPTIONS.find((d) => d.key === durationKey)?.label}
                      </span>
                    </>
                  )}
                  </div>
                  {!isFree && tierCouponCode && tierCouponPct > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlan(plan.planId as 'plus' | 'pro');
                        couponTouchedRef.current = false;
                        setCouponInput(tierCouponCode);
                        void refreshServerQuote(tierCouponCode);
                      }}
                      className={`self-start inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border transition-colors cursor-pointer ${
                        couponInput.trim().toUpperCase() === tierCouponCode.toUpperCase()
                          ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                          : 'bg-amber-400/10 hover:bg-amber-400/20 border-amber-400/35 text-amber-300'
                      }`}
                    >
                      <Tag className="w-3 h-3" />
                      <span>
                        {tierCouponCode} (-{tierCouponPct}%)
                        {couponInput.trim().toUpperCase() === tierCouponCode.toUpperCase() ? ' · Applied' : ' · Apply'}
                      </span>
                    </button>
                  )}
                  {!isFree && savingsPct > 0 && perMonthVal !== null && (
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-emerald-300">
                      <span>~{formatCurrency(perMonthVal, currency)}/mo</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px]">
                        Save {savingsPct}% vs monthly
                      </span>
                    </div>
                  )}
                </div>

                <ul className="mt-4 space-y-2.5 text-xs text-slate-300">
                  {features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isPro ? 'text-sky-400' : plan.planId === 'plus' ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-3">
                {isFree ? (
                  <div
                    className={`w-full py-2.5 px-4 rounded-xl text-center text-xs font-semibold border ${
                      isCurrent
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    {isCurrent ? 'Current Plan' : 'Included Free'}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectedPlan(plan.planId as 'plus' | 'pro')}
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.28)]'
                        : 'bg-slate-800 hover:bg-slate-700 text-white border border-slate-700'
                    }`}
                  >
                    {isCurrent
                      ? userEntitlement.isLifetime
                        ? 'Lifetime Active ✓'
                        : isSelected
                          ? `Extend ${plan.displayName} Selected`
                          : `Extend ${plan.displayName}`
                      : isSelected
                        ? `Selected · ${plan.displayName}`
                        : `Select ${plan.displayName} Pass`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Checkout Summary & Server-Verified Coupon Bar */}
      {activePaidPlanConfig && activePaidPlanConfig.planId !== 'free' && (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-300 text-[10px] font-bold uppercase tracking-wider">
                One-Time Prepaid Pass
              </span>
              <h4 className="text-sm font-bold text-white">
                GrindBoard {activePaidPlanConfig.displayName} ·{' '}
                {DURATION_OPTIONS.find((d) => d.key === durationKey)?.label}
              </h4>
              {userEntitlement.isSupporter && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                  Supporter
                </span>
              )}
            </div>

            {/* Active Offer Token Shortcut */}
            {activeSpotlightLive && spotlight?.offerCouponCode && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const code = spotlight.offerCouponCode!;
                    couponTouchedRef.current = false;
                    setCouponInput(code);
                    void refreshServerQuote(code);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                    couponInput.trim().toUpperCase() === spotlight.offerCouponCode.toUpperCase() && quote?.validCoupon
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/40 text-amber-300'
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  <span>
                    Active Token: {spotlight.offerCouponCode}
                    {spotlight.offerCouponDiscountPercent ? ` (-${spotlight.offerCouponDiscountPercent}%)` : ''}
                  </span>
                </button>
              </div>
            )}

            {/* Coupon Input */}
            <div className="flex flex-wrap items-center gap-2 max-w-md">
              <div className="relative flex-1 min-w-[160px]">
                <Tag className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => {
                    couponTouchedRef.current = true;
                    setCouponInput(e.target.value.toUpperCase());
                  }}
                  placeholder="Promo coupon code..."
                  className="w-full pl-8 pr-8 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-xs text-white placeholder:text-slate-500 outline-none uppercase"
                />
                {couponInput && (
                  <button
                    type="button"
                    aria-label="Clear coupon"
                    onClick={() => {
                      couponTouchedRef.current = true;
                      setCouponInput('');
                      void refreshServerQuote('');
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  couponTouchedRef.current = true;
                  void refreshServerQuote(couponInput);
                }}
                disabled={quoteLoading}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {quoteLoading ? '...' : 'Apply'}
              </button>
            </div>

            {quote?.message && (
              <p
                className={`text-xs font-medium ${
                  quote.validCoupon ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {quote.message}
              </p>
            )}

            {statusMessage && (
              <p
                className={`text-xs font-semibold ${
                  statusMessage.type === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {statusMessage.text}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-800">
            <div className="text-left lg:text-right">
              <div className="text-[11px] text-slate-400">Total Prepaid Payable</div>
              <div className="flex items-baseline gap-2 lg:justify-end">
                <span className="text-2xl font-extrabold text-white tabular-nums">
                  {formatCurrency(
                    quote?.finalAmount ??
                      (currency === 'INR'
                        ? activePaidPlanConfig.durations[durationKey].offerPriceInr ??
                          activePaidPlanConfig.durations[durationKey].basePriceInr
                        : activePaidPlanConfig.durations[durationKey].offerPriceUsd ??
                          activePaidPlanConfig.durations[durationKey].basePriceUsd),
                    currency,
                  )}
                </span>
                {quote && quote.originalAmount > quote.finalAmount && (
                  <span className="text-xs text-slate-500 line-through tabular-nums">
                    {formatCurrency(quote.originalAmount, currency)}
                  </span>
                )}
              </div>
              {quote && (quote.offerApplied || quote.validCoupon) && (
                <div className="mt-1 flex flex-wrap items-center lg:justify-end gap-1.5 text-[10px] font-semibold">
                  {quote.offerApplied && quote.originalAmount > quote.offerAmount && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300">
                      Offer: -{formatCurrency(quote.originalAmount - quote.offerAmount, currency)}
                    </span>
                  )}
                  {quote.validCoupon && quote.couponDiscount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
                      {quote.couponCode}: -{formatCurrency(quote.couponDiscount, currency)}
                    </span>
                  )}
                </div>
              )}
              <div className="text-[10px] text-slate-500 mt-0.5">
                One-Time Prepaid Pass — No Auto-Renewal · Web &amp; Windows .exe
              </div>
            </div>

            <button
              type="button"
              onClick={handleTestModeUpgrade}
              disabled={checkoutLoading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm shadow-[0_0_24px_rgba(56,189,248,0.28)] transition-all cursor-pointer disabled:opacity-60"
            >
              {checkoutLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>
                {inDemo
                  ? 'Sign Up to Upgrade'
                  : 'Test Mode Upgrade (Instant Pass)'}
              </span>
            </button>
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
