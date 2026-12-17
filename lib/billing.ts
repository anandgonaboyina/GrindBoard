import dbConnect from '@/lib/mongodb';
import { dbConnect as connectMongoose } from '@/lib/mongodb';
import PlanConfig, {
  type BillingDurationKey,
  type DurationPriceTier,
  type IPlanConfig,
  type PlanConfigFields,
  type PlanTierId,
} from '@/models/PlanConfig';
import type { ICoupon } from '@/models/Coupon';

export type { PlanTierId, BillingDurationKey, DurationPriceTier, IPlanConfig };

export const DURATION_LABELS: Record<BillingDurationKey, string> = {
  '1m': '1 Month',
  '6m': '6 Months',
  '12m': '1 Year',
  lifetime: 'Lifetime',
};

export const DURATION_DAYS: Record<Exclude<BillingDurationKey, 'lifetime'>, number> = {
  '1m': 30,
  '6m': 180,
  '12m': 365,
};

export interface UserBillingRecord {
  _id?: any;
  username?: string;
  email?: string;
  role?: string;
  plan?: string | null;
  planExpiresAt?: Date | string | null;
  isLifetime?: boolean;
  isSupporter?: boolean;
}

export function isEmailListedAdmin(email?: string | null): boolean {
  if (!email) return false;
  const raw = process.env.ADMIN_EMAILS || '';
  if (!raw.trim()) return false;
  const target = email.trim().toLowerCase();
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(target);
}

export function isUserAdmin(
  user?: (Pick<UserBillingRecord, 'role' | 'email' | 'username'> & Record<string, any>) | null,
  tokenPayload?: { role?: string; username?: string } | null,
): boolean {
  if (user?.role === 'admin' || tokenPayload?.role === 'admin') return true;
  if (isEmailListedAdmin(user?.email)) return true;
  const adminUsername = process.env.ADMIN_USERNAME?.trim();
  if (adminUsername && (user?.username === adminUsername || tokenPayload?.username === adminUsername)) {
    return true;
  }
  return false;
}

export function getEffectivePlan(user?: UserBillingRecord | null): PlanTierId {
  if (!user) return 'free';
  const raw = user.plan === 'pro' || user.plan === 'plus' ? user.plan : 'free';
  if (raw === 'free') return 'free';
  if (user.isLifetime) return raw;
  if (!user.planExpiresAt) return 'free';
  const expMs = new Date(user.planExpiresAt).getTime();
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return 'free';
  return raw;
}

export const RECOMMENDED_PRICING_MAP: Record<
  PlanTierId,
  Record<BillingDurationKey, { basePriceInr: number; basePriceUsd: number }>
> = {
  free: {
    '1m': { basePriceInr: 0, basePriceUsd: 0 },
    '6m': { basePriceInr: 0, basePriceUsd: 0 },
    '12m': { basePriceInr: 0, basePriceUsd: 0 },
    lifetime: { basePriceInr: 0, basePriceUsd: 0 },
  },
  plus: {
    '1m': { basePriceInr: 30, basePriceUsd: 1 },
    '6m': { basePriceInr: 149, basePriceUsd: 5 },
    '12m': { basePriceInr: 249, basePriceUsd: 9 },
    lifetime: { basePriceInr: 499, basePriceUsd: 19 },
  },
  pro: {
    '1m': { basePriceInr: 59, basePriceUsd: 2 },
    '6m': { basePriceInr: 279, basePriceUsd: 10 },
    '12m': { basePriceInr: 499, basePriceUsd: 18 },
    lifetime: { basePriceInr: 999, basePriceUsd: 35 },
  },
};

export const DEFAULT_PLAN_CONFIGS: PlanConfigFields[] = [
  {
    planId: 'free',
    displayName: 'Free',
    tagline: 'Essential solo & global focus workspace.',
    recommended: false,
    maxSyncedNotes: 1,
    maxSyncedRoadmaps: 1,
    maxItemSizeKb: 250,
    analyticsHistoryDays: 30,
    allowCloudAudioWallpaper: false,
    allowCustomCompanion: false,
    durations: {
      '1m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      '6m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      '12m': { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
      lifetime: { basePriceInr: 0, offerPriceInr: null, basePriceUsd: 0, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerBannerPublicId: null,
    offerCouponCode: null,
    offerCouponDiscountPercent: null,
    offerTargetPlan: 'pro',
  },
  {
    planId: 'plus',
    displayName: 'Plus',
    tagline: 'Extended cloud slots & 6-month focus insights.',
    recommended: false,
    maxSyncedNotes: 20,
    maxSyncedRoadmaps: 10,
    maxItemSizeKb: 2048,
    analyticsHistoryDays: 180,
    allowCloudAudioWallpaper: false,
    allowCustomCompanion: false,
    durations: {
      '1m': { basePriceInr: 30, offerPriceInr: null, basePriceUsd: 1, offerPriceUsd: null },
      '6m': { basePriceInr: 149, offerPriceInr: null, basePriceUsd: 5, offerPriceUsd: null },
      '12m': { basePriceInr: 249, offerPriceInr: null, basePriceUsd: 9, offerPriceUsd: null },
      lifetime: { basePriceInr: 499, offerPriceInr: null, basePriceUsd: 19, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerBannerPublicId: null,
    offerCouponCode: null,
    offerCouponDiscountPercent: null,
    offerTargetPlan: 'plus',
  },
  {
    planId: 'pro',
    displayName: 'Pro',
    tagline: 'Unlimited cloud sync, all-time analytics, and custom PNG companion.',
    recommended: true,
    maxSyncedNotes: -1,
    maxSyncedRoadmaps: -1,
    maxItemSizeKb: 10240,
    analyticsHistoryDays: -1,
    allowCloudAudioWallpaper: true,
    allowCustomCompanion: true,
    durations: {
      '1m': { basePriceInr: 59, offerPriceInr: null, basePriceUsd: 2, offerPriceUsd: null },
      '6m': { basePriceInr: 279, offerPriceInr: null, basePriceUsd: 10, offerPriceUsd: null },
      '12m': { basePriceInr: 499, offerPriceInr: null, basePriceUsd: 18, offerPriceUsd: null },
      lifetime: { basePriceInr: 999, offerPriceInr: null, basePriceUsd: 35, offerPriceUsd: null },
    },
    offerActive: false,
    offerLabel: null,
    offerEndsAt: null,
    offerCampaignId: null,
    offerHeadline: null,
    offerSubtext: null,
    offerBannerPngUrl: null,
    offerBannerPublicId: null,
    offerCouponCode: null,
    offerCouponDiscountPercent: null,
    offerTargetPlan: 'pro',
  },
];

export function hasValidOfferDuration(
  planConfig?: {
    durations?: Record<
      string,
      {
        basePriceInr?: number;
        offerPriceInr?: number | null;
        basePriceUsd?: number;
        offerPriceUsd?: number | null;
      }
    >;
  } | null,
): boolean {
  if (!planConfig?.durations) return false;
  for (const key of ['1m', '6m', '12m', 'lifetime'] as const) {
    const t = planConfig.durations[key];
    if (!t) continue;
    const bInr = Number(t.basePriceInr);
    const oInr =
      t.offerPriceInr !== null && t.offerPriceInr !== undefined ? Number(t.offerPriceInr) : NaN;
    if (Number.isFinite(bInr) && bInr > 0 && Number.isFinite(oInr) && oInr > 0 && oInr < bInr) {
      return true;
    }
    const bUsd = Number(t.basePriceUsd);
    const oUsd =
      t.offerPriceUsd !== null && t.offerPriceUsd !== undefined ? Number(t.offerPriceUsd) : NaN;
    if (Number.isFinite(bUsd) && bUsd > 0 && Number.isFinite(oUsd) && oUsd > 0 && oUsd < bUsd) {
      return true;
    }
  }
  return false;
}

export function isOfferCurrentlyActive(
  planConfig: {
    offerActive?: boolean;
    offerEndsAt?: Date | string | null;
    durations?: Record<string, any>;
  },
  nowMs: number = Date.now(),
): boolean {
  if (!planConfig?.offerActive) return false;
  if (!planConfig.offerEndsAt) return false;
  const endsMs = new Date(planConfig.offerEndsAt).getTime();
  if (!Number.isFinite(endsMs) || endsMs <= nowMs) return false;
  return hasValidOfferDuration(planConfig);
}

export async function ensurePlanConfigsSeeded() {
  await connectMongoose();
  const existing = await PlanConfig.find().lean();
  const existingMap = new Map(existing.map((p: any) => [p.planId, p]));

  for (const def of DEFAULT_PLAN_CONFIGS) {
    const cur: any = existingMap.get(def.planId);
    if (!cur) {
      await PlanConfig.create(def);
    } else {
      const updates: Record<string, any> = {};
      // Auto-upgrade legacy higher seed prices cleanly to ₹30+ student tiers
      const plusInr = cur.durations?.['1m']?.basePriceInr;
      if (def.planId === 'plus' && (plusInr === 149 || plusInr === 49)) {
        for (const dk of ['1m', '6m', '12m', 'lifetime'] as BillingDurationKey[]) {
          updates[`durations.${dk}.basePriceInr`] = RECOMMENDED_PRICING_MAP.plus[dk].basePriceInr;
          updates[`durations.${dk}.basePriceUsd`] = RECOMMENDED_PRICING_MAP.plus[dk].basePriceUsd;
        }
      }
      const proInr = cur.durations?.['1m']?.basePriceInr;
      if (def.planId === 'pro' && (proInr === 299 || proInr === 99)) {
        for (const dk of ['1m', '6m', '12m', 'lifetime'] as BillingDurationKey[]) {
          updates[`durations.${dk}.basePriceInr`] = RECOMMENDED_PRICING_MAP.pro[dk].basePriceInr;
          updates[`durations.${dk}.basePriceUsd`] = RECOMMENDED_PRICING_MAP.pro[dk].basePriceUsd;
        }
      }
      if (cur.allowCustomCompanion === undefined) {
        updates.allowCustomCompanion = def.planId === 'pro';
      }
      if (Object.keys(updates).length > 0) {
        await PlanConfig.updateOne({ planId: def.planId }, { $set: updates });
      }
    }
  }

  const docs = await PlanConfig.find().lean();
  const order: Record<string, number> = { free: 0, plus: 1, pro: 2 };
  return docs.sort((a: any, b: any) => (order[a.planId] ?? 9) - (order[b.planId] ?? 9));
}

export function sanitizePlanConfigForClient(doc: any) {
  const offerIsLive = isOfferCurrentlyActive(doc);
  const cleanDurations: Record<string, any> = {};
  const durationKeys: BillingDurationKey[] = ['1m', '6m', '12m', 'lifetime'];

  for (const key of durationKeys) {
    const tier = doc.durations?.[key] || {
      basePriceInr: 0,
      offerPriceInr: null,
      basePriceUsd: 0,
      offerPriceUsd: null,
    };
    const baseInr = Math.max(0, Number(tier.basePriceInr) || 0);
    const baseUsd = Math.max(0, Number(tier.basePriceUsd) || 0);
    const rawInr =
      tier.offerPriceInr !== null && tier.offerPriceInr !== undefined
        ? Number(tier.offerPriceInr)
        : NaN;
    const rawUsd =
      tier.offerPriceUsd !== null && tier.offerPriceUsd !== undefined
        ? Number(tier.offerPriceUsd)
        : NaN;
    cleanDurations[key] = {
      basePriceInr: baseInr,
      offerPriceInr:
        offerIsLive && Number.isFinite(rawInr) && rawInr > 0 && rawInr < baseInr ? rawInr : null,
      basePriceUsd: baseUsd,
      offerPriceUsd:
        offerIsLive && Number.isFinite(rawUsd) && rawUsd > 0 && rawUsd < baseUsd ? rawUsd : null,
    };
  }

  return {
    planId: doc.planId as PlanTierId,
    displayName: doc.displayName || doc.planId,
    tagline: doc.tagline || '',
    recommended: Boolean(doc.recommended),
    maxSyncedNotes: Number(doc.maxSyncedNotes ?? 1),
    maxSyncedRoadmaps: Number(doc.maxSyncedRoadmaps ?? 1),
    maxItemSizeKb: Number(doc.maxItemSizeKb ?? 250),
    analyticsHistoryDays: Number(doc.analyticsHistoryDays ?? 30),
    allowCloudAudioWallpaper: Boolean(doc.allowCloudAudioWallpaper),
    allowCustomCompanion: Boolean(doc.allowCustomCompanion ?? (doc.planId === 'pro')),
    durations: cleanDurations,
    offerActive: offerIsLive,
    offerLabel: offerIsLive ? doc.offerLabel || null : null,
    offerEndsAt: offerIsLive && doc.offerEndsAt ? new Date(doc.offerEndsAt).toISOString() : null,
    offerCampaignId: offerIsLive ? doc.offerCampaignId || null : null,
    offerHeadline: offerIsLive ? doc.offerHeadline || null : null,
    offerSubtext: offerIsLive ? doc.offerSubtext || null : null,
    offerBannerPngUrl: offerIsLive ? doc.offerBannerPngUrl || null : null,
    offerBannerPublicId: offerIsLive ? doc.offerBannerPublicId || null : null,
    offerCouponCode: offerIsLive ? doc.offerCouponCode || null : null,
    offerCouponDiscountPercent:
      offerIsLive && doc.offerCouponDiscountPercent != null
        ? Number(doc.offerCouponDiscountPercent)
        : null,
    offerTargetPlan: (doc.offerTargetPlan === 'plus' ? 'plus' : 'pro') as 'plus' | 'pro',
  };
}

export function extractActiveSpotlight(plans: ReturnType<typeof sanitizePlanConfigForClient>[]) {
  const proPlan = plans.find((p) => p.planId === 'pro');
  const plusPlan = plans.find((p) => p.planId === 'plus');
  const spotlightHolder = [proPlan, plusPlan].find((p) => p && p.offerActive);
  if (!spotlightHolder) return null;

  return {
    offerCampaignId: spotlightHolder.offerCampaignId || `cmp_${spotlightHolder.planId}_live`,
    offerLabel: spotlightHolder.offerLabel || 'Special Offer',
    offerHeadline:
      spotlightHolder.offerHeadline ||
      `Special ${spotlightHolder.offerTargetPlan.toUpperCase()} Pass Offer`,
    offerSubtext:
      spotlightHolder.offerSubtext ||
      'Claim your one-time prepaid pass discount before today ends.',
    offerBannerPngUrl: spotlightHolder.offerBannerPngUrl || null,
    offerEndsAt: spotlightHolder.offerEndsAt,
    offerCouponCode: spotlightHolder.offerCouponCode || null,
    offerCouponDiscountPercent: spotlightHolder.offerCouponDiscountPercent ?? null,
    offerTargetPlan: spotlightHolder.offerTargetPlan || (spotlightHolder.planId as 'plus' | 'pro'),
  };
}

export function computeServerQuote(params: {
  planConfig: any;
  planId: 'plus' | 'pro';
  durationKey: BillingDurationKey;
  currency: 'INR' | 'USD';
  coupon?: ICoupon | any | null;
  couponCodeInput?: string | null;
}) {
  const { planConfig, planId, durationKey, currency, coupon, couponCodeInput } = params;
  const tier = planConfig?.durations?.[durationKey] || {};
  const originalAmount = Number(currency === 'INR' ? tier.basePriceInr : tier.basePriceUsd) || 0;
  const offerActive = isOfferCurrentlyActive(planConfig);
  const rawOfferPrice = currency === 'INR' ? tier.offerPriceInr : tier.offerPriceUsd;

  const hasValidOfferPrice =
    offerActive &&
    rawOfferPrice !== null &&
    rawOfferPrice !== undefined &&
    Number.isFinite(Number(rawOfferPrice)) &&
    Number(rawOfferPrice) > 0 &&
    Number(rawOfferPrice) < originalAmount;

  const offerAmount = hasValidOfferPrice ? Number(rawOfferPrice) : originalAmount;

  let validCoupon = false;
  let couponDiscount = 0;
  let message = '';

  const normalizedCode = (couponCodeInput || '').trim().toUpperCase();
  if (normalizedCode) {
    if (!coupon) {
      message = 'Invalid promo code.';
    } else if (!coupon.active) {
      message = 'This promo code is no longer active.';
    } else if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() <= Date.now()) {
      message = 'This promo code has expired.';
    } else if (coupon.maxUses !== null && coupon.maxUses !== undefined && coupon.usedCount >= coupon.maxUses) {
      message = 'This promo code has reached its redemption limit.';
    } else if (Array.isArray(coupon.applicablePlans) && coupon.applicablePlans.length > 0 && !coupon.applicablePlans.includes(planId)) {
      message = `Promo code applies to ${coupon.applicablePlans.join(' / ').toUpperCase()} only.`;
    } else {
      validCoupon = true;
      if (coupon.discountType === 'percent') {
        const rawDisc = (offerAmount * Number(coupon.discountValue || 0)) / 100;
        couponDiscount = currency === 'INR' ? Math.round(rawDisc) : Math.round(rawDisc * 100) / 100;
      } else {
        couponDiscount = Number(coupon.discountValue || 0);
      }
      couponDiscount = Math.max(0, Math.min(offerAmount, couponDiscount));
      message = `Applied ${coupon.code}!`;
    }
  }

  const finalAmountRaw = Math.max(0, offerAmount - couponDiscount);
  const finalAmount = currency === 'INR' ? Math.round(finalAmountRaw) : Math.round(finalAmountRaw * 100) / 100;

  return {
    planId,
    durationKey,
    currency,
    originalAmount,
    offerAmount,
    offerApplied: hasValidOfferPrice,
    couponCode: validCoupon ? coupon.code : null,
    validCoupon,
    couponDiscount,
    finalAmount,
    message,
  };
}

export function pickSyncedItemIds<
  T extends { id?: string; noteId?: string; roadmapId?: string; isPinnedSync?: boolean; updatedAt?: number | string | Date; sizeBytes?: number }
>(items: T[], maxCount: number, maxSizeBytes: number): Set<string> {
  if (maxCount === -1) {
    const allowed = new Set<string>();
    for (const item of items) {
      const id = String(item.id || item.noteId || item.roadmapId || '');
      if (id && (item.sizeBytes ?? 0) <= maxSizeBytes) allowed.add(id);
    }
    return allowed;
  }

  const sorted = [...items].sort((a, b) => {
    const pinDiff = (b.isPinnedSync ? 1 : 0) - (a.isPinnedSync ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return tB - tA;
  });

  const allowed = new Set<string>();
  for (const item of sorted) {
    if (allowed.size >= Math.max(0, maxCount)) break;
    const id = String(item.id || item.noteId || item.roadmapId || '');
    if (!id) continue;
    if ((item.sizeBytes ?? 0) > maxSizeBytes) continue;
    allowed.add(id);
  }
  return allowed;
}

export async function getUserEffectiveQuota(userId: string) {
  const client = await dbConnect;
  const db = client.db();
  const { ObjectId } = await import('mongodb');
  let userDoc: any = null;
  try {
    userDoc = await db.collection('User').findOne({ _id: new ObjectId(userId) });
  } catch {
    userDoc = await db.collection('User').findOne({ _id: userId as any });
  }
  const effectivePlan = getEffectivePlan(userDoc);
  const configs = await ensurePlanConfigsSeeded();
  const planConfig = configs.find((c: any) => c.planId === effectivePlan) || DEFAULT_PLAN_CONFIGS[0];
  return { userDoc, effectivePlan, planConfig: sanitizePlanConfigForClient(planConfig) };
}
