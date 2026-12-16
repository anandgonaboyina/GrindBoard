export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { createBillingOrder, type PaymentProviderName } from '@/lib/paymentAdapter';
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
    const provider: PaymentProviderName = body.provider === 'razorpay' ? 'razorpay' : 'mock';
    const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : null;

    if (!planId) {
      return NextResponse.json({ error: 'Invalid paid plan.' }, { status: 400 });
    }

    const { order, quote, razorpay } = await createBillingOrder({
      userId: ctx.userId,
      planId,
      durationKey,
      currency,
      couponCode,
      provider,
    });

    return NextResponse.json({
      success: true,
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
    return NextResponse.json({ error: error?.message || 'Checkout failed' }, { status: 500 });
  }
}
