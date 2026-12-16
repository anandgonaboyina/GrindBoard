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
        .sort({ lastActiveAt: -1, createdAt: -1 })
        .limit(120)
        .toArray(),
      PaymentOrder.find().sort({ createdAt: -1 }).limit(25).lean(),
    ]);

    const nowMs = Date.now();
    const startOfTodayMs = new Date().setHours(0, 0, 0, 0);
    const tierWeight: Record<string, number> = { pro: 3, plus: 2, free: 1 };

    const mappedUsers = users.map((u: any) => {
      const effectivePlan = getEffectivePlan(u);
      const lastActiveMs = u.lastActiveAt ? new Date(u.lastActiveAt).getTime() : 0;
      const lastLoginMs = u.lastLogin ? new Date(u.lastLogin).getTime() : 0;
      const latestActivityMs = Math.max(lastActiveMs, lastLoginMs);
      const isOnlineNow = Boolean(lastActiveMs && nowMs - lastActiveMs <= 15 * 60 * 1000);
      const isActiveToday = Boolean(latestActivityMs >= startOfTodayMs);
      return {
        userId: u._id.toString(),
        username: u.username,
        email: u.email || '',
        role: u.role || 'user',
        rawPlan: u.plan || 'free',
        effectivePlan,
        planExpiresAt: u.planExpiresAt ? new Date(u.planExpiresAt).toISOString() : null,
        isLifetime: Boolean(u.isLifetime),
        isSupporter: Boolean(u.isSupporter),
        lastActiveAt: lastActiveMs ? new Date(lastActiveMs).toISOString() : null,
        lastLogin: lastLoginMs ? new Date(lastLoginMs).toISOString() : null,
        isOnlineNow,
        isActiveToday,
        latestActivityMs,
        createdAt: u.createdAt || null,
      };
    });

    // Sort active & higher-tier users first (Pro -> Plus -> Free, then recent activity)
    mappedUsers.sort((a, b) => {
      const activeDiff = (b.isActiveToday ? 1 : 0) - (a.isActiveToday ? 1 : 0);
      if (activeDiff !== 0) return activeDiff;
      const tierDiff = (tierWeight[b.effectivePlan] || 1) - (tierWeight[a.effectivePlan] || 1);
      if (tierDiff !== 0) return tierDiff;
      return b.latestActivityMs - a.latestActivityMs;
    });

    const tierCounts = {
      pro: mappedUsers.filter((u) => u.effectivePlan === 'pro').length,
      plus: mappedUsers.filter((u) => u.effectivePlan === 'plus').length,
      free: mappedUsers.filter((u) => u.effectivePlan === 'free').length,
      activeToday: mappedUsers.filter((u) => u.isActiveToday).length,
      onlineNow: mappedUsers.filter((u) => u.isOnlineNow).length,
    };

    return NextResponse.json({
      success: true,
      users: mappedUsers,
      tierCounts,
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
