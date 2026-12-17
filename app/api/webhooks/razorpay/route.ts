export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { dbConnect } from '@/lib/mongodb';
import { fulfillPaidOrder, getPaymentsMode, verifyRazorpayWebhook } from '@/lib/paymentAdapter';
import PaymentOrder from '@/models/PaymentOrder';

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';

    if (getPaymentsMode() === 'manual' || !webhookSecret) {
      console.warn(
        '[Razorpay Webhook] Dormant: PAYMENTS_MODE is manual or RAZORPAY_WEBHOOK_SECRET is missing.',
      );
      return NextResponse.json(
        { error: 'Razorpay webhooks are dormant right now.' },
        { status: 503 },
      );
    }

    const signature = request.headers.get('x-razorpay-signature') || '';
    if (!verifyRazorpayWebhook(rawBody, signature, webhookSecret)) {
      return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 });
    }

    const eventId = request.headers.get('x-razorpay-event-id')?.trim() || null;
    const payload = JSON.parse(rawBody || '{}');
    const eventType: string = payload.event || '';

    const paymentEntity = payload?.payload?.payment?.entity;
    const orderEntity = payload?.payload?.order?.entity;
    const providerOrderId: string =
      orderEntity?.id || paymentEntity?.order_id || '';
    const providerPaymentId: string | null = paymentEntity?.id || null;

    if (!providerOrderId) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    await dbConnect();

    // Deduplicate already-processed event IDs safely
    if (eventId) {
      const alreadyProcessed = await PaymentOrder.exists({
        providerOrderId,
        webhookEvents: eventId,
      });
      if (alreadyProcessed) {
        return NextResponse.json({ ok: true, deduplicated: true });
      }
    }

    if (eventType === 'order.paid' || eventType === 'payment.captured') {
      const existingOrder = (await PaymentOrder.findOne({ providerOrderId }).lean()) as any;
      if (!existingOrder) {
        return NextResponse.json({ ok: true, ignored: 'order_not_found' });
      }

      const expectedAmountSubunits = Math.round(Number(existingOrder.finalAmount) * 100);
      const webhookAmountRaw = paymentEntity?.amount ?? orderEntity?.amount;
      const webhookCurrency = String(
        paymentEntity?.currency || orderEntity?.currency || '',
      ).toUpperCase();

      if (
        typeof webhookAmountRaw !== 'number' ||
        Math.round(webhookAmountRaw) !== expectedAmountSubunits ||
        webhookCurrency !== String(existingOrder.currency).toUpperCase()
      ) {
        console.warn(
          '[Razorpay Webhook] Amount/currency mismatch for order:',
          providerOrderId,
        );
        return NextResponse.json(
          { error: 'Order amount or currency mismatch.' },
          { status: 400 },
        );
      }

      await fulfillPaidOrder({
        providerOrderId,
        providerPaymentId,
        webhookEventId: eventId,
      });
      return NextResponse.json({ ok: true, handled: eventType });
    }

    if (eventType === 'payment.failed') {
      await PaymentOrder.updateOne(
        { providerOrderId, status: 'pending' },
        {
          $set: {
            status: 'failed',
            ...(providerPaymentId ? { providerPaymentId } : {}),
          },
          ...(eventId ? { $addToSet: { webhookEvents: eventId } } : {}),
        },
      );
      return NextResponse.json({ ok: true, handled: eventType });
    }

    return NextResponse.json({ ok: true, ignored: eventType });
  } catch (error: any) {
    console.error('[Razorpay Webhook] Handler error:', error);
    return NextResponse.json(
      { error: error?.message || 'Webhook processing failed' },
      { status: 500 },
    );
  }
}
