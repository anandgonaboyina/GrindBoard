'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Dices, Sparkles, User, X } from 'lucide-react';
import GrindBotAvatar from '@/components/GrindBotAvatar';
import {
  AVAILABLE_GRINDBOT_CHARACTERS,
  getCompanionMeta,
} from '@/lib/grindBotCharacters';
import { launchDemoSession } from '@/lib/demoSeed';
import type { GrindCompanionSkin } from '@/store/dashboardStore/types';
import { useDashboardStore } from '@/store/dashboardStore';
import { useTaskStore } from '@/store/taskStore';
import { useNoteStore } from '@/store/noteStore';
import { useTimetableStore } from '@/store/timetableStore';
import { useSettingsStore } from '@/store/settingsStore';
import { preloadWallpaperSource } from '@/hooks';

interface DemoEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLaunched: () => void;
}

function pickRandomSkin(excludeId?: string): GrindCompanionSkin {
  const pool =
    excludeId && AVAILABLE_GRINDBOT_CHARACTERS.length > 1
      ? AVAILABLE_GRINDBOT_CHARACTERS.filter((c) => c.id !== excludeId)
      : AVAILABLE_GRINDBOT_CHARACTERS;
  const chosen = pool[Math.floor(Math.random() * pool.length)] || AVAILABLE_GRINDBOT_CHARACTERS[0];
  return (chosen?.id || 'naruto') as GrindCompanionSkin;
}

export default function DemoEntryModal({
  isOpen,
  onClose,
  onLaunched,
}: DemoEntryModalProps) {
  const [mounted, setMounted] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [selectedSkin, setSelectedSkin] = useState<GrindCompanionSkin>(() => pickRandomSkin());
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedSkin(pickRandomSkin());
    setLaunching(false);
    preloadWallpaperSource('/wallpapers/naruto.webp');
    preloadWallpaperSource('/wallpapers/defaultWallpaper2.jpeg');

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!mounted || !isOpen) return null;

  const activeCompanion = getCompanionMeta(selectedSkin);

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (launching) return;
    setLaunching(true);

    const seed = launchDemoSession(displayName, selectedSkin);
    useDashboardStore.setState({
      ...seed.dashboardState,
      isDemoMode: true,
      demoDisplayName: seed.displayName,
      demoExpiresAt: seed.demoExpiresAt,
    } as any);
    useTaskStore.setState(seed.tasksState as any);
    useNoteStore.setState(seed.notesState as any);
    useTimetableStore.setState(seed.timetableState as any);
    useSettingsStore.setState(seed.settingsState as any);

    onLaunched();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-entry-title"
      className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-6 bg-slate-950/85 backdrop-blur-md animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[480px] max-h-[92dvh] overflow-y-auto custom-scrollbar rounded-3xl bg-slate-900/95 border border-slate-800 shadow-[0_30px_90px_rgba(0,0,0,0.85)] p-5 sm:p-7 text-slate-100 animate-in zoom-in-95 duration-150"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/70 to-transparent" />

        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-mono font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>25-Min Ephemeral Sandbox</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live demo setup"
            className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-700/80 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleLaunch} className="space-y-5">
          <div>
            <h2
              id="demo-entry-title"
              className="text-xl sm:text-2xl font-bold tracking-tight text-white"
            >
              Launch Your Live Demo
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-400">
              Zero signup required. Instant local workspace with real live leaderboard rankings.
            </p>
          </div>

          {/* Display Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="demo-display-name"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-300"
            >
              Display Name
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="demo-display-name"
                type="text"
                autoFocus
                maxLength={28}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Enter your name... (default: Guest Grinder)"
                className="w-full bg-slate-950/90 border border-slate-800 focus:border-sky-400 rounded-xl py-3 pl-10 pr-4 text-sm text-white placeholder:text-slate-500 outline-none transition-colors"
              />
            </div>
          </div>

          {/* Companion Picker Strip */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Companion Hero
                </span>
                <span className="text-xs font-semibold text-sky-400">
                  {activeCompanion.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSkin(pickRandomSkin(selectedSkin))}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-white px-2.5 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5 text-sky-400" />
                <span>Shuffle</span>
              </button>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-2 custom-scrollbar">
              {AVAILABLE_GRINDBOT_CHARACTERS.map((char) => {
                const selected = selectedSkin === char.id;
                return (
                  <button
                    key={char.id}
                    type="button"
                    onClick={() => setSelectedSkin(char.id)}
                    style={
                      selected
                        ? {
                            borderColor: char.accentHex,
                            boxShadow: `0 0 18px ${char.glowRgba}`,
                          }
                        : undefined
                    }
                    className={`shrink-0 w-[78px] py-2 px-1.5 rounded-2xl border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      selected
                        ? 'bg-slate-800/90 text-white'
                        : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <GrindBotAvatar
                      skin={char.id}
                      mood="focused"
                      size={44}
                      showEmote={false}
                    />
                    <span className="text-[10.5px] font-semibold truncate w-full text-center">
                      {char.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={launching}
            className="w-full py-3.5 rounded-xl text-sm font-bold bg-sky-400 hover:bg-sky-300 text-slate-950 flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(56,189,248,0.3)] transition-all cursor-pointer active:scale-[0.99] disabled:opacity-60"
          >
            <span>{launching ? 'Launching Sandbox...' : 'Launch Demo'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
