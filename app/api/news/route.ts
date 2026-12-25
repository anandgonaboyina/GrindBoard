import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import { authenticateToken } from '@/lib/authServer';

export async function GET() {
  try {
    const client = await clientPromise;
    const db = client.db();
const news = await db.collection('News').find({}).sort({ broadcastDate: -1, createdAt: -1 }).limit(30).toArray();
    return NextResponse.json({ news });
  } catch (error) {
    console.error('Failed to fetch news:', error);
    return NextResponse.json({ error: 'Failed to fetch news' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const decoded = authenticateToken(request);
    if (!decoded) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
    }

    // Verify admin
    const client = await clientPromise;
    const db = client.db();
    const user = await db.collection('User').findOne({ username: decoded.username });
    if (!user || (user.isAdmin !== true && user.isAdmin !== "true")) {
       return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const { title, content, broadcastDate, media, category, version } = body;

    if (!title || !content || !broadcastDate) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const validCategories = ['feature', 'improvement', 'fix'];
    const cleanCategory =
      typeof category === 'string' && validCategories.includes(category.toLowerCase())
        ? category.toLowerCase()
        : undefined;
    const cleanVersion =
      typeof version === 'string' && version.trim() ? version.trim().slice(0, 24) : undefined;

    const newPost: Record<string, any> = {
      title,
      content,
      broadcastDate,
      media: media || {},
      createdAt: Date.now(),
      ...(cleanCategory ? { category: cleanCategory } : {}),
      ...(cleanVersion ? { version: cleanVersion } : {}),
    };

    const result = await db.collection('News').insertOne(newPost);

    return NextResponse.json({ success: true, post: { ...newPost, _id: result.insertedId } });
  } catch (error) {
    console.error('Failed to create news:', error);
    return NextResponse.json({ error: 'Failed to create news' }, { status: 500 });
  }
}
