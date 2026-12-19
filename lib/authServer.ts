import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';
import clientPromise from '@/lib/mongodb';
import { isUserAdmin, getEffectivePlan } from '@/lib/billing';

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is not configured.');
  }
  return secret;
}

export interface AuthTokenPayload {
  userId: string;
  username: string;
  role?: string;
  id?: string;
}

export function signAuthToken(
  payload: AuthTokenPayload,
  expiresIn: jwt.SignOptions['expiresIn'] = '365d',
): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn });
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  const secret = getJwtSecret();
  try {
    return jwt.verify(token, secret) as AuthTokenPayload;
  } catch {
    return null;
  }
}

export function authenticateToken(request: Request): AuthTokenPayload | null {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return verifyAuthToken(authHeader.slice(7));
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
