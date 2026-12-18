'use client';

import { setAuthTransition, setBypassCloudSync } from '@/store/dashboardStore/sync';
import { clearDemoSessionStorage, isDemoSessionActive } from '@/lib/demoSession';
import {
  OVERLAY_DASHBOARD_READY_KEY,
  broadcastOverlayMessage,
  isTauriDesktop,
  tauriInvoke,
} from '@/lib/desktopOverlay';

const EXACT_AUTH_STORAGE_KEYS = [
  'token',
  'dashboard_token',
  'dashboard_sync_token',
  'dashboard_username',
  'dashboard_role',
  'dashboard_last_modified',
  'dashboard_alias',
  'dashboard_profile_picture',
  'dashboard-storage',
  'tasks-storage',
  'notes-storage',
  'timetable-storage',
  'settings-storage',
  'settings_offline_queue',
  'deadlines_offline_queue',
  'countdowns_offline_queue',
  'tasks_offline_queue',
  'notes_offline_queue',
  'timetable_offline_queue',
  'daily_routine_offline_queue',
  'roadmaps_offline_queue',
  'unsaved_focus_mins',
  'unsaved_focus_sync_lock',
  'timer_last_active',
  'stopwatch_paused_secs',
  'stopwatch_last_active',
  'demo_session_start',
  'roadmap_notes_theme',
];

const AUTH_STORAGE_PREFIXES = [
  'dashboard',
  'tasks',
  'notes',
  'timetable',
  'settings',
  'grindboard_',
];

const PRESERVED_LATEX_STORAGE_KEYS = new Set(['grindboard_latex_wasm_r2_url']);

async function finishSignOutNavigation(redirectPath: string): Promise<void> {
  try {
    localStorage.removeItem(OVERLAY_DASHBOARD_READY_KEY);
  } catch {
    /* ignore */
  }
  broadcastOverlayMessage({ type: 'DASHBOARD_READY_CHANGED', ready: false });
  broadcastOverlayMessage({ type: 'SIGN_OUT_REDIRECT', redirectPath });

  if (isTauriDesktop()) {
    const res = await tauriInvoke<void>('sign_out_grindboard', { redirectPath });
    if (res !== null) {
      return;
    }
    await tauriInvoke('set_overlay_dashboard_ready', { ready: false });
    if (window.location.pathname.startsWith('/overlay')) {
      return;
    }
  }

  window.location.replace(redirectPath);
}

/**
 * Cleanly signs the user out by halting cloud persistence, clearing all session/user storage,
 * and redirecting to the root login route.
 */
export async function performSignOut(redirectPath = '/'): Promise<void> {
  if (typeof window === 'undefined') return;

  const isDemoUser = isDemoSessionActive();

  // Prevent Zustand persist / sync hooks from re-writing storage during teardown
  setAuthTransition(true);
  setBypassCloudSync(true);

  if (isDemoUser) {
    // Ephemeral demo sessions live exclusively in sessionStorage; preserve any real user's localStorage
    clearDemoSessionStorage();
    try {
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    await finishSignOutNavigation(redirectPath);
    return;
  }

  EXACT_AUTH_STORAGE_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  });

  Object.keys(localStorage).forEach((key) => {
    if (PRESERVED_LATEX_STORAGE_KEYS.has(key) || /^grindboard_latex_wasm/i.test(key)) {
      return;
    }
    if (AUTH_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  });

  try {
    const { clearCompiledPdfCache } = await import('@/lib/latexCache');
    await Promise.race([
      clearCompiledPdfCache(),
      new Promise<void>((resolve) => setTimeout(resolve, 400)),
    ]);
  } catch {
    /* ignore IndexedDB errors */
  }
  // Note: Downloaded TeXLive WebAssembly assets in CacheStorage + grindboard_latex_wasm_r2_url
  // are intentionally preserved across sign out / user switches so users never re-download the engine.

  try {
    sessionStorage.clear();
  } catch {
    /* ignore */
  }

  await finishSignOutNavigation(redirectPath);
}
