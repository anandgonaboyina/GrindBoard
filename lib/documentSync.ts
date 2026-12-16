import { Buffer } from 'buffer';
import clientPromise, { dbConnect } from '@/lib/mongodb';
import NoteDoc from '@/models/NoteDoc';
import RoadmapDoc from '@/models/RoadmapDoc';
import { getUserEffectiveQuota, pickSyncedItemIds } from '@/lib/billing';

function stripBase64DataUrlsFromString(input: string): string {
  if (!input || typeof input !== 'string') return '';
  // Guard MongoDB documents from inline base64 image payloads
  return input.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, '');
}

export function sanitizeNoteEntries(entries: Record<string, any> = {}): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!entries || typeof entries !== 'object') return clean;
  for (const [k, v] of Object.entries(entries)) {
    if (typeof v === 'string') {
      clean[k] = stripBase64DataUrlsFromString(v);
    }
  }
  return clean;
}

export function sanitizeRoadmapNodes(nodes: any[] = []): any[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((node) => {
    if (!node || typeof node !== 'object') return node;
    return {
      ...node,
      description:
        typeof node.description === 'string'
          ? stripBase64DataUrlsFromString(node.description)
          : node.description,
      subItems: Array.isArray(node.subItems) ? sanitizeRoadmapNodes(node.subItems) : node.subItems,
    };
  });
}

export function measureBytes(value: any): number {
  try {
    return Buffer.byteLength(JSON.stringify(value ?? {}), 'utf8');
  } catch {
    return 0;
  }
}

export async function ensureNotesMigrated(userId: string) {
  await dbConnect();
  const count = await NoteDoc.countDocuments({ userId });
  if (count > 0) return;

  const client = await clientPromise;
  const db = client.db();

  const [legacyNotesDoc, legacyStoreDoc] = await Promise.all([
    db.collection('Notes').findOne({ userId }),
    db.collection('DashboardStorage').findOne({ userId }, { projection: { notes: 1 } }),
  ]);

  const legacyNotes: any[] = Array.isArray(legacyNotesDoc?.notes)
    ? legacyNotesDoc.notes
    : Array.isArray(legacyStoreDoc?.notes)
      ? legacyStoreDoc.notes
      : [];

  if (legacyNotes.length > 0) {
    const bulkOps = legacyNotes
      .filter((n) => n && n.id)
      .map((n, idx) => {
        const cleanEntries = sanitizeNoteEntries(n.entries || {});
        const sizeBytes = measureBytes(cleanEntries);
        return {
          updateOne: {
            filter: { userId, noteId: String(n.id) },
            update: {
              $setOnInsert: {
                userId,
                noteId: String(n.id),
                title: String(n.title || 'Untitled Note'),
                content: cleanEntries,
                isPinnedSync: n.isPinnedSync !== false,
                sizeBytes,
                sortOrder: idx,
              },
            },
            upsert: true,
          },
        };
      });

    if (bulkOps.length > 0) {
      await NoteDoc.bulkWrite(bulkOps);
    }
  }

  // Clear monolithic legacy blobs cleanly once superseded
  await Promise.all([
    legacyNotesDoc?.notes ? db.collection('Notes').updateOne({ userId }, { $unset: { notes: '' } }) : Promise.resolve(),
    legacyStoreDoc?.notes ? db.collection('DashboardStorage').updateOne({ userId }, { $unset: { notes: '' } }) : Promise.resolve(),
  ]);
}

export async function ensureRoadmapsMigrated(userId: string) {
  await dbConnect();
  const count = await RoadmapDoc.countDocuments({ userId });
  if (count > 0) return;

  const client = await clientPromise;
  const db = client.db();

  const [legacyRoadmapsDoc, legacyStoreDoc] = await Promise.all([
    db.collection('Roadmaps').findOne({ userId }),
    db.collection('DashboardStorage').findOne({ userId }, { projection: { roadmaps: 1 } }),
  ]);

  const legacyRoadmaps: any[] = Array.isArray(legacyRoadmapsDoc?.roadmaps)
    ? legacyRoadmapsDoc.roadmaps
    : Array.isArray(legacyStoreDoc?.roadmaps)
      ? legacyStoreDoc.roadmaps
      : [];

  if (legacyRoadmaps.length > 0) {
    const bulkOps = legacyRoadmaps
      .filter((r) => r && r.id)
      .map((r, idx) => {
        const cleanNodes = sanitizeRoadmapNodes(r.nodes || []);
        const sizeBytes = measureBytes(cleanNodes);
        return {
          updateOne: {
            filter: { userId, roadmapId: String(r.id) },
            update: {
              $setOnInsert: {
                userId,
                roadmapId: String(r.id),
                title: String(r.name || 'Untitled Roadmap'),
                targetDate: r.targetDate ? String(r.targetDate) : '',
                content: cleanNodes,
                isPinnedSync: r.isPinnedSync !== false,
                sizeBytes,
                sortOrder: idx,
              },
            },
            upsert: true,
          },
        };
      });

    if (bulkOps.length > 0) {
      await RoadmapDoc.bulkWrite(bulkOps);
    }
  }

  await Promise.all([
    legacyRoadmapsDoc?.roadmaps
      ? db.collection('Roadmaps').updateOne({ userId }, { $unset: { roadmaps: '' } })
      : Promise.resolve(),
    legacyStoreDoc?.roadmaps
      ? db.collection('DashboardStorage').updateOne({ userId }, { $unset: { roadmaps: '' } })
      : Promise.resolve(),
  ]);
}

export async function listUserNoteDocsMetadata(userId: string) {
  await ensureNotesMigrated(userId);
  const docs = await NoteDoc.find({ userId })
    .select('-content')
    .sort({ sortOrder: 1, updatedAt: -1 })
    .lean();
  return docs.map((d: any) => ({
    id: d.noteId,
    _id: d._id?.toString(),
    title: d.title,
    isPinnedSync: Boolean(d.isPinnedSync),
    sizeBytes: Number(d.sizeBytes || 0),
    sortOrder: Number(d.sortOrder || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  }));
}

export async function getUserNoteDocFull(userId: string, noteId: string) {
  await ensureNotesMigrated(userId);
  const d: any = await NoteDoc.findOne({ userId, noteId }).lean();
  if (!d) return null;
  return {
    id: d.noteId,
    _id: d._id?.toString(),
    title: d.title,
    entries: d.content || {},
    isPinnedSync: Boolean(d.isPinnedSync),
    sizeBytes: Number(d.sizeBytes || 0),
    sortOrder: Number(d.sortOrder || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  };
}

export async function getAllUserNotesForHydration(userId: string) {
  await ensureNotesMigrated(userId);
  const docs = await NoteDoc.find({ userId })
    .sort({ sortOrder: 1, updatedAt: -1 })
    .lean();
  return docs.map((d: any) => ({
    id: d.noteId,
    title: d.title || 'Untitled Note',
    entries: d.content || {},
    isPinnedSync: Boolean(d.isPinnedSync),
    syncStatus: 'synced' as const,
    sizeBytes: Number(d.sizeBytes || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  }));
}

export async function syncNotesBatchWithQuota(params: {
  userId: string;
  incomingNotes: any[];
  explicitDeletedIds?: string[];
}) {
  const { userId, incomingNotes, explicitDeletedIds = [] } = params;
  await ensureNotesMigrated(userId);
  const { planConfig, effectivePlan } = await getUserEffectiveQuota(userId);

  const maxSlots = planConfig.maxSyncedNotes;
  const maxBytes = planConfig.maxItemSizeKb * 1024;

  // Delete only explicitly deleted notes (never purge existing cloud docs on downgrade)
  if (explicitDeletedIds.length > 0) {
    await NoteDoc.deleteMany({ userId, noteId: { $in: explicitDeletedIds } });
  }

  const normalized = (incomingNotes || [])
    .filter((n) => n && n.id)
    .map((n, idx) => {
      const cleanEntries = sanitizeNoteEntries(n.entries || {});
      const sizeBytes = measureBytes(cleanEntries);
      return {
        id: String(n.id),
        title: String(n.title || 'Untitled Note'),
        entries: cleanEntries,
        isPinnedSync: n.isPinnedSync !== false,
        sizeBytes,
        sortOrder: idx,
        updatedAt: n.updatedAt || Date.now(),
      };
    });

  const oversizedNoteIds: string[] = [];
  for (const n of normalized) {
    if (n.sizeBytes > maxBytes) oversizedNoteIds.push(n.id);
  }

  const eligibleForSlots = normalized.filter((n) => n.sizeBytes <= maxBytes);
  const allowedIds = pickSyncedItemIds(eligibleForSlots, maxSlots, maxBytes);
  const syncedNoteIds: string[] = [];
  const skippedNoteIds: string[] = [];

  const bulkOps: any[] = [];
  for (const n of normalized) {
    if (allowedIds.has(n.id)) {
      syncedNoteIds.push(n.id);
      bulkOps.push({
        updateOne: {
          filter: { userId, noteId: n.id },
          update: {
            $set: {
              title: n.title,
              content: n.entries,
              isPinnedSync: n.isPinnedSync,
              sizeBytes: n.sizeBytes,
              sortOrder: n.sortOrder,
            },
            $setOnInsert: { userId, noteId: n.id },
          },
          upsert: true,
        },
      });
    } else if (n.sizeBytes <= maxBytes) {
      skippedNoteIds.push(n.id);
    }
  }

  if (bulkOps.length > 0) {
    await NoteDoc.bulkWrite(bulkOps);
  }

  const now = Date.now();
  const client = await clientPromise;
  await client
    .db()
    .collection('Notes')
    .updateOne(
      { userId },
      { $set: { lastModified: now }, $setOnInsert: { userId } },
      { upsert: true },
    );

  return {
    lastModified: now,
    syncedNoteIds,
    skippedNoteIds,
    oversizedNoteIds,
    quota: {
      plan: effectivePlan,
      maxSyncedNotes: maxSlots,
      maxItemSizeKb: planConfig.maxItemSizeKb,
    },
  };
}

export async function listUserRoadmapDocsMetadata(userId: string) {
  await ensureRoadmapsMigrated(userId);
  const docs = await RoadmapDoc.find({ userId })
    .select('-content')
    .sort({ sortOrder: 1, updatedAt: -1 })
    .lean();
  return docs.map((d: any) => ({
    id: d.roadmapId,
    _id: d._id?.toString(),
    name: d.title,
    targetDate: d.targetDate || '',
    isPinnedSync: Boolean(d.isPinnedSync),
    sizeBytes: Number(d.sizeBytes || 0),
    sortOrder: Number(d.sortOrder || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  }));
}

export async function getUserRoadmapDocFull(userId: string, roadmapId: string) {
  await ensureRoadmapsMigrated(userId);
  const d: any = await RoadmapDoc.findOne({ userId, roadmapId }).lean();
  if (!d) return null;
  return {
    id: d.roadmapId,
    _id: d._id?.toString(),
    name: d.title,
    targetDate: d.targetDate || '',
    nodes: Array.isArray(d.content) ? d.content : [],
    isPinnedSync: Boolean(d.isPinnedSync),
    sizeBytes: Number(d.sizeBytes || 0),
    sortOrder: Number(d.sortOrder || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  };
}

export async function getAllUserRoadmapsForHydration(userId: string) {
  await ensureRoadmapsMigrated(userId);
  const docs = await RoadmapDoc.find({ userId })
    .sort({ sortOrder: 1, updatedAt: -1 })
    .lean();
  return docs.map((d: any) => ({
    id: d.roadmapId,
    name: d.title || 'Untitled Roadmap',
    targetDate: d.targetDate || undefined,
    nodes: Array.isArray(d.content) ? d.content : [],
    isPinnedSync: Boolean(d.isPinnedSync),
    syncStatus: 'synced' as const,
    sizeBytes: Number(d.sizeBytes || 0),
    updatedAt: d.updatedAt ? new Date(d.updatedAt).getTime() : 0,
  }));
}

export async function syncRoadmapsBatchWithQuota(params: {
  userId: string;
  incomingRoadmaps: any[];
  explicitDeletedIds?: string[];
}) {
  const { userId, incomingRoadmaps, explicitDeletedIds = [] } = params;
  await ensureRoadmapsMigrated(userId);
  const { planConfig, effectivePlan } = await getUserEffectiveQuota(userId);

  const maxSlots = planConfig.maxSyncedRoadmaps;
  const maxBytes = planConfig.maxItemSizeKb * 1024;

  if (explicitDeletedIds.length > 0) {
    await RoadmapDoc.deleteMany({ userId, roadmapId: { $in: explicitDeletedIds } });
  }

  const normalized = (incomingRoadmaps || [])
    .filter((r) => r && r.id)
    .map((r, idx) => {
      const cleanNodes = sanitizeRoadmapNodes(r.nodes || []);
      const sizeBytes = measureBytes(cleanNodes);
      return {
        id: String(r.id),
        name: String(r.name || 'Untitled Roadmap'),
        targetDate: r.targetDate ? String(r.targetDate) : '',
        nodes: cleanNodes,
        isPinnedSync: r.isPinnedSync !== false,
        sizeBytes,
        sortOrder: idx,
        updatedAt: r.updatedAt || Date.now(),
      };
    });

  const oversizedRoadmapIds: string[] = [];
  for (const r of normalized) {
    if (r.sizeBytes > maxBytes) oversizedRoadmapIds.push(r.id);
  }

  const eligibleForSlots = normalized.filter((r) => r.sizeBytes <= maxBytes);
  const allowedIds = pickSyncedItemIds(eligibleForSlots, maxSlots, maxBytes);
  const syncedRoadmapIds: string[] = [];
  const skippedRoadmapIds: string[] = [];

  const bulkOps: any[] = [];
  for (const r of normalized) {
    if (allowedIds.has(r.id)) {
      syncedRoadmapIds.push(r.id);
      bulkOps.push({
        updateOne: {
          filter: { userId, roadmapId: r.id },
          update: {
            $set: {
              title: r.name,
              targetDate: r.targetDate,
              content: r.nodes,
              isPinnedSync: r.isPinnedSync,
              sizeBytes: r.sizeBytes,
              sortOrder: r.sortOrder,
            },
            $setOnInsert: { userId, roadmapId: r.id },
          },
          upsert: true,
        },
      });
    } else if (r.sizeBytes <= maxBytes) {
      skippedRoadmapIds.push(r.id);
    }
  }

  if (bulkOps.length > 0) {
    await RoadmapDoc.bulkWrite(bulkOps);
  }

  const now = Date.now();
  const client = await clientPromise;
  await client
    .db()
    .collection('Roadmaps')
    .updateOne(
      { userId },
      { $set: { lastModified: now }, $setOnInsert: { userId } },
      { upsert: true },
    );

  return {
    lastModified: now,
    syncedRoadmapIds,
    skippedRoadmapIds,
    oversizedRoadmapIds,
    quota: {
      plan: effectivePlan,
      maxSyncedRoadmaps: maxSlots,
      maxItemSizeKb: planConfig.maxItemSizeKb,
    },
  };
}
