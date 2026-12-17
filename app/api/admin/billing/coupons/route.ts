export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { dbConnect } from '@/lib/mongodb';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import Coupon from '@/models/Coupon';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    await dbConnect();
    const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
    return NextResponse.json({
      success: true,
      coupons: coupons.map((c: any) => ({ ...c, _id: c._id.toString() })),
    });
  } catch (error) {
    console.error('Admin GET coupons error:', error);
    return NextResponse.json({ error: 'Failed to load coupons' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const discountType = body.discountType === 'flat' ? 'flat' : 'percent';
    const discountValue = Number(body.discountValue);
    const applicablePlans = Array.isArray(body.applicablePlans) && body.applicablePlans.length > 0
      ? body.applicablePlans.filter((p: string) => p === 'plus' || p === 'pro')
      : ['plus', 'pro'];
    const maxUses = body.maxUses === '' || body.maxUses === null || body.maxUses === undefined
      ? null
      : Number(body.maxUses);
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;

    if (!code || !Number.isFinite(discountValue) || discountValue <= 0) {
      return NextResponse.json({ error: 'Valid code and discount value required' }, { status: 400 });
    }
    if (discountType === 'percent' && discountValue > 100) {
      return NextResponse.json({ error: 'Percent discount cannot exceed 100%' }, { status: 400 });
    }

    await dbConnect();
    const created = await Coupon.create({
      code,
      discountType,
      discountValue,
      applicablePlans,
      maxUses,
      expiresAt,
      active: body.active !== false,
    });

    return NextResponse.json({ success: true, coupon: { ...created.toObject(), _id: created._id.toString() } });
  } catch (error: any) {
    if (error?.code === 11000) {
      return NextResponse.json({ error: 'Coupon code already exists' }, { status: 409 });
    }
    console.error('Admin POST coupon error:', error);
    return NextResponse.json({ error: 'Failed to create coupon' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const body = await request.json();
    const id = body.id;
    if (!id) return NextResponse.json({ error: 'Missing coupon id' }, { status: 400 });

    await dbConnect();
    const updateFields: Record<string, any> = {};
    if (typeof body.active === 'boolean') updateFields.active = body.active;
    if (body.maxUses !== undefined) updateFields.maxUses = body.maxUses === null || body.maxUses === '' ? null : Number(body.maxUses);
    if (body.discountValue !== undefined) updateFields.discountValue = Number(body.discountValue);
    if (body.discountType === 'flat' || body.discountType === 'percent') updateFields.discountType = body.discountType;
    if (Array.isArray(body.applicablePlans)) {
      updateFields.applicablePlans = body.applicablePlans.filter((p: string) => p === 'plus' || p === 'pro');
    }
    if (body.expiresAt !== undefined) {
      updateFields.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    }

    const updated = await Coupon.findByIdAndUpdate(id, { $set: updateFields }, { new: true }).lean();
    return NextResponse.json({ success: true, coupon: updated });
  } catch (error) {
    console.error('Admin PATCH coupon error:', error);
    return NextResponse.json({ error: 'Failed to update coupon' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Missing coupon id' }, { status: 400 });

    await dbConnect();
    await Coupon.findByIdAndDelete(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Admin DELETE coupon error:', error);
    return NextResponse.json({ error: 'Failed to delete coupon' }, { status: 500 });
  }
}
