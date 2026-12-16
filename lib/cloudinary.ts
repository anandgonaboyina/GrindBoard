import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs/promises';
import path from 'path';

if (process.env.CLOUDINARY_URL) {
  cloudinary.config({ url: process.env.CLOUDINARY_URL });
}

export const CLOUDINARY_FOLDERS = {
  offers: 'grindboard/offers',
  companions: 'grindboard/companions',
  avatars: 'grindboard/avatars',
} as const;

export function isPngBuffer(buf: Buffer): boolean {
  if (buf.length < 8) return false;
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

export function extractCloudinaryPublicId(url?: string | null): string | null {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  try {
    const cleanUrl = url.split('?')[0];
    const parts = cleanUrl.split('/');
    const uploadIdx = parts.indexOf('upload');
    if (uploadIdx !== -1) {
      const pathParts = parts.slice(uploadIdx + 1);
      if (pathParts[0] && /^v\d+$/.test(pathParts[0])) {
        pathParts.shift();
      }
      const joined = pathParts.join('/');
      const lastDot = joined.lastIndexOf('.');
      return lastDot > 0 ? joined.substring(0, lastDot) : joined;
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

export async function destroyCloudinaryAsset(
  publicId?: string | null,
  fallbackUrl?: string | null,
): Promise<void> {
  const resolvedId = publicId || extractCloudinaryPublicId(fallbackUrl);

  if (resolvedId && process.env.CLOUDINARY_URL) {
    try {
      await cloudinary.uploader.destroy(resolvedId, { resource_type: 'image' });
    } catch (err) {
      console.warn(`Cloudinary destroy warning for ${resolvedId}:`, err);
    }
  }

  // Also clean up local dev fallback files under /uploads/ if present
  if (fallbackUrl && fallbackUrl.startsWith('/uploads/')) {
    try {
      const targetPath = path.join(process.cwd(), 'public', fallbackUrl.replace(/^\/+/, ''));
      await fs.unlink(targetPath);
    } catch {
      // Ignore if file already removed
    }
  }
}

export async function uploadImageAsset(params: {
  buffer: Buffer;
  folder: string;
  localSubdir: string;
  filePrefix: string;
  ext: 'png' | 'jpg' | 'webp';
  preserveTransparency?: boolean;
  transformation?: any[];
  oldPublicId?: string | null;
  oldUrl?: string | null;
}): Promise<{ url: string; publicId: string | null }> {
  const {
    buffer,
    folder,
    localSubdir,
    filePrefix,
    ext,
    preserveTransparency = true,
    transformation,
    oldPublicId,
    oldUrl,
  } = params;

  if (oldPublicId || oldUrl) {
    await destroyCloudinaryAsset(oldPublicId, oldUrl);
  }

  if (process.env.CLOUDINARY_URL) {
    const result: any = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          ...(preserveTransparency ? { format: 'png' } : {}),
          ...(transformation ? { transformation } : {}),
        },
        (err, res) => {
          if (err) reject(err);
          else resolve(res);
        },
      );
      stream.end(buffer);
    });

    return {
      url: result.secure_url,
      publicId: result.public_id || null,
    };
  }

  const uploadsDir = path.join(process.cwd(), 'public', 'uploads', localSubdir);
  await fs.mkdir(uploadsDir, { recursive: true });
  const fileName = `${filePrefix}-${Date.now()}.${ext}`;
  await fs.writeFile(path.join(uploadsDir, fileName), buffer);

  return {
    url: `/uploads/${localSubdir}/${fileName}`,
    publicId: null,
  };
}
