import { NextResponse } from 'next/server';
import { authenticateToken } from '@/lib/authServer';
import { wipeUserData } from '@/lib/userCleanup';

export async function DELETE(request: Request) {
  try {
    const decoded = authenticateToken(request);
    if (!decoded?.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await wipeUserData(decoded.userId, 'delete-account', decoded.username);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete account error:', error);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
