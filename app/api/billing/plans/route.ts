export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import {
  ensurePlanConfigsSeeded,
  extractActiveSpotlight,
  sanitizePlanConfigForClient,
} from '@/lib/billing';
import {
  getActivePaymentProvider,
  getBillingAccess,
  isRazorpayTestMode,
} from '@/lib/paymentAdapter';
import NoteDoc from '@/models/NoteDoc';
import RoadmapDoc from '@/models/RoadmapDoc';

export async function GET(request: Request) {
  try {
    const serverNowDate = new Date();
    const serverNow = serverNowDate.toISOString();
    const serverNowMs = serverNowDate.getTime();
    const rawPlans = await ensurePlanConfigsSeeded();
    const plans = rawPlans.map(sanitizePlanConfigForClient);
    const spotlight = extractActiveSpotlight(plans);

    const ctx = await getAuthenticatedUserContext(request);
    const billingAccess = getBillingAccess(
      ctx ? (ctx.isAdmin ? { role: 'admin', email: ctx.user?.email, username: ctx.user?.username } : ctx.user) : null,
      ctx?.decoded || null,
    );
    const billingMode = {
      provider: getActivePaymentProvider(),
      paymentsMode: billingAccess.mode,
      canCheckout: billingAccess.canCheckout,
      isSandbox: billingAccess.isSandbox,
      manualSupportEmail: billingAccess.manualSupportEmail,
      isTestMode: billingAccess.isSandbox || isRazorpayTestMode(),
      usdEnabled: process.env.NEXT_PUBLIC_ENABLE_USD_CHECKOUT === 'true',
    };
    if (!ctx) {
      return NextResponse.json({
        serverNow,
        serverNowMs,
        paymentsMode: billingAccess.mode,
        canCheckout: billingAccess.canCheckout,
        isSandbox: billingAccess.isSandbox,
        manualSupportEmail: billingAccess.manualSupportEmail,
        billingMode,
        plans,
        spotlight,
        userEntitlement: {
          authenticated: false,
          isAdmin: false,
          effectivePlan: 'free',
          rawPlan: 'free',
          planExpiresAt: null,
          isLifetime: false,
          isSupporter: false,
          syncedNotesCount: 0,
          syncedRoadmapsCount: 0,
        },
      });
    }

    const [syncedNotesCount, syncedRoadmapsCount] = await Promise.all([
      NoteDoc.countDocuments({ userId: ctx.userId }),
      RoadmapDoc.countDocuments({ userId: ctx.userId }),
    ]);

    return NextResponse.json({
      serverNow,
      serverNowMs,
      paymentsMode: billingAccess.mode,
      canCheckout: billingAccess.canCheckout,
      isSandbox: billingAccess.isSandbox,
      manualSupportEmail: billingAccess.manualSupportEmail,
      billingMode,
      plans,
      spotlight,
      userEntitlement: {
        authenticated: true,
        userId: ctx.userId,
        username: ctx.user?.username || ctx.decoded.username,
        email: ctx.user?.email || '',
        isAdmin: ctx.isAdmin,
        effectivePlan: ctx.effectivePlan,
        rawPlan: ctx.user?.plan || 'free',
        planExpiresAt: ctx.user?.planExpiresAt ? new Date(ctx.user.planExpiresAt).toISOString() : null,
        isLifetime: Boolean(ctx.user?.isLifetime),
        isSupporter: Boolean(ctx.user?.isSupporter),
        customCompanionUrl: ctx.user?.customCompanionUrl || null,
        customCompanionPublicId: ctx.user?.customCompanionPublicId || null,
        syncedNotesCount,
        syncedRoadmapsCount,
      },
    });
  } catch (error) {
    console.error('Error loading billing plans:', error);
    return NextResponse.json({ error: 'Failed to load billing plans' }, { status: 500 });
  }
}
