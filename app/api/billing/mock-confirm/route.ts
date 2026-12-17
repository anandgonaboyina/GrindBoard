export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { confirmMockPaymentOrder, hasRazorpayCredentials } from '@/lib/paymentAdapter';

export async function POST(request: Request) {
  try {
    if (process.env.NODE_ENV === 'production' || hasRazorpayCredentials()) {
      return NextResponse.json(
        { error: 'Mock checkout is disabled.' },
        { status: 403 },
      );
    }

    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    if (!orderId) {
      return NextResponse.json({ error: 'Missing orderId' }, { status: 400 });
    }

    const { order, entitlement } = await confirmMockPaymentOrder({
      userId: ctx.userId,
      orderId,
    });

    return NextResponse.json({
      success: true,
      order: {
        id: order._id.toString(),
        providerOrderId: order.providerOrderId,
        providerPaymentId: order.providerPaymentId,
        status: order.status,
        planId: order.planId,
        durationKey: order.durationKey,
        finalAmount: order.finalAmount,
        currency: order.currency,
      },
      entitlement,
    });
  } catch (error: any) {
    console.error('Mock confirm error:', error);
    return NextResponse.json({ error: error?.message || 'Confirmation failed' }, { status: 500 });
  }
}
