export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key';

const authenticate = (request: Request) => {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(authHeader.split(' ')[1], JWT_SECRET) as { userId: string };
  } catch {
    return null;
  }
};

const NESTED_SETTING_KEYS = [
  'displaySettings',
  'generalSettings',
  'hideConfig',
  'mobileHideConfig',
  'clockOffsets',
  'widgetOffsets',
];

const LOCAL_MEDIA_ARRAY_KEYS = [
  'customDesktopWallpapers',
  'customMobileWallpapers',
];

function buildDotNotation(updates: Record<string, any>) {
  const flattened: Record<string, any> = {};

  for (const key in updates) {
    const val = updates[key];

    if (LOCAL_MEDIA_ARRAY_KEYS.includes(key) && Array.isArray(val)) {
      flattened[key] = val.filter((v: string) => typeof v === 'string' && !v.startsWith('data:'));
      continue;
    }
    if (key === 'peekModeWallpaper' && typeof val === 'string' && val.startsWith('data:')) {
      continue;
    }

    if (NESTED_SETTING_KEYS.includes(key) && typeof val === 'object' && val !== null && !Array.isArray(val)) {
      for (const subKey in val) {
        flattened[`${key}.${subKey}`] = val[subKey];
      }
    } else {
      flattened[key] = val;
    }
  }

  return flattened;
}

export async function GET(request: Request) {
  try {
    const user = authenticate(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const client = await clientPromise;
    const db = client.db();

    const settingsRecord = await db.collection('Settings').findOne({ userId: user.userId });

    if (!settingsRecord) {
      return NextResponse.json({ success: true, data: null });
    }

    const { _id, userId, ...coreData } = settingsRecord as Record<string, any>;
    return NextResponse.json({ success: true, data: coreData });
  } catch (error) {
    console.error('Error fetching settings:', error);
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = authenticate(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const client = await clientPromise;
    const db = client.db();
    const collection = db.collection('Settings');

    const existingSettingsDoc = await collection.findOne({ userId: user.userId });
    const existingLastModified = Number(existingSettingsDoc?.lastModified || 0);

    if (
      existingSettingsDoc &&
      body.forceReset !== true &&
      (body.clientBootSynced !== true ||
        (existingLastModified > 0 &&
          (typeof body.baseLastModified !== 'number' ||
            body.baseLastModified < existingLastModified)))
    ) {
      const { _id, userId, ...safeCloud } = existingSettingsDoc as Record<string, any>;
      return NextResponse.json(
        {
          error: 'Settings sync conflict: client must hydrate latest cloud settings first',
          cloudLastModified: existingSettingsDoc.lastModified,
          data: safeCloud,
        },
        { status: 409 },
      );
    }

    if (body.actions && Array.isArray(body.actions) && body.actions.length > 0) {
      const bulkOps: any[] = [];
      const updatedAt = Date.now();

      for (const action of body.actions) {
        if (action?.type === 'UPDATE_SETTINGS' && action.updates && typeof action.updates === 'object') {
          const safeUpdates = { ...action.updates };
          delete safeUpdates._id;
          delete safeUpdates.userId;
          delete safeUpdates._hasHydrated;

          const dotNotationUpdates = buildDotNotation(safeUpdates);

          bulkOps.push({
            updateOne: {
              filter: { userId: user.userId },
              update: { $set: { ...dotNotationUpdates, lastModified: updatedAt } },
              upsert: true,
            },
          });
        }
      }

      if (bulkOps.length > 0) {
        await collection.bulkWrite(bulkOps);
        return NextResponse.json({ success: true, lastModified: updatedAt, message: 'Queue processed atomically' });
      }
    }

    if (body.updates && typeof body.updates === 'object') {
      const safeUpdates = { ...body.updates };
      delete safeUpdates._id;
      delete safeUpdates.userId;
      delete safeUpdates._hasHydrated;

      const dotNotationUpdates = buildDotNotation(safeUpdates);
      const updatedAt = Date.now();

      await collection.updateOne(
        { userId: user.userId },
        { $set: { ...dotNotationUpdates, lastModified: updatedAt } },
        { upsert: true },
      );
      return NextResponse.json({ success: true, lastModified: updatedAt });
    }

    return NextResponse.json({ error: 'No valid actions or updates provided' }, { status: 400 });
  } catch (error) {
    console.error('Error updating settings:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}
