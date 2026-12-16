import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { getEffectivePlan } from '@/lib/billing';

export async function GET(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ authenticated: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { user, userId, isAdmin, decoded } = ctx;
    const effectivePlan = getEffectivePlan(user);

    return NextResponse.json({
      authenticated: true,
      user: {
        userId,
        username: user?.username || decoded.username,
        email: user?.email || '',
        alias: user?.alias || '',
        profilePicture: user?.profilePicture || '',
        role: isAdmin ? 'admin' : user?.role || 'user',
        isAdmin,
        plan: effectivePlan,
        rawPlan: user?.plan || 'free',
        planExpiresAt: user?.planExpiresAt ? new Date(user.planExpiresAt).toISOString() : null,
        isLifetime: Boolean(user?.isLifetime),
        isSupporter: Boolean(user?.isSupporter),
        customCompanionUrl: user?.customCompanionUrl || null,
        customCompanionPublicId: user?.customCompanionPublicId || null,
      },
    });
  } catch (error) {
    console.error('Error in /api/auth/me:', error);
    return NextResponse.json({ authenticated: false, error: 'Failed to inspect session' }, { status: 500 });
  }
}
