export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise, { dbConnect } from '@/lib/mongodb';
import { authenticateToken } from '@/lib/authServer';
import {
  ensureNotesMigrated,
  getAllUserNotesForHydration,
  getUserNoteDocFull,
  listUserNoteDocsMetadata,
  measureBytes,
  sanitizeNoteEntries,
  syncNotesBatchWithQuota,
} from '@/lib/documentSync';
import { getUserEffectiveQuota } from '@/lib/billing';
import NoteDoc from '@/models/NoteDoc';

export async function GET(request: Request) {
  try {
    const user = authenticateToken(request);
    if (!user?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const url = new URL(request.url);
    const listOnly = url.searchParams.get('listOnly') === '1';
    const noteId = url.searchParams.get('noteId');
    const localModified = parseInt(url.searchParams.get('localModified') || '0', 10);

    await dbConnect();

    if (listOnly) {
      const items = await listUserNoteDocsMetadata(user.userId);
      const { planConfig, effectivePlan } = await getUserEffectiveQuota(user.userId);
      return NextResponse.json({
        success: true,
        items,
        quota: {
          plan: effectivePlan,
          maxSyncedNotes: planConfig.maxSyncedNotes,
          maxItemSizeKb: planConfig.maxItemSizeKb,
        },
      });
    }

    if (noteId) {
      const item = await getUserNoteDocFull(user.userId, noteId);
      if (!item) return NextResponse.json({ error: 'Note not found' }, { status: 404 });
      return NextResponse.json({ success: true, note: item });
    }

    await ensureNotesMigrated(user.userId);
    const client = await clientPromise;
    const db = client.db();
    const meta = await db
      .collection('Notes')
      .findOne({ userId: user.userId }, { projection: { lastModified: 1 } });

    const latestNoteDoc: any = await NoteDoc.findOne({ userId: user.userId })
      .sort({ updatedAt: -1 })
      .select('updatedAt')
      .lean();

    const cloudLastModified = Math.max(
      meta?.lastModified ? Number(meta.lastModified) : 0,
      latestNoteDoc?.updatedAt ? new Date(latestNoteDoc.updatedAt).getTime() : 0,
    );

    if (localModified >= cloudLastModified && cloudLastModified > 0) {
      return NextResponse.json({ upToDate: true, lastModified: cloudLastModified });
    }

    const [notes, quotaRes] = await Promise.all([
      getAllUserNotesForHydration(user.userId),
      getUserEffectiveQuota(user.userId),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        notes,
        lastModified: cloudLastModified || Date.now(),
      },
      quota: {
        plan: quotaRes.effectivePlan,
        maxSyncedNotes: quotaRes.planConfig.maxSyncedNotes,
        maxItemSizeKb: quotaRes.planConfig.maxItemSizeKb,
      },
    });
  } catch (error) {
    console.error('Error fetching notes:', error);
    return NextResponse.json({ error: 'Failed to fetch notes' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = authenticateToken(request);
    if (!user?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    await dbConnect();
    await ensureNotesMigrated(user.userId);

    // Handle offline action queue cleanly with per-document updates & non-destructive quota checks
    if (body.actions && Array.isArray(body.actions) && body.actions.length > 0) {
      const replaceAction = [...body.actions].reverse().find((a: any) => a.type === 'REPLACE_ALL');
      if (replaceAction && Array.isArray(replaceAction.notes)) {
        const result = await syncNotesBatchWithQuota({
          userId: user.userId,
          incomingNotes: replaceAction.notes,
        });
        return NextResponse.json({ success: true, ...result });
      }

      const { planConfig, effectivePlan } = await getUserEffectiveQuota(user.userId);
      const maxSlots = planConfig.maxSyncedNotes;
      const maxBytes = planConfig.maxItemSizeKb * 1024;
      const skippedNoteIds = new Set<string>();
      const oversizedNoteIds = new Set<string>();

      for (const action of body.actions) {
        if (action.type === 'DELETE_NOTE' && action.noteId) {
          await NoteDoc.deleteOne({ userId: user.userId, noteId: String(action.noteId) });
        } else if (action.type === 'ADD_NOTE' && action.note?.id) {
          const existingCount = await NoteDoc.countDocuments({ userId: user.userId });
          if (maxSlots !== -1 && existingCount >= maxSlots) {
            skippedNoteIds.add(String(action.note.id));
            continue;
          }
          const cleanEntries = sanitizeNoteEntries(action.note.entries || {});
          const sizeBytes = measureBytes(cleanEntries);
          if (sizeBytes > maxBytes) {
            oversizedNoteIds.add(String(action.note.id));
            continue;
          }
          await NoteDoc.updateOne(
            { userId: user.userId, noteId: String(action.note.id) },
            {
              $set: {
                title: String(action.note.title || 'New Note'),
                content: cleanEntries,
                isPinnedSync: action.note.isPinnedSync !== false,
                sizeBytes,
                sortOrder: 0,
              },
              $setOnInsert: { userId: user.userId, noteId: String(action.note.id) },
            },
            { upsert: true },
          );
        } else if (action.type === 'UPDATE_NOTE_TITLE' && action.noteId) {
          await NoteDoc.updateOne(
            { userId: user.userId, noteId: String(action.noteId) },
            { $set: { title: String(action.title || 'Untitled Note') } },
          );
        } else if (action.type === 'UPDATE_NOTE_ENTRY' && action.noteId && action.date) {
          const existing: any = await NoteDoc.findOne({
            userId: user.userId,
            noteId: String(action.noteId),
          });
          if (!existing) {
            // Item is currently local-only (over quota on this tier); skip cloud mutation safely
            skippedNoteIds.add(String(action.noteId));
            continue;
          }
          const nextContent = { ...(existing.content || {}) };
          if (action.content === null) {
            delete nextContent[action.date];
          } else {
            nextContent[action.date] = sanitizeNoteEntries({ [action.date]: action.content })[action.date];
          }
          const sizeBytes = measureBytes(nextContent);
          if (sizeBytes > maxBytes) {
            oversizedNoteIds.add(String(action.noteId));
            continue;
          }
          existing.content = nextContent;
          existing.sizeBytes = sizeBytes;
          existing.markModified('content');
          await existing.save();
        }
      }

      const now = Date.now();
      const client = await clientPromise;
      await client
        .db()
        .collection('Notes')
        .updateOne(
          { userId: user.userId },
          { $set: { lastModified: now }, $setOnInsert: { userId: user.userId } },
          { upsert: true },
        );

      const syncedDocs = await NoteDoc.find({ userId: user.userId }).select('noteId').lean();
      return NextResponse.json({
        success: true,
        lastModified: now,
        syncedNoteIds: syncedDocs.map((d: any) => d.noteId),
        skippedNoteIds: Array.from(skippedNoteIds),
        oversizedNoteIds: Array.from(oversizedNoteIds),
        quota: {
          plan: effectivePlan,
          maxSyncedNotes: maxSlots,
          maxItemSizeKb: planConfig.maxItemSizeKb,
        },
        message: 'Queue processed per-document cleanly',
      });
    }

    // Fallback instant save
    if (body.notes && Array.isArray(body.notes)) {
      const result = await syncNotesBatchWithQuota({
        userId: user.userId,
        incomingNotes: body.notes,
        explicitDeletedIds: Array.isArray(body.deletedIds) ? body.deletedIds : [],
      });
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ error: 'No valid actions or updates provided' }, { status: 400 });
  } catch (error) {
    console.error('Error forcefully saving notes:', error);
    return NextResponse.json({ error: 'Failed to update notes' }, { status: 500 });
  }
}
