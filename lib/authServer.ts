import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';
import clientPromise from '@/lib/mongodb';
import { isUserAdmin, getEffectivePlan } from '@/lib/billing';

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key';

export interface AuthTokenPayload {
  userId: string;
  username: string;
  role?: string;
}

export function authenticateToken(request: Request): AuthTokenPayload | null {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.split(' ')[1];
  try {
    return jwt.verify(token, JWT_SECRET) as AuthTokenPayload;
  } catch {
    return null;
  }
}

export async function getAuthenticatedUserContext(request: Request) {
  const decoded = authenticateToken(request);
  if (!decoded?.userId) return null;

  const client = await clientPromise;
  const db = client.db();

  let dbUser: any = null;
  if (ObjectId.isValid(decoded.userId)) {
    dbUser = await db
      .collection('User')
      .findOne({ _id: new ObjectId(decoded.userId) }, { projection: { password: 0 } });
  }
  if (!dbUser && decoded.username) {
    dbUser = await db
      .collection('User')
      .findOne({ username: decoded.username }, { projection: { password: 0 } });
  }

  const isAdmin = isUserAdmin(dbUser, decoded);
  const effectivePlan = getEffectivePlan(dbUser);

  return {
    decoded,
    db,
    user: dbUser,
    userId: dbUser?._id?.toString() || decoded.userId,
    isAdmin,
    effectivePlan,
  };
}
