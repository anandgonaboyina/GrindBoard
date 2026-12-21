'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  X,
  Download,
  Sparkles,
  Monitor,
  CheckCircle2,
  Layers,
  Cpu,
} from 'lucide-react';

export interface WallpaperTutorialStep {
  step: number;
  title: string;
  image: string;
  badge: string;
  description: string;
}

export const DESKTOP_INSTALLER_EXE_URL =
  process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL ||
  'https://github.com/anandgonaboyina/GrindBoard/releases/latest/download/GrindBoard-Setup.exe';
export const DESKTOP_INSTALLER_MSI_URL =
  'https://github.com/anandgonaboyina/GrindBoard/releases/latest';

export const WALLPAPER_TUTORIAL_STEPS: WallpaperTutorialStep[] = [
  {
    step: 1,
    title: '1. Download & Run GrindBoard Wallpaper (.exe)',
    image: '/icon-512x512.png',
    badge: 'Step 1 of 3',
    description:
      'Click "Download .exe" below and run GrindBoard-Setup.exe (or pick the installer from GitHub Releases). No third-party wallpaper host is needed—GrindBoard embeds directly into your Windows 10/11 desktop behind your icons and starts automatically with Windows.',
  },
  {
    step: 2,
    title: '2. Pin Floating Top Pill & Companion Over Any App',
    image: '/companions/orb.png',
    badge: 'Step 2 of 3',
    description:
      'Open Settings -> Preferences -> Desktop Overlay Widgets to enable the centered expandable Top Pill and GrindBot Companion above other apps with zero title bars. Drag Companion anywhere directly, click for [ System ], click Rank for Leaderboard, or right-click for Notes, Tasks, Timetable, Stats & Settings.',
  },
  {
    step: 3,
    title: '3. Ultra-Low Idle GPU, Timer Audio & System Tray',
    image: '/wallpapers/naruto.webp',
    badge: 'Step 3 of 3',
    description:
      'When another app covers your desktop, video wallpapers and heavy blur pause automatically while wall-clock timers, interval chimes, and Idle Focus Nudge keep working. Use the GrindBoard System Tray icon anytime to toggle Wallpaper Mode, Floating Widgets, or Reload.',
  },
];

interface WallpaperTutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialStep?: number;
}

export default function WallpaperTutorialModal({
  isOpen,
  onClose,
  initialStep = 0,
}: WallpaperTutorialModalProps) {
  const [activeStepIndex, setActiveStepIndex] = useState(initialStep);

  if (!isOpen) return null;

  const currentStepData = WALLPAPER_TUTORIAL_STEPS[activeStepIndex] || WALLPAPER_TUTORIAL_STEPS[0];
  const isFirst = activeStepIndex === 0;
  const isLast = activeStepIndex === WALLPAPER_TUTORIAL_STEPS.length - 1;

  const handlePrev = () => {
    if (!isFirst) setActiveStepIndex((prev) => prev - 1);
  };

  const handleNext = () => {
    if (!isLast) setActiveStepIndex((prev) => prev + 1);
  };

  const modalContent = (
    <div
      data-portal-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 bg-transparent z-[99995] pointer-events-auto flex items-center justify-center p-3 sm:p-5 select-none animate-in fade-in duration-200"
    >
      <div className="relative z-[100000] bg-[#071022] border border-sky-400/40 ring-1 ring-sky-400/15 rounded-3xl max-w-2xl w-full p-4 sm:p-6 flex flex-col gap-3.5 max-h-[92vh] overflow-y-auto custom-scrollbar text-white">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-300 shrink-0 shadow-[0_0_15px_rgba(56,189,248,0.28)]">
              <Monitor className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black tracking-widest text-sky-300 uppercase bg-sky-500/15 border border-sky-400/30 px-2 py-0.5 rounded-full">
                  Windows 10 / 11 · {currentStepData.badge}
                </span>
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white truncate mt-0.5">
                {currentStepData.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 bg-white/10 hover:bg-red-500/30 text-white/70 hover:text-red-300 border border-white/10 rounded-xl transition-all active:scale-95 cursor-pointer shrink-0"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Visual Showcase + Highlights */}
        <div className="relative bg-[#040a16] border border-white/10 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-4 shadow-inner">
          <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-gradient-to-br from-sky-500/20 to-indigo-500/15 border border-sky-400/30 flex items-center justify-center p-2 shrink-0 shadow-lg">
            <img
              src={currentStepData.image}
              alt={currentStepData.title}
              className="w-full h-full object-contain rounded-xl"
            />
          </div>

          <div className="flex-1 flex flex-col gap-2 text-xs text-white/85 leading-relaxed">
            <div className="flex items-center gap-1.5 text-sky-300 font-bold text-xs sm:text-sm">
              <Sparkles size={14} className="text-amber-400 shrink-0" />
              <span>Direct GrindBoard PC Wallpaper Workspace</span>
            </div>
            <p className="text-white/75 text-xs sm:text-[13px] leading-relaxed">
              {currentStepData.description}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] text-sky-200">
                <Layers size={11} className="text-sky-400" /> Floating Top Pill &amp; Companion
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] text-emerald-200">
                <Cpu size={11} className="text-emerald-400" /> Auto-Pause When Covered
              </span>
            </div>
          </div>
        </div>

        {/* Dots Navigation */}
        <div className="flex items-center justify-center gap-1.5 py-0.5">
          {WALLPAPER_TUTORIAL_STEPS.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setActiveStepIndex(idx)}
              className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                idx === activeStepIndex
                  ? 'w-7 bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.8)]'
                  : 'w-2 bg-white/20 hover:bg-white/50'
              }`}
              title={`Step ${idx + 1}`}
            />
          ))}
        </div>

        {/* Footer Actions: Stable Direct Downloads + Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/10">
          <div className="flex items-center gap-2">
            <a
              href={DESKTOP_INSTALLER_EXE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white rounded-xl text-xs font-black shadow-lg shadow-sky-500/25 active:scale-95 transition-all cursor-pointer"
            >
              <Download size={14} />
              <span>Download .exe</span>
            </a>
            <a
              href={DESKTOP_INSTALLER_MSI_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-2.5 py-2 bg-white/5 hover:bg-white/10 border border-white/15 text-sky-200 hover:text-white rounded-xl text-[11px] font-bold transition-all cursor-pointer"
              title="All Windows Releases on GitHub"
            >
              <Download size={12} />
              <span>Releases</span>
            </a>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrev}
              disabled={isFirst}
              className={`flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-white/10 transition-all ${
                isFirst
                  ? 'opacity-40 cursor-not-allowed text-white/40'
                  : 'text-white hover:bg-white/10 cursor-pointer'
              }`}
            >
              <ChevronLeft size={14} />
              <span>Back</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl font-black text-xs shadow-lg shadow-emerald-500/25 active:scale-95 transition-all cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>Done</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNext}
                className="flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 border border-white/15 text-white rounded-xl font-bold text-xs active:scale-95 transition-all cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
