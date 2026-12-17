import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createDemoAwareStorage, DEMO_STORAGE_KEYS, isDemoSessionActive } from '@/lib/demoSession';

interface SettingsAction {
    type: 'UPDATE_SETTINGS';
    updates: Record<string, any>;
}

interface SettingsState {
    _hasHydrated: boolean;
    setHasHydrated: (state: boolean) => void;

    lastModified: number;
    wallpaper: string;
    theme: 'light' | 'dark' | 'auto';
    hideConfig: Record<string, boolean>;

    // Local Media
    customDesktopWallpapers: string[];

    // Actions
    setWallpaper: (url: string) => void;
    setTheme: (theme: 'light' | 'dark' | 'auto') => void;
    toggleWidget: (key: string, value: boolean) => void;
    fetchSettings: () => Promise<void>;
}

// ----------------------------------------------------------------------
// QUEUE & SYNC ENGINE
// ----------------------------------------------------------------------
export const syncSettingsQueue = async () => {
    if (typeof window === 'undefined' || !navigator.onLine || isDemoSessionActive()) return;
    if (window.location.pathname.startsWith('/overlay') || window.location.pathname.startsWith('/idle-overlay') || window.location.pathname.startsWith('/notes')) return;
    const token = localStorage.getItem('dashboard_sync_token');
    if (!token) return;

    const queueStr = localStorage.getItem('settings_offline_queue');
    if (!queueStr) return;

    let actions: SettingsAction[] = [];
    try { actions = JSON.parse(queueStr); } catch (e) { return; }
    if (actions.length === 0) return;

    // Sanitize actions to ensure no massive data causes a Next.js network hang or 413 error
    actions = actions.map(action => {
      if (action.type === 'UPDATE_SETTINGS' && action.updates) {
        delete action.updates.userGroups;
        delete action.updates.selectedGroupId;
        delete action.updates.viewingFriend;
      }
      return action;
    });

    try {
        const res = await fetch('/api/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ actions })
        });
        
        if (res.ok) {
            const json = await res.json().catch(() => null);
            if (json?.lastModified) {
                localStorage.setItem('dashboard_last_modified', String(json.lastModified));
            }
            localStorage.removeItem('settings_offline_queue');
        }
    } catch (e) {
        console.warn("[Settings] Failed to push offline queue. Will retry later.", e);
    }
};

let syncSettingsTimeout: any = null;

const queueSettingsAction = (action: SettingsAction) => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return;
    if (window.location.pathname.startsWith('/overlay') || window.location.pathname.startsWith('/idle-overlay') || window.location.pathname.startsWith('/notes')) return;
    try {
        if (!useSettingsStore.getState()._hasHydrated) {
            console.warn("Blocked a ghost save! Settings haven't hydrated yet.", action.type);
            return;
        }
    } catch (e) {
        return; // Prevents errors during initial app boot
    }
    let queue: SettingsAction[] = [];
    try {
        const queueStr = localStorage.getItem('settings_offline_queue');
        if (queueStr) queue = JSON.parse(queueStr);
    } catch (e) {}

    // Compress queue: If the last action in the queue is also an UPDATE_SETTINGS, 
    // merge the updates into it instead of appending a new action.
    if (action.type === 'UPDATE_SETTINGS' && queue.length > 0 && queue[queue.length - 1].type === 'UPDATE_SETTINGS') {
        queue[queue.length - 1].updates = {
            ...queue[queue.length - 1].updates,
            ...action.updates
        };
    } else {
        queue.push(action);
    }

    localStorage.setItem('settings_offline_queue', JSON.stringify(queue));

    if (navigator.onLine) {
        if (syncSettingsTimeout) clearTimeout(syncSettingsTimeout);
        syncSettingsTimeout = setTimeout(syncSettingsQueue, 2000);
    }
};

if (typeof window !== 'undefined') {
    window.addEventListener('online', syncSettingsQueue);
    window.addEventListener('app_sync_now', syncSettingsQueue);
}

// ----------------------------------------------------------------------
// STORE
// ----------------------------------------------------------------------
export const useSettingsStore = create<SettingsState>()(
    persist(
        (set, get) => ({
            _hasHydrated: false,
            setHasHydrated: (state) => set({ _hasHydrated: state }),

            lastModified: 0,
            wallpaper: '/wallpapers/naruto.webp',
            theme: 'dark',
            hideConfig: {},
            customDesktopWallpapers: [],

            setWallpaper: (url) => set((state) => {
                queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { 'generalSettings.wallpaper': url } });
                return { wallpaper: url, lastModified: Date.now() };
            }),

            setTheme: (theme) => set((state) => {
                queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { 'generalSettings.theme': theme } });
                return { theme, lastModified: Date.now() };
            }),

            toggleWidget: (key, value) => set((state) => {
                const newHideConfig = { ...state.hideConfig, [key]: value };
                queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { [`hideConfig.${key}`]: value } });
                return { hideConfig: newHideConfig, lastModified: Date.now() };
            }),

            fetchSettings: async () => {
                if (isDemoSessionActive()) return;
                const queueStr = localStorage.getItem('settings_offline_queue');
                if (queueStr && JSON.parse(queueStr).length > 0) {
                    await syncSettingsQueue();
                    if (localStorage.getItem('settings_offline_queue')) return; // Queue didn't clear, skip fetch
                }

                if (typeof window !== 'undefined' && !navigator.onLine) return;
                const token = localStorage.getItem('dashboard_sync_token');
                if (!token) return;

                try {
                    const res = await fetch(`/api/settings?t=${Date.now()}`, {
                        headers: { 'Authorization': `Bearer ${token}` },
                        cache: 'no-store'
                    });

                    if (res.ok) {
                        const json = await res.json();
                        if (json.success && json.data) {
                            const cloudModified = json.data.lastModified || 0;
                            const localModified = get().lastModified || 0;

                            // Protect local un-synced data, only accept cloud if strictly newer
                            if (cloudModified >= localModified) {
                                set({
                                    wallpaper: json.data.wallpaper ?? get().wallpaper,
                                    theme: json.data.theme ?? get().theme,
                                    hideConfig: json.data.hideConfig ?? get().hideConfig,
                                    lastModified: cloudModified
                                });
                            } else {
                                // Local is newer, push entire state up to align cloud
                                queueSettingsAction({
                                    type: 'UPDATE_SETTINGS',
                                    updates: {
                                        wallpaper: get().wallpaper,
                                        theme: get().theme,
                                        hideConfig: get().hideConfig
                                    }
                                });
                            }
                        }
                    }
                } catch (e) {
                    console.error("Failed to fetch settings from DB:", e);
                }
            }
        }),
        {
            name: 'settings-storage',
            storage: createDemoAwareStorage('settings-storage', DEMO_STORAGE_KEYS.settings),
            onRehydrateStorage: () => (state) => {
                if (state) state.setHasHydrated(true);
            }
        }
    )
);