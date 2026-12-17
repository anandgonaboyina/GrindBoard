import crypto from 'crypto';
import { ObjectId } from 'mongodb';
import Razorpay from 'razorpay';
import clientPromise, { dbConnect } from '@/lib/mongodb';
import {
  computeServerQuote,
  DURATION_DAYS,
  ensurePlanConfigsSeeded,
  getEffectivePlan,
  isUserAdmin,
  type BillingDurationKey,
} from '@/lib/billing';
import Coupon from '@/models/Coupon';
import PaymentOrder, { type IPaymentOrder } from '@/models/PaymentOrder';

export type PaymentProviderName = 'mock' | 'razorpay';
export type PaymentsMode = 'manual' | 'sandbox' | 'live';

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
  isTestMode: boolean;
  ready: boolean;
}

export function getPaymentsMode(): PaymentsMode {
  const raw = (process.env.PAYMENTS_MODE || '').trim().toLowerCase();
  if (raw === 'sandbox' || raw === 'live') return raw;
  return 'manual';
}

export function getManualSupportEmail(): string {
  return (process.env.MANUAL_SUPPORT_EMAIL || '').trim() || 'anandgonaboyina@gmail.com';
}

export function getBillingAccess(
  user?: Record<string, any> | null,
  tokenPayload?: { role?: string; username?: string } | null,
): {
  mode: PaymentsMode;
  canCheckout: boolean;
  isSandbox: boolean;
  manualSupportEmail: string;
} {
  const mode = getPaymentsMode();
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  const hasRazorpayKeys = Boolean(keyId && keySecret);
  const isLiveKey = keyId.startsWith('rzp_live_');
  const hasLiveKeys = hasRazorpayKeys && isLiveKey;
  const manualSupportEmail = getManualSupportEmail();

  if (mode === 'sandbox') {
    return {
      mode,
      canCheckout: hasRazorpayKeys,
      isSandbox: true,
      manualSupportEmail,
    };
  }

  if (mode === 'live') {
    return {
      mode,
      canCheckout: hasLiveKeys,
      isSandbox: false,
      manualSupportEmail,
    };
  }

  // Default: mode === 'manual'
  return {
    mode: 'manual',
    canCheckout:
      hasRazorpayKeys &&
      (isUserAdmin(user, tokenPayload) || process.env.NODE_ENV !== 'production'),
    isSandbox: !isLiveKey,
    manualSupportEmail,
  };
}

export function hasRazorpayCredentials(): boolean {
  return Boolean(
    process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim(),
  );
}

export function isRazorpayTestMode(): boolean {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  return keyId.startsWith('rzp_test_');
}

export function getActivePaymentProvider(): PaymentProviderName {
  return hasRazorpayCredentials() ? 'razorpay' : 'mock';
}

export function getRazorpayClient(): {
  client: Razorpay;
  keyId: string;
  keySecret: string;
  isTestMode: boolean;
} {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!keyId || !keySecret) {
    throw new Error(
      'Razorpay keys missing in root .env. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
    );
  }
  return {
    client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
    isTestMode: keyId.startsWith('rzp_test_'),
  };
}

/**
 * Create a real Razorpay Order via the official Razorpay Node SDK.
 */
export async function createRazorpayOrder(params: {
  amountSubunits: number;
  currency: 'INR' | 'USD';
  receiptId: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderCreateResult> {
  if (!Number.isFinite(params.amountSubunits) || params.amountSubunits < 100) {
    throw new Error('Razorpay requires a minimum order amount of 100 subunits (₹1 / $1).');
  }

  const { client, keyId, isTestMode } = getRazorpayClient();
  const rzpOrder = await client.orders.create({
    amount: Math.round(params.amountSubunits),
    currency: params.currency,
    receipt: params.receiptId.slice(0, 40),
    notes: params.notes || {},
  });

  return {
    providerOrderId: rzpOrder.id,
    amountMinorUnits: Number(rzpOrder.amount),
    currency: params.currency,
    keyId,
    isTestMode,
    ready: true,
  };
}

/**
 * Timing-safe verification of Razorpay Checkout callback signature:
 * HMAC-SHA256(`${orderId}|${paymentId}`, RAZORPAY_KEY_SECRET) === signature.
 */
export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!secret || !params.orderId || !params.paymentId || !params.signature) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  } catch {
    return false;
  }
}

/**
 * Timing-safe Razorpay Webhook signature verification over raw request body.
 */
export function verifyRazorpayWebhook(
  rawBody: string,
  signature: string,
  secretOverride?: string,
): boolean {
  const secret = (secretOverride ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  } catch {
    return false;
  }
}

export async function createBillingOrder(input: CreateOrderInput): Promise<{
  order: IPaymentOrder;
  quote: ReturnType<typeof computeServerQuote>;
  razorpay?: RazorpayOrderCreateResult;
  freeRedemption?: boolean;
  entitlement?: {
    plan: 'free' | 'plus' | 'pro';
    planExpiresAt: string | null;
    isLifetime: boolean;
    isSupporter: boolean;
  };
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

  // Always default to Razorpay whenever RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET exist
  const provider: PaymentProviderName = hasRazorpayCredentials()
    ? 'razorpay'
    : input.provider === 'mock' && process.env.NODE_ENV !== 'production'
      ? 'mock'
      : 'razorpay';

  const receiptId = `gb_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const amountSubunits = Math.round(quote.finalAmount * 100);

  // Handle 100% coupon / zero-payable redemptions cleanly without calling Razorpay Orders API
  if (quote.finalAmount <= 0) {
    if (!quote.validCoupon) {
      throw new Error('Payable amount cannot be zero without a valid 100% promo code.');
    }
    const zeroOrder = await PaymentOrder.create({
      userId: input.userId,
      planId: input.planId,
      durationKey: input.durationKey,
      couponCode: quote.couponCode,
      originalAmount: quote.originalAmount,
      discountAmount: Math.max(0, quote.originalAmount - quote.finalAmount),
      finalAmount: 0,
      currency: quote.currency,
      provider,
      providerOrderId: `free_ord_${crypto.randomBytes(8).toString('hex')}`,
      status: 'pending',
    });

    const fulfilled = await fulfillPaidOrder({
      providerOrderId: zeroOrder.providerOrderId,
      providerPaymentId: `free_cpn_${crypto.randomBytes(6).toString('hex')}`,
      expectedUserId: input.userId,
    });

    return {
      order: fulfilled.order,
      quote,
      freeRedemption: true,
      entitlement: fulfilled.entitlement,
    };
  }

  // Razorpay requires >= 100 subunits (₹1 INR / $1 USD)
  if (provider === 'razorpay' && amountSubunits < 100) {
    throw new Error(
      `Minimum payable amount for Razorpay is ${quote.currency === 'INR' ? '₹1' : '$1'}.`,
    );
  }

  let providerOrderId = `mock_ord_${crypto.randomBytes(8).toString('hex')}`;
  let razorpayPayload: RazorpayOrderCreateResult | undefined;

  if (provider === 'razorpay') {
    razorpayPayload = await createRazorpayOrder({
      amountSubunits,
      currency: quote.currency,
      receiptId,
      notes: {
        userId: input.userId,
        planId: input.planId,
        durationKey: input.durationKey,
        ...(quote.validCoupon && quote.couponCode ? { couponCode: quote.couponCode } : {}),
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
    const currentExpMs = existingUser.planExpiresAt
      ? new Date(existingUser.planExpiresAt).getTime()
      : 0;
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

async function readCurrentUserEntitlement(userId: string) {
  const client = await clientPromise;
  const db = client.db();
  const userFilter = ObjectId.isValid(userId)
    ? { _id: new ObjectId(userId) }
    : { _id: userId as any };
  const userDoc = await db.collection('User').findOne(userFilter);
  if (!userDoc) {
    return {
      plan: 'free' as const,
      planExpiresAt: null,
      isLifetime: false,
      isSupporter: false,
    };
  }
  return {
    plan: getEffectivePlan(userDoc),
    planExpiresAt: userDoc.planExpiresAt ? new Date(userDoc.planExpiresAt).toISOString() : null,
    isLifetime: Boolean(userDoc.isLifetime),
    isSupporter: Boolean(userDoc.isSupporter),
  };
}

/**
 * Shared idempotent order fulfillment used by both POST /api/billing/verify and POST /api/webhooks/razorpay.
 * Atomically transitions status != 'paid' -> 'paid' so duplicate calls never double-extend days or double-increment coupons.
 */
export async function fulfillPaidOrder(params: {
  providerOrderId: string;
  providerPaymentId?: string | null;
  expectedUserId?: string;
  webhookEventId?: string | null;
}): Promise<{
  alreadyFulfilled: boolean;
  order: IPaymentOrder;
  entitlement: {
    plan: 'free' | 'plus' | 'pro';
    planExpiresAt: string | null;
    isLifetime: boolean;
    isSupporter: boolean;
  };
}> {
  await dbConnect();

  const existing = await PaymentOrder.findOne({ providerOrderId: params.providerOrderId });
  if (!existing) {
    throw new Error('Payment order not found.');
  }
  if (params.expectedUserId && existing.userId !== params.expectedUserId) {
    throw new Error('Forbidden: order does not belong to user.');
  }

  const updateSet: Record<string, any> = { status: 'paid' };
  if (params.providerPaymentId) {
    updateSet.providerPaymentId = params.providerPaymentId;
  }

  const updateOps: Record<string, any> = { $set: updateSet };
  if (params.webhookEventId) {
    updateOps.$addToSet = { webhookEvents: params.webhookEventId };
  }

  const transitionedOrder = await PaymentOrder.findOneAndUpdate(
    { _id: existing._id, status: { $ne: 'paid' } },
    updateOps,
    { new: true },
  );

  if (!transitionedOrder) {
    // Already paid previously: record webhook event ID if any and return current entitlement without re-extending
    if (params.webhookEventId) {
      await PaymentOrder.updateOne(
        { _id: existing._id },
        { $addToSet: { webhookEvents: params.webhookEventId } },
      );
    }
    const currentEntitlement = await readCurrentUserEntitlement(existing.userId);
    return {
      alreadyFulfilled: true,
      order: existing,
      entitlement: currentEntitlement,
    };
  }

  if (transitionedOrder.couponCode) {
    await Coupon.updateOne({ code: transitionedOrder.couponCode }, { $inc: { usedCount: 1 } });
  }

  const updatedEntitlement = await activateUserPass({
    userId: transitionedOrder.userId,
    planId: transitionedOrder.planId,
    durationKey: transitionedOrder.durationKey,
  });

  return {
    alreadyFulfilled: false,
    order: transitionedOrder,
    entitlement: updatedEntitlement,
  };
}

/**
 * Dev-only mock confirmation stub retained strictly for environments without Razorpay keys.
 */
export async function confirmMockPaymentOrder(params: {
  userId: string;
  orderId: string;
}) {
  if (hasRazorpayCredentials() || process.env.NODE_ENV === 'production') {
    throw new Error('Mock payment confirmation is disabled when Razorpay is active.');
  }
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

  const { order: fulfilledOrder, entitlement } = await fulfillPaidOrder({
    providerOrderId: order.providerOrderId,
    providerPaymentId: `mock_pay_${crypto.randomBytes(8).toString('hex')}`,
    expectedUserId: params.userId,
  });

  return { order: fulfilledOrder, entitlement };
}
