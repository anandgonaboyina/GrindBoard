export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs/promises';
import path from 'path';
import { getAuthenticatedUserContext } from '@/lib/authServer';

if (process.env.CLOUDINARY_URL) {
  cloudinary.config({ url: process.env.CLOUDINARY_URL });
}

const MAX_PNG_BYTES = 5 * 1024 * 1024; // 5 MB

function isPngBuffer(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  // Standard PNG file signature: 89 50 4E 47 0D 0A 1A 0A
  return (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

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

    if (process.env.CLOUDINARY_URL) {
      const uploadResult: any = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: 'grindboard-offers',
            resource_type: 'image',
            format: 'png', // Preserve alpha transparency cleanly
          },
          (err, result) => {
            if (err) reject(err);
            else resolve(result);
          },
        );
        stream.end(buffer);
      });

      return NextResponse.json({
        success: true,
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id,
      });
    }

    // Static fallback when Cloudinary is not configured locally
    const uploadsDir = path.join(process.cwd(), 'public', 'uploads', 'offers');
    await fs.mkdir(uploadsDir, { recursive: true });
    const fileName = `offer-${Date.now()}.png`;
    await fs.writeFile(path.join(uploadsDir, fileName), buffer);

    return NextResponse.json({
      success: true,
      url: `/uploads/offers/${fileName}`,
    });
  } catch (error: any) {
    console.error('Offer PNG upload error:', error);
    return NextResponse.json({ error: error?.message || 'Upload failed' }, { status: 500 });
  }
}
