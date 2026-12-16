export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { ensurePlanConfigsSeeded, extractActiveSpotlight, sanitizePlanConfigForClient } from '@/lib/billing';
import PlanConfig from '@/models/PlanConfig';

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
    await ensurePlanConfigsSeeded();

    // Option A: Update global Flash Offer Campaign metadata across pro/plus
    if (body.flashOffer) {
      const fo = body.flashOffer;
      const targetPlan: 'plus' | 'pro' = fo.offerTargetPlan === 'plus' ? 'plus' : 'pro';
      const shouldBump = Boolean(fo.bumpCampaignId || fo.offerActive);
      const campaignId = shouldBump
        ? fo.offerCampaignId || `cmp_${Date.now()}`
        : fo.offerCampaignId || null;

      // Keep spotlight cleanly anchored on target tier and clear duplicate flags on the other paid tier
      const otherPaidTier = targetPlan === 'pro' ? 'plus' : 'pro';

      await PlanConfig.updateOne(
        { planId: otherPaidTier },
        {
          $set: {
            offerActive: false,
            offerCampaignId: null,
          },
        },
      );

      await PlanConfig.updateOne(
        { planId: targetPlan },
        {
          $set: {
            offerActive: Boolean(fo.offerActive),
            offerLabel: fo.offerLabel ? String(fo.offerLabel) : null,
            offerEndsAt: fo.offerEndsAt ? new Date(fo.offerEndsAt) : null,
            offerCampaignId: campaignId,
            offerHeadline: fo.offerHeadline ? String(fo.offerHeadline) : null,
            offerSubtext: fo.offerSubtext ? String(fo.offerSubtext) : null,
            offerBannerPngUrl: fo.offerBannerPngUrl ? String(fo.offerBannerPngUrl) : null,
            offerTargetPlan: targetPlan,
          },
        },
      );

      // Update offer prices on target tier if provided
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
      if (typeof p.allowProCompanions === 'boolean') {
        updateSet.allowProCompanions = p.allowProCompanions;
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
    return NextResponse.json({
      success: true,
      plans: updatedPlans.map((p: any) => ({
        ...p,
        _id: p._id?.toString(),
        offerEndsAt: p.offerEndsAt ? new Date(p.offerEndsAt).toISOString() : null,
      })),
    });
  } catch (error) {
    console.error('Admin PATCH plans error:', error);
    return NextResponse.json({ error: 'Failed to update plan configuration' }, { status: 500 });
  }
}
