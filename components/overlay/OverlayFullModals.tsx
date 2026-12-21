'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { X, CalendarDays } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';
import { ensureGlobalFilePickerListeners, isFilePickerActive } from '@/lib/filePickerGuard';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

const DynamicOverlayLeaderboardModal = dynamic(() => import('./OverlayLeaderboardModal'), { ssr: false });
const DynamicNotesManager = dynamic(() => import('@/components/NotesManager'), { ssr: false });
const DynamicRoadmapManager = dynamic(() => import('@/components/RoadmapManager'), { ssr: false });
const DynamicTaskManager = dynamic(() => import('@/components/TaskManager'), { ssr: false });
const DynamicTimetable = dynamic(() => import('@/components/Timetable'), { ssr: false });
const DynamicStatsModal = dynamic(() => import('@/components/modals/StatsModal'), { ssr: false });
const DynamicSettingsModal = dynamic(() => import('@/components/SettingsModal'), { ssr: false });
const DynamicNewsModal = dynamic(() => import('@/components/NewsModal'), { ssr: false });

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
  const isPlansOpen = useDashboardStore((s) => s.isPlansOpen);
  const isStatsOpen = useDashboardStore((s) => s.isStatsOpen);
  const isSettingsOpen = useDashboardStore((s) => s.isSettingsOpen);
  const isNewsOpen = useDashboardStore((s) => s.isNewsOpen);
  const isTauri = typeof window !== 'undefined' && isTauriDesktop();

  useEffect(() => {
    ensureGlobalFilePickerListeners();
  }, []);

  useEffect(() => {
    const anyOpen =
      isTasksOpen ||
      isTimetableOpen ||
      isNotesOpen ||
      isPlansOpen ||
      isStatsOpen ||
      isSettingsOpen ||
      isNewsOpen;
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
      } else if (isNewsOpen) {
        useDashboardStore.setState({ isNewsOpen: false });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isTasksOpen,
    isTimetableOpen,
    isNotesOpen,
    isPlansOpen,
    isStatsOpen,
    isSettingsOpen,
    isNewsOpen,
    onCloseTasks,
    onCloseTimetable,
  ]);

  const tasksCardRef = useRef<HTMLDivElement>(null);
  const timetableCardRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile(768);

  const getTaskBounds = () => {
    if (typeof window === 'undefined') return { w: 1280, h: 800 };
    const isOv = window.location.pathname.startsWith('/overlay');
    if (isOv) {
      return {
        w: Math.max(window.innerWidth, window.screen?.availWidth || 1440),
        h: Math.max(window.innerHeight, window.screen?.availHeight || 900),
      };
    }
    return { w: window.innerWidth, h: window.innerHeight };
  };

  const clampTaskPos = (x: number, y: number, cardW = 440, cardH = 520) => {
    const { w, h } = getTaskBounds();
    return {
      x: Math.max(8, Math.min(Math.max(8, w - cardW - 8), Math.round(x))),
      y: Math.max(8, Math.min(Math.max(8, h - cardH - 8), Math.round(y))),
    };
  };

  const [taskPos, setTaskPos] = useState<{ x: number; y: number }>(() => {
    const { w, h } =
      typeof window !== 'undefined'
        ? {
            w: Math.max(window.innerWidth, window.screen?.availWidth || 1280),
            h: Math.max(window.innerHeight, window.screen?.availHeight || 800),
          }
        : { w: 1280, h: 800 };
    const fallback = {
      x: Math.max(8, Math.round((w - Math.min(Math.round(w * 0.92), 440)) / 2)),
      y: Math.max(8, Math.round((h - Math.min(Math.round(h * 0.72), 540)) / 2)),
    };
    if (typeof window === 'undefined') return fallback;
    try {
      const raw = localStorage.getItem('grindboard_taskmanager_widget_pos');
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return {
            x: Math.max(8, Math.min(Math.max(8, w - 448), Math.round(parsed.x))),
            y: Math.max(8, Math.min(Math.max(8, h - 240), Math.round(parsed.y))),
          };
        }
      }
    } catch {}
    return fallback;
  });
  const taskPosRef = useRef(taskPos);
  taskPosRef.current = taskPos;
  const taskDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    capturedEl: HTMLElement | null;
    pointerId: number;
  } | null>(null);

  useEffect(() => {
    const setOverlayDragActive = (active: boolean) => {
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
        window.dispatchEvent(
          new CustomEvent('grindboard-notes-drag-state', { detail: { active } }),
        );
      }
    };

    const onMove = (e: PointerEvent) => {
      const act = taskDragRef.current;
      if (!act || !tasksCardRef.current) return;
      const rect = tasksCardRef.current.getBoundingClientRect();
      const next = clampTaskPos(
        act.origX + (e.clientX - act.startClientX),
        act.origY + (e.clientY - act.startClientY),
        rect.width || 440,
        rect.height || 520,
      );
      setTaskPos(next);
    };
    const onUp = () => {
      const act = taskDragRef.current;
      if (!act) return;
      taskDragRef.current = null;
      if (act.capturedEl) {
        try {
          act.capturedEl.releasePointerCapture(act.pointerId);
        } catch {}
      }
      if (taskPosRef.current) {
        try {
          localStorage.setItem('grindboard_taskmanager_widget_pos', JSON.stringify(taskPosRef.current));
        } catch {}
      }
      setOverlayDragActive(false);
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
        window.dispatchEvent(new CustomEvent('grindboard-overlay-rects-dirty'));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      if (taskDragRef.current) {
        taskDragRef.current = null;
        setOverlayDragActive(false);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, []);

  const handleTaskWidgetDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMobile) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button, input, textarea, select')) return;
    if (!tasksCardRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    const rect = tasksCardRef.current.getBoundingClientRect();
    taskDragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: taskPos.x ?? rect.left,
      origY: taskPos.y ?? rect.top,
      capturedEl: el,
      pointerId: e.pointerId,
    };
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
      window.dispatchEvent(
        new CustomEvent('grindboard-notes-drag-state', { detail: { active: true } }),
      );
    }
  };

  useEffect(() => {
    if (!isTasksOpen && !isTimetableOpen) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      if (isFilePickerActive()) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('[data-portal-modal="true"]') ||
        target.closest('[data-confirmation-modal="true"]') ||
        target.closest('[data-companion-trigger="true"]')
      ) {
        return;
      }
      if (isTasksOpen && tasksCardRef.current && !tasksCardRef.current.contains(target)) {
        onCloseTasks();
      }
      if (isTimetableOpen && timetableCardRef.current && !timetableCardRef.current.contains(target)) {
        onCloseTimetable();
      }
    };
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [isTasksOpen, isTimetableOpen, onCloseTasks, onCloseTimetable]);

  return (
    <div className="fixed inset-0 z-[9990] pointer-events-none">
      {!suppressGlobalModals && isNotesOpen && <DynamicNotesManager />}

      {!suppressGlobalModals && isPlansOpen && <DynamicRoadmapManager />}

      {!suppressGlobalModals && isStatsOpen && <DynamicStatsModal />}

      {!suppressGlobalModals && isSettingsOpen && <DynamicSettingsModal />}

      {!suppressGlobalModals && isNewsOpen && <DynamicNewsModal />}

      <DynamicOverlayLeaderboardModal isOpen={isLeaderboardOpen} onClose={onCloseLeaderboard} />

      {isTasksOpen && (
        <div className={`fixed inset-0 z-[9990] pointer-events-none ${isMobile ? 'flex items-center justify-center p-2 sm:p-4' : ''}`}>
          <div
            ref={tasksCardRef}
            data-overlay-interactive="true"
            onClick={(e) => e.stopPropagation()}
            style={
              !isMobile
                ? {
                    left: taskPos.x,
                    top: taskPos.y,
                  }
                : undefined
            }
            className={`pointer-events-auto ${!isMobile ? 'fixed' : 'relative'} w-[min(92vw,440px)] max-w-[440px] max-h-[82dvh] flex flex-col`}
          >
            <DynamicTaskManager
              isOverlayModal={true}
              onClose={onCloseTasks}
              onDragHandlePointerDown={!isMobile ? handleTaskWidgetDragStart : undefined}
            />
          </div>
        </div>
      )}

      {isTimetableOpen && (
        <div className="fixed inset-0 z-[9990] pointer-events-none bg-transparent flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div
            ref={timetableCardRef}
            data-overlay-interactive="true"
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto relative w-fit max-w-[95vw] max-h-[90dvh] flex flex-col gap-2 rounded-3xl bg-[#040b1a]/95 border border-sky-400/45 ring-1 ring-sky-400/15 p-3 sm:p-4 animate-in zoom-in-95 duration-200 overflow-auto"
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
