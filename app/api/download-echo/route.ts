import { NextResponse } from 'next/server';
import crypto from 'crypto';
import path from 'path';
import clientPromise from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { authenticateToken } from '@/lib/authServer';

const MAX_EXPORT_BYTES = 5 * 1024 * 1024; // 5 MB cap
const EXPORT_TTL_MS = 10 * 60 * 1000; // 10 minutes

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function sanitizeExportFilename(raw: unknown): string {
  const base = path.basename(typeof raw === 'string' ? raw : 'backup.json');
  const cleaned = base.replace(/[^\w.\- ]+/g, '_').trim();
  const safe = cleaned || 'backup.json';
  return safe.endsWith('.json') || safe.endsWith('.png') ? safe : `${safe}.json`;
}

export async function POST(req: Request) {
  try {
    const auth = authenticateToken(req);
    if (!auth?.userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentLength = Number(req.headers.get('content-length') || 0);
    if (contentLength > MAX_EXPORT_BYTES + 4096) {
      return NextResponse.json({ error: 'Export payload too large (max 5 MB).' }, { status: 413 });
    }

    const { data, name, type } = await req.json();

    if (typeof data !== 'string' || data.length === 0) {
      return NextResponse.json({ error: 'No data provided' }, { status: 400 });
    }
    if (Buffer.byteLength(data, 'utf8') > MAX_EXPORT_BYTES) {
      return NextResponse.json({ error: 'Export payload too large (max 5 MB).' }, { status: 413 });
    }

    const safeName = sanitizeExportFilename(name);
    const token = crypto.randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + EXPORT_TTL_MS);

    const client = await clientPromise;
    const db = client.db();

    const result = await db.collection('TempExports').insertOne({
      userId: auth.userId,
      data,
      name: safeName,
      type: typeof type === 'string' ? type.slice(0, 64) : 'Backup',
      tokenHash: hashToken(token),
      createdAt: now,
      expiresAt,
    });

    // Return "<objectId>.<token>" so /download.html works without modification
    return NextResponse.json({ success: true, id: `${result.insertedId.toString()}.${token}` });
  } catch (error) {
    console.error('Temp export error:', error);
    return NextResponse.json({ error: 'Failed to process download' }, { status: 500 });
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const rawId = searchParams.get('id') || '';
    const dotIdx = rawId.indexOf('.');

    if (dotIdx <= 0 || dotIdx === rawId.length - 1) {
      return new Response('Invalid download link.', { status: 400 });
    }

    const objectIdStr = rawId.slice(0, dotIdx);
    const token = rawId.slice(dotIdx + 1);

    if (!ObjectId.isValid(objectIdStr) || !/^[a-f0-9]{48}$/i.test(token)) {
      return new Response('Invalid download link.', { status: 400 });
    }

    const client = await clientPromise;
    const db = client.db();
    const _id = new ObjectId(objectIdStr);

    const record = await db.collection('TempExports').findOne({ _id });
    if (!record) {
      return new Response('Backup expired or not found. Please try downloading again from the app.', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      });
    }

    if (record.expiresAt && Date.now() > new Date(record.expiresAt).getTime()) {
      await db.collection('TempExports').deleteOne({ _id });
      return new Response('Backup link expired. Please try downloading again from the app.', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      });
    }

    const providedHash = Buffer.from(hashToken(token), 'utf8');
    const storedHash = Buffer.from(String(record.tokenHash || ''), 'utf8');
    if (
      providedHash.length !== storedHash.length ||
      !crypto.timingSafeEqual(providedHash, storedHash)
    ) {
      return new Response('Invalid download token.', { status: 403 });
    }

    // Atomic single-use deletion to prevent concurrent replay
    const consumed = await db.collection('TempExports').findOneAndDelete({ _id });
    if (!consumed) {
      return new Response('Backup already downloaded or expired.', { status: 404 });
    }

    const safeName = sanitizeExportFilename(record.name);
    const isImage = safeName.endsWith('.png');
    const contentType = isImage ? 'image/png' : 'application/json';

    let responseData: BodyInit = record.data;
    if (isImage && typeof record.data === 'string' && record.data.startsWith('data:image')) {
      const base64Data = record.data.replace(/^data:image\/\w+;base64,/, '');
      responseData = Buffer.from(base64Data, 'base64');
    }

    return new Response(responseData, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (error) {
    console.error('Download echo GET error:', error);
    return new Response('Failed to retrieve backup', { status: 500 });
  }
}
