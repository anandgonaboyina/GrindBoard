export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import { authenticateToken as authenticate } from '@/lib/authServer';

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

    const conflictResponse = (doc: Record<string, any>) => {
      const { _id, userId, ...safeCloud } = doc;
      return NextResponse.json(
        {
          error: 'Settings sync conflict: client must hydrate latest cloud settings first',
          cloudLastModified: doc.lastModified,
          data: safeCloud,
        },
        { status: 409 },
      );
    };

    const isForceReset = body.forceReset === true;
    if (!isForceReset && body.clientBootSynced !== true) {
      const existingSettingsDoc = await collection.findOne({ userId: user.userId });
      if (existingSettingsDoc) {
        return conflictResponse(existingSettingsDoc as Record<string, any>);
      }
    }

    let mergedDotUpdates: Record<string, any> = {};
    let isQueuePayload = false;

    if (body.actions && Array.isArray(body.actions) && body.actions.length > 0) {
      isQueuePayload = true;
      for (const action of body.actions) {
        if (action?.type === 'UPDATE_SETTINGS' && action.updates && typeof action.updates === 'object') {
          const safeUpdates = { ...action.updates };
          delete safeUpdates._id;
          delete safeUpdates.userId;
          delete safeUpdates._hasHydrated;
          Object.assign(mergedDotUpdates, buildDotNotation(safeUpdates));
        }
      }
    } else if (body.updates && typeof body.updates === 'object') {
      const safeUpdates = { ...body.updates };
      delete safeUpdates._id;
      delete safeUpdates.userId;
      delete safeUpdates._hasHydrated;
      mergedDotUpdates = buildDotNotation(safeUpdates);
    }

    if (Object.keys(mergedDotUpdates).length === 0) {
      return NextResponse.json({ error: 'No valid actions or updates provided' }, { status: 400 });
    }

    const updatedAt = Date.now();
    const hasExpectedCloudLm =
      typeof body.expectedCloudLastModified === 'number' &&
      Number.isFinite(body.expectedCloudLastModified);
    const hasNumericBase =
      typeof body.baseLastModified === 'number' && Number.isFinite(body.baseLastModified);

    // Atomic conditional update prevents TOCTOU races without creating duplicate docs via upsert
    const atomicFilter: Record<string, any> = isForceReset
      ? { userId: user.userId }
      : hasExpectedCloudLm
        ? body.expectedCloudLastModified > 0
          ? { userId: user.userId, lastModified: body.expectedCloudLastModified }
          : {
              userId: user.userId,
              $or: [{ lastModified: { $lte: 0 } }, { lastModified: { $exists: false } }],
            }
        : hasNumericBase
          ? {
              userId: user.userId,
              $or: [
                { lastModified: { $lte: body.baseLastModified } },
                { lastModified: { $exists: false } },
              ],
            }
          : { userId: user.userId, lastModified: { $exists: false } };

    const updated = await collection.findOneAndUpdate(
      atomicFilter,
      { $set: { ...mergedDotUpdates, lastModified: updatedAt } },
      { upsert: false, returnDocument: 'after' },
    );

    if (updated) {
      return NextResponse.json({
        success: true,
        lastModified: updatedAt,
        ...(isQueuePayload ? { message: 'Queue processed atomically' } : {}),
      });
    }

    // No document matched atomicFilter: either a newer write won (409) or no Settings doc exists yet
    const existing = await collection.findOne({ userId: user.userId });
    if (existing) {
      return conflictResponse(existing as Record<string, any>);
    }

    await collection.updateOne(
      { userId: user.userId },
      { $setOnInsert: { ...mergedDotUpdates, userId: user.userId, lastModified: updatedAt } },
      { upsert: true },
    );
    return NextResponse.json({
      success: true,
      lastModified: updatedAt,
      ...(isQueuePayload ? { message: 'Queue processed atomically' } : {}),
    });
  } catch (error) {
    console.error('Error updating settings:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}
