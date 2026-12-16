import clientPromise from '@/lib/mongodb';
import { wipeUserData } from '@/lib/userCleanup';

export async function deleteInactiveUsers() {
  try {
    const client = await clientPromise;
    const db = client.db();

    // 90 days ago
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 90);

    // 1. Find all users who haven't explicitly logged in recently
    const usersWithOldLogins = await db.collection('User')
      .find({ lastLogin: { $lt: cutoffDate }, role: { $ne: 'admin' }, isLifetime: { $ne: true } })
      .project({ _id: 1, username: 1 })
      .toArray();

    if (usersWithOldLogins.length === 0) return 0;

    const potentialInactiveIds = usersWithOldLogins.map(u => u._id.toString());

    // 2. Out of these users, find anyone who IS actually active (dashboard updated recently)
    const activeStores = await db.collection('DashboardStorage')
      .find({
        userId: { $in: potentialInactiveIds },
        updatedAt: { $gte: cutoffDate }
      })
      .project({ userId: 1 })
      .toArray();

    const activeUserIds = new Set(activeStores.map(s => s.userId));

    // 3. Filter out active ones and cascade wipe via centralized wipeUserData
    const finalUsersToDelete = usersWithOldLogins.filter(
      (u) => !activeUserIds.has(u._id.toString()),
    );

    if (finalUsersToDelete.length === 0) return 0;

    for (const u of finalUsersToDelete) {
      await wipeUserData(u._id.toString(), 'delete-account', u.username);
    }

    console.log(`Cleaned up ${finalUsersToDelete.length} inactive users.`);
    return finalUsersToDelete.length;
  } catch (error) {
    console.error('Error cleaning up inactive users:', error);
    return 0;
  }
}
