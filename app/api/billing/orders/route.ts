export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { dbConnect } from '@/lib/mongodb';
import PaymentOrder from '@/models/PaymentOrder';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await dbConnect();
    const orders = await PaymentOrder.find({ userId: ctx.userId })
      .sort({ createdAt: -1 })
      .limit(25)
      .select(
        'planId durationKey couponCode originalAmount discountAmount finalAmount currency provider providerOrderId providerPaymentId status createdAt',
      )
      .lean();

    return NextResponse.json({
      success: true,
      orders: orders.map((o: any) => ({
        id: o._id.toString(),
        planId: o.planId,
        durationKey: o.durationKey,
        couponCode: o.couponCode || null,
        originalAmount: o.originalAmount,
        discountAmount: o.discountAmount || 0,
        finalAmount: o.finalAmount,
        currency: o.currency,
        provider: o.provider,
        providerOrderId: o.providerOrderId,
        providerPaymentId: o.providerPaymentId || null,
        status: o.status,
        createdAt: o.createdAt ? new Date(o.createdAt).toISOString() : null,
      })),
    });
  } catch (error) {
    console.error('Billing orders GET error:', error);
    return NextResponse.json({ error: 'Failed to load billing history.' }, { status: 500 });
  }
}
