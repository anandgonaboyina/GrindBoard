'use client';

import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { X, CalendarDays } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';

const DynamicOverlayLeaderboardModal = dynamic(() => import('./OverlayLeaderboardModal'), { ssr: false });
const DynamicNotesManager = dynamic(() => import('@/components/NotesManager'), { ssr: false });
const DynamicTaskManager = dynamic(() => import('@/components/TaskManager'), { ssr: false });
const DynamicTimetable = dynamic(() => import('@/components/Timetable'), { ssr: false });
const DynamicStatsModal = dynamic(() => import('@/components/modals/StatsModal'), { ssr: false });
const DynamicSettingsModal = dynamic(() => import('@/components/SettingsModal'), { ssr: false });

export interface OverlayFullModalsProps {
  isTasksOpen: boolean;
  onCloseTasks: () => void;
  isTimetableOpen: boolean;
  onCloseTimetable: () => void;
  isLeaderboardOpen: boolean;
  onCloseLeaderboard: () => void;
  suppressGlobalModals?: boolean;
}

export default function OverlayFullModals({
  isTasksOpen,
  onCloseTasks,
  isTimetableOpen,
  onCloseTimetable,
  isLeaderboardOpen,
  onCloseLeaderboard,
  suppressGlobalModals = false,
}: OverlayFullModalsProps) {
  const isNotesOpen = useDashboardStore((s) => s.isNotesOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);

  useEffect(() => {
    const anyOpen =
      isTasksOpen ||
      isTimetableOpen ||
      isNotesOpen ||
      isStatsOpen ||
      isSettingsOpen;
    if (!anyOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isTasksOpen) {
        onCloseTasks();
      } else if (isTimetableOpen) {
        onCloseTimetable();
      } else if (isStatsOpen) {
        useDashboardStore.setState({ isStatsOpen: false, viewingFriend: null });
      } else if (isSettingsOpen) {
        useDashboardStore.setState({ isSettingsOpen: false });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isTasksOpen,
    isTimetableOpen,
    isNotesOpen,
    isStatsOpen,
    isSettingsOpen,
    onCloseTasks,
    onCloseTimetable,
  ]);

  const hasFullBackdropModal =
    Boolean(isStatsOpen || isSettingsOpen || isTasksOpen || isTimetableOpen || isLeaderboardOpen);

  return (
    <div
      data-overlay-interactive={hasFullBackdropModal ? 'true' : undefined}
      className={`fixed inset-0 z-[9990] ${hasFullBackdropModal ? 'pointer-events-auto' : 'pointer-events-none'}`}
    >
      {!suppressGlobalModals && isNotesOpen && <DynamicNotesManager />}

      {!suppressGlobalModals && isStatsOpen && <DynamicStatsModal />}

      {!suppressGlobalModals && isSettingsOpen && <DynamicSettingsModal />}

      <DynamicOverlayLeaderboardModal isOpen={isLeaderboardOpen} onClose={onCloseLeaderboard} />

      {isTasksOpen && (
        <div
          data-overlay-interactive="true"
          onClick={onCloseTasks}
          className="fixed inset-0 z-[9990] pointer-events-auto flex items-center justify-center p-1 sm:p-2 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full h-full flex flex-col animate-in zoom-in-95 duration-200"
          >
            <DynamicTaskManager isOverlayModal={true} onClose={onCloseTasks} />
          </div>
        </div>
      )}

      {isTimetableOpen && (
        <div
          data-overlay-interactive="true"
          onClick={onCloseTimetable}
          className="fixed inset-0 z-[9990] pointer-events-auto flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-fit max-w-[95vw] max-h-[90dvh] flex flex-col gap-2 rounded-3xl bg-[#040b1a]/95 border border-sky-400/45 p-3 sm:p-4 shadow-[0_0_60px_rgba(14,165,233,0.22)] animate-in zoom-in-95 duration-200 overflow-auto"
          >
            <div className="flex items-center justify-between px-1 shrink-0">
              <div className="flex items-center gap-2 text-sky-300 text-xs font-black uppercase tracking-widest">
                <CalendarDays className="w-4 h-4 text-sky-400" />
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
    </div>
  );
}
