export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { getEffectivePlan, type BillingDurationKey } from '@/lib/billing';
import { activateUserPass } from '@/lib/paymentAdapter';
import PaymentOrder from '@/models/PaymentOrder';
import { dbConnect } from '@/lib/mongodb';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const url = new URL(request.url);
    const q = (url.searchParams.get('q') || '').trim();

    const filter = q
      ? {
          $or: [
            { username: { $regex: q, $options: 'i' } },
            { email: { $regex: q, $options: 'i' } },
          ],
        }
      : {};

    await dbConnect();
    const [users, recentOrders] = await Promise.all([
      ctx.db
        .collection('User')
        .find(filter, { projection: { password: 0 } })
        .sort({ createdAt: -1 })
        .limit(40)
        .toArray(),
      PaymentOrder.find().sort({ createdAt: -1 }).limit(25).lean(),
    ]);

    return NextResponse.json({
      success: true,
      users: users.map((u: any) => ({
        userId: u._id.toString(),
        username: u.username,
        email: u.email || '',
        role: u.role || 'user',
        rawPlan: u.plan || 'free',
        effectivePlan: getEffectivePlan(u),
        planExpiresAt: u.planExpiresAt ? new Date(u.planExpiresAt).toISOString() : null,
        isLifetime: Boolean(u.isLifetime),
        isSupporter: Boolean(u.isSupporter),
        createdAt: u.createdAt || null,
      })),
      recentOrders: recentOrders.map((o: any) => ({
        ...o,
        _id: o._id.toString(),
      })),
    });
  } catch (error) {
    console.error('Admin GET users error:', error);
    return NextResponse.json({ error: 'Failed to load users' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId : '';
    const planId = ['free', 'plus', 'pro'].includes(body.planId) ? body.planId : null;
    const durationKey: BillingDurationKey | 'revoke' = ['1m', '6m', '12m', 'lifetime', 'revoke'].includes(
      body.durationKey,
    )
      ? body.durationKey
      : '1m';

    if (!targetUserId || !planId) {
      return NextResponse.json({ error: 'targetUserId and valid planId required' }, { status: 400 });
    }

    const entitlement = await activateUserPass({
      userId: targetUserId,
      planId,
      durationKey,
    });

    return NextResponse.json({ success: true, entitlement });
  } catch (error: any) {
    console.error('Admin PATCH user pass error:', error);
    return NextResponse.json({ error: error?.message || 'Failed to update user plan' }, { status: 500 });
  }
}
