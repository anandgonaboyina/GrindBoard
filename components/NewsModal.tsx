'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, usePathname } from 'next/navigation';
import {
  Check,
  Clock,
  Loader2,
  Megaphone,
  Newspaper,
  Plus,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
  Zap,
  Maximize2,
} from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { dedupJsonFetch } from '@/lib/dedupFetch';
import { setSyncingFromCloud } from '@/store/dashboardStore/sync';
import type { NewsPost as AdminNewsPost } from './admin/News/AdminNewsManager';
import { syncNewsMediaCache } from '@/lib/newsMediaCache';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import { getEmbedVideoUrl } from '@/components/NewsCardStack';
import { isDemoSessionActive } from '@/lib/demoSession';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

type NewsCategory = 'feature' | 'improvement' | 'fix';
type FilterCategory = 'all' | NewsCategory;

interface NewsPost extends Omit<AdminNewsPost, 'category'> {
  mediaUrl?: string; // Backward compatibility with older posts
  category?: NewsCategory | string;
  version?: string;
  createdAt?: number;
}

function resolveCategory(post: NewsPost): NewsCategory {
  const raw = (post.category || '').toLowerCase();
  if (raw === 'feature' || raw === 'improvement' || raw === 'fix') return raw;
  const text = `${post.title} ${post.content}`.toLowerCase();
  if (/\b(fix|bug|crash|patch|resolve|repair|hotfix|wipe|ghost)\b/.test(text)) return 'fix';
  if (/\b(new|launch|introduc|release|add|sleep mode|updater|latex|windows tab)\b/.test(text)) return 'feature';
  return 'improvement';
}

function extractVersion(post: NewsPost): string | null {
  if (post.version && post.version.trim()) return post.version.trim();
  const match = post.title.match(/\bv\d+\.\d+(?:\.\d+)?\b/i);
  return match ? match[0] : null;
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (!Number.isFinite(d.getTime())) return dateStr;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const CATEGORY_META: Record<
  NewsCategory,
  {
    label: string;
    icon: typeof Sparkles;
    pillDark: string;
    pillLight: string;
    dot: string;
  }
> = {
  feature: {
    label: 'Feature',
    icon: Sparkles,
    pillDark: 'bg-sky-500/15 border-sky-400/35 text-sky-300',
    pillLight: 'bg-sky-50 border-sky-200 text-sky-700',
    dot: 'bg-sky-400',
  },
  improvement: {
    label: 'Improvement',
    icon: Zap,
    pillDark: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300',
    pillLight: 'bg-emerald-50 border-emerald-200 text-emerald-700',
    dot: 'bg-emerald-400',
  },
  fix: {
    label: 'Fix',
    icon: Wrench,
    pillDark: 'bg-amber-500/15 border-amber-400/35 text-amber-300',
    pillLight: 'bg-amber-50 border-amber-200 text-amber-700',
    dot: 'bg-amber-400',
  },
};

export default function NewsModal() {
  const {
    isNewsOpen,
    toggleNews,
    hasUnreadNews,
    setHasUnreadNews,
    lastSeenNewsTime = 0,
    updateLastSeenNews,
    _hasHydrated,
    theme,
    isDemoMode,
  } = useDashboardStore();

  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');
  const [mounted, setMounted] = useState(false);
  const [hasAutoOpened, setHasAutoOpened] = useState(false);
  const [isAutoOpened, setIsAutoOpened] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [showWarning, setShowWarning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [news, setNews] = useState<NewsPost[]>([]);
  const [activeCategory, setActiveCategory] = useState<FilterCategory>('all');
  const [failedMediaIds, setFailedMediaIds] = useState<Set<string>>(() => new Set());
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const [localHighWaterMark, setLocalHighWaterMark] = useState<number>(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [marking, setMarking] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const router = useRouter();
  const pathname = usePathname();
  const isRouteAdmin = pathname?.startsWith('/admin');
  const isOverlayRoute = Boolean(pathname?.startsWith('/overlay'));
  const suppressPortalInMainDesktop = isTauriDesktop() && !isOverlayRoute;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (theme === 'auto') {
      const hour = new Date().getHours();
      setResolvedTheme(hour >= 6 && hour < 18 ? 'light' : 'dark');
    } else {
      setResolvedTheme(theme as 'light' | 'dark');
    }
  }, [theme]);
  const isLight = resolvedTheme === 'light';

  useEffect(() => {
    if (!_hasHydrated) return;
    if (isDemoMode || isDemoSessionActive()) {
      setLoading(false);
      setSyncingFromCloud(true);
      try {
        setHasUnreadNews(false);
      } finally {
        setSyncingFromCloud(false);
      }
      return;
    }

    async function initNews() {
      try {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('grindboard_read_news_ids');
          localStorage.removeItem('grindboard_seen_news_ids');
        }

        const token = localStorage.getItem('dashboard_sync_token');
        const username = localStorage.getItem('dashboard_username');

        const localLastSeen = parseInt(localStorage.getItem('grindboard_last_seen_news') || '0', 10);
        let cloudLastSeen = lastSeenNewsTime;

        if (token && username) {
          try {
            const userData = await dedupJsonFetch(
              `api:users:${token.slice(-12)}`,
              async () => {
                const userRes = await fetch('/api/users', { headers: { Authorization: `Bearer ${token}` } });
                return userRes.ok ? userRes.json() : null;
              },
              30_000,
            );
            if (userData) {
              const me = userData.users?.find((u: any) => u.username === username);
              if (me) {
                cloudLastSeen = Math.max(cloudLastSeen, me.lastSeenNewsTime || 0);
                if (me.isAdmin === true || me.isAdmin === 'true') setIsAdmin(true);
              }
            }
          } catch (err) {
            console.warn('Unable to fetch user data for news:', err);
          }
        }

        const absoluteHighWaterMark = Math.max(localLastSeen, cloudLastSeen);
        setLocalHighWaterMark(absoluteHighWaterMark);

        try {
          const newsData = await dedupJsonFetch(
            'api:news',
            async () => {
              const newsRes = await fetch('/api/news');
              return newsRes.ok ? newsRes.json() : null;
            },
            60_000,
          );
          if (newsData?.news) {
            const now = Date.now();
            const broadcasted = newsData.news.filter(
              (n: NewsPost) => new Date(n.broadcastDate).getTime() <= now,
            );
            const sortedNews = broadcasted.sort((a: NewsPost, b: NewsPost) => {
              const dDiff = new Date(b.broadcastDate).getTime() - new Date(a.broadcastDate).getTime();
              if (dDiff !== 0) return dDiff;
              return (b.createdAt || 0) - (a.createdAt || 0);
            });
            const unreadPosts = sortedNews.filter((n: NewsPost) => (n.createdAt || 0) > absoluteHighWaterMark);

            setNews(sortedNews);
            setUnreadCount(unreadPosts.length);
            const nextUnread = unreadPosts.length > 0;
            if (useDashboardStore.getState().hasUnreadNews !== nextUnread) {
              setSyncingFromCloud(true);
              try {
                useDashboardStore.setState({ hasUnreadNews: nextUnread });
              } finally {
                setSyncingFromCloud(false);
              }
            }
            syncNewsMediaCache(broadcasted);
          }
        } catch (err) {
          console.warn('Unable to fetch news feed:', err);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    initNews();
  }, [_hasHydrated, lastSeenNewsTime, setHasUnreadNews, isDemoMode]);

  useEffect(() => {
    if (isDemoMode || isDemoSessionActive()) return;
    if (hasUnreadNews && unreadCount > 0 && !hasAutoOpened && !loading && !isRouteAdmin) {
      if (!isNewsOpen) {
        useDashboardStore.setState({ isNewsOpen: true });
        setIsAutoOpened(true);
        setTimeLeft(10);
      }
      setHasAutoOpened(true);
    }
  }, [hasUnreadNews, unreadCount, hasAutoOpened, isNewsOpen, loading, isRouteAdmin, isDemoMode]);

  useEffect(() => {
    if (!isNewsOpen || !isAutoOpened || timeLeft <= 0) return;
    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          setShowWarning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [isNewsOpen, isAutoOpened, timeLeft]);

  useEffect(() => {
    if (!isNewsOpen) {
      setShowWarning(false);
      setLightboxImage(null);
    }
  }, [isNewsOpen]);

  useEffect(() => {
    if (!isNewsOpen || suppressPortalInMainDesktop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (lightboxImage) {
          setLightboxImage(null);
          return;
        }
        if (isAutoOpened && timeLeft > 0) {
          setShowWarning(true);
          setTimeout(() => setShowWarning(false), 3500);
          return;
        }
        if (unreadCount > 0) {
          void handleMarkAsRead();
        } else {
          useDashboardStore.setState({ isNewsOpen: false });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isNewsOpen, suppressPortalInMainDesktop, isAutoOpened, timeLeft, unreadCount, lightboxImage]);

  const handleAttemptClose = (onCanClose: () => void) => {
    if (isAutoOpened && timeLeft > 0) {
      setShowWarning(true);
      setTimeout(() => setShowWarning(false), 3500);
      return;
    }
    if (unreadCount > 0) handleMarkAsRead();
    else onCanClose();
  };

  const handleMarkAsRead = async () => {
    if (news.length === 0) {
      toggleNews();
      return;
    }
    setMarking(true);
    try {
      const highestTimestamp = Math.max(...news.map((n) => n.createdAt || 0));
      const { isDemoSessionActive: checkDemo } = await import('@/lib/demoSession');
      const inDemo = checkDemo();
      if (typeof window !== 'undefined' && !inDemo) {
        localStorage.setItem('grindboard_last_seen_news', highestTimestamp.toString());
      }
      if (updateLastSeenNews && !inDemo) updateLastSeenNews(highestTimestamp);

      const token = !inDemo ? localStorage.getItem('dashboard_sync_token') : null;
      if (token) {
        await fetch('/api/users', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ lastSeenNewsTime: highestTimestamp }),
        });
      }

      setLocalHighWaterMark(highestTimestamp);
      setUnreadCount(0);
      setHasUnreadNews(false);
      toggleNews();
    } catch (e) {
      console.error(e);
      toggleNews();
    } finally {
      setMarking(false);
    }
  };

  const filteredNews = useMemo(() => {
    if (activeCategory === 'all') return news;
    return news.filter((post) => resolveCategory(post) === activeCategory);
  }, [news, activeCategory]);

  const categoryCounts = useMemo(() => {
    const counts = { all: news.length, feature: 0, improvement: 0, fix: 0 };
    for (const post of news) {
      counts[resolveCategory(post)] += 1;
    }
    return counts;
  }, [news]);

  if (isRouteAdmin || isDemoMode || isDemoSessionActive()) return null;
  if (suppressPortalInMainDesktop) return null;
  if (!isNewsOpen || !mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-portal-modal="true"
      data-desktop-interactive="true"
      onClick={() => handleAttemptClose(() => toggleNews())}
      className={`fixed inset-0 z-[100005] flex items-center justify-center p-1.5 sm:p-4 animate-in fade-in duration-200 pointer-events-auto ${
        isOverlayRoute ? 'bg-transparent' : 'bg-black/45 backdrop-blur-[2px]'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        data-overlay-interactive="true"
        data-desktop-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className={`w-[97vw] sm:w-[94vw] max-w-5xl xl:max-w-6xl h-[90dvh] sm:h-[86vh] rounded-2xl sm:rounded-3xl flex flex-col relative overflow-hidden animate-in zoom-in-95 duration-200 border ${
          isOverlayRoute ? 'shadow-none' : 'shadow-[0_18px_50px_rgba(0,0,0,0.45)]'
        } ${
          isLight
            ? 'bg-slate-50 border-slate-300 ring-1 ring-black/10'
            : 'bg-[#090f1d] border-slate-700/80 ring-1 ring-white/10'
        }`}
      >
        {/* Top gradient hairline */}
        <div
          className={`absolute top-0 left-0 w-full h-[3px] bg-gradient-to-r z-50 ${
            isLight ? 'from-sky-400 via-blue-500 to-indigo-500' : 'from-cyan-400 via-sky-500 to-indigo-500'
          }`}
        />

        {/* Header */}
        <div
          className={`px-3 sm:px-6 pt-3 sm:pt-4 pb-2.5 sm:pb-3 flex flex-col gap-2 sm:gap-3 border-b shrink-0 z-40 ${
            isLight ? 'bg-white border-slate-200' : 'bg-[#0c1426] border-slate-800/90'
          }`}
        >
          <div className="flex items-start justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <div
                className={`p-1.5 sm:p-2 rounded-lg sm:rounded-xl border shrink-0 ${
                  isLight
                    ? 'bg-sky-50 border-sky-200 text-sky-600'
                    : 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                }`}
              >
                <Megaphone className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  <h2
                    id="whats-new-title"
                    className={`text-sm sm:text-lg font-black tracking-tight leading-none ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    What&apos;s New
                  </h2>
                  {unreadCount > 0 && (
                    <span
                      className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[8.5px] sm:text-[9.5px] font-black uppercase tracking-wider inline-flex items-center gap-1 border ${
                        isLight
                          ? 'bg-sky-100 text-sky-700 border-sky-200'
                          : 'bg-sky-500/20 text-sky-300 border-sky-400/35'
                      }`}
                    >
                      <Sparkles className="w-2.5 h-2.5" /> {unreadCount} New
                    </span>
                  )}
                </div>
                <p className={`text-[10px] sm:text-[11.5px] mt-0.5 sm:mt-1 truncate ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  Recent releases, desktop upgrades, and fixes in GrindBoard.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    toggleNews();
                    if (isTauriDesktop()) {
                      void tauriInvoke('open_admin_window');
                    } else {
                      router.push('/admin');
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[10px] sm:text-[10.5px] font-bold border transition-colors cursor-pointer ${
                    isLight
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/25'
                  }`}
                  title="Manage Updates in Admin"
                >
                  <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  <span className="hidden sm:inline">Manage</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleAttemptClose(() => toggleNews())}
                aria-label="Close What's New"
                className={`p-1.5 sm:p-2 rounded-lg sm:rounded-xl transition-colors cursor-pointer ${
                  isLight
                    ? 'hover:bg-slate-100 text-slate-500 hover:text-slate-900'
                    : 'hover:bg-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>

          {/* Category filter chips */}
          <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {([
              { id: 'all', label: 'All' },
              { id: 'feature', label: 'Feature' },
              { id: 'improvement', label: 'Improvement' },
              { id: 'fix', label: 'Fix' },
            ] as const).map((chip) => {
              const active = activeCategory === chip.id;
              const count = categoryCounts[chip.id];
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setActiveCategory(chip.id)}
                  className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9.5px] sm:text-[10.5px] font-bold border transition-all shrink-0 cursor-pointer ${
                    active
                      ? isLight
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white/15 text-white border-white/25 shadow-sm'
                      : isLight
                        ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`text-[8.5px] sm:text-[9.5px] tabular-nums ${
                      active ? 'opacity-80' : 'opacity-50'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Feed body */}
        <div
          className={`flex-1 relative overflow-hidden min-h-0 ${
            isLight ? 'bg-slate-50' : 'bg-gradient-to-b from-[#090f1d] to-[#070b15]'
          }`}
        >
          {loading ? (
            <div className="p-4 sm:p-6 space-y-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`rounded-2xl border p-4 space-y-2.5 animate-pulse ${
                    isLight ? 'bg-white border-slate-200' : 'bg-white/[0.03] border-white/10'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="h-4 w-20 rounded-full bg-white/10" />
                    <div className="h-4 w-14 rounded-full bg-white/10" />
                  </div>
                  <div className="h-5 w-2/3 rounded bg-white/10" />
                  <div className="h-3.5 w-full rounded bg-white/5" />
                  <div className="h-3.5 w-4/5 rounded bg-white/5" />
                </div>
              ))}
            </div>
          ) : filteredNews.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
              <div
                className={`p-4 rounded-2xl border border-dashed ${
                  isLight
                    ? 'bg-slate-100 border-slate-300 text-slate-400'
                    : 'bg-white/[0.03] border-white/15 text-slate-500'
                }`}
              >
                <Newspaper className="w-8 h-8" />
              </div>
              <div>
                <p className={`text-sm font-bold ${isLight ? 'text-slate-700' : 'text-slate-200'}`}>
                  {activeCategory === 'all' ? "You're all caught up" : `No ${activeCategory} updates yet`}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeCategory === 'all'
                    ? 'New releases and improvements will show up here.'
                    : 'Try switching back to All to view every release note.'}
                </p>
              </div>
            </div>
          ) : (
            <ScrollableWithArrows className="absolute inset-0 w-full h-full p-2.5 sm:p-5 lg:px-7 lg:py-5 custom-scrollbar">
              <div className={`relative border-l ml-1 sm:ml-2.5 pb-4 ${isLight ? 'border-slate-200' : 'border-slate-800/90'}`}>
                <div className="space-y-2.5 sm:space-y-4">
                  {filteredNews.map((n) => {
                    const postId = String(n._id || n.title);
                    const isUnread = (n.createdAt || 0) > localHighWaterMark;
                    const category = resolveCategory(n);
                    const catMeta = CATEGORY_META[category];
                    const CatIcon = catMeta.icon;
                    const version = extractVersion(n);

                    const legacyVideo = n.mediaUrl?.match(/\.(mp4|webm|mov)(\?.*)?$/i) ? n.mediaUrl : null;
                    const videoSrc =
                      n.media?.videoUrl ||
                      legacyVideo ||
                      (n.media?.imageUrl?.match(/\.(mp4|webm|mov)(\?.*)?$/i) ? n.media.imageUrl : null);
                    const rawImgSrc = !videoSrc ? n.media?.imageUrl || n.mediaUrl || n.media?.svgUrl || '' : '';
                    const imgSrc = rawImgSrc && !failedMediaIds.has(postId) ? rawImgSrc : '';
                    const hasMedia = Boolean(videoSrc || imgSrc);

                    return (
                      <article key={postId} className="relative pl-3.5 sm:pl-6 group">
                        {/* Timeline node dot */}
                        <span
                          className={`absolute -left-[5.5px] top-3.5 sm:top-4 w-2.5 h-2.5 rounded-full ring-4 z-10 ${
                            isLight ? 'ring-slate-50' : 'ring-[#090f1d]'
                          } ${
                            isUnread ? `${catMeta.dot} shadow-[0_0_10px_rgba(56,189,248,0.65)]` : isLight ? 'bg-slate-300' : 'bg-slate-700'
                          }`}
                        />

                        <div
                          className={`p-2.5 sm:p-4 lg:p-5 rounded-xl sm:rounded-2xl border transition-all ${
                            hasMedia
                              ? 'grid grid-cols-1 md:grid-cols-[minmax(260px,360px)_1fr] lg:grid-cols-[minmax(300px,420px)_1fr] gap-2.5 sm:gap-4 lg:gap-6 items-center'
                              : 'flex flex-col gap-1.5 sm:gap-2'
                          } ${
                            isUnread
                              ? isLight
                                ? 'bg-white border-sky-200 shadow-sm'
                                : 'bg-slate-900/90 border-sky-500/35 shadow-[0_6px_24px_rgba(14,165,233,0.1)]'
                              : isLight
                                ? 'bg-white/90 border-slate-200 hover:border-slate-300'
                                : 'bg-white/[0.025] border-white/[0.08] hover:bg-white/[0.045] hover:border-white/15'
                          }`}
                        >
                          {/* Optional Media — Left column on desktop, stacked above on mobile */}
                          {hasMedia && (
                            <div
                              className={`relative w-full aspect-video rounded-lg sm:rounded-xl overflow-hidden border shrink-0 ${
                                isLight ? 'border-slate-200 bg-slate-100' : 'border-white/10 bg-black/40'
                              }`}
                            >
                              {videoSrc ? (
                                (() => {
                                  const parsed = getEmbedVideoUrl(videoSrc);
                                  if (parsed.type === 'iframe') {
                                    return (
                                      <iframe
                                        src={parsed.embedUrl}
                                        title={n.title}
                                        className="w-full h-full border-0"
                                        allowFullScreen
                                      />
                                    );
                                  }
                                  return (
                                    <video
                                      src={parsed.embedUrl}
                                      controls
                                      playsInline
                                      className="w-full h-full object-cover"
                                    />
                                  );
                                })()
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setLightboxImage({ url: imgSrc, title: n.title })}
                                  className="group/img relative w-full h-full block cursor-zoom-in"
                                  aria-label={`Expand image for ${n.title}`}
                                >
                                  <img
                                    src={imgSrc}
                                    alt={n.title}
                                    loading="lazy"
                                    onError={() =>
                                      setFailedMediaIds((prev) => {
                                        const next = new Set(prev);
                                        next.add(postId);
                                        return next;
                                      })
                                    }
                                    className="w-full h-full object-cover transition-transform duration-300 group-hover/img:scale-[1.02]"
                                  />
                                  <span className="absolute right-2 bottom-2 p-1.5 rounded-lg bg-black/60 text-white/80 opacity-0 group-hover/img:opacity-100 transition-opacity backdrop-blur-sm">
                                    <Maximize2 className="w-3.5 h-3.5" />
                                  </span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* Info column — Right side on desktop when media exists, full width otherwise */}
                          <div className="flex flex-col gap-1.5 sm:gap-2 min-w-0">
                            {/* Meta pills row */}
                            <div className="flex items-center flex-wrap gap-1 sm:gap-1.5">
                              <span
                                className={`text-[9px] sm:text-[10px] font-bold uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md border ${
                                  isLight
                                    ? 'bg-slate-100 border-slate-200 text-slate-600'
                                    : 'bg-white/[0.05] border-white/10 text-slate-300'
                                }`}
                              >
                                {formatDate(n.broadcastDate)}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-bold px-1.5 sm:px-2 py-0.5 rounded-md border ${
                                  isLight ? catMeta.pillLight : catMeta.pillDark
                                }`}
                              >
                                <CatIcon className="w-2.5 h-2.5" />
                                {catMeta.label}
                              </span>
                              {version && (
                                <span
                                  className={`text-[9px] sm:text-[10px] font-mono font-bold px-1.5 sm:px-2 py-0.5 rounded-md border ${
                                    isLight
                                      ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                      : 'bg-indigo-500/15 border-indigo-400/30 text-indigo-300'
                                  }`}
                                >
                                  {version}
                                </span>
                              )}
                              {isUnread && (
                                <span className="ml-auto text-[8.5px] sm:text-[9px] font-black uppercase tracking-widest text-sky-400">
                                  New
                                </span>
                              )}
                            </div>

                            {/* Title */}
                            <h3
                              className={`text-[13px] sm:text-base lg:text-[17px] font-extrabold tracking-tight leading-snug ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}
                            >
                              {n.title}
                            </h3>

                            {/* Body */}
                            <div
                              className={`text-[11.5px] sm:text-[13px] lg:text-[13.5px] leading-relaxed break-words
                                [&>p]:mb-1 [&>p:last-child]:mb-0
                                [&>ul]:list-disc [&>ul]:ml-4 [&>ul]:space-y-0.5 [&>ul]:sm:space-y-1 [&>ul]:my-1
                                [&>ol]:list-decimal [&>ol]:ml-4 [&>ol]:space-y-0.5 [&>ol]:sm:space-y-1 [&>ol]:my-1
                                [&>a]:underline
                                ${
                                  isLight
                                    ? 'text-slate-600 [&>a]:text-sky-600 [&>strong]:text-slate-900 [&>b]:text-slate-900'
                                    : 'text-slate-300/90 [&>a]:text-sky-400 [&>strong]:text-white [&>b]:text-white'
                                }`}
                              dangerouslySetInnerHTML={{ __html: n.content }}
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </ScrollableWithArrows>
          )}
        </div>

        {/* Footer */}
        <div
          className={`mt-auto shrink-0 relative border-t ${
            isLight ? 'bg-white border-slate-200' : 'bg-[#0c1426]/95 border-slate-800/90'
          }`}
        >
          {showWarning && (
            <div
              className={`absolute bottom-full left-0 w-full p-2 border-t backdrop-blur-md flex items-center justify-center gap-2 animate-in slide-in-from-bottom-2 fade-in ${
                isLight ? 'bg-amber-100 border-amber-200' : 'bg-amber-500/20 border-amber-500/30'
              }`}
            >
              <ShieldAlert className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
              <span className={`text-[10.5px] font-bold uppercase tracking-wider ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>
                Please read updates before closing
              </span>
            </div>
          )}
          <div className="px-3 sm:px-5 py-2 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center min-w-0">
              {!showWarning && isAutoOpened && timeLeft > 0 ? (
                <div
                  className={`text-[10.5px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${
                    isLight
                      ? 'text-slate-600 bg-slate-100 border-slate-200'
                      : 'text-slate-300 bg-white/5 border-white/10'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" /> Unlocks in {timeLeft}s
                </div>
              ) : (
                <span className={`text-[10.5px] font-semibold hidden sm:block ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>
                  {filteredNews.length} update{filteredNews.length === 1 ? '' : 's'} shown
                </span>
              )}
            </div>

            {unreadCount > 0 ? (
              <button
                type="button"
                onClick={() => handleAttemptClose(() => handleMarkAsRead())}
                disabled={marking || (isAutoOpened && timeLeft > 0)}
                className={`px-5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isLight
                    ? 'bg-sky-600 hover:bg-sky-500 text-white'
                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-[0_4px_16px_rgba(14,165,233,0.3)]'
                }`}
              >
                {marking ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} strokeWidth={2.75} />}
                {marking ? 'Syncing...' : 'Mark as Read & Close'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleAttemptClose(() => toggleNews())}
                disabled={isAutoOpened && timeLeft > 0}
                className={`px-5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isLight
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                    : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                }`}
              >
                Close
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Image preview lightbox */}
      {lightboxImage && (
        <div
          data-portal-modal="true"
          data-desktop-interactive="true"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxImage(null);
          }}
          className={`fixed inset-0 z-[100010] flex items-center justify-center p-2 sm:p-4 ${
            isOverlayRoute ? 'bg-black/60' : 'bg-black/80 backdrop-blur-sm'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-5xl w-full rounded-2xl border border-white/15 bg-slate-950 p-2.5 sm:p-3 flex flex-col gap-2 shadow-2xl"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-white/90 truncate">{lightboxImage.title}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              className="w-full max-h-[76vh] object-contain rounded-xl"
            />
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
