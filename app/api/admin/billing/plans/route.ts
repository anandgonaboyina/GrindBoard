export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import {
  ensurePlanConfigsSeeded,
  extractActiveSpotlight,
  RECOMMENDED_PRICING_MAP,
  sanitizePlanConfigForClient,
  type BillingDurationKey,
  type PlanTierId,
} from '@/lib/billing';
import { destroyCloudinaryAsset } from '@/lib/cloudinary';
import PlanConfig from '@/models/PlanConfig';
import Coupon from '@/models/Coupon';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const rawPlans = await ensurePlanConfigsSeeded();
    const plans = rawPlans.map((p: any) => ({
      ...p,
      _id: p._id?.toString(),
      offerEndsAt: p.offerEndsAt ? new Date(p.offerEndsAt).toISOString() : null,
    }));
    const spotlight = extractActiveSpotlight(rawPlans.map(sanitizePlanConfigForClient));

    return NextResponse.json({ success: true, plans, spotlight });
  } catch (error) {
    console.error('Admin GET plans error:', error);
    return NextResponse.json({ error: 'Failed to load admin billing config' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const body = await request.json();
    const currentPlans = await ensurePlanConfigsSeeded();

    // Option 0: 1-Click Load Recommended Student-Friendly Prices
    if (body.loadRecommendedPrices === true) {
      for (const tier of ['free', 'plus', 'pro'] as PlanTierId[]) {
        const updateSet: Record<string, any> = {};
        for (const dk of ['1m', '6m', '12m', 'lifetime'] as BillingDurationKey[]) {
          updateSet[`durations.${dk}.basePriceInr`] = RECOMMENDED_PRICING_MAP[tier][dk].basePriceInr;
          updateSet[`durations.${dk}.basePriceUsd`] = RECOMMENDED_PRICING_MAP[tier][dk].basePriceUsd;
        }
        await PlanConfig.updateOne({ planId: tier }, { $set: updateSet });
      }
    }

    // Option 0a-img: Remove Offer Image immediately & destroy Cloudinary asset
    if (body.removeOfferImage === true) {
      for (const prev of currentPlans as any[]) {
        if (prev.offerBannerPublicId || prev.offerBannerPngUrl) {
          await destroyCloudinaryAsset(prev.offerBannerPublicId, prev.offerBannerPngUrl);
        }
      }
      await PlanConfig.updateMany(
        { planId: { $in: ['plus', 'pro'] } },
        { $set: { offerBannerPngUrl: null, offerBannerPublicId: null } },
      );
    }

    // Option 0a: 1-Click Turn Off Live Offer (preserves draft details without deleting artwork)
    if (body.deactivateFlashOffer === true) {
      for (const p of currentPlans as any[]) {
        if (p.offerCouponCode) {
          await Coupon.updateOne(
            { code: String(p.offerCouponCode).trim().toUpperCase() },
            { $set: { active: false } },
          );
        }
      }
      await PlanConfig.updateMany(
        { planId: { $in: ['plus', 'pro'] } },
        { $set: { offerActive: false } },
      );
    }

    // Option 0b: Clear / Delete Active Flash Offer completely across plus & pro
    if (body.clearFlashOffer === true) {
      for (const prev of currentPlans as any[]) {
        if (prev.offerBannerPublicId || prev.offerBannerPngUrl) {
          await destroyCloudinaryAsset(prev.offerBannerPublicId, prev.offerBannerPngUrl);
        }
        if (prev.offerCouponCode) {
          await Coupon.deleteOne({ code: String(prev.offerCouponCode).trim().toUpperCase() });
        }
      }

      const resetFields: Record<string, any> = {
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
      };
      for (const key of ['1m', '6m', '12m', 'lifetime']) {
        resetFields[`durations.${key}.offerPriceInr`] = null;
        resetFields[`durations.${key}.offerPriceUsd`] = null;
      }

      await PlanConfig.updateMany(
        { planId: { $in: ['plus', 'pro'] } },
        { $set: resetFields },
      );
    }

    // Option A: Update global Flash Offer Campaign metadata across pro/plus
    if (body.flashOffer) {
      const fo = body.flashOffer;
      const targetPlan: 'plus' | 'pro' = fo.offerTargetPlan === 'plus' ? 'plus' : 'pro';
      const isLive = Boolean(fo.offerActive);
      const campaignId = isLive
        ? (fo.bumpCampaignId ? `cmp_${Date.now()}` : fo.offerCampaignId || `cmp_${Date.now()}`)
        : fo.offerCampaignId || null;

      // Default expiry to end of today (23:59:59) if admin toggles offer active without picking a timestamp
      let resolvedEndsAt: Date | null = fo.offerEndsAt ? new Date(fo.offerEndsAt) : null;
      if (isLive && (!resolvedEndsAt || !Number.isFinite(resolvedEndsAt.getTime()))) {
        const endOfDay = new Date();
        endOfDay.setHours(23, 59, 59, 999);
        resolvedEndsAt = endOfDay;
      }
      if (isLive && resolvedEndsAt && resolvedEndsAt.getTime() <= Date.now()) {
        return NextResponse.json(
          { error: 'Offer end date/time must be in the future before publishing.' },
          { status: 400 },
        );
      }

      // Validate offer prices against base prices on the target tier
      const targetDoc: any = currentPlans.find((p: any) => p.planId === targetPlan);
      let hasAtLeastOneDiscount = false;
      for (const key of ['1m', '6m', '12m', 'lifetime'] as const) {
        const baseInr = Number(targetDoc?.durations?.[key]?.basePriceInr || 0);
        const baseUsd = Number(targetDoc?.durations?.[key]?.basePriceUsd || 0);
        const incoming = fo.durations?.[key];

        const rawInr =
          incoming && incoming.offerPriceInr !== undefined
            ? incoming.offerPriceInr
            : targetDoc?.durations?.[key]?.offerPriceInr;
        const rawUsd =
          incoming && incoming.offerPriceUsd !== undefined
            ? incoming.offerPriceUsd
            : targetDoc?.durations?.[key]?.offerPriceUsd;

        if (rawInr !== '' && rawInr !== null && rawInr !== undefined) {
          const nInr = Number(rawInr);
          if (!Number.isFinite(nInr) || nInr <= 0 || nInr >= baseInr) {
            return NextResponse.json(
              { error: `${key.toUpperCase()} INR sale price must be > ₹0 and < ₹${baseInr}.` },
              { status: 400 },
            );
          }
          hasAtLeastOneDiscount = true;
        }
        if (rawUsd !== '' && rawUsd !== null && rawUsd !== undefined) {
          const nUsd = Number(rawUsd);
          if (!Number.isFinite(nUsd) || nUsd <= 0 || nUsd >= baseUsd) {
            return NextResponse.json(
              { error: `${key.toUpperCase()} USD sale price must be > $0 and < $${baseUsd}.` },
              { status: 400 },
            );
          }
          hasAtLeastOneDiscount = true;
        }
      }

      if (isLive && !hasAtLeastOneDiscount) {
        return NextResponse.json(
          { error: 'Enter at least one valid sale price (between 0 and normal price) before publishing the offer.' },
          { status: 400 },
        );
      }

      const cleanCouponCode =
        typeof fo.offerCouponCode === 'string' && fo.offerCouponCode.trim()
          ? fo.offerCouponCode.trim().toUpperCase()
          : null;
      const cleanCouponDiscount =
        cleanCouponCode &&
        fo.offerCouponDiscountPercent !== undefined &&
        fo.offerCouponDiscountPercent !== '' &&
        fo.offerCouponDiscountPercent !== null
          ? Math.max(1, Math.min(95, Number(fo.offerCouponDiscountPercent)))
          : null;

      // Clean up any previously attached offer coupon if removed, changed, or disabled
      for (const p of currentPlans as any[]) {
        const oldCode = p.offerCouponCode ? String(p.offerCouponCode).trim().toUpperCase() : null;
        if (oldCode && (!cleanCouponCode || oldCode !== cleanCouponCode)) {
          await Coupon.deleteOne({ code: oldCode });
        } else if (oldCode && oldCode === cleanCouponCode && !isLive) {
          await Coupon.updateOne({ code: oldCode }, { $set: { active: false } });
        }
      }

      // Auto-sync Special Token into Coupons collection expiring at day end / offerEndsAt
      if (cleanCouponCode && cleanCouponDiscount) {
        await Coupon.findOneAndUpdate(
          { code: cleanCouponCode },
          {
            $set: {
              code: cleanCouponCode,
              discountType: 'percent',
              discountValue: cleanCouponDiscount,
              applicablePlans: ['plus', 'pro'],
              expiresAt: resolvedEndsAt,
              active: isLive,
            },
          },
          { upsert: true, new: true },
        );
      }

      // Destroy previous offer PNG cleanly if cleared or changed
      const prevHolder: any = currentPlans.find(
        (p: any) => p.offerBannerPublicId || p.offerBannerPngUrl,
      );
      const incomingUrl = fo.offerBannerPngUrl ? String(fo.offerBannerPngUrl) : null;
      if (
        prevHolder &&
        prevHolder.offerBannerPngUrl &&
        prevHolder.offerBannerPngUrl !== incomingUrl
      ) {
        await destroyCloudinaryAsset(
          prevHolder.offerBannerPublicId,
          prevHolder.offerBannerPngUrl,
        );
      }

      const otherPaidTier = targetPlan === 'pro' ? 'plus' : 'pro';

      await PlanConfig.updateOne(
        { planId: otherPaidTier },
        {
          $set: {
            offerActive: false,
            offerCampaignId: null,
            offerCouponCode: null,
            offerCouponDiscountPercent: null,
          },
        },
      );

      await PlanConfig.updateOne(
        { planId: targetPlan },
        {
          $set: {
            offerActive: isLive,
            offerLabel: fo.offerLabel ? String(fo.offerLabel) : isLive ? 'Special Offer' : null,
            offerEndsAt: resolvedEndsAt,
            offerCampaignId: campaignId,
            offerHeadline: fo.offerHeadline ? String(fo.offerHeadline) : null,
            offerSubtext: fo.offerSubtext ? String(fo.offerSubtext) : null,
            offerBannerPngUrl: incomingUrl,
            ...(fo.offerBannerPublicId !== undefined
              ? { offerBannerPublicId: fo.offerBannerPublicId || null }
              : !incomingUrl
                ? { offerBannerPublicId: null }
                : {}),
            offerCouponCode: cleanCouponCode,
            offerCouponDiscountPercent: cleanCouponDiscount,
            offerTargetPlan: targetPlan,
          },
        },
      );

      if (fo.durations && typeof fo.durations === 'object') {
        const updateSet: Record<string, any> = {};
        for (const key of ['1m', '6m', '12m', 'lifetime']) {
          if (fo.durations[key]) {
            const d = fo.durations[key];
            if (d.offerPriceInr !== undefined) {
              updateSet[`durations.${key}.offerPriceInr`] =
                d.offerPriceInr === '' || d.offerPriceInr === null ? null : Number(d.offerPriceInr);
            }
            if (d.offerPriceUsd !== undefined) {
              updateSet[`durations.${key}.offerPriceUsd`] =
                d.offerPriceUsd === '' || d.offerPriceUsd === null ? null : Number(d.offerPriceUsd);
            }
          }
        }
        if (Object.keys(updateSet).length > 0) {
          await PlanConfig.updateOne({ planId: targetPlan }, { $set: updateSet });
        }
      }
    }

    // Option B: Update a single tier's prices & quotas
    if (body.planId && ['free', 'plus', 'pro'].includes(body.planId)) {
      const p = body.updates || body;
      const updateSet: Record<string, any> = {};
      if (typeof p.displayName === 'string') updateSet.displayName = p.displayName.trim();
      if (typeof p.tagline === 'string') updateSet.tagline = p.tagline.trim();
      if (typeof p.recommended === 'boolean') updateSet.recommended = p.recommended;
      if (p.maxSyncedNotes !== undefined) updateSet.maxSyncedNotes = Number(p.maxSyncedNotes);
      if (p.maxSyncedRoadmaps !== undefined) updateSet.maxSyncedRoadmaps = Number(p.maxSyncedRoadmaps);
      if (p.maxItemSizeKb !== undefined) updateSet.maxItemSizeKb = Number(p.maxItemSizeKb);
      if (p.analyticsHistoryDays !== undefined) updateSet.analyticsHistoryDays = Number(p.analyticsHistoryDays);
      if (typeof p.allowCloudAudioWallpaper === 'boolean') {
        updateSet.allowCloudAudioWallpaper = p.allowCloudAudioWallpaper;
      }
      if (typeof p.allowCustomCompanion === 'boolean') {
        updateSet.allowCustomCompanion = p.allowCustomCompanion;
      }

      if (p.durations && typeof p.durations === 'object') {
        for (const key of ['1m', '6m', '12m', 'lifetime']) {
          const tier = p.durations[key];
          if (!tier) continue;
          if (tier.basePriceInr !== undefined) updateSet[`durations.${key}.basePriceInr`] = Number(tier.basePriceInr);
          if (tier.offerPriceInr !== undefined) {
            updateSet[`durations.${key}.offerPriceInr`] =
              tier.offerPriceInr === '' || tier.offerPriceInr === null ? null : Number(tier.offerPriceInr);
          }
          if (tier.basePriceUsd !== undefined) updateSet[`durations.${key}.basePriceUsd`] = Number(tier.basePriceUsd);
          if (tier.offerPriceUsd !== undefined) {
            updateSet[`durations.${key}.offerPriceUsd`] =
              tier.offerPriceUsd === '' || tier.offerPriceUsd === null ? null : Number(tier.offerPriceUsd);
          }
        }
      }

      if (Object.keys(updateSet).length > 0) {
        await PlanConfig.updateOne({ planId: body.planId }, { $set: updateSet });
      }
    }

    const updatedPlans = await ensurePlanConfigsSeeded();
    const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
    return NextResponse.json({
      success: true,
      plans: updatedPlans.map((p: any) => ({
        ...p,
        _id: p._id?.toString(),
        offerEndsAt: p.offerEndsAt ? new Date(p.offerEndsAt).toISOString() : null,
      })),
      coupons: coupons.map((c: any) => ({ ...c, _id: c._id.toString() })),
    });
  } catch (error) {
    console.error('Admin PATCH plans error:', error);
    return NextResponse.json({ error: 'Failed to update plan configuration' }, { status: 500 });
  }
}

