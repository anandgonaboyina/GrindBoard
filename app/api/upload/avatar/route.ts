import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserContext } from '@/lib/authServer';
import { CLOUDINARY_FOLDERS, destroyCloudinaryAsset, uploadImageAsset } from '@/lib/cloudinary';

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthenticatedUserContext(req);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await req.formData();
    const action = formData.get('action'); // "upload" or "delete"

    if (action === 'delete') {
      const oldUrl = (formData.get('oldUrl') as string) || ctx.user?.profilePicture || null;
      const oldPublicId = (formData.get('oldPublicId') as string) || ctx.user?.profilePicturePublicId || null;
      await destroyCloudinaryAsset(oldPublicId, oldUrl);
      return NextResponse.json({ success: true });
    }

    if (action === 'upload') {
      const file = formData.get('file') as File | null;
      const oldUrl = (formData.get('oldUrl') as string) || ctx.user?.profilePicture || null;
      const oldPublicId = (formData.get('oldPublicId') as string) || ctx.user?.profilePicturePublicId || null;

      if (!file) {
        return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const uploaded = await uploadImageAsset({
        buffer,
        folder: CLOUDINARY_FOLDERS.avatars,
        localSubdir: 'avatars',
        filePrefix: `avatar-${ctx.userId}`,
        ext: file.type === 'image/png' ? 'png' : 'jpg',
        preserveTransparency: file.type === 'image/png',
        transformation: [{ width: 500, height: 500, crop: 'limit' }],
        oldPublicId,
        oldUrl,
      });

      return NextResponse.json({ url: uploaded.url, publicId: uploaded.publicId });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error: any) {
    console.error('Avatar Upload API Error:', error);
    return NextResponse.json({ error: error.message || 'Server Error' }, { status: 500 });
  }
}
