import { ObjectId } from 'mongodb';
import clientPromise from '@/lib/mongodb';
import { destroyCloudinaryAsset } from '@/lib/cloudinary';

export type WipeUserDataMode = 'clear-data' | 'delete-account';

function buildUserIdVariants(userId: string): Array<string | ObjectId> {
  const variants: Array<string | ObjectId> = [userId];
  if (ObjectId.isValid(userId)) {
    variants.push(new ObjectId(userId));
  }
  return variants;
}

/**
 * Centralized cascading cleanup for every user-owned MongoDB collection:
 * - 'clear-data': wipes workspace data (notes, roadmaps, tasks, timetable, deadlines, countdowns,
 *   routine, stats, settings, storage, legacy health/feedback) while preserving User login + billing pass + PaymentOrders.
 * - 'delete-account': wipes all workspace data, cleans friendships/group memberships/requests,
 *   anonymizes PaymentOrders for audit compliance, and removes the User document.
 */
export async function wipeUserData(
  userId: string,
  mode: WipeUserDataMode,
  usernameHint?: string,
): Promise<{ ok: true; mode: WipeUserDataMode }> {
  const client = await clientPromise;
  const db = client.db();
  const userIds = buildUserIdVariants(userId);
  const userIdFilter = { userId: { $in: userIds } };

  // 1. Delete all workspace & user-owned data collections in parallel
  await Promise.all([
    db.collection('DashboardStorage').deleteMany(userIdFilter),
    db.collection('Settings').deleteMany(userIdFilter),
    db.collection('Notes').deleteMany(userIdFilter),
    db.collection('NoteDocs').deleteMany(userIdFilter),
    db.collection('Roadmaps').deleteMany(userIdFilter),
    db.collection('RoadmapDocs').deleteMany(userIdFilter),
    db.collection('Tasks').deleteMany(userIdFilter),
    db.collection('timetables').deleteMany(userIdFilter),
    db.collection('DailyRoutine').deleteMany(userIdFilter),
    db.collection('Deadlines').deleteMany(userIdFilter),
    db.collection('Countdowns').deleteMany(userIdFilter),
    db.collection('Stats').deleteMany(userIdFilter),
    db.collection('HealthRecord').deleteMany(userIdFilter),
    db.collection('Feedback').deleteMany(userIdFilter),
    db.collection('TempExports').deleteMany(userIdFilter),
  ]);

  if (mode === 'clear-data') {
    return { ok: true, mode };
  }

  // 2. Clean Cloudinary user assets, social graphs, group requests, and group admin transfers on full account deletion
  const userDoc = await db
    .collection('User')
    .findOne(ObjectId.isValid(userId) ? { _id: new ObjectId(userId) } : { _id: userId as any });

  await Promise.all([
    destroyCloudinaryAsset(userDoc?.customCompanionPublicId, userDoc?.customCompanionUrl),
    destroyCloudinaryAsset(userDoc?.profilePicturePublicId, userDoc?.profilePicture),
    db.collection('Friendship').deleteMany({
      $or: [{ senderId: { $in: userIds } }, { receiverId: { $in: userIds } }],
    }),
    db.collection('GroupRequest').deleteMany({ userId: { $in: userIds } }),
    // Anonymize PaymentOrders so financial audit logs remain intact with zero PII link
    db.collection('PaymentOrders').updateMany(userIdFilter, {
      $set: {
        archivedUserId: `deleted_${userId.slice(-6)}`,
        userId: 'deleted_user',
      },
    }),
  ]);

  const userGroups = await db
    .collection('Group')
    .find({ 'members.userId': { $in: userIds } })
    .toArray();

  for (const grp of userGroups) {
    const remainingMembers = (grp.members || []).filter(
      (m: any) => m.userId !== userId && m.userId?.toString?.() !== userId,
    );
    if (remainingMembers.length === 0) {
      await db.collection('Group').deleteOne({ _id: grp._id });
      await db.collection('GroupRequest').deleteMany({ groupId: grp._id.toString() });
    } else {
      let updatePayload: any = {
        $pull: { members: { userId: { $in: userIds } } },
        $unset: { [`completions.${userId}`]: '' },
      };
      if (grp.adminId === userId || grp.adminId?.toString?.() === userId) {
        const nextAdmin = remainingMembers[0];
        const updatedMembers = remainingMembers.map((m: any) =>
          m.userId === nextAdmin.userId ? { ...m, role: 'admin', canEdit: true } : m,
        );
        updatePayload = {
          $set: {
            adminId: nextAdmin.userId,
            members: updatedMembers,
            pendingDeletion: {
              scheduledAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
              requestedBy: userId,
              previousAdminUsername: usernameHint || 'deleted_user',
            },
          },
          $unset: { [`completions.${userId}`]: '' },
        };
      }
      await db.collection('Group').updateOne({ _id: grp._id }, updatePayload);
    }
  }

  // 3. Finally delete User document
  const userDeleteFilter = ObjectId.isValid(userId)
    ? { _id: new ObjectId(userId) }
    : { _id: userId as any };
  await db.collection('User').deleteOne(userDeleteFilter);

  return { ok: true, mode };
}
