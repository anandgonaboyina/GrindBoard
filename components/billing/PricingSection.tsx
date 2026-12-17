'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Check,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import AuthModal from '@/components/auth/AuthModal';
import { isDemoSessionActive } from '@/lib/demoSession';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { loadRazorpayCheckoutScript } from '@/lib/razorpayClient';
import {
  DEFAULT_MANUAL_SUPPORT_EMAIL,
  DURATION_META,
  GRINDBOARD_UPI_ID,
  GRINDBOARD_UPI_PAYEE_NAME,
  computePreviewExpiryDate,
  formatCurrencyAmount,
  formatOfferCountdownParts,
  getDurationPriceBreakdown,
  getTierRank,
  isSpotlightStrictlyLive,
  planHasAnyValidOffer,
} from '@/lib/billingClient';
import { useBillingStore, type ClientPlanConfig } from '@/store/billingStore';
import type { BillingDurationKey } from '@/models/PlanConfig';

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
  initialDuration?: BillingDurationKey | null;
  compact?: boolean;
  onUpgradeComplete?: () => void;
}

function buildConcisePerks(plan: ClientPlanConfig): string[] {
  const isFree = plan.planId === 'free';
  const notesLine =
    plan.maxSyncedNotes === -1
      ? 'Unlimited cloud-synced Notes'
      : `${plan.maxSyncedNotes} cloud-synced Note${plan.maxSyncedNotes === 1 ? '' : 's'} (unlimited local)`;
  const roadmapsLine =
    plan.maxSyncedRoadmaps === -1
      ? 'Unlimited cloud-synced Roadmaps'
      : `${plan.maxSyncedRoadmaps} cloud-synced Roadmap${plan.maxSyncedRoadmaps === 1 ? '' : 's'}`;
  const sizeLine =
    plan.maxItemSizeKb >= 1024
      ? `${Math.round(plan.maxItemSizeKb / 1024)} MB per cloud item`
      : `${plan.maxItemSizeKb} KB per cloud item`;
  const historyLine =
    plan.analyticsHistoryDays === -1
      ? 'All-time focus history & heatmaps'
      : `${plan.analyticsHistoryDays}-day analytics & heatmap history`;

  const perks = [notesLine, roadmapsLine, `${sizeLine} · ${historyLine}`];
  if (isFree) {
    perks.push('All 22+ built-in Companions free');
  } else if (plan.allowCustomCompanion && plan.allowCloudAudioWallpaper) {
    perks.push('Custom Transparent PNG Companion + all 22+ free');
    perks.push('Cloud alarm audio & custom wallpaper URLs');
  } else {
    perks.push('All 22+ built-in Companions free');
  }
  return perks.slice(0, 6);
}

export default function PricingSection({
  initialPlan = 'pro',
  initialDuration = null,
  compact = false,
  onUpgradeComplete,
}: PricingSectionProps) {
  const {
    plans,
    spotlight,
    billingMode,
    serverClockOffsetMs,
    userEntitlement,
    fetchBillingPlans,
    setEntitlement,
    setRazorpayCheckoutOpen,
    expireOfferLocally,
  } = useBillingStore();

  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [durationKey, setDurationKey] = useState<BillingDurationKey>(initialDuration || '1m');
  const [selectedPlan, setSelectedPlan] = useState<'plus' | 'pro'>(initialPlan);
  const [couponInput, setCouponInput] = useState('');
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [refreshingPass, setRefreshingPass] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now() + serverClockOffsetMs);

  const summaryRef = useRef<HTMLDivElement>(null);
  const couponTouchedRef = useRef(false);
  const inDemo = typeof window !== 'undefined' && isDemoSessionActive();
  const inTauriDesktop = typeof window !== 'undefined' && isTauriDesktop();
  const canCheckout = Boolean(billingMode.canCheckout);
  const manualSupportEmail = billingMode.manualSupportEmail || DEFAULT_MANUAL_SUPPORT_EMAIL;
  const usdCheckoutEnabled =
    billingMode.usdEnabled || process.env.NEXT_PUBLIC_ENABLE_USD_CHECKOUT === 'true';

  useEffect(() => {
    setSelectedPlan(initialPlan);
  }, [initialPlan]);

  useEffect(() => {
    if (initialDuration) {
      setDurationKey(initialDuration);
    }
  }, [initialDuration]);

  useEffect(() => {
    if (!inDemo) {
      void fetchBillingPlans(true);
    }
  }, [fetchBillingPlans, inDemo]);

  // Keep synced with server clock and auto-drop offer pricing at 00:00:00
  const spotlightLive = isSpotlightStrictlyLive(spotlight, plans, nowMs);

  useEffect(() => {
    setNowMs(Date.now() + serverClockOffsetMs);
    if (!spotlight?.offerEndsAt) return;
    const id = setInterval(() => {
      const adjusted = Date.now() + serverClockOffsetMs;
      setNowMs(adjusted);
      const endsMs = new Date(spotlight.offerEndsAt!).getTime();
      if (Number.isFinite(endsMs) && endsMs <= adjusted) {
        expireOfferLocally();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [serverClockOffsetMs, spotlight?.offerEndsAt, expireOfferLocally]);

  // Auto-apply active offer coupon code once if present & untouched
  useEffect(() => {
    if (
      spotlightLive &&
      spotlight?.offerCouponCode &&
      !couponTouchedRef.current &&
      !couponInput.trim()
    ) {
      setCouponInput(spotlight.offerCouponCode.toUpperCase());
    }
  }, [spotlightLive, spotlight?.offerCouponCode, couponInput]);

  const activePaidPlanConfig = useMemo(
    () =>
      plans.find((p) => p.planId === selectedPlan) ||
      plans.find((p) => p.planId === 'pro') ||
      plans[0],
    [plans, selectedPlan],
  );

  // Reference tier for dynamic duration savings pills (uses selected plan)
  const referencePaidPlan = useMemo(
    () => plans.find((p) => p.planId === selectedPlan) || plans.find((p) => p.planId === 'pro'),
    [plans, selectedPlan],
  );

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
      // Fallback to local card breakdown when offline
    } finally {
      setQuoteLoading(false);
    }
  };

  useEffect(() => {
    if (!inDemo && canCheckout) {
      const activeCode =
        couponInput.trim() ||
        (!couponTouchedRef.current && spotlightLive && spotlight?.offerCouponCode
          ? spotlight.offerCouponCode
          : '');
      void refreshServerQuote(activeCode);
    } else {
      setQuote(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCheckout, selectedPlan, durationKey, currency, plans, spotlightLive, spotlight?.offerCouponCode]);

  const currentRank = getTierRank(userEntitlement.effectivePlan);
  const selectedPlanBreakdown = useMemo(
    () => getDurationPriceBreakdown(activePaidPlanConfig, durationKey, currency, nowMs),
    [activePaidPlanConfig, durationKey, currency, nowMs],
  );

  const expiryPreview = useMemo(
    () => computePreviewExpiryDate(userEntitlement, selectedPlan, durationKey, nowMs),
    [userEntitlement, selectedPlan, durationKey, nowMs],
  );

  const isSelectedTierOwnedForever =
    userEntitlement.authenticated &&
    userEntitlement.isLifetime &&
    currentRank >= getTierRank(selectedPlan);

  const handleSelectPlan = (planId: 'plus' | 'pro') => {
    setSelectedPlan(planId);
    setStatusMessage(null);
    requestAnimationFrame(() => {
      summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handlePayWithRazorpay = async () => {
    setStatusMessage(null);
    if (!canCheckout) {
      setStatusMessage({
        type: 'err',
        text: 'Automated checkout is not active right now. Pay via UPI and email your screenshot for manual activation.',
      });
      return;
    }
    if (inDemo) {
      setAuthModalOpen(true);
      return;
    }

    if (currency === 'USD' && !usdCheckoutEnabled) {
      setCurrency('INR');
      setStatusMessage({
        type: 'err',
        text: 'INR payments are live now — international USD checkout is coming soon.',
      });
      return;
    }

    if (inTauriDesktop) {
      const targetUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/pricing`
          : 'https://wallpaper-dashboard-cloud.vercel.app/pricing';
      const invoked = await tauriInvoke('open_external_url', { url: targetUrl });
      if (invoked === null && typeof window !== 'undefined') {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
      setStatusMessage({
        type: 'ok',
        text: 'Opened checkout in your default browser. Click "Refresh Pass Status" once payment completes.',
      });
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
        }),
      });

      const checkoutData = await checkoutRes.json();
      if (!checkoutRes.ok || !checkoutData.success) {
        setStatusMessage({ type: 'err', text: checkoutData.error || 'Unable to start checkout.' });
        setCheckoutLoading(false);
        return;
      }

      const durLabel = DURATION_META.find((d) => d.key === durationKey)?.label || durationKey;

      // 100% promo coupon redemption (no Razorpay checkout modal needed)
      if (checkoutData.freeRedemption && checkoutData.entitlement) {
        setEntitlement({
          effectivePlan: checkoutData.entitlement.plan,
          rawPlan: checkoutData.entitlement.plan,
          planExpiresAt: checkoutData.entitlement.planExpiresAt,
          isLifetime: checkoutData.entitlement.isLifetime,
          isSupporter: checkoutData.entitlement.isSupporter,
        });
        await fetchBillingPlans(true);
        setStatusMessage({
          type: 'ok',
          text: `${selectedPlan.toUpperCase()} Pass (${durLabel}) activated with promo code!`,
        });
        setCheckoutLoading(false);
        onUpgradeComplete?.();
        return;
      }

      if (!checkoutData.keyId || !checkoutData.orderId) {
        setStatusMessage({
          type: 'err',
          text: 'Razorpay checkout could not be initialized. Please retry.',
        });
        setCheckoutLoading(false);
        return;
      }

      const scriptLoaded = await loadRazorpayCheckoutScript();
      if (!scriptLoaded || typeof window.Razorpay !== 'function') {
        setStatusMessage({
          type: 'err',
          text: 'Could not load Razorpay Checkout script. Check your internet connection and retry.',
        });
        setCheckoutLoading(false);
        return;
      }

      setRazorpayCheckoutOpen(true);

      const rzp = new window.Razorpay({
        key: checkoutData.keyId,
        amount: checkoutData.amount,
        currency: checkoutData.currency,
        name: 'GrindBoard',
        description: `GrindBoard ${activePaidPlanConfig.displayName} · ${durLabel} (Prepaid Pass)`,
        order_id: checkoutData.orderId,
        prefill: {
          name: userEntitlement.username || '',
          email: userEntitlement.email || '',
        },
        theme: {
          color: '#38bdf8',
        },
        handler: async (response) => {
          setVerifyingPayment(true);
          setStatusMessage(null);
          try {
            const verifyRes = await fetch('/api/billing/verify', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });

            const verifyData = await verifyRes.json();
            if (!verifyRes.ok || !verifyData.success) {
              setStatusMessage({
                type: 'err',
                text: verifyData.error || 'Payment signature verification failed.',
              });
              return;
            }

            if (verifyData.entitlement) {
              setEntitlement({
                effectivePlan: verifyData.entitlement.plan,
                rawPlan: verifyData.entitlement.plan,
                planExpiresAt: verifyData.entitlement.planExpiresAt,
                isLifetime: verifyData.entitlement.isLifetime,
                isSupporter: verifyData.entitlement.isSupporter,
              });
            }
            await fetchBillingPlans(true);
            setStatusMessage({
              type: 'ok',
              text: `${selectedPlan.toUpperCase()} Pass (${durLabel}) activated! Thank you for supporting GrindBoard.`,
            });
            onUpgradeComplete?.();
          } catch {
            setStatusMessage({
              type: 'err',
              text: 'Network error while verifying payment. Please refresh or contact support if debited.',
            });
          } finally {
            setVerifyingPayment(false);
            setCheckoutLoading(false);
            setRazorpayCheckoutOpen(false);
          }
        },
        modal: {
          ondismiss: () => {
            setRazorpayCheckoutOpen(false);
            setCheckoutLoading(false);
          },
        },
      });

      rzp.on('payment.failed', (resp) => {
        setRazorpayCheckoutOpen(false);
        setCheckoutLoading(false);
        setStatusMessage({
          type: 'err',
          text: resp?.error?.description || 'Payment failed. You can safely try again.',
        });
      });

      rzp.open();
    } catch {
      setRazorpayCheckoutOpen(false);
      setCheckoutLoading(false);
      setStatusMessage({ type: 'err', text: 'Network error while starting Razorpay checkout.' });
    }
  };

  const countdownParts = spotlightLive
    ? formatOfferCountdownParts(spotlight?.offerEndsAt, nowMs)
    : null;

  // Fallback-safe clamped totals for display
  const rawOriginal = quote?.originalAmount ?? selectedPlanBreakdown.basePrice;
  const rawOfferAmount = quote?.offerAmount ?? selectedPlanBreakdown.effectivePrice;
  const offerSavingsAmount = Math.max(0, rawOriginal - rawOfferAmount);
  const couponSavingsAmount = quote?.validCoupon ? Math.max(0, quote.couponDiscount) : 0;
  const finalPayable = Math.max(
    0,
    quote?.finalAmount ?? Math.max(0, rawOfferAmount - couponSavingsAmount),
  );

  return (
    <div className="w-full space-y-5">
      {/* Live Active Offer Strip (compact high-signal strip when offer is strictly valid) */}
      {spotlightLive && spotlight && countdownParts && !countdownParts.expired && (
        <div className="rounded-2xl bg-slate-900 border border-emerald-400/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <span className="px-2 py-0.5 rounded-full bg-emerald-400/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
              {spotlight.offerLabel}
            </span>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-white truncate">
                {spotlight.offerHeadline}
              </p>
              {spotlight.offerSubtext && (
                <p className="text-[11px] text-slate-400 truncate">{spotlight.offerSubtext}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono font-semibold tabular-nums text-emerald-300">
              <Clock className="w-3 h-3 text-emerald-400" />
              <span>Ends in {countdownParts.verbose}</span>
            </span>
            {spotlight.offerCouponCode && (
              <button
                type="button"
                onClick={() => {
                  const code = spotlight.offerCouponCode!.toUpperCase();
                  couponTouchedRef.current = false;
                  setCouponInput(code);
                  void refreshServerQuote(code);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-sky-400/35 text-[11px] font-mono font-bold text-sky-300 cursor-pointer transition-colors"
              >
                <Tag className="w-3 h-3" />
                <span>{spotlight.offerCouponCode}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top Controls Bar: Currency Toggle + Duration Pills with Dynamic Savings */}
      <div className="rounded-2xl bg-slate-900/80 border border-slate-800/90 p-3 sm:p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Pass Duration"
          className="flex flex-wrap items-center gap-1.5"
        >
          {DURATION_META.map((opt) => {
            const active = durationKey === opt.key;
            let savingsPct = 0;
            if (referencePaidPlan && opt.months > 1) {
              const monthlyBase = getDurationPriceBreakdown(
                referencePaidPlan,
                '1m',
                currency,
                nowMs,
              ).basePrice;
              const periodEffective = getDurationPriceBreakdown(
                referencePaidPlan,
                opt.key,
                currency,
                nowMs,
              ).effectivePrice;
              if (monthlyBase > 0 && periodEffective > 0) {
                savingsPct = Math.max(
                  0,
                  Math.round((1 - periodEffective / (monthlyBase * opt.months)) * 100),
                );
              }
            }

            return (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDurationKey(opt.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-sky-400 text-slate-950 font-bold'
                    : 'bg-slate-950 text-slate-300 hover:text-white border border-slate-800 hover:border-slate-700'
                }`}
              >
                <span>{opt.label}</span>
                {savingsPct > 0 && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-md font-bold tabular-nums ${
                      active
                        ? 'bg-slate-950/15 text-slate-950'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    Save {savingsPct}%
                  </span>
                )}
                {opt.key === 'lifetime' && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-md font-bold ${
                      active ? 'bg-slate-950/15 text-slate-950' : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    1x Pay
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
          {canCheckout && billingMode.isSandbox && (
            <span className="px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
              Test Mode · Sandbox
            </span>
          )}
          {!compact && (
            <span className="hidden xl:inline text-[11px] text-slate-400">
              One-Time Prepaid Pass · No Auto-Renewal
            </span>
          )}
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-950 border border-slate-800">
            {(['INR', 'USD'] as const).map((cur) => {
              const active = currency === cur;
              return (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setCurrency(cur)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                    active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{cur === 'INR' ? 'INR (₹)' : 'USD ($)'}</span>
                  {cur === 'USD' && !usdCheckoutEnabled && (
                    <span className="text-[9px] text-amber-300/90 font-semibold">Soon</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3 Clean Tier Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-5">
        {plans.map((plan) => {
          const isFree = plan.planId === 'free';
          const isPro = plan.planId === 'pro';
          const cardRank = getTierRank(plan.planId);
          const isSelected = !isFree && selectedPlan === plan.planId;
          const isCurrent =
            userEntitlement.authenticated && userEntitlement.effectivePlan === plan.planId;
          const isOwnedForever =
            !isFree &&
            userEntitlement.authenticated &&
            userEntitlement.isLifetime &&
            currentRank >= cardRank;

          const tierHasLiveOffer = planHasAnyValidOffer(plan, nowMs);
          const price = getDurationPriceBreakdown(plan, durationKey, currency, nowMs);
          const perks = buildConcisePerks(plan);
          const durMeta = DURATION_META.find((d) => d.key === durationKey);
          const perMonthVal =
            !isFree && durMeta && durMeta.months > 1
              ? Math.round((price.effectivePrice / durMeta.months) * (currency === 'USD' ? 10 : 1)) /
                (currency === 'USD' ? 10 : 1)
              : null;

          const isHighlighted = tierHasLiveOffer || (plan.recommended && !spotlightLive);

          // Context-aware CTA copy
          let ctaText = isFree ? 'Included Free' : `Choose ${plan.displayName}`;
          let ctaDisabled = false;
          if (isFree) {
            ctaText = isCurrent ? 'Current Plan' : currentRank > 0 ? 'Included' : 'Current Plan';
            ctaDisabled = true;
          } else if (isOwnedForever) {
            ctaText = 'Owned Forever';
            ctaDisabled = true;
          } else if (isCurrent && !userEntitlement.isLifetime) {
            ctaText = 'Extend Pass';
          } else if (price.hasValidOffer) {
            ctaText = `Get ${plan.displayName} Offer`;
          } else if (isPro && currentRank === 1) {
            ctaText = 'Upgrade to Pro';
          }

          return (
            <div
              key={plan.planId}
              className={`relative flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
                isSelected
                  ? 'bg-slate-900 border-sky-400'
                  : isHighlighted
                    ? 'bg-slate-900/95 border-emerald-400/50'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div>
                {/* Header Row: Icon, Name, Single High-Signal Status Tag */}
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 ${
                        isPro
                          ? 'bg-sky-500/15 border-sky-400/35 text-sky-400'
                          : plan.planId === 'plus'
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-400'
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
                    <h3 className="text-lg font-bold text-white tracking-tight truncate">
                      {plan.displayName}
                    </h3>
                  </div>

                  {price.hasValidOffer ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold uppercase tracking-wider shrink-0 tabular-nums">
                      -{price.discountPct}% Off
                    </span>
                  ) : isCurrent ? (
                    <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/35 text-sky-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
                      Active
                    </span>
                  ) : plan.recommended ? (
                    <span className="px-2 py-0.5 rounded-full bg-sky-400/10 border border-sky-400/30 text-sky-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
                      Popular
                    </span>
                  ) : null}
                </div>

                <p className="text-xs text-slate-400 leading-relaxed min-h-[34px]">
                  {plan.tagline}
                </p>

                {/* Price Block */}
                <div className="mt-4 pb-4 border-b border-slate-800/80 space-y-1">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    {isFree ? (
                      <>
                        <span className="text-3xl font-extrabold text-white tabular-nums">
                          {formatCurrencyAmount(0, currency)}
                        </span>
                        <span className="text-xs text-slate-500">forever free</span>
                      </>
                    ) : (
                      <>
                        <span className="text-3xl font-extrabold text-white tabular-nums">
                          {formatCurrencyAmount(price.effectivePrice, currency)}
                        </span>
                        {price.hasValidOffer && (
                          <span className="text-sm text-slate-500 line-through tabular-nums">
                            {formatCurrencyAmount(price.basePrice, currency)}
                          </span>
                        )}
                        <span className="text-xs text-slate-400">/ {durMeta?.label}</span>
                      </>
                    )}
                  </div>

                  <div className="h-4 flex items-center text-[11px]">
                    {!isFree && perMonthVal !== null ? (
                      <span className="text-emerald-300 font-semibold tabular-nums">
                        ~{formatCurrencyAmount(perMonthVal, currency)}/mo · One-time payment
                      </span>
                    ) : !isFree ? (
                      <span className="text-slate-500">One-time prepaid · No auto-renewal</span>
                    ) : (
                      <span className="text-slate-500">No card required</span>
                    )}
                  </div>
                </div>

                {/* Concise Scannable Perks */}
                <ul className="mt-4 space-y-2.5 text-xs text-slate-300">
                  {perks.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isPro
                            ? 'text-sky-400'
                            : plan.planId === 'plus'
                              ? 'text-emerald-400'
                              : 'text-slate-500'
                        }`}
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-2">
                {ctaDisabled ? (
                  <button
                    type="button"
                    disabled
                    className={`w-full py-2.5 px-4 rounded-xl text-center text-xs font-semibold border cursor-not-allowed ${
                      isOwnedForever || isCurrent
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-500'
                    }`}
                  >
                    {ctaText}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSelectPlan(plan.planId as 'plus' | 'pro')}
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-400 hover:bg-sky-300 text-slate-950'
                        : 'bg-slate-800 hover:bg-slate-700 text-white border border-slate-700'
                    }`}
                  >
                    {isSelected ? `Selected · ${ctaText}` : ctaText}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Streamlined Checkout / Direct UPI Payment Panel */}
      {activePaidPlanConfig && activePaidPlanConfig.planId !== 'free' && (() => {
        const durLabel = DURATION_META.find((d) => d.key === durationKey)?.label || durationKey;
        const inrBreakdown = getDurationPriceBreakdown(activePaidPlanConfig, durationKey, 'INR', nowMs);
        const upiPayAmount = Math.max(1, inrBreakdown.effectivePrice);
        const upiDeepLink = `upi://pay?pa=${encodeURIComponent(GRINDBOARD_UPI_ID)}&pn=${encodeURIComponent(
          GRINDBOARD_UPI_PAYEE_NAME,
        )}&am=${upiPayAmount}&cu=INR&tn=${encodeURIComponent(
          `GrindBoard ${activePaidPlanConfig.displayName} ${durLabel}`,
        )}`;
        const accountLabel =
          userEntitlement.email || userEntitlement.username || 'Not signed in (add your account email)';
        const mailSubject = `GrindBoard Pass Activation - ${activePaidPlanConfig.displayName} (${durLabel})`;
        const mailBody = [
          `Hi GrindBoard Support,`,
          ``,
          `I have completed the UPI payment for my GrindBoard Prepaid Pass. Please activate my plan:`,
          ``,
          `- Account: ${accountLabel}`,
          `- Plan: ${activePaidPlanConfig.displayName}`,
          `- Duration: ${durLabel}`,
          `- Amount Paid: ₹${upiPayAmount} INR`,
          `- UTR / Transaction ID: `,
          ``,
          `(Remember to attach your UPI payment screenshot to this email.)`,
        ].join('\n');
        const mailtoHref = `mailto:${manualSupportEmail}?subject=${encodeURIComponent(
          mailSubject,
        )}&body=${encodeURIComponent(mailBody)}`;

        if (!canCheckout) {
          return (
            <div
              ref={summaryRef}
              className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
            >
              {/* Left: Plan Summary, UPI ID & 3 Steps */}
              <div className="lg:col-span-7 space-y-3.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                    Direct UPI Payment
                  </span>
                  <h4 className="text-sm sm:text-base font-bold text-white">
                    GrindBoard {activePaidPlanConfig.displayName} · {durLabel}
                  </h4>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  Automated checkout opening soon — pay via UPI and email your screenshot for manual activation. Core features stay free.
                </p>

                <ol className="space-y-1.5 text-xs text-slate-300 list-decimal list-inside">
                  <li>
                    Pay the exact amount (<strong className="text-white tabular-nums">₹{upiPayAmount}</strong>) to the UPI ID below (also available in About Dev).
                  </li>
                  <li>
                    Email the payment screenshot &amp; UTR ID to{' '}
                    <span className="font-mono text-sky-300">{manualSupportEmail}</span>.
                  </li>
                  <li>Your {activePaidPlanConfig.displayName} pass is activated manually once verified.</li>
                </ol>

                {/* Exact INR + Copyable UPI ID */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <span className="block text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                      UPI ID (Single Source · About Dev)
                    </span>
                    <span className="font-mono text-xs sm:text-sm font-bold text-sky-300 select-all break-all">
                      {GRINDBOARD_UPI_ID}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          navigator.clipboard?.writeText(GRINDBOARD_UPI_ID);
                          setCopiedUpi(true);
                          setTimeout(() => setCopiedUpi(false), 1800);
                        } catch {}
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white cursor-pointer"
                    >
                      {copiedUpi ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy UPI ID</span>
                        </>
                      )}
                    </button>
                    <a
                      href={upiDeepLink}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-semibold text-emerald-300"
                      title="Open installed UPI app (mobile)"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>UPI App</span>
                    </a>
                  </div>
                </div>
              </div>

              {/* Right: Exact Payable & Screenshot Email Actions */}
              <div className="lg:col-span-5 flex flex-col gap-3 border-t lg:border-t-0 lg:border-l border-slate-800 pt-4 lg:pt-0 lg:pl-5">
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-1">
                  <div className="text-[11px] text-slate-400">Exact Payable Amount</div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-white tabular-nums">
                      ₹{upiPayAmount}
                    </span>
                    {inrBreakdown.hasValidOffer && (
                      <span className="text-sm text-slate-500 line-through tabular-nums">
                        ₹{inrBreakdown.basePrice}
                      </span>
                    )}
                    <span className="text-xs text-slate-400">/ {durLabel}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {expiryPreview.isLifetime ? (
                      <span>Lifetime Access (Never expires)</span>
                    ) : (
                      <span>
                        Activates through{' '}
                        <strong className="text-slate-200">
                          {expiryPreview.date?.toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={mailtoHref}
                    className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm transition-colors"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Send Payment Screenshot</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        navigator.clipboard?.writeText(manualSupportEmail);
                        setCopiedEmail(true);
                        setTimeout(() => setCopiedEmail(false), 1800);
                      } catch {}
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-3 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer"
                    title="Copy support email address"
                  >
                    {copiedEmail ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Email</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        }

        return (
          <div
            ref={summaryRef}
            className="rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center"
          >
            {/* Left: Selected Pass Summary, Expiry Preview & Promo Code */}
            <div className="lg:col-span-7 space-y-3 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-300 text-[10px] font-bold uppercase tracking-wider">
                  Razorpay Prepaid
                </span>
                {billingMode.isSandbox && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/35 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                    Test Mode · Sandbox
                  </span>
                )}
                <h4 className="text-sm sm:text-base font-bold text-white">
                  GrindBoard {activePaidPlanConfig.displayName} · {durLabel}
                </h4>
              </div>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
              <CalendarCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              {expiryPreview.isLifetime ? (
                <span>
                  Access: <strong className="text-emerald-300">Lifetime Access (Never expires)</strong>
                </span>
              ) : (
                <span>
                  New expiry:{' '}
                  <strong className="text-white">
                    {expiryPreview.date?.toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </strong>
                  {expiryPreview.stacked && (
                    <span className="ml-1.5 text-emerald-300 font-semibold">(stacked)</span>
                  )}
                </span>
              )}
            </div>

            {/* Promo Code Row */}
            <div className="space-y-1.5">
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
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        couponTouchedRef.current = true;
                        void refreshServerQuote(couponInput);
                      }
                    }}
                    placeholder="Promo code (optional)"
                    className="w-full pl-8 pr-8 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-sky-400 text-xs text-white placeholder:text-slate-500 outline-none uppercase"
                  />
                  {couponInput && (
                    <button
                      type="button"
                      aria-label="Clear promo code"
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
                  {quoteLoading ? 'Checking...' : 'Apply'}
                </button>
              </div>

              {quote?.message && (
                <p
                  className={`text-xs font-medium ${
                    quote.validCoupon ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {quote.validCoupon && quote.couponDiscount > 0
                    ? `Applied: -${formatCurrencyAmount(quote.couponDiscount, currency)} (${quote.couponCode})`
                    : quote.message}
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
          </div>

          {/* Right: Price Breakdown + Single Decisive CTA */}
          <div className="lg:col-span-5 flex flex-col gap-3 border-t lg:border-t-0 lg:border-l border-slate-800 pt-4 lg:pt-0 lg:pl-5">
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Normal price</span>
                <span className="tabular-nums">{formatCurrencyAmount(rawOriginal, currency)}</span>
              </div>
              {offerSavingsAmount > 0 && (
                <div className="flex items-center justify-between text-emerald-300">
                  <span>Active offer discount</span>
                  <span className="tabular-nums font-semibold">
                    -{formatCurrencyAmount(offerSavingsAmount, currency)}
                  </span>
                </div>
              )}
              {couponSavingsAmount > 0 && quote?.couponCode && (
                <div className="flex items-center justify-between text-emerald-300">
                  <span>Promo ({quote.couponCode})</span>
                  <span className="tabular-nums font-semibold">
                    -{formatCurrencyAmount(couponSavingsAmount, currency)}
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-slate-800 flex items-baseline justify-between">
                <span className="text-slate-300 font-semibold">Final Total</span>
                <span className="text-2xl font-extrabold text-white tabular-nums">
                  {formatCurrencyAmount(finalPayable, currency)}
                </span>
              </div>
            </div>

            {currency === 'USD' && !usdCheckoutEnabled && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-200">
                <span>INR payments live · International cards coming soon</span>
                <button
                  type="button"
                  onClick={() => setCurrency('INR')}
                  className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 font-bold cursor-pointer"
                >
                  Switch to INR (₹)
                </button>
              </div>
            )}

            {inTauriDesktop && (
              <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3 py-2 text-[11px] text-sky-200">
                Desktop purchases open cleanly in your default browser so UPI / 3DS bank popups work reliably.
              </div>
            )}

            <button
              type="button"
              onClick={handlePayWithRazorpay}
              disabled={
                checkoutLoading ||
                verifyingPayment ||
                isSelectedTierOwnedForever ||
                (currency === 'USD' && !usdCheckoutEnabled)
              }
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {checkoutLoading || verifyingPayment ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : inTauriDesktop ? (
                <ExternalLink className="w-4 h-4" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>
                {isSelectedTierOwnedForever
                  ? 'Owned Forever'
                  : currency === 'USD' && !usdCheckoutEnabled
                    ? 'Switch to INR (₹) to Pay'
                    : verifyingPayment
                      ? 'Verifying payment...'
                      : checkoutLoading
                        ? 'Opening Razorpay...'
                        : inDemo
                          ? 'Sign Up to Purchase'
                          : inTauriDesktop
                            ? 'Open Checkout in Browser'
                            : 'Pay with Razorpay'}
              </span>
              {!isSelectedTierOwnedForever &&
                !inDemo &&
                !(currency === 'USD' && !usdCheckoutEnabled) &&
                billingMode.isSandbox && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-950/15 text-[10px] font-extrabold uppercase">
                    Test Mode · Sandbox
                  </span>
                )}
            </button>

            {inTauriDesktop && (
              <button
                type="button"
                disabled={refreshingPass}
                onClick={async () => {
                  setRefreshingPass(true);
                  await fetchBillingPlans(true);
                  setRefreshingPass(false);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingPass ? 'animate-spin' : ''}`} />
                <span>Refresh Pass Status</span>
              </button>
            )}
          </div>
        </div>
        );
      })()}

      <AuthModal
        isOpen={authModalOpen}
        initialMode="register"
        onClose={() => setAuthModalOpen(false)}
      />
    </div>
  );
}
