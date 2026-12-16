import crypto from 'crypto';
import { ObjectId } from 'mongodb';
import clientPromise, { dbConnect } from '@/lib/mongodb';
import {
  computeServerQuote,
  DURATION_DAYS,
  ensurePlanConfigsSeeded,
  type BillingDurationKey,
} from '@/lib/billing';
import Coupon from '@/models/Coupon';
import PaymentOrder, { type IPaymentOrder } from '@/models/PaymentOrder';

export type PaymentProviderName = 'mock' | 'razorpay';

export interface CreateOrderInput {
  userId: string;
  planId: 'plus' | 'pro';
  durationKey: BillingDurationKey;
  currency: 'INR' | 'USD';
  couponCode?: string | null;
  provider?: PaymentProviderName;
}

export interface RazorpayOrderCreateResult {
  providerOrderId: string;
  amountMinorUnits: number;
  currency: 'INR' | 'USD';
  keyId: string;
  ready: boolean;
}

/**
 * Razorpay Order Creation Stub (INR & International USD).
 * Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env to enable live Razorpay orders.
 */
export async function createRazorpayOrder(params: {
  amount: number;
  currency: 'INR' | 'USD';
  receiptId: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderCreateResult> {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const amountMinorUnits = Math.round(params.amount * 100);

  if (!keyId || !keySecret) {
    // Clean unconfigured stub so callers fail loudly if Razorpay is requested without env keys
    throw new Error(
      'Razorpay keys missing. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in environment variables or use Test Mode checkout.',
    );
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountMinorUnits,
      currency: params.currency,
      receipt: params.receiptId,
      notes: params.notes || {},
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Razorpay order creation failed: ${errText}`);
  }

  const data = await res.json();
  return {
    providerOrderId: data.id,
    amountMinorUnits: data.amount,
    currency: params.currency,
    keyId,
    ready: true,
  };
}

/**
 * Razorpay Webhook / Checkout Signature Verification Stub.
 * Requires RAZORPAY_WEBHOOK_SECRET (for webhooks) or RAZORPAY_KEY_SECRET (for checkout callback).
 */
export function verifyRazorpayWebhook(
  rawBody: string,
  signature: string,
  secretOverride?: string,
): boolean {
  const secret = secretOverride || process.env.RAZORPAY_WEBHOOK_SECRET || '';
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

export async function createBillingOrder(input: CreateOrderInput): Promise<{
  order: IPaymentOrder;
  quote: ReturnType<typeof computeServerQuote>;
  razorpay?: RazorpayOrderCreateResult;
}> {
  await dbConnect();
  const configs = await ensurePlanConfigsSeeded();
  const planConfig = configs.find((c: any) => c.planId === input.planId);
  if (!planConfig) {
    throw new Error('Plan configuration not found.');
  }

  const normalizedCode = (input.couponCode || '').trim().toUpperCase();
  const couponDoc = normalizedCode ? await Coupon.findOne({ code: normalizedCode }) : null;

  const quote = computeServerQuote({
    planConfig,
    planId: input.planId,
    durationKey: input.durationKey,
    currency: input.currency,
    coupon: couponDoc,
    couponCodeInput: normalizedCode || null,
  });

  const provider: PaymentProviderName = input.provider || 'mock';
  const receiptId = `gb_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  let providerOrderId = `mock_ord_${crypto.randomBytes(8).toString('hex')}`;
  let razorpayPayload: RazorpayOrderCreateResult | undefined;

  if (provider === 'razorpay') {
    razorpayPayload = await createRazorpayOrder({
      amount: quote.finalAmount,
      currency: quote.currency,
      receiptId,
      notes: {
        userId: input.userId,
        planId: input.planId,
        durationKey: input.durationKey,
      },
    });
    providerOrderId = razorpayPayload.providerOrderId;
  }

  const order = await PaymentOrder.create({
    userId: input.userId,
    planId: input.planId,
    durationKey: input.durationKey,
    couponCode: quote.validCoupon ? quote.couponCode : null,
    originalAmount: quote.originalAmount,
    discountAmount: Math.max(0, quote.originalAmount - quote.finalAmount),
    finalAmount: quote.finalAmount,
    currency: quote.currency,
    provider,
    providerOrderId,
    status: 'pending',
  });

  return { order, quote, razorpay: razorpayPayload };
}

export async function activateUserPass(params: {
  userId: string;
  planId: 'free' | 'plus' | 'pro';
  durationKey?: BillingDurationKey | 'revoke';
}) {
  const client = await clientPromise;
  const db = client.db();
  const userFilter = ObjectId.isValid(params.userId)
    ? { _id: new ObjectId(params.userId) }
    : { _id: params.userId as any };

  const existingUser = await db.collection('User').findOne(userFilter);
  if (!existingUser) {
    throw new Error('User not found.');
  }

  if (params.planId === 'free' || params.durationKey === 'revoke') {
    await db.collection('User').updateOne(userFilter, {
      $set: {
        plan: 'free',
        planExpiresAt: null,
        isLifetime: false,
      },
    });
    return {
      plan: 'free' as const,
      planExpiresAt: null,
      isLifetime: false,
      isSupporter: Boolean(existingUser.isSupporter),
    };
  }

  const now = Date.now();
  let newIsLifetime = Boolean(existingUser.isLifetime && existingUser.plan === params.planId);
  let newExpiresAt: Date | null = null;

  if (params.durationKey === 'lifetime') {
    newIsLifetime = true;
    newExpiresAt = null;
  } else {
    const days = DURATION_DAYS[params.durationKey || '1m'] || 30;
    const currentExpMs = existingUser.planExpiresAt ? new Date(existingUser.planExpiresAt).getTime() : 0;
    // Stack remaining days when already active on the same tier
    const baseTimeMs =
      existingUser.plan === params.planId && !existingUser.isLifetime && currentExpMs > now
        ? currentExpMs
        : now;
    newExpiresAt = new Date(baseTimeMs + days * 24 * 60 * 60 * 1000);
    newIsLifetime = false;
  }

  await db.collection('User').updateOne(userFilter, {
    $set: {
      plan: params.planId,
      planExpiresAt: newExpiresAt,
      isLifetime: newIsLifetime,
      isSupporter: true,
    },
  });

  return {
    plan: params.planId,
    planExpiresAt: newExpiresAt ? newExpiresAt.toISOString() : null,
    isLifetime: newIsLifetime,
    isSupporter: true,
  };
}

export async function confirmMockPaymentOrder(params: {
  userId: string;
  orderId: string;
}) {
  await dbConnect();
  const query = ObjectId.isValid(params.orderId)
    ? { $or: [{ _id: new ObjectId(params.orderId) }, { providerOrderId: params.orderId }] }
    : { providerOrderId: params.orderId };

  const order = await PaymentOrder.findOne(query);
  if (!order) {
    throw new Error('Payment order not found.');
  }
  if (order.userId !== params.userId) {
    throw new Error('Forbidden: order does not belong to user.');
  }

  if (order.status !== 'paid') {
    order.status = 'paid';
    order.providerPaymentId = `mock_pay_${crypto.randomBytes(8).toString('hex')}`;
    await order.save();

    if (order.couponCode) {
      await Coupon.updateOne({ code: order.couponCode }, { $inc: { usedCount: 1 } });
    }
  }

  const updatedEntitlement = await activateUserPass({
    userId: params.userId,
    planId: order.planId,
    durationKey: order.durationKey,
  });

  return { order, entitlement: updatedEntitlement };
}
