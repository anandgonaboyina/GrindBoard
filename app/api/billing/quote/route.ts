export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { dbConnect } from '@/lib/mongodb';
import {
  computeServerQuote,
  ensurePlanConfigsSeeded,
  type BillingDurationKey,
} from '@/lib/billing';
import Coupon from '@/models/Coupon';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const planId = body.planId === 'plus' || body.planId === 'pro' ? body.planId : null;
    const durationKey: BillingDurationKey = ['1m', '6m', '12m', 'lifetime'].includes(body.durationKey)
      ? body.durationKey
      : '1m';
    const currency: 'INR' | 'USD' = body.currency === 'USD' ? 'USD' : 'INR';
    const couponCodeInput = typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : '';

    if (!planId) {
      return NextResponse.json({ error: 'Invalid plan selected' }, { status: 400 });
    }

    await dbConnect();
    const configs = await ensurePlanConfigsSeeded();
    const planConfig = configs.find((c: any) => c.planId === planId);
    if (!planConfig) {
      return NextResponse.json({ error: 'Plan configuration not found' }, { status: 404 });
    }

    const couponDoc = couponCodeInput ? await Coupon.findOne({ code: couponCodeInput }).lean() : null;
    const quote = computeServerQuote({
      planConfig,
      planId,
      durationKey,
      currency,
      coupon: couponDoc,
      couponCodeInput: couponCodeInput || null,
    });

    return NextResponse.json({ success: true, quote });
  } catch (error) {
    console.error('Error calculating billing quote:', error);
    return NextResponse.json({ error: 'Failed to calculate quote' }, { status: 500 });
  }
}
