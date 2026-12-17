export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { dbConnect } from '@/lib/mongodb';
import PaymentOrder from '@/models/PaymentOrder';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const url = new URL(request.url);
    const statusFilter = (url.searchParams.get('status') || 'all').toLowerCase();
    const q = (url.searchParams.get('q') || '').trim();

    await dbConnect();

    const query: Record<string, any> = {};
    if (['paid', 'pending', 'failed'].includes(statusFilter)) {
      query.status = statusFilter;
    }

    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchingUsers = await ctx.db
        .collection('User')
        .find(
          {
            $or: [
              { email: { $regex: escaped, $options: 'i' } },
              { username: { $regex: escaped, $options: 'i' } },
            ],
          },
          { projection: { _id: 1 } },
        )
        .limit(50)
        .toArray();
      const matchedUserIds = matchingUsers.map((u: any) => u._id.toString());

      query.$or = [
        { providerOrderId: { $regex: escaped, $options: 'i' } },
        { providerPaymentId: { $regex: escaped, $options: 'i' } },
        { couponCode: { $regex: escaped, $options: 'i' } },
        ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
      ];
    }

    const [orders, allCount, paidCount, pendingCount, failedCount] = await Promise.all([
      PaymentOrder.find(query).sort({ createdAt: -1 }).limit(100).lean(),
      PaymentOrder.countDocuments({}),
      PaymentOrder.countDocuments({ status: 'paid' }),
      PaymentOrder.countDocuments({ status: 'pending' }),
      PaymentOrder.countDocuments({ status: 'failed' }),
    ]);

    const uniqueUserIds = Array.from(
      new Set(orders.map((o: any) => o.userId).filter((id: string) => ObjectId.isValid(id))),
    ).map((id) => new ObjectId(id));

    const userDocs =
      uniqueUserIds.length > 0
        ? await ctx.db
            .collection('User')
            .find(
              { _id: { $in: uniqueUserIds } },
              { projection: { username: 1, email: 1 } },
            )
            .toArray()
        : [];
    const userMap = new Map(
      userDocs.map((u: any) => [
        u._id.toString(),
        { username: u.username || 'Unknown', email: u.email || '' },
      ]),
    );

    return NextResponse.json({
      success: true,
      counts: {
        all: allCount,
        paid: paidCount,
        pending: pendingCount,
        failed: failedCount,
      },
      orders: orders.map((o: any) => {
        const userMeta = userMap.get(String(o.userId));
        return {
          id: o._id.toString(),
          userId: o.userId,
          username: userMeta?.username || 'Deleted / Unknown',
          email: userMeta?.email || '',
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
        };
      }),
    });
  } catch (error) {
    console.error('Admin GET orders error:', error);
    return NextResponse.json({ error: 'Failed to load orders' }, { status: 500 });
  }
}
