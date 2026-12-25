import { NextResponse } from 'next/server';
import clientPromise from '@/lib/mongodb';
import { getEffectivePlan } from '@/lib/billing';
import { authenticateToken } from '@/lib/authServer';

export async function GET(request: Request) {
  try {
    const decoded = authenticateToken(request);

    const client = await clientPromise;
    const db = client.db();

    //  Fire ALL 5 database queries simultaneously
    // This cuts the database wait time by up to 75%
    const [users, friendships, stats, dailyRoutines, settingsDocs] = await Promise.all([
      db.collection('User').find({}, { 
        projection: { _id: 1, username: 1, alias: 1, profilePicture: 1, plan: 1, planExpiresAt: 1, isLifetime: 1, lastActiveAt: 1, customCompanionUrl: 1 }
      }).toArray(),
      
      decoded
        ? db.collection('Friendship').find({
            $or: [
              { senderId: decoded.userId },
              { receiverId: decoded.userId }
            ],
            status: 'ACCEPTED'
          }).toArray()
        : Promise.resolve([]),
      
      db.collection('Stats').find({}, { 
        projection: { userId: 1, history: 1 } 
      }).toArray(),
      
      db.collection('DailyRoutine').find({}, { 
        projection: { userId: 1, dailyTimes: 1 } 
      }).toArray(),

      db.collection('Settings').find({}, {
        projection: { userId: 1, grindBotSkin: 1 }
      }).toArray()
    ]);

    const friendIds = new Set(friendships.map(f => {
      const sId = f.senderId?.toString?.() ?? '';
      const rId = f.receiverId?.toString?.() ?? '';
      return decoded && sId === decoded.userId ? rId : sId;
    }).filter(Boolean));

    const userHistories: Record<string, Record<string, number>> = {};
    const userDailyTimes: Record<string, Record<string, any>> = {};
    const userSkins: Record<string, string> = {};
    
    stats.forEach(stat => {
      const uid = stat.userId?.toString?.();
      if (uid) userHistories[uid] = stat.history || {};
    });

    dailyRoutines.forEach(routine => {
      const uid = routine.userId?.toString?.();
      if (uid) userDailyTimes[uid] = routine.dailyTimes || {};
    });

    settingsDocs.forEach(setting => {
      const uid = setting.userId?.toString?.();
      if (uid && setting.grindBotSkin) {
        userSkins[uid] = setting.grindBotSkin;
      }
    });

    const url = new URL(request.url);
    const clientOffsetParam = url.searchParams.get('offset');
    const parsedOffset = clientOffsetParam !== null ? Number(clientOffsetParam) : NaN;
    const clientOffset =
      Number.isFinite(parsedOffset) && parsedOffset >= -840 && parsedOffset <= 840
        ? Math.trunc(parsedOffset)
        : new Date().getTimezoneOffset();

    const safeMins = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    };
    const safePastTs = (v: unknown, maxTs: number): number | null => {
      if (v === undefined || v === null || v === '') return null;
      const ms = new Date(v as string | number).getTime();
      return Number.isFinite(ms) && ms > 0 && ms <= maxTs ? ms : null;
    };

    const now = Date.now();
    const maxValidTs = now + 5 * 60 * 1000;
    const localMs = now - (clientOffset * 60 * 1000);
    const getStr = (ms: number) => new Date(ms).toISOString().split('T')[0];
    const todayStr = getStr(localMs);

    const localDate = new Date(localMs);
    const year = localDate.getUTCFullYear();
    const month = localDate.getUTCMonth();
    const date = localDate.getUTCDate();
    const day = localDate.getUTCDay();

    // This Week (Mon-Sun)
    const thisWeekDays: string[] = [];
    let currentDayOfWeek = day === 0 ? 7 : day;
    const mondayMs = Date.UTC(year, month, date - currentDayOfWeek + 1);
    for (let i = 0; i < 7; i++) {
      thisWeekDays.push(getStr(mondayMs + i * 86400000));
    }

    // Last Week (Mon-Sun)
    const lastWeekDays: string[] = [];
    const lastWeekMondayMs = mondayMs - 7 * 86400000;
    for (let i = 0; i < 7; i++) {
      lastWeekDays.push(getStr(lastWeekMondayMs + i * 86400000));
    }

    // This Month
    const thisMonthDays: string[] = [];
    const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    for (let i = 1; i <= lastDayOfMonth; i++) {
      thisMonthDays.push(getStr(Date.UTC(year, month, i)));
    }

    // Last Month
    const lastMonthDays: string[] = [];
    const lastDayOfPrevMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let i = 1; i <= lastDayOfPrevMonth; i++) {
      lastMonthDays.push(getStr(Date.UTC(year, month - 1, i)));
    }

    const leaderboard = users.map((u) => {
      const uIdStr = u._id.toString();
      const history = userHistories[uIdStr] || {};
      const dailyTimes = userDailyTimes[uIdStr] || {};
      const anonTag = `User-${uIdStr.slice(-4).toUpperCase()}`;
      
      const yesterdayMs = localMs - 86400000;
      const yesterdayStr = getStr(yesterdayMs);
      const todayDaily = dailyTimes[todayStr] || {};
      
      let userBedTime = 0;
      Object.values(dailyTimes).forEach((daily: any) => {
        const bt = safePastTs(daily?.bedTime, maxValidTs);
        if (bt && bt > userBedTime) {
          userBedTime = bt;
        }
      });
      const resolvedBedTime = userBedTime > 0 ? userBedTime : null;

      const yesterdayDaily = dailyTimes[yesterdayStr] || {};
      const yesterdayBedTime = safePastTs(yesterdayDaily.bedTime, maxValidTs);

      const todayFocused = safeMins(history[todayStr]);
      const yesterdayFocused = safeMins(history[yesterdayStr]);
      const thisWeekFocused = thisWeekDays.reduce((acc, d) => acc + safeMins(history[d]), 0);
      const lastWeekFocused = lastWeekDays.reduce((acc, d) => acc + safeMins(history[d]), 0);
      const thisMonthFocused = thisMonthDays.reduce((acc, d) => acc + safeMins(history[d]), 0);
      const lastMonthFocused = lastMonthDays.reduce((acc, d) => acc + safeMins(history[d]), 0);

      const isMe = Boolean(decoded && uIdStr === decoded.userId);
      const isFriend = Boolean(decoded && friendIds.has(uIdStr));
      
      let displayName = anonTag;
      if (isMe) {
        displayName = u.alias ? `${u.alias} (You)` : `${u.username} (You)`;
      } else if (isFriend) {
        displayName = u.alias ? `${u.alias} (${u.username})` : u.username;
      } else if (u.alias) {
        displayName = u.alias;
      }

      let currentStreak = 0;
      let maxStreak = 0;
      const dateKeyRe = /^\d{4}-\d{2}-\d{2}$/;
      const parseUtcDayMs = (dStr: string) => {
        const [y, m, d] = dStr.split('-').map(Number);
        return Date.UTC(y, m - 1, d);
      };
      const sortedDates = Object.keys(history).filter((k) => dateKeyRe.test(k)).sort();
      
      if (sortedDates.length > 0) {
        let tempStreak = 0;
        let prevStreakDayMs: number | null = null;
        
        for (let i = 0; i < sortedDates.length; i++) {
          const dStr = sortedDates[i];
          if (safeMins(history[dStr]) >= 60) {
            const currDayMs = parseUtcDayMs(dStr);
            if (prevStreakDayMs !== null && Math.round((currDayMs - prevStreakDayMs) / 86400000) === 1) {
              tempStreak++;
            } else {
              tempStreak = 1;
            }
            prevStreakDayMs = currDayMs;
            if (tempStreak > maxStreak) maxStreak = tempStreak;
          } else {
            tempStreak = 0;
            prevStreakDayMs = null;
          }
        }

        let activeMs = localMs;
        if (safeMins(history[todayStr]) < 60) {
          activeMs -= 86400000;
        }

        while (true) {
          const activeStr = getStr(activeMs);
          if (safeMins(history[activeStr]) >= 60) {
            currentStreak++;
            activeMs -= 86400000;
          } else {
            break;
          }
        }
        
        if (currentStreak > maxStreak) maxStreak = currentStreak;
      }

      const lastActiveMs = safePastTs(u.lastActiveAt, maxValidTs) || 0;
      const tier = getEffectivePlan(u);
      const isActiveRecently = Boolean((lastActiveMs && now - lastActiveMs <= 15 * 60 * 1000) || todayFocused > 0);

      return {
        id: uIdStr,
        displayName,
        stealthName: u.alias || anonTag,
        isMe,
        tier,
        isActiveRecently,
        lastActiveAt: lastActiveMs || null,
        todayFocused,
        yesterdayFocused,
        thisWeekFocused,
        lastWeekFocused,
        thisMonthFocused,
        lastMonthFocused,
        wakeupTime: safePastTs(todayDaily.wakeupTime, maxValidTs),
        workStartedTime: safePastTs(todayDaily.workStartedTime, maxValidTs),
        yesterdayWakeupTime: safePastTs(yesterdayDaily.wakeupTime, maxValidTs),
        yesterdayWorkStartedTime: safePastTs(yesterdayDaily.workStartedTime, maxValidTs),
        bedTime: resolvedBedTime,
        yesterdayBedTime,
        profilePicture: u.profilePicture || null,
        customCompanionUrl: u.customCompanionUrl || null,
        grindBotSkin: userSkins[uIdStr] || 'orb',
        streak: currentStreak,
        maxStreak: maxStreak
      };
    });

    return NextResponse.json({ leaderboard });
  } catch (error) {
    console.error('Leaderboard error:', error);
    return NextResponse.json({ error: 'Failed to fetch leaderboard' }, { status: 500 });
  }
}