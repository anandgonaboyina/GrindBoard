export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import {
  createBillingOrder,
  getActivePaymentProvider,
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

    const body = await request.json();
    const planId = body.planId === 'plus' || body.planId === 'pro' ? body.planId : null;
    const durationKey: BillingDurationKey = ['1m', '6m', '12m', 'lifetime'].includes(body.durationKey)
      ? body.durationKey
      : '1m';
    const currency: 'INR' | 'USD' = body.currency === 'USD' ? 'USD' : 'INR';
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
    const msg = error?.message || 'Checkout failed';
    const isClientErr =
      msg.includes('Minimum payable amount') ||
      msg.includes('zero without') ||
      msg.includes('Invalid');
    return NextResponse.json({ error: msg }, { status: isClientErr ? 400 : 500 });
  }
}
