export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { getUserEffectiveQuota } from '@/lib/billing';
import { CLOUDINARY_FOLDERS, destroyCloudinaryAsset, isPngBuffer, uploadImageAsset } from '@/lib/cloudinary';

const MAX_COMPANION_PNG_BYTES = 2 * 1024 * 1024; // 2 MB

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { planConfig } = await getUserEffectiveQuota(ctx.userId);
    if (!planConfig.allowCustomCompanion) {
      return NextResponse.json(
        { error: 'Custom PNG Companion requires an active Pro Pass.' },
        { status: 403 },
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ error: 'No PNG file provided.' }, { status: 400 });
    }

    const isPngMime = file.type === 'image/png';
    const isPngExt = file.name.toLowerCase().endsWith('.png');
    if (!isPngMime && !isPngExt) {
      return NextResponse.json({ error: 'Only transparent .png files are allowed.' }, { status: 400 });
    }

    if (file.size > MAX_COMPANION_PNG_BYTES) {
      return NextResponse.json({ error: 'Custom companion PNG must be 2 MB or smaller.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isPngBuffer(buffer)) {
      return NextResponse.json({ error: 'Uploaded file is not a valid PNG image.' }, { status: 400 });
    }

    const uploaded = await uploadImageAsset({
      buffer,
      folder: CLOUDINARY_FOLDERS.companions,
      localSubdir: 'companions',
      filePrefix: `comp-${ctx.userId}`,
      ext: 'png',
      preserveTransparency: true,
      transformation: [{ width: 512, height: 512, crop: 'limit' }],
      oldPublicId: ctx.user?.customCompanionPublicId || null,
      oldUrl: ctx.user?.customCompanionUrl || null,
    });

    const userFilter = ObjectId.isValid(ctx.userId)
      ? { _id: new ObjectId(ctx.userId) }
      : { _id: ctx.userId as any };

    await ctx.db.collection('User').updateOne(userFilter, {
      $set: {
        customCompanionUrl: uploaded.url,
        customCompanionPublicId: uploaded.publicId,
      },
    });

    return NextResponse.json({
      success: true,
      url: uploaded.url,
      publicId: uploaded.publicId,
    });
  } catch (error: any) {
    console.error('Custom companion upload error:', error);
    return NextResponse.json({ error: error?.message || 'Upload failed' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await destroyCloudinaryAsset(ctx.user?.customCompanionPublicId, ctx.user?.customCompanionUrl);

    const userFilter = ObjectId.isValid(ctx.userId)
      ? { _id: new ObjectId(ctx.userId) }
      : { _id: ctx.userId as any };

    await ctx.db.collection('User').updateOne(userFilter, {
      $set: {
        customCompanionUrl: null,
        customCompanionPublicId: null,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Custom companion delete error:', error);
    return NextResponse.json({ error: error?.message || 'Failed to delete companion' }, { status: 500 });
  }
}
