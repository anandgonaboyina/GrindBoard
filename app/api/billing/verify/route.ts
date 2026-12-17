export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import {
  fulfillPaidOrder,
  getBillingAccess,
  verifyRazorpayPaymentSignature,
} from '@/lib/paymentAdapter';
import PaymentOrder from '@/models/PaymentOrder';
import { dbConnect } from '@/lib/mongodb';

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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
    const razorpayOrderId =
      typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
    const razorpayPaymentId =
      typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
    const razorpaySignature =
      typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return NextResponse.json(
        { error: 'Missing Razorpay verification fields.' },
        { status: 400 },
      );
    }

    await dbConnect();
    const order = await PaymentOrder.findOne({ providerOrderId: razorpayOrderId }).lean();
    if (!order) {
      return NextResponse.json({ error: 'Payment order not found.' }, { status: 404 });
    }
    if ((order as any).userId !== ctx.userId) {
      return NextResponse.json(
        { error: 'Forbidden: order does not belong to signed-in account.' },
        { status: 403 },
      );
    }

    const signatureValid = verifyRazorpayPaymentSignature({
      orderId: (order as any).providerOrderId,
      paymentId: razorpayPaymentId,
      signature: razorpaySignature,
    });

    if (!signatureValid) {
      return NextResponse.json(
        { error: 'Payment signature verification failed.' },
        { status: 400 },
      );
    }

    const { alreadyFulfilled, entitlement } = await fulfillPaidOrder({
      providerOrderId: (order as any).providerOrderId,
      providerPaymentId: razorpayPaymentId,
      expectedUserId: ctx.userId,
    });

    return NextResponse.json({
      success: true,
      alreadyFulfilled,
      orderId: razorpayOrderId,
      paymentId: razorpayPaymentId,
      entitlement,
    });
  } catch (error: any) {
    console.error('Razorpay verify error:', error);
    const msg = typeof error?.message === 'string' ? error.message : 'Payment verification failed';
    return NextResponse.json(
      { error: process.env.NODE_ENV === 'production' ? 'Payment verification failed' : msg },
      { status: 500 },
    );
  }
}
