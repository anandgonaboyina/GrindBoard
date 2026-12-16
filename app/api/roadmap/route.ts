export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise, { dbConnect } from '@/lib/mongodb';
import { authenticateToken } from '@/lib/authServer';
import {
  ensureRoadmapsMigrated,
  getAllUserRoadmapsForHydration,
  getUserRoadmapDocFull,
  listUserRoadmapDocsMetadata,
  syncRoadmapsBatchWithQuota,
} from '@/lib/documentSync';
import { getUserEffectiveQuota } from '@/lib/billing';

export async function GET(request: Request) {
  try {
    const user = authenticateToken(request);
    if (!user?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const url = new URL(request.url);
    const listOnly = url.searchParams.get('listOnly') === '1';
    const roadmapId = url.searchParams.get('roadmapId');

    await dbConnect();

    if (listOnly) {
      const items = await listUserRoadmapDocsMetadata(user.userId);
      const { planConfig, effectivePlan } = await getUserEffectiveQuota(user.userId);
      return NextResponse.json({
        success: true,
        items,
        quota: {
          plan: effectivePlan,
          maxSyncedRoadmaps: planConfig.maxSyncedRoadmaps,
          maxItemSizeKb: planConfig.maxItemSizeKb,
        },
      });
    }

    if (roadmapId) {
      const item = await getUserRoadmapDocFull(user.userId, roadmapId);
      if (!item) return NextResponse.json({ error: 'Roadmap not found' }, { status: 404 });
      return NextResponse.json({ success: true, roadmap: item });
    }

    await ensureRoadmapsMigrated(user.userId);
    const [roadmaps, quotaRes] = await Promise.all([
      getAllUserRoadmapsForHydration(user.userId),
      getUserEffectiveQuota(user.userId),
    ]);

    return NextResponse.json({
      success: true,
      data: { roadmaps },
      quota: {
        plan: quotaRes.effectivePlan,
        maxSyncedRoadmaps: quotaRes.planConfig.maxSyncedRoadmaps,
        maxItemSizeKb: quotaRes.planConfig.maxItemSizeKb,
      },
    });
  } catch (error) {
    console.error('Error fetching roadmaps:', error);
    return NextResponse.json({ error: 'Failed to fetch roadmaps' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = authenticateToken(request);
    if (!user?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    await dbConnect();
    await ensureRoadmapsMigrated(user.userId);

    if (body.actions && Array.isArray(body.actions)) {
      const replaceAction = [...body.actions].reverse().find((a: any) => a.type === 'REPLACE_ALL');
      if (replaceAction && Array.isArray(replaceAction.roadmaps)) {
        // Compute deleted roadmaps only when comparing to previously synced set if explicitly passed,
        // otherwise honor deletions explicitly requested or clean sync
        const existingSynced = await listUserRoadmapDocsMetadata(user.userId);
        const incomingIds = new Set(replaceAction.roadmaps.map((r: any) => String(r.id)));
        const { planConfig } = await getUserEffectiveQuota(user.userId);
        // Only treat missing IDs as deleted if the user is within quota or explicitly requested deletion
        const deletedIds =
          planConfig.maxSyncedRoadmaps === -1 || existingSynced.length <= planConfig.maxSyncedRoadmaps
            ? existingSynced.map((d: any) => d.id).filter((id: string) => !incomingIds.has(id))
            : [];

        const result = await syncRoadmapsBatchWithQuota({
          userId: user.userId,
          incomingRoadmaps: replaceAction.roadmaps,
          explicitDeletedIds: deletedIds,
        });
        return NextResponse.json({ success: true, ...result });
      }

      const now = Date.now();
      const client = await clientPromise;
      await client
        .db()
        .collection('Roadmaps')
        .updateOne(
          { userId: user.userId },
          { $set: { lastModified: now }, $setOnInsert: { userId: user.userId } },
          { upsert: true },
        );
      return NextResponse.json({ success: true, lastModified: now });
    }

    if (body.roadmaps && Array.isArray(body.roadmaps)) {
      const result = await syncRoadmapsBatchWithQuota({
        userId: user.userId,
        incomingRoadmaps: body.roadmaps,
        explicitDeletedIds: Array.isArray(body.deletedIds) ? body.deletedIds : [],
      });
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ error: 'No actions provided' }, { status: 400 });
  } catch (error) {
    console.error('Error updating roadmaps:', error);
    return NextResponse.json({ error: 'Failed to update roadmaps' }, { status: 500 });
  }
}
