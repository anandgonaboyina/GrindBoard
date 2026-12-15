'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Trophy, X, CalendarDays } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';

const DynamicNotesManager = dynamic(() => import('@/components/NotesManager'), { ssr: false });
const DynamicTaskManager = dynamic(() => import('@/components/TaskManager'), { ssr: false });
const DynamicTimetable = dynamic(() => import('@/components/Timetable'), { ssr: false });
const DynamicStatsModal = dynamic(() => import('@/components/modals/StatsModal'), { ssr: false });
const DynamicSettingsModal = dynamic(() => import('@/components/SettingsModal'), { ssr: false });
const DynamicLeaderboardTab = dynamic(
  () => import('@/components/settings/connectTabSections/LeaderboardTab'),
  { ssr: false },
);

export interface OverlayFullModalsProps {
  isTasksOpen: boolean;
  onCloseTasks: () => void;
  isTimetableOpen: boolean;
  onCloseTimetable: () => void;
  isLeaderboardOpen: boolean;
  onCloseLeaderboard: () => void;
}

export default function OverlayFullModals({
  isTasksOpen,
  onCloseTasks,
  isTimetableOpen,
  onCloseTimetable,
  isLeaderboardOpen,
  onCloseLeaderboard,
}: OverlayFullModalsProps) {
  const isNotesOpen = useDashboardStore((s) => s.isNotesOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);

  const [selectedImageOverlay, setSelectedImageOverlay] = useState<{
    url: string;
    title: string;
  } | null>(null);

  useEffect(() => {
    if (!isTasksOpen && !isTimetableOpen && !isLeaderboardOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedImageOverlay) {
        setSelectedImageOverlay(null);
      } else if (isLeaderboardOpen) {
        onCloseLeaderboard();
      } else if (isTasksOpen) {
        onCloseTasks();
      } else if (isTimetableOpen) {
        onCloseTimetable();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isTasksOpen,
    isTimetableOpen,
    isLeaderboardOpen,
    selectedImageOverlay,
    onCloseTasks,
    onCloseTimetable,
    onCloseLeaderboard,
  ]);

  return (
    <>
      {isNotesOpen && <DynamicNotesManager />}

      {isStatsOpen && <DynamicStatsModal />}

      {isSettingsOpen && <DynamicSettingsModal />}

      {isTasksOpen && (
        <div
          data-overlay-interactive="true"
          onClick={onCloseTasks}
          className="fixed inset-0 z-[9990] pointer-events-auto bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-3xl h-[84dvh] flex flex-col animate-in zoom-in-95 duration-200"
          >
            <button
              type="button"
              onClick={onCloseTasks}
              aria-label="Close Task Manager"
              className="absolute top-3 right-3 z-50 p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white cursor-pointer transition-all active:scale-95"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
            <DynamicTaskManager isOverlayModal={true} />
          </div>
        </div>
      )}

      {isTimetableOpen && (
        <div
          data-overlay-interactive="true"
          onClick={onCloseTimetable}
          className="fixed inset-0 z-[9990] pointer-events-auto bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-fit max-w-[95vw] max-h-[90dvh] flex flex-col gap-2 rounded-3xl bg-[#070b14]/90 border border-white/10 p-3 sm:p-4 shadow-[0_24px_64px_rgba(0,0,0,0.75)] animate-in zoom-in-95 duration-200 overflow-auto"
          >
            <div className="flex items-center justify-between px-1 shrink-0">
              <div className="flex items-center gap-2 text-violet-300 text-xs font-black uppercase tracking-widest">
                <CalendarDays className="w-4 h-4 text-violet-400" />
                <span>Timetable</span>
              </div>
              <button
                type="button"
                onClick={onCloseTimetable}
                aria-label="Close Timetable"
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white cursor-pointer transition-all active:scale-95"
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <DynamicTimetable />
          </div>
        </div>
      )}

      {isLeaderboardOpen && (
        <div
          data-overlay-interactive="true"
          onClick={onCloseLeaderboard}
          className="fixed inset-0 z-[9990] pointer-events-auto bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-4xl h-[84dvh] rounded-2xl border border-amber-400/35 bg-[#050b18]/95 backdrop-blur-2xl text-white shadow-[0_0_60px_rgba(245,158,11,0.2)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/40 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-amber-500/20 border border-amber-400/35 text-amber-300">
                  <Trophy className="w-4 h-4" />
                </div>
                <div className="flex flex-col">
                  <span className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">
                    GrindBoard Leaderboard
                  </span>
                  <span className="text-[10px] text-white/50">
                    Live focus rankings across active players
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseLeaderboard}
                aria-label="Close Leaderboard"
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white cursor-pointer transition-all active:scale-95"
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden p-3 sm:p-4 flex flex-col">
              <DynamicLeaderboardTab
                setSelectedImageOverlay={setSelectedImageOverlay}
                isActive={true}
              />
            </div>
          </div>

          {selectedImageOverlay && (
            <div
              onClick={(e) => {
                e.stopPropagation();
                setSelectedImageOverlay(null);
              }}
              className="fixed inset-0 z-[10000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="relative max-w-lg w-full rounded-2xl border border-white/15 bg-slate-950 p-3 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-white/90 truncate">
                    {selectedImageOverlay.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedImageOverlay(null)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <img
                  src={selectedImageOverlay.url}
                  alt={selectedImageOverlay.title}
                  className="w-full max-h-[70dvh] object-contain rounded-xl"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
