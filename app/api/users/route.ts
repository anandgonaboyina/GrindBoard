import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';

import { isUserAdmin } from '@/lib/billing';

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key';

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split(' ')[1];
    
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET) as { userId: string, username: string, role?: string };
    } catch (e) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
    }

    const client = await clientPromise;
    const db = client.db();

    // Fetch all users, but explicitly exclude the password field
    const users = await db.collection('User').find({}, {
      projection: { password: 0 } // 0 means exclude
    }).sort({ lastLogin: -1, createdAt: -1 }).toArray();

    const caller = await db.collection('User').findOne(
      ObjectId.isValid(decoded.userId) ? { _id: new ObjectId(decoded.userId) } : { username: decoded.username },
      { projection: { email: 1, role: 1, username: 1 } }
    );
    const isSuperAdmin = isUserAdmin(caller, decoded);
    const sanitizedUsers = users.map(u => {
      const uid = u._id.toString();
      const isSelf = uid === decoded.userId;
      const baseUser = !isSuperAdmin && !isSelf ? (() => { const { alias, email, ...rest } = u; return rest; })() : u;
      if (isSelf) {
        return { ...baseUser, isAdmin: isSuperAdmin };
      }
      return baseUser;
    });

    return NextResponse.json({ users: sanitizedUsers });
  } catch (error) {
    console.error('Failed to fetch users:', error);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET) as { userId: string, username: string };
    } catch (e) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
    }

    const body = await request.json();
    //  Changed readNewsIds to lastSeenNewsTime
    const { alias, profilePicture, profilePicturePublicId, lastSeenNewsTime } = body;

    if (alias !== undefined && typeof alias !== 'string') {
      return NextResponse.json({ error: 'Invalid alias format' }, { status: 400 });
    }
    if (profilePicture !== undefined && typeof profilePicture !== 'string') {
      return NextResponse.json({ error: 'Invalid profile picture format' }, { status: 400 });
    }
    // Validate the new timestamp
    if (lastSeenNewsTime !== undefined && typeof lastSeenNewsTime !== 'number') {
      return NextResponse.json({ error: 'Invalid lastSeenNewsTime format' }, { status: 400 });
    }

    const client = await clientPromise;
    const db = client.db();

    const updateFields: any = {};
    if (alias !== undefined) updateFields.alias = alias ? alias.trim() : "";
    if (profilePicture !== undefined) updateFields.profilePicture = profilePicture.trim();
    if (profilePicturePublicId !== undefined) updateFields.profilePicturePublicId = profilePicturePublicId || null;
    // Simply set the new timestamp!
    if (lastSeenNewsTime !== undefined) updateFields.lastSeenNewsTime = lastSeenNewsTime;

    const updateOp: any = {};
    if (Object.keys(updateFields).length > 0) {
      updateOp.$set = updateFields;
    }

    if (Object.keys(updateOp).length > 0) {
      await db.collection('User').updateOne(
        { _id: new ObjectId(decoded.userId) },
        updateOp
      );
    }

    return NextResponse.json({ success: true, ...updateFields });
  } catch (error) {
    console.error('Failed to update user profile:', error);
    return NextResponse.json({ error: 'Failed to update user profile' }, { status: 500 });
  }
}