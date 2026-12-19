import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createDemoAwareStorage, DEMO_STORAGE_KEYS, isDemoSessionActive } from '@/lib/demoSession';
import { flushSettingsOfflineQueue, type SettingsQueueAction } from '@/lib/settingsQueue';

type SettingsAction = SettingsQueueAction;

interface SettingsState {
    _hasHydrated: boolean;
    setHasHydrated: (state: boolean) => void;

    lastModified: number;
    wallpaper: string;
    theme: 'light' | 'dark' | 'auto';
    hideConfig: Record<string, boolean>;

    customDesktopWallpapers: string[];

    setWallpaper: (url: string) => void;
    setTheme: (theme: 'light' | 'dark' | 'auto') => void;
    toggleWidget: (key: string, value: boolean) => void;
    fetchSettings: () => Promise<void>;
}

let hasFetchedSettingsFromCloud = false;
let hasUserMutatedSettings = false;
let inFlightSettingsFetch: Promise<void> | null = null;
let lastSettingsFetchAt = 0;
let syncSettingsTimeout: ReturnType<typeof setTimeout> | null = null;

const isExcludedPath = () => {
    const path = window.location.pathname;
    return path.startsWith('/overlay') || path.startsWith('/idle-overlay') || path.startsWith('/notes');
};

const readPendingQueue = (): SettingsAction[] => {
    if (typeof window === 'undefined') return [];
    try {
        const queueStr = localStorage.getItem('settings_offline_queue');
        if (!queueStr) return [];
        const parsed = JSON.parse(queueStr);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const applyCloudSettings = (data: Record<string, any>) => {
    const current = useSettingsStore.getState();
    useSettingsStore.setState({
        wallpaper: data.generalSettings?.wallpaper ?? data.wallpaper ?? current.wallpaper,
        theme: data.generalSettings?.theme ?? data.theme ?? current.theme,
        hideConfig: data.hideConfig ?? current.hideConfig,
        lastModified: Number(data.lastModified || 0),
    });
};

export const syncSettingsQueue = async () => {
    await flushSettingsOfflineQueue({
        isExcluded: isExcludedPath,
        getIsBootSynced: () => hasFetchedSettingsFromCloud,
        getBaseLastModified: () => Number(useSettingsStore.getState().lastModified || 0),
        sanitizeAction: (action) => {
            if (action.type === 'UPDATE_SETTINGS' && action.updates) {
                const { userGroups, selectedGroupId, viewingFriend, ...cleanUpdates } = action.updates;
                return { ...action, updates: cleanUpdates };
            }
            return action;
        },
        onSuccess: (lm, queueEmpty) => {
            if (lm) {
                useSettingsStore.setState({ lastModified: lm });
            }
            if (queueEmpty) {
                hasUserMutatedSettings = false;
            } else {
                hasUserMutatedSettings = true;
                if (syncSettingsTimeout) clearTimeout(syncSettingsTimeout);
                syncSettingsTimeout = setTimeout(syncSettingsQueue, 500);
            }
        },
        onConflict: (cloudData, cloudLm) => {
            if (cloudData) {
                applyCloudSettings(cloudData);
                lastSettingsFetchAt = Date.now();
            } else if (cloudLm !== null) {
                useSettingsStore.setState({ lastModified: cloudLm });
            } else {
                lastSettingsFetchAt = 0;
            }
        },
    });
};

const queueSettingsAction = (action: SettingsAction): boolean => {
    if (typeof window === 'undefined' || isDemoSessionActive()) return false;
    if (isExcludedPath()) return false;
    try {
        if (!useSettingsStore.getState()._hasHydrated) {
            console.warn("Blocked a ghost save! Settings haven't hydrated yet.", action.type);
            return false;
        }
    } catch {
        return false;
    }

    const queue = readPendingQueue();
    if (
        action.type === 'UPDATE_SETTINGS' &&
        queue.length > 0 &&
        queue[queue.length - 1].type === 'UPDATE_SETTINGS'
    ) {
        queue[queue.length - 1].updates = {
            ...queue[queue.length - 1].updates,
            ...action.updates,
        };
    } else {
        queue.push(action);
    }

    localStorage.setItem('settings_offline_queue', JSON.stringify(queue));

    if (navigator.onLine && hasFetchedSettingsFromCloud) {
        if (syncSettingsTimeout) clearTimeout(syncSettingsTimeout);
        syncSettingsTimeout = setTimeout(syncSettingsQueue, 2000);
    }
    return true;
};

if (typeof window !== 'undefined') {
    const onSettingsSyncReady = () => {
        if (!hasFetchedSettingsFromCloud) {
            void useSettingsStore.getState().fetchSettings();
        } else {
            void syncSettingsQueue();
        }
    };
    window.addEventListener('online', onSettingsSyncReady);
    window.addEventListener('app_sync_now', onSettingsSyncReady);
}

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

            setWallpaper: (url) => {
                if (queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { 'generalSettings.wallpaper': url } })) {
                    hasUserMutatedSettings = true;
                }
                set({ wallpaper: url });
            },

            setTheme: (theme) => {
                if (queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { 'generalSettings.theme': theme } })) {
                    hasUserMutatedSettings = true;
                }
                set({ theme });
            },

            toggleWidget: (key, value) => {
                const newHideConfig = { ...get().hideConfig, [key]: value };
                if (queueSettingsAction({ type: 'UPDATE_SETTINGS', updates: { [`hideConfig.${key}`]: value } })) {
                    hasUserMutatedSettings = true;
                }
                set({ hideConfig: newHideConfig });
            },

            fetchSettings: async () => {
                if (isDemoSessionActive()) return;
                if (inFlightSettingsFetch) return inFlightSettingsFetch;
                if (Date.now() - lastSettingsFetchAt < 15_000 && hasFetchedSettingsFromCloud) return;
                if (typeof window !== 'undefined' && !navigator.onLine) return;
                const token = localStorage.getItem('dashboard_sync_token');
                if (!token) return;

                inFlightSettingsFetch = (async () => {
                    try {
                        const res = await fetch(`/api/settings?t=${Date.now()}`, {
                            headers: { Authorization: `Bearer ${token}` },
                            cache: 'no-store',
                        });

                        if (res.ok) {
                            const json = await res.json();
                            hasFetchedSettingsFromCloud = true;
                            lastSettingsFetchAt = Date.now();
                            const hasPendingQueue = readPendingQueue().length > 0;

                            if (json.success && json.data) {
                                const cloudModified = Number(json.data.lastModified || 0);
                                const localModified = Number(get().lastModified || 0);

                                if (!hasPendingQueue && !hasUserMutatedSettings) {
                                    applyCloudSettings(json.data);
                                } else if (hasPendingQueue) {
                                    await syncSettingsQueue();
                                } else if (cloudModified >= localModified) {
                                    applyCloudSettings(json.data);
                                    hasUserMutatedSettings = false;
                                }
                            } else if (json.success && json.data === null && hasPendingQueue) {
                                await syncSettingsQueue();
                            }
                        }
                    } catch (e) {
                        console.error('Failed to fetch settings from DB:', e);
                    } finally {
                        inFlightSettingsFetch = null;
                    }
                })();

                return inFlightSettingsFetch;
            },
        }),
        {
            name: 'settings-storage',
            storage: createDemoAwareStorage('settings-storage', DEMO_STORAGE_KEYS.settings),
            partialize: (state) => ({
                lastModified: state.lastModified,
                wallpaper: state.wallpaper,
                theme: state.theme,
                hideConfig: state.hideConfig,
                customDesktopWallpapers: state.customDesktopWallpapers,
            }),
            onRehydrateStorage: () => (state) => {
                if (state) state.setHasHydrated(true);
            },
        }
    )
);
