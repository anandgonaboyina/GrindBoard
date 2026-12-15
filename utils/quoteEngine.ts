export interface Quote {
  text: string;
  author: string;
}

export type IdleQuoteSource = 'custom' | 'default' | 'both';

export const DEFAULT_TIME_QUOTES: Quote[] = [
  { text: 'Lost time is never found again.', author: 'Benjamin Franklin' },
  { text: 'You may delay, but time will not.', author: 'Benjamin Franklin' },
  { text: 'The way you spend your hours is the way you build your life.', author: 'Annie Dillard' },
  { text: 'Focus is saying no to a hundred good ideas.', author: 'Steve Jobs' },
  { text: 'Either you run the day, or the day runs you.', author: 'Jim Rohn' },
  { text: 'Time is what we want most, but what we use worst.', author: 'William Penn' },
  { text: 'Discipline is choosing between what you want now and what you want most.', author: 'Abraham Lincoln' },
  { text: 'Don’t watch the clock; do what it does. Keep going.', author: 'Sam Levenson' },
  { text: 'Action cures fear; hesitation feeds it.', author: 'David J. Schwartz' },
  { text: 'A year from now you may wish you had started today.', author: 'Karen Lamb' },
  { text: 'Starve your distractions, feed your focus.', author: 'GrindBoard' },
  { text: 'Small daily blocks of deep work compound into extraordinary mastery.', author: 'Cal Newport' },
  { text: 'Procrastination is the thief of time, collar him.', author: 'Charles Dickens' },
  { text: 'The secret of getting ahead is getting started.', author: 'Mark Twain' },
  { text: 'Twenty-five minutes of undivided attention beats four hours of half-focus.', author: 'GrindBoard' },
  { text: 'Amateurs wait for inspiration. Professionals start the timer.', author: 'Steven Pressfield' },
];

const RECENT_IDLE_QUOTES_KEY = 'idle_recent_quote_texts_v1';

/** Picks a non-repeating quote for the idle overlay based on configured quote pool mode. */
export function pickIdleOverlayQuote(options?: {
  source?: IdleQuoteSource;
  customQuotes?: Quote[];
  useDefaultQuotes?: boolean;
}): Quote {
  const source: IdleQuoteSource = options?.source || 'both';
  const useDefault = options?.useDefaultQuotes ?? true;
  const custom = (options?.customQuotes || []).filter((q) => q && String(q.text || '').trim().length > 0);

  let pool: Quote[] = [];
  if (source === 'custom') {
    pool = custom.length > 0 ? custom : DEFAULT_TIME_QUOTES;
  } else if (source === 'default') {
    pool = useDefault ? DEFAULT_TIME_QUOTES : custom.length > 0 ? custom : DEFAULT_TIME_QUOTES;
  } else {
    const parts: Quote[] = [...custom];
    if (useDefault || parts.length === 0) {
      parts.push(...DEFAULT_TIME_QUOTES);
    }
    pool = parts;
  }

  if (pool.length === 0) {
    return DEFAULT_TIME_QUOTES[0];
  }
  if (pool.length === 1) {
    return {
      text: pool[0].text || 'Start now.',
      author: pool[0].author || 'Unknown',
    };
  }

  let recentTexts: string[] = [];
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(RECENT_IDLE_QUOTES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) recentTexts = parsed.map((t) => String(t));
      }
    } catch {}
  }

  const maxRecent = Math.min(12, Math.max(1, Math.floor(pool.length / 2)));
  const candidates = pool.filter((q) => !recentTexts.includes(q.text));
  const activePool = candidates.length > 0 ? candidates : pool.filter((q) => q.text !== recentTexts[recentTexts.length - 1]);
  const finalPool = activePool.length > 0 ? activePool : pool;
  const chosen = finalPool[Math.floor(Math.random() * finalPool.length)] || pool[0];

  if (typeof window !== 'undefined') {
    try {
      const updated = [...recentTexts.filter((t) => t !== chosen.text), chosen.text].slice(-maxRecent);
      localStorage.setItem(RECENT_IDLE_QUOTES_KEY, JSON.stringify(updated));
    } catch {}
  }

  return {
    text: chosen.text || 'Keep pushing forward.',
    author: (chosen.author || 'Unknown').replace(', type.fit', ''),
  };
}

import { useDashboardStore } from '@/store/dashboardStore';

let recentIndices: number[] = [];

export async function fetchQuote(): Promise<Quote> {
  const { useCustomQuotes, customQuotes } = useDashboardStore.getState();
  
  if (useCustomQuotes && customQuotes && customQuotes.length > 0) {
    const randomIndex = Math.floor(Math.random() * customQuotes.length);
    const q = customQuotes[randomIndex];
    return {
      text: q.text || 'Keep pushing forward.',
      author: q.author || 'Unknown'
    };
  }

  // Always attempt to fetch fresh quotes if online (this is only called every ~30 mins)
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const res = await fetch('/api/quotes', { 
        cache: 'no-store',
        signal: AbortSignal.timeout(5000) 
      });
      
      if (res.ok) {
        const data = await res.json();
        if (data && data.quotes && data.quotes.length > 0) {
          // Clean up the authors and structure them
          const cleanedQuotes = data.quotes.map((q: any) => ({
            text: q.text,
            author: (q.author || 'Unknown').replace(', type.fit', '')
          }));
          localStorage.setItem('dashboard_cached_quotes', JSON.stringify(cleanedQuotes));
        }
      }
    } catch (err) {
      console.warn('Quote sync failed, relying on local cache');
    }
  }

  // Retrieve quotes from localStorage cache
  let sourceArray: Quote[] = [];
  try {
    const cached = localStorage.getItem('dashboard_cached_quotes');
    if (cached) {
      sourceArray = JSON.parse(cached);
    }
  } catch (e) {
    console.warn('Quote cache corrupted');
  }

  if (!sourceArray || sourceArray.length === 0) {
    // Ultimate fallback if DB fails and cache is empty
    return {
      text: "The future depends on what you do today.",
      author: "Mahatma Gandhi"
    };
  }

  // Pick a random quote avoiding immediate repeats
  let randomIndex = Math.floor(Math.random() * sourceArray.length);
  const maxRecent = Math.min(20, Math.floor(sourceArray.length / 2));
  
  let attempts = 0;
  while (recentIndices.includes(randomIndex) && attempts < 10) {
    randomIndex = Math.floor(Math.random() * sourceArray.length);
    attempts++;
  }
  
  recentIndices.push(randomIndex);
  if (recentIndices.length > maxRecent) {
    recentIndices.shift(); // Remove oldest
  }

  const q = sourceArray[randomIndex];
  
  return {
    text: q.text || 'Keep pushing forward.',
    author: (q.author || 'Unknown').replace(', type.fit', ''), 
  };
}
