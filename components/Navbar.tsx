'use client';
import { useEffect, useState } from 'react';
import { Plus, AppWindow, X, FolderOpen, Search, RotateCcw } from 'lucide-react';
import Tooltip from './Tooltip';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

interface DockProps {
    onOpenNotes: () => void;
}

interface InstalledAppShortcut {
    name: string;
    path: string;
}

const CUSTOM_APPS_STORAGE_KEY = 'grindboard_custom_dock_apps_v1';
const HIDDEN_DEFAULT_APPS_STORAGE_KEY = 'grindboard_hidden_default_dock_apps_v1';

const DEFAULT_APP_IDS = [
    'google-translate',
    'google-keep',
    'dialer',
    'google-gemini',
    'whatsapp',
    'telegram',
    'vscode',
] as const;

type DefaultAppId = (typeof DEFAULT_APP_IDS)[number];

function readCustomDockApps(): InstalledAppShortcut[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = localStorage.getItem(CUSTOM_APPS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (item): item is InstalledAppShortcut =>
                item && typeof item.name === 'string' && typeof item.path === 'string' && item.path.length > 0,
        );
    } catch {
        return [];
    }
}

function readHiddenDefaultApps(): string[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = localStorage.getItem(HIDDEN_DEFAULT_APPS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export default function Dock({ onOpenNotes: _onOpenNotes }: DockProps) {
    const [isTauri, setIsTauri] = useState(false);
    const [customApps, setCustomApps] = useState<InstalledAppShortcut[]>([]);
    const [hiddenDefaults, setHiddenDefaults] = useState<string[]>([]);
    const [iconMap, setIconMap] = useState<Record<string, string | null>>({});
    const [pickerOpen, setPickerOpen] = useState(false);
    const [installedApps, setInstalledApps] = useState<InstalledAppShortcut[]>([]);
    const [loadingApps, setLoadingApps] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [toastMsg, setToastMsg] = useState<string | null>(null);

    const showToast = (msg: string) => {
        setToastMsg(msg);
        window.setTimeout(() => {
            setToastMsg((cur) => (cur === msg ? null : cur));
        }, 3200);
    };

    useEffect(() => {
        const desktop = isTauriDesktop();
        setIsTauri(desktop);
        setHiddenDefaults(readHiddenDefaultApps());
        if (desktop) {
            setCustomApps(readCustomDockApps());
        }
    }, []);

    // Load cached 48px Windows icons in the background (never blocks UI, never stored in MongoDB/settings-storage)
    useEffect(() => {
        if (!isTauri || customApps.length === 0) return;
        let cancelled = false;
        for (const app of customApps) {
            if (app.path in iconMap) continue;
            void tauriInvoke<string | null>('get_app_icon_cached', { path: app.path })
                .then((uri) => {
                    if (cancelled) return;
                    setIconMap((prev) => ({ ...prev, [app.path]: uri || null }));
                })
                .catch(() => {
                    if (cancelled) return;
                    setIconMap((prev) => ({ ...prev, [app.path]: null }));
                });
        }
        return () => {
            cancelled = true;
        };
    }, [isTauri, customApps, iconMap]);

    const saveCustomApps = (next: InstalledAppShortcut[]) => {
        setCustomApps(next);
        try {
            localStorage.setItem(CUSTOM_APPS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
    };

    const saveHiddenDefaults = (next: string[]) => {
        setHiddenDefaults(next);
        try {
            localStorage.setItem(HIDDEN_DEFAULT_APPS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
    };

    const hideDefaultApp = (id: DefaultAppId) => {
        if (hiddenDefaults.includes(id)) return;
        saveHiddenDefaults([...hiddenDefaults, id]);
    };

    const restoreDefaultApps = () => {
        saveHiddenDefaults([]);
        showToast('Default dock apps restored.');
    };

    const openLink = async (url: string, label = url) => {
        if (isTauriDesktop()) {
            try {
                const { openUrl } = await import('@tauri-apps/plugin-opener');
                await openUrl(url);
                return;
            } catch (pluginErr) {
                console.warn(`[Dock] plugin-opener rejected ${url}:`, pluginErr);
                try {
                    await tauriInvoke('open_external_url', { url });
                    return;
                } catch (fallbackErr) {
                    console.warn(`[Dock] ShellExecuteW fallback failed for ${url}:`, fallbackErr);
                    showToast(`${label} isn't installed or registered on this PC.`);
                    return;
                }
            }
        }
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    const launchCustomApp = async (app: InstalledAppShortcut) => {
        if (!isTauriDesktop()) return;
        try {
            await tauriInvoke('launch_local_app', { path: app.path });
        } catch (err) {
            console.warn(`[Dock] Failed launching ${app.name}:`, err);
            showToast(`Could not launch ${app.name}.`);
        }
    };

    const handleOpenPicker = async () => {
        setPickerOpen(true);
        setSearchQuery('');
        setLoadingApps(true);
        try {
            const list = await tauriInvoke<InstalledAppShortcut[]>('list_installed_apps');
            setInstalledApps(Array.isArray(list) ? list : []);
        } catch (err) {
            console.warn('[Dock] list_installed_apps failed:', err);
            setInstalledApps([]);
        } finally {
            setLoadingApps(false);
        }
    };

    const handleAddApp = (app: InstalledAppShortcut) => {
        if (customApps.some((a) => a.path.toLowerCase() === app.path.toLowerCase())) {
            setPickerOpen(false);
            return;
        }
        saveCustomApps([...customApps, app]);
        setPickerOpen(false);
    };

    const handleBrowseCustomFile = async () => {
        try {
            const picked = await tauriInvoke<InstalledAppShortcut | null>('pick_local_app_file');
            if (picked && picked.path) {
                handleAddApp(picked);
            }
        } catch (err) {
            console.warn('[Dock] pick_local_app_file failed:', err);
        }
    };

    const handleRemoveApp = (path: string) => {
        saveCustomApps(customApps.filter((a) => a.path !== path));
        setIconMap((prev) => {
            const next = { ...prev };
            delete next[path];
            return next;
        });
        if (isTauriDesktop()) {
            void tauriInvoke('delete_app_icon_cache', { path }).catch(() => {});
        }
    };

    const isVisible = (id: DefaultAppId) => !hiddenDefaults.includes(id);

    const renderHideBtn = (id: DefaultAppId, label: string) => (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                hideDefaultApp(id);
            }}
            title={`Hide ${label}`}
            className="absolute -top-1.5 -right-1.5 hidden group-hover/dockitem:flex items-center justify-center w-4 h-4 rounded-full bg-zinc-800 hover:bg-rose-500 border border-white/25 text-white shadow cursor-pointer z-20"
        >
            <X className="w-2.5 h-2.5" />
        </button>
    );

    const filteredInstalled = installedApps.filter((app) =>
        app.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
    );

    return (
        <>
            {toastMsg && (
                <div className="fixed bottom-32 left-1/2 -translate-x-1/2 z-[99995] rounded-full border border-amber-400/40 bg-zinc-950/95 px-4 py-1.5 text-xs font-semibold text-amber-200 shadow-2xl pointer-events-none">
                    {toastMsg}
                </div>
            )}

            <div id="nav-dock" className="relative flex items-center justify-center gap-3 sm:gap-4 px-4 sm:px-5 py-2 sm:py-3 rounded-2xl sm:rounded-3xl glass-panel before:absolute before:inset-0 before:-z-10 before:rounded-2xl sm:before:rounded-3xl before:bg-gradient-to-b before:from-white/10 before:to-transparent pointer-events-auto w-fit max-w-[95%] sm:max-w-none shadow-2xl mx-auto">

                {/* Google Translate */}
                {isVisible('google-translate') && (
                    <div className="relative group/dockitem">
                        <Tooltip text="Google Translate" position="top">
                            <button
                                onClick={() => { void openLink('https://translate.google.com', 'Google Translate'); }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-[#ffffff] text-[#4285F4] shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <svg className="group-hover:scale-125 transition-transform duration-300 w-6 h-6 sm:w-8 sm:h-8" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v2h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z" />
                                </svg>
                            </button>
                        </Tooltip>
                        {renderHideBtn('google-translate', 'Google Translate')}
                    </div>
                )}

                {/* Google Keep */}
                {isVisible('google-keep') && (
                    <div className="relative group/dockitem">
                        <Tooltip text="Google Keep" position="top">
                            <button
                                onClick={() => {
                                    const isAndroid = /Android/i.test(navigator.userAgent);
                                    if (isAndroid) {
                                        window.location.href = 'intent://keep.google.com#Intent;scheme=https;package=com.google.android.keep;S.browser_fallback_url=https%3A%2F%2Fkeep.google.com;end';
                                    } else {
                                        void openLink('https://keep.google.com', 'Google Keep');
                                    }
                                }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-b from-[#FFBB00] to-[#E5A800] text-white shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <svg className="group-hover:scale-125 transition-transform duration-300 w-6 h-6 sm:w-8 sm:h-8 text-white drop-shadow-sm" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7zm2.85 11.1l-.85.6V16h-4v-2.3l-.85-.6C8.8 12.16 8 10.66 8 9c0-2.21 1.79-4 4-4s4 1.79 4 4c0 1.66-.8 3.16-2.15 4.1z" />
                                </svg>
                            </button>
                        </Tooltip>
                        {renderHideBtn('google-keep', 'Google Keep')}
                    </div>
                )}

                {/* Dialer (Mobile Only Wrapper) */}
                {isVisible('dialer') && (
                    <div className="flex sm:hidden relative group/dockitem">
                        <Tooltip text="Phone / Dialer" position="top">
                            <button
                                onClick={() => {
                                    window.location.href = 'tel:';
                                }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-b from-[#34A853] to-[#2E7D32] text-white shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <svg className="group-hover:scale-125 transition-transform duration-300 w-5 h-5 sm:w-7 sm:h-7 fill-current drop-shadow-sm" viewBox="0 0 24 24">
                                    <path d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z" />
                                </svg>
                            </button>
                        </Tooltip>
                    </div>
                )}

                {/* Gemini (Desktop Only Wrapper) */}
                {isVisible('google-gemini') && (
                    <div className="hidden sm:flex relative group/dockitem">
                        <Tooltip text="Google Gemini" position="top">
                            <button
                                onClick={() => {
                                    const isAndroid = /Android/i.test(navigator.userAgent);
                                    if (isAndroid) {
                                        window.location.href = 'intent://gemini.google.com#Intent;scheme=https;package=com.google.android.apps.bard;S.browser_fallback_url=https%3A%2F%2Fgemini.google.com;end';
                                    } else {
                                        void openLink('https://gemini.google.com', 'Google Gemini');
                                    }
                                }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-[white] text-transparent shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl border border-white/15 cursor-pointer"
                            >
                                <img
                                    src="https://uxwing.com/wp-content/themes/uxwing/download/brands-and-social-media/google-gemini-icon.png"
                                    alt="Google Gemini"
                                    className="rounded-full group-hover:scale-125 transition-transform duration-300 drop-shadow-sm object-contain"
                                />
                            </button>
                        </Tooltip>
                        {renderHideBtn('google-gemini', 'Google Gemini')}
                    </div>
                )}

                {/* WhatsApp */}
                {isVisible('whatsapp') && (
                    <div className="relative group/dockitem">
                        <Tooltip text="WhatsApp" position="top">
                            <button
                                onClick={() => {
                                    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
                                    if (isMobile) {
                                        const isAndroid = /Android/i.test(navigator.userAgent);
                                        if (isAndroid) {
                                            window.location.href = 'whatsapp://send?text=%20';
                                        } else {
                                            window.location.href = 'whatsapp://app';
                                        }
                                    } else {
                                        void openLink('whatsapp://', 'WhatsApp');
                                    }
                                }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-b from-[#25D366] to-[#128C7E] text-white shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <svg className="group-hover:scale-125 transition-transform duration-300 w-6 h-6 sm:w-8 sm:h-8 fill-current drop-shadow-sm" viewBox="0 0 24 24">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                                </svg>
                            </button>
                        </Tooltip>
                        {renderHideBtn('whatsapp', 'WhatsApp')}
                    </div>
                )}

                {/* Telegram */}
                {isVisible('telegram') && (
                    <div className="relative group/dockitem">
                        <Tooltip text="Telegram" position="top">
                            <button
                                onClick={() => { void openLink('tg://', 'Telegram'); }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-[#24A1DE] text-white shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <svg className="group-hover:scale-125 transition-transform duration-300 w-6 h-6 sm:w-8 sm:h-8 fill-current drop-shadow-sm" viewBox="0 0 24 24">
                                    <path d="M9.78 18.65l.28-4.2 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71l-4.17-3.07-2.01 1.94c-.23.23-.42.42-.83.42z" />
                                </svg>
                            </button>
                        </Tooltip>
                        {renderHideBtn('telegram', 'Telegram')}
                    </div>
                )}

                {/* VS Code (Desktop Only Wrapper) */}
                {isVisible('vscode') && (
                    <div className="hidden sm:flex relative group/dockitem">
                        <Tooltip text="VS Code" position="top">
                            <button
                                onClick={() => { void openLink('vscode://', 'VS Code'); }}
                                className="group p-1 relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-[white] text-white shadow-lg transition-all duration-300 hover:scale-[1.2] hover:-translate-y-2 hover:shadow-2xl cursor-pointer"
                            >
                                <img
                                    src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSsJd3F4VZHrGgTPVcvtT9jlIZMAMYGTpUlsSZC2tmyRxXHiFf0WGX1OSqx&s=10"
                                    alt="VS Code Logo"
                                    className="rounded-full group-hover:scale-125 transition-transform duration-300 drop-shadow-sm object-contain"
                                />
                            </button>
                        </Tooltip>
                        {renderHideBtn('vscode', 'VS Code')}
                    </div>
                )}

                {/* Custom Local Installed Apps (Tauri Desktop Only — real 48px cached Windows icons) */}
                {isTauri && customApps.map((app) => {
                    const cachedIcon = iconMap[app.path];
                    return (
                        <div key={app.path} className="hidden sm:flex relative group/custom">
                            <Tooltip text={app.name} position="top">
                                <button
                                    onClick={() => { void launchCustomApp(app); }}
                                    className="relative flex flex-col items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-slate-900/90 border border-white/15 text-sky-200 shadow-lg transition-all duration-300 hover:scale-[1.15] hover:-translate-y-2 hover:shadow-2xl cursor-pointer p-1.5 overflow-hidden"
                                >
                                    {cachedIcon ? (
                                        <img
                                            src={cachedIcon}
                                            alt={app.name}
                                            className="w-8 h-8 sm:w-9 sm:h-9 object-contain pointer-events-none"
                                        />
                                    ) : (
                                        <>
                                            <AppWindow className="w-5 h-5 text-sky-300" />
                                            <span className="text-[7px] leading-tight truncate w-full text-center mt-0.5 text-white/80 font-semibold">
                                                {app.name}
                                            </span>
                                        </>
                                    )}
                                </button>
                            </Tooltip>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveApp(app.path);
                                }}
                                title={`Remove ${app.name}`}
                                className="absolute -top-1.5 -right-1.5 hidden group-hover/custom:flex items-center justify-center w-4 h-4 rounded-full bg-rose-500 text-white shadow cursor-pointer z-20"
                            >
                                <X className="w-2.5 h-2.5" />
                            </button>
                        </div>
                    );
                })}

                {/* Add / Manage Dock Apps button (Tauri Desktop Only, or restore defaults if hidden on web) */}
                {(isTauri || hiddenDefaults.length > 0) && (
                    <div className="hidden sm:flex">
                        <Tooltip text={isTauri ? 'Add / Manage Apps' : 'Restore Default Apps'} position="top">
                            <button
                                type="button"
                                onClick={() => {
                                    if (isTauri) {
                                        void handleOpenPicker();
                                    } else {
                                        restoreDefaultApps();
                                    }
                                }}
                                className="group relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-white/10 hover:bg-white/20 border border-dashed border-white/25 text-white/80 hover:text-white shadow-lg transition-all duration-300 hover:scale-[1.1] hover:-translate-y-1 cursor-pointer"
                            >
                                {isTauri ? <Plus className="w-5 h-5" /> : <RotateCcw className="w-4 h-4" />}
                            </button>
                        </Tooltip>
                    </div>
                )}
            </div>

            {/* Installed Windows Apps Picker Modal (Tauri Only) */}
            {isTauri && pickerOpen && (
                <div className="fixed inset-0 z-[99990] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setPickerOpen(false)}>
                    <div
                        className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0c111d] p-4 text-white shadow-2xl flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <h4 className="text-sm font-bold text-white">Add Windows App Shortcut</h4>
                                <p className="text-[11px] text-white/50">Pick a Start Menu shortcut or browse for an .exe / .lnk file.</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPickerOpen(false)}
                                className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/10 cursor-pointer"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        {hiddenDefaults.length > 0 && (
                            <button
                                type="button"
                                onClick={restoreDefaultApps}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-semibold text-emerald-200 cursor-pointer"
                            >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Restore default apps ({hiddenDefaults.length} hidden)</span>
                            </button>
                        )}

                        <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                                <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search installed apps…"
                                    className="w-full rounded-xl border border-white/15 bg-white/5 pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => { void handleBrowseCustomFile(); }}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 cursor-pointer shrink-0"
                            >
                                <FolderOpen className="w-3.5 h-3.5" />
                                <span>Browse…</span>
                            </button>
                        </div>

                        <div className="max-h-64 overflow-y-auto flex flex-col gap-1 pr-1">
                            {loadingApps ? (
                                <p className="text-xs text-white/50 text-center py-6">Scanning Start Menu shortcuts…</p>
                            ) : filteredInstalled.length === 0 ? (
                                <p className="text-xs text-white/50 text-center py-6">No matching shortcuts found.</p>
                            ) : (
                                filteredInstalled.map((app) => (
                                    <button
                                        key={app.path}
                                        type="button"
                                        onClick={() => handleAddApp(app)}
                                        className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-white/10 transition-colors cursor-pointer"
                                    >
                                        <AppWindow className="w-4 h-4 text-sky-300 shrink-0" />
                                        <div className="min-w-0 flex-1">
                                            <div className="text-xs font-semibold text-white/90 truncate">{app.name}</div>
                                            <div className="text-[10px] text-white/40 truncate">{app.path}</div>
                                        </div>
                                    </button>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
