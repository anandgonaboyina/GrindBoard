'use client';

import type { BillingDurationKey, PlanTierId } from '@/models/PlanConfig';
import type {
  ActiveOfferSpotlight,
  ClientPlanConfig,
  UserEntitlementState,
} from '@/store/billingStore';

export const DURATION_META: Array<{
  key: BillingDurationKey;
  label: string;
  shortLabel: string;
  months: number;
  days: number | null;
}> = [
  { key: '1m', label: '1 Month', shortLabel: '1 mo', months: 1, days: 30 },
  { key: '6m', label: '6 Months', shortLabel: '6 mo', months: 6, days: 180 },
  { key: '12m', label: '1 Year', shortLabel: '1 yr', months: 12, days: 365 },
  { key: 'lifetime', label: 'Lifetime', shortLabel: 'Forever', months: 0, days: null },
];

export const OFFER_DISMISS_PREFIX = 'grindboard_dismissed_offer_';

export const GRINDBOARD_UPI_ID = 'gonaboyinaanandkumar@ybl';
export const GRINDBOARD_UPI_PAYEE_NAME = 'Anand Kumar';
export const DEFAULT_MANUAL_SUPPORT_EMAIL = 'anandgonaboyina@gmail.com';

export function getTierRank(planId?: string | null): number {
  if (planId === 'pro') return 2;
  if (planId === 'plus') return 1;
  return 0;
}

export function formatCurrencyAmount(amount: number, currency: 'INR' | 'USD'): string {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  if (currency === 'INR') {
    return `₹${safe.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }
  return `$${Number.isInteger(safe) ? safe : safe.toFixed(2)}`;
}

export function getDurationPriceBreakdown(
  plan: ClientPlanConfig,
  durationKey: BillingDurationKey,
  currency: 'INR' | 'USD',
  nowMs: number = Date.now(),
) {
  const tier = plan.durations?.[durationKey] || {
    basePriceInr: 0,
    offerPriceInr: null,
    basePriceUsd: 0,
    offerPriceUsd: null,
  };
  const basePrice = Math.max(0, Number(currency === 'INR' ? tier.basePriceInr : tier.basePriceUsd) || 0);
  const rawOffer = currency === 'INR' ? tier.offerPriceInr : tier.offerPriceUsd;
  const offerNum = rawOffer !== null && rawOffer !== undefined ? Number(rawOffer) : NaN;
  const offerEndsMs = plan.offerEndsAt ? new Date(plan.offerEndsAt).getTime() : NaN;
  const offerTimeValid =
    Boolean(plan.offerActive) && Number.isFinite(offerEndsMs) && offerEndsMs > nowMs;

  const hasValidOffer =
    plan.planId !== 'free' &&
    offerTimeValid &&
    Number.isFinite(offerNum) &&
    offerNum > 0 &&
    offerNum < basePrice;

  const effectivePrice = hasValidOffer ? offerNum : basePrice;
  const discountPct =
    hasValidOffer && basePrice > 0
      ? Math.max(1, Math.round(((basePrice - offerNum) / basePrice) * 100))
      : 0;

  return {
    basePrice,
    offerPrice: hasValidOffer ? offerNum : null,
    effectivePrice,
    hasValidOffer,
    discountPct,
  };
}

export function planHasAnyValidOffer(
  plan: ClientPlanConfig | undefined | null,
  nowMs: number = Date.now(),
): boolean {
  if (!plan || plan.planId === 'free' || !plan.offerActive || !plan.offerEndsAt) return false;
  const endsMs = new Date(plan.offerEndsAt).getTime();
  if (!Number.isFinite(endsMs) || endsMs <= nowMs) return false;

  for (const d of DURATION_META) {
    const inr = getDurationPriceBreakdown(plan, d.key, 'INR', nowMs);
    const usd = getDurationPriceBreakdown(plan, d.key, 'USD', nowMs);
    if (inr.hasValidOffer || usd.hasValidOffer) return true;
  }
  return false;
}

export function getPrimaryDiscountedDuration(
  plan: ClientPlanConfig | undefined | null,
  currency: 'INR' | 'USD',
  nowMs: number = Date.now(),
): BillingDurationKey | null {
  if (!plan || plan.planId === 'free') return null;
  const keys: BillingDurationKey[] = ['1m', '6m', '12m', 'lifetime'];
  for (const k of keys) {
    if (getDurationPriceBreakdown(plan, k, currency, nowMs).hasValidOffer) {
      return k;
    }
  }
  // Fallback check across alternate currency if primary currency wasn't discounted
  const altCurrency: 'INR' | 'USD' = currency === 'INR' ? 'USD' : 'INR';
  for (const k of keys) {
    if (getDurationPriceBreakdown(plan, k, altCurrency, nowMs).hasValidOffer) {
      return k;
    }
  }
  return null;
}

export function isSpotlightStrictlyLive(
  spotlight: ActiveOfferSpotlight | null,
  plans: ClientPlanConfig[],
  nowMs: number = Date.now(),
): boolean {
  if (!spotlight || !spotlight.offerEndsAt) return false;
  const endsMs = new Date(spotlight.offerEndsAt).getTime();
  if (!Number.isFinite(endsMs) || endsMs <= nowMs) return false;
  const targetPlan = plans.find((p) => p.planId === spotlight.offerTargetPlan);
  if (!targetPlan) return false;
  return planHasAnyValidOffer(targetPlan, nowMs);
}

export function isUserEligibleForOfferWidget(
  userEntitlement: UserEntitlementState,
  offerTargetPlan: 'plus' | 'pro',
): boolean {
  if (!userEntitlement.authenticated) return false;
  const currentRank = getTierRank(userEntitlement.effectivePlan);
  // Hide for any user on Pro (timed or lifetime)
  if (currentRank >= 2) return false;
  // Hide Plus offer for users already on Plus or Pro
  if (offerTargetPlan === 'plus' && currentRank >= 1) return false;
  return true;
}

export function formatOfferCountdownParts(
  endsAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): { expired: boolean; under24h: boolean; hms: string; compact: string; verbose: string } {
  if (!endsAtIso) {
    return { expired: true, under24h: true, hms: '00:00:00', compact: 'Expired', verbose: 'Expired' };
  }
  const endsMs = new Date(endsAtIso).getTime();
  if (!Number.isFinite(endsMs)) {
    return { expired: true, under24h: true, hms: '00:00:00', compact: 'Expired', verbose: 'Expired' };
  }
  const diffMs = endsMs - nowMs;
  if (diffMs <= 0) {
    return { expired: true, under24h: true, hms: '00:00:00', compact: '00:00:00', verbose: 'Expired' };
  }
  const totalSecs = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSecs / 86400);
  const hrs = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  const verbose = `${pad(days)}d ${pad(hrs)}h ${pad(mins)}m`;
  const compact = days > 0 ? `${days}d ${pad(hrs)}h` : hms;
  return {
    expired: false,
    under24h: days === 0,
    hms,
    compact,
    verbose: days > 0 ? verbose : hms,
  };
}

export function computePreviewExpiryDate(
  userEntitlement: UserEntitlementState,
  targetPlan: 'plus' | 'pro',
  durationKey: BillingDurationKey,
  nowMs: number = Date.now(),
): { isLifetime: boolean; date: Date | null; stacked: boolean } {
  if (
    durationKey === 'lifetime' ||
    (userEntitlement.isLifetime && userEntitlement.effectivePlan === targetPlan)
  ) {
    return { isLifetime: true, date: null, stacked: false };
  }
  const meta = DURATION_META.find((d) => d.key === durationKey);
  const days = meta?.days || 30;
  const curExpMs = userEntitlement.planExpiresAt
    ? new Date(userEntitlement.planExpiresAt).getTime()
    : 0;
  const canStack =
    userEntitlement.authenticated &&
    userEntitlement.effectivePlan === targetPlan &&
    !userEntitlement.isLifetime &&
    Number.isFinite(curExpMs) &&
    curExpMs > nowMs;
  const baseMs = canStack ? curExpMs : nowMs;
  return {
    isLifetime: false,
    date: new Date(baseMs + days * 24 * 60 * 60 * 1000),
    stacked: canStack,
  };
}
