export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import {
  createBillingOrder,
  getActivePaymentProvider,
  getBillingAccess,
  isRazorpayTestMode,
  type PaymentProviderName,
} from '@/lib/paymentAdapter';
import type { BillingDurationKey } from '@/lib/billing';

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Please sign in to upgrade your plan.' }, { status: 401 });
    }

    const billingAccess = getBillingAccess(
      ctx.isAdmin ? { role: 'admin', email: ctx.user?.email, username: ctx.user?.username } : ctx.user,
      ctx.decoded,
    );
    if (!billingAccess.canCheckout) {
      return NextResponse.json(
        {
          error:
            'Automated checkout is not active right now. Pay via UPI and email your screenshot for manual activation.',
        },
        { status: 403 },
      );
    }

    const body = await request.json();
    const planId = body.planId === 'plus' || body.planId === 'pro' ? body.planId : null;
    const durationKey: BillingDurationKey = ['1m', '6m', '12m', 'lifetime'].includes(body.durationKey)
      ? body.durationKey
      : '1m';
    const currency: 'INR' | 'USD' = body.currency === 'USD' ? 'USD' : 'INR';
    const usdEnabled = process.env.NEXT_PUBLIC_ENABLE_USD_CHECKOUT === 'true';
    if (currency === 'USD' && !usdEnabled) {
      return NextResponse.json(
        { error: 'INR payments are live now · International USD checkout is coming soon.' },
        { status: 400 },
      );
    }
    const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : null;

    if (!planId) {
      return NextResponse.json({ error: 'Invalid paid plan.' }, { status: 400 });
    }

    const provider: PaymentProviderName = getActivePaymentProvider();
    if (provider !== 'razorpay' && body.provider === 'razorpay') {
      return NextResponse.json(
        { error: 'Razorpay credentials are not configured on the server.' },
        { status: 503 },
      );
    }

    const { order, quote, razorpay, freeRedemption, entitlement } = await createBillingOrder({
      userId: ctx.userId,
      planId,
      durationKey,
      currency,
      couponCode,
      provider,
    });

    const amountSubunits = razorpay?.amountMinorUnits ?? Math.round(order.finalAmount * 100);
    const keyId = razorpay?.keyId || null;
    const isTestMode = razorpay?.isTestMode ?? isRazorpayTestMode();

    return NextResponse.json({
      success: true,
      orderId: order.providerOrderId,
      internalOrderId: order._id.toString(),
      amount: amountSubunits,
      currency: order.currency,
      keyId,
      isTestMode,
      freeRedemption: Boolean(freeRedemption),
      entitlement: entitlement || null,
      order: {
        id: order._id.toString(),
        providerOrderId: order.providerOrderId,
        planId: order.planId,
        durationKey: order.durationKey,
        currency: order.currency,
        originalAmount: order.originalAmount,
        discountAmount: order.discountAmount,
        finalAmount: order.finalAmount,
        provider: order.provider,
        status: order.status,
      },
      quote,
      razorpay: razorpay || null,
    });
  } catch (error: any) {
    console.error('Billing checkout error:', error);
    const msg = typeof error?.message === 'string' ? error.message : 'Checkout failed';
    const isClientErr =
      msg.includes('Minimum payable amount') ||
      msg.includes('zero without') ||
      msg.includes('Invalid') ||
      msg.includes('International USD');
    return NextResponse.json(
      { error: isClientErr ? msg : process.env.NODE_ENV === 'production' ? 'Checkout failed. Please try again.' : msg },
      { status: isClientErr ? 400 : 500 },
    );
  }
}
