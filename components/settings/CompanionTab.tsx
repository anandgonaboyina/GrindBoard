'use client';

import React, { useState } from 'react';
import { Palette, Sparkles } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { AVAILABLE_GRINDBOT_CHARACTERS, getCompanionMeta } from '@/lib/grindBotCharacters';
import { CompanionPickerModal } from '@/components/GrindBotSystemViews';
import GrindBotAvatar from '@/components/GrindBotAvatar';
import { useCompanionOverlayLayout } from '@/lib/desktopOverlay';

export default React.memo(function CompanionTab() {
  const [isCompanionPickerOpen, setIsCompanionPickerOpen] = useState(false);
  const {
    showGrindBot,
    setShowGrindBot,
    grindBotSkin,
    grindBotDesktopSize,
    setGrindBotDesktopSize,
    grindBotMobileSize,
    setGrindBotMobileSize,
    grindBotClickMode,
    setGrindBotClickMode,
    setGrindBotDesktopPos,
    setGrindBotLocked,
  } = useDashboardStore();

  const [companionLayout, updateCompanionLayout] = useCompanionOverlayLayout();
  const activeCompanionMeta = getCompanionMeta(grindBotSkin);

  return (
    <div className="flex flex-col gap-3 md:gap-4 text-white">
      <div className="flex flex-col gap-2.5 p-3 rounded-xl bg-gradient-to-r from-sky-900/25 to-indigo-900/15 border border-sky-400/25 shadow-sm">
        <h4 className="text-[10px] md:text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-1.5 px-1 pb-1.5 border-b border-white/10">
          <Sparkles className="w-3.5 h-3.5" /> Companion
        </h4>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-400/25 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="flex flex-col min-w-0">
              <h4 className="text-[11px] md:text-xs font-bold text-sky-200 break-words">
                GrindBot Quest Companion
              </h4>
              <p className="text-[9px] md:text-[10px] text-white/55 leading-snug mt-0.5 break-words">
                Animated companion with Solo Leveling quest system, live today&apos;s rank, and daily/weekday/spaced targets.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowGrindBot(!showGrindBot)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${showGrindBot ? 'bg-sky-500' : 'bg-white/20'}`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${showGrindBot ? 'translate-x-4.5' : 'translate-x-1'}`}
            />
          </button>
        </div>

        {showGrindBot && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <GrindBotAvatar skin={activeCompanionMeta.id} mood="focused" size={44} showEmote={false} />
              <div className="flex flex-col min-w-0">
                <span className="text-[11px] text-white/90 font-bold truncate">
                  {activeCompanionMeta.name}
                </span>
                <span className="text-[9.5px] text-sky-300/80 truncate">
                  {activeCompanionMeta.series} · {AVAILABLE_GRINDBOT_CHARACTERS.length} Studio Sprites
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsCompanionPickerOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/45 text-sky-100 text-[10.5px] font-bold flex items-center gap-1.5 cursor-pointer transition-all shrink-0"
            >
              <Palette className="w-3.5 h-3.5 text-sky-300" />
              <span>Choose Companion</span>
            </button>
          </div>
        )}

        {showGrindBot && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2.5 border-t border-white/10">
            <div className="bg-black/30 border border-white/10 rounded-lg p-2 flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-white/75 font-bold">Desktop Companion Size</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-black text-sky-300">{grindBotDesktopSize || 96}px</span>
                  {(grindBotDesktopSize || 96) !== 96 && (
                    <button
                      type="button"
                      onClick={() => setGrindBotDesktopSize(96)}
                      className="text-[8.5px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white/75 cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={56}
                max={150}
                step={2}
                value={grindBotDesktopSize || 96}
                onChange={(e) => setGrindBotDesktopSize(Number(e.target.value))}
                className="w-full accent-sky-400 cursor-pointer h-1.5"
              />
            </div>

            <div className="bg-black/30 border border-white/10 rounded-lg p-2 flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-white/75 font-bold">Mobile Companion Size</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-black text-emerald-300">{grindBotMobileSize || 76}px</span>
                  {(grindBotMobileSize || 76) !== 76 && (
                    <button
                      type="button"
                      onClick={() => setGrindBotMobileSize(76)}
                      className="text-[8.5px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white/75 cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={48}
                max={120}
                step={2}
                value={grindBotMobileSize || 76}
                onChange={(e) => setGrindBotMobileSize(Number(e.target.value))}
                className="w-full accent-emerald-400 cursor-pointer h-1.5"
              />
            </div>
          </div>
        )}

        {showGrindBot && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-white/10">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] text-white/80 font-bold">Click Behavior Mapping</span>
              <span className="text-[8.5px] text-white/45">
                Swap what Left-Click and Right-Click open on the Companion (dragging never triggers either).
              </span>
            </div>
            <div className="flex items-center gap-1 bg-black/30 p-0.5 rounded-lg border border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setGrindBotClickMode('default')}
                className={`px-2 py-1 rounded-md text-[9.5px] font-bold transition-colors cursor-pointer ${
                  (grindBotClickMode ?? 'default') === 'default'
                    ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                    : 'text-white/55 hover:text-white border border-transparent'
                }`}
              >
                L: System · R: Menu
              </button>
              <button
                type="button"
                onClick={() => setGrindBotClickMode('swapped')}
                className={`px-2 py-1 rounded-md text-[9.5px] font-bold transition-colors cursor-pointer ${
                  grindBotClickMode === 'swapped'
                    ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                    : 'text-white/55 hover:text-white border border-transparent'
                }`}
              >
                L: Menu · R: System
              </button>
            </div>
          </div>
        )}

        {showGrindBot && (
          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] text-white/80 font-bold">Quote &amp; Idle Time Overlay</span>
              <span className="text-[8.5px] text-white/45">
                Configure intervals, display duration, cooldowns &amp; custom quotes inside Quote Settings.
              </span>
            </div>
            <button
              type="button"
              onClick={() => useDashboardStore.setState({ settingsActiveTab: 'quotes' })}
              className="px-2.5 py-1 rounded-md text-[9.5px] font-bold bg-pink-500/15 hover:bg-pink-500/25 border border-pink-400/40 text-pink-200 shrink-0 cursor-pointer transition-colors"
            >
              Open Quote Settings
            </button>
          </div>
        )}

        {showGrindBot && (
          <div className="hidden sm:flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
            <div className="flex flex-col">
              <span className="text-[10px] text-white/75 font-bold">Companion Position</span>
              <span className="text-[8.5px] text-white/45">
                Drag companion directly anywhere to move.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(companionLayout.x !== null || companionLayout.y !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    updateCompanionLayout({ x: null, y: null, locked: false });
                    setGrindBotDesktopPos(null);
                    setGrindBotLocked(false);
                  }}
                  className="px-2 py-1 rounded-md text-[9.5px] font-bold bg-white/5 hover:bg-white/10 border border-white/15 text-white/70 hover:text-white cursor-pointer transition-all"
                >
                  Reset Pos
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <CompanionPickerModal
        isOpen={isCompanionPickerOpen}
        onClose={() => setIsCompanionPickerOpen(false)}
      />
    </div>
  );
});
