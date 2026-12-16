export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { ensurePlanConfigsSeeded } from '@/lib/billing';
import { CLOUDINARY_FOLDERS, isPngBuffer, uploadImageAsset } from '@/lib/cloudinary';
import PlanConfig from '@/models/PlanConfig';

const MAX_PNG_BYTES = 5 * 1024 * 1024; // 5 MB

export async function POST(request: Request) {
  try {
    const ctx = await getAuthenticatedUserContext(request);
    if (!ctx || !ctx.isAdmin) {
      return NextResponse.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ error: 'No PNG file provided.' }, { status: 400 });
    }

    const isPngMime = file.type === 'image/png';
    const isPngExt = file.name.toLowerCase().endsWith('.png');
    if (!isPngMime && !isPngExt) {
      return NextResponse.json({ error: 'Only transparent .png images are accepted.' }, { status: 400 });
    }

    if (file.size > MAX_PNG_BYTES) {
      return NextResponse.json({ error: 'PNG file exceeds 5 MB limit.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isPngBuffer(buffer)) {
      return NextResponse.json({ error: 'Uploaded file is not a valid PNG binary.' }, { status: 400 });
    }

    // Look up existing offer PNG on PlanConfigs so any old offer image is destroyed automatically
    const plans = await ensurePlanConfigsSeeded();
    const prevHolder: any =
      plans.find((p: any) => p.offerBannerPublicId || p.offerBannerPngUrl) || null;
    const oldPublicId =
      (formData.get('oldPublicId') as string) || prevHolder?.offerBannerPublicId || null;
    const oldUrl = (formData.get('oldUrl') as string) || prevHolder?.offerBannerPngUrl || null;

    const uploaded = await uploadImageAsset({
      buffer,
      folder: CLOUDINARY_FOLDERS.offers,
      localSubdir: 'offers',
      filePrefix: 'offer',
      ext: 'png',
      preserveTransparency: true,
      oldPublicId,
      oldUrl,
    });

    if (prevHolder?.planId) {
      await PlanConfig.updateOne(
        { planId: prevHolder.planId },
        { $set: { offerBannerPngUrl: uploaded.url, offerBannerPublicId: uploaded.publicId } },
      );
    }

    return NextResponse.json({
      success: true,
      url: uploaded.url,
      publicId: uploaded.publicId,
    });
  } catch (error: any) {
    console.error('Offer PNG upload error:', error);
    return NextResponse.json({ error: error?.message || 'Upload failed' }, { status: 500 });
  }
}
