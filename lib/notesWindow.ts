'use client';

import { useEffect, useRef, useState } from 'react';

export interface NotesWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type NotesDockSide = 'left' | 'right';
export interface NotesDockState {
  side: NotesDockSide;
  y: number;
}
export type NotesSnapHint = 'maximize' | 'snap-left' | 'snap-right' | 'dock-left' | 'dock-right' | null;

export const NOTES_RECT_STORAGE_KEY = 'grindboard_notes_window_rect';
export const ROADMAP_NOTES_RECT_STORAGE_KEY = 'grindboard_roadmap_notes_window_rect';
export const MIN_NOTES_WIDTH = 380;
export const MIN_NOTES_HEIGHT = 320;

export function getDefaultNotesRect(availW = 1280, availH = 800): NotesWindowRect {
  const width = Math.min(880, Math.max(MIN_NOTES_WIDTH, Math.round(availW * 0.68)));
  const height = Math.min(640, Math.max(MIN_NOTES_HEIGHT, Math.round(availH * 0.78)));
  const x = Math.max(12, Math.round((availW - width) / 2));
  const y = Math.max(12, Math.round((availH - height) / 2));
  return { x, y, width, height };
}

export function clampNotesRect(rect: Partial<NotesWindowRect>, availW: number, availH: number): NotesWindowRect {
  const maxW = Math.max(MIN_NOTES_WIDTH, availW - 16);
  const maxH = Math.max(MIN_NOTES_HEIGHT, availH - 16);
  const width = Math.min(maxW, Math.max(MIN_NOTES_WIDTH, Math.round(Number(rect.width) || 860)));
  const height = Math.min(maxH, Math.max(MIN_NOTES_HEIGHT, Math.round(Number(rect.height) || 620)));
  const maxX = Math.max(8, availW - width - 8);
  const maxY = Math.max(8, availH - height - 8);
  const x = Math.min(maxX, Math.max(8, Math.round(typeof rect.x === 'number' ? rect.x : (availW - width) / 2)));
  const y = Math.min(maxY, Math.max(8, Math.round(typeof rect.y === 'number' ? rect.y : (availH - height) / 2)));
  return { x, y, width, height };
}

export function readSavedNotesRect(
  availW?: number,
  availH?: number,
  storageKey = NOTES_RECT_STORAGE_KEY,
): NotesWindowRect {
  const vw = availW ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const vh = availH ?? (typeof window !== 'undefined' ? window.innerHeight : 800);
  if (typeof window === 'undefined') return getDefaultNotesRect(vw, vh);
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotesWindowRect>;
      return clampNotesRect(parsed, vw, vh);
    }
  } catch {}
  return getDefaultNotesRect(vw, vh);
}

export function saveNotesRect(
  rect: NotesWindowRect,
  storageKey = NOTES_RECT_STORAGE_KEY,
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(rect));
  } catch {}
}

export function clampDockY(y: number, availH = 800): number {
  const maxY = Math.max(76, availH - 96);
  return Math.max(72, Math.min(maxY, Math.round(y)));
}

export function readSavedDockState(storageKey: string, availH?: number): NotesDockState | null {
  if (typeof window === 'undefined') return null;
  const vh = availH ?? (window.innerHeight || 800);
  try {
    const raw = localStorage.getItem(`${storageKey}_dock`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NotesDockState>;
    if (parsed.side === 'left' || parsed.side === 'right') {
      return {
        side: parsed.side,
        y: clampDockY(typeof parsed.y === 'number' ? parsed.y : Math.round(vh / 2), vh),
      };
    }
  } catch {}
  return null;
}

export function saveDockState(dock: NotesDockState | null, storageKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (dock) {
      localStorage.setItem(`${storageKey}_dock`, JSON.stringify(dock));
    } else {
      localStorage.removeItem(`${storageKey}_dock`);
    }
  } catch {}
}

/**
 * Shared desktop/overlay floating window controller:
 * drag-to-move, edge/corner resize, localStorage persistence,
 * Windows-style drag-to-top-edge snap maximize + drag-down restore,
 * and Android-style left/right side-edge bubble docking.
 */
export function useFloatingNotesWindow(storageKey: string, isStandaloneWindow = false) {
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false,
  );
  const isOverlayRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay');
  const isMobileModal = isMobileViewport && !isStandaloneWindow && !isOverlayRoute;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snapHint, setSnapHint] = useState<NotesSnapHint>(null);
  const snapHintRef = useRef<NotesSnapHint>(null);
  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;

  const [dockState, setDockStateRaw] = useState<NotesDockState | null>(() =>
    readSavedDockState(storageKey),
  );
  const dockStateRef = useRef<NotesDockState | null>(dockState);
  dockStateRef.current = dockState;

  const updateDockState = (next: NotesDockState | null) => {
    dockStateRef.current = next;
    setDockStateRaw(next);
    saveDockState(next, storageKey);
    if (typeof window !== 'undefined') {
      const tauri = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: any) => Promise<any> } }).__TAURI_INTERNALS__;
      if (tauri?.invoke && (window.location.pathname.startsWith('/overlay') || window.location.pathname.startsWith('/notes'))) {
        void tauri.invoke('set_overlay_notes_minimized', { minimized: next !== null }).catch(() => {});
      }
      if (window.location.pathname.startsWith('/overlay')) {
        requestAnimationFrame(() => {
          window.dispatchEvent(new CustomEvent('grindboard-overlay-rects-dirty'));
        });
      }
    }
  };

  const [windowRect, setWindowRect] = useState<NotesWindowRect>(() => {
    const isOv =
      typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay');
    return readSavedNotesRect(
      (isStandaloneWindow || isOv) && typeof window !== 'undefined'
        ? window.screen?.availWidth || window.innerWidth
        : undefined,
      (isStandaloneWindow || isOv) && typeof window !== 'undefined'
        ? window.screen?.availHeight || window.innerHeight
        : undefined,
      storageKey,
    );
  });
  const windowRectRef = useRef<NotesWindowRect>(windowRect);
  windowRectRef.current = windowRect;

  const interactionRef = useRef<{
    mode:
      | 'drag'
      | 'resize-n'
      | 'resize-s'
      | 'resize-e'
      | 'resize-w'
      | 'resize-ne'
      | 'resize-nw'
      | 'resize-se'
      | 'resize-sw'
      | 'resize-r'
      | 'resize-b'
      | 'resize-br';
    startScreenX: number;
    startScreenY: number;
    startClientX: number;
    startClientY: number;
    lastCurY: number;
    startRect: NotesWindowRect;
    startedFullscreen: boolean;
    capturedEl: HTMLElement | null;
    pointerId: number;
  } | null>(null);

  const bubbleDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startY: number;
    side: NotesDockSide;
    moved: boolean;
    capturedEl: HTMLElement | null;
  } | null>(null);

  const getBoundsContainer = () => {
    if (typeof window === 'undefined') return { w: 1280, h: 800 };
    const isOv = window.location.pathname.startsWith('/overlay');
    if (isStandaloneWindow || isOv) {
      return {
        w: Math.max(window.innerWidth, window.screen?.availWidth || 1440),
        h: Math.max(window.innerHeight, window.screen?.availHeight || 900),
      };
    }
    return { w: window.innerWidth, h: window.innerHeight };
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const { w, h } = getBoundsContainer();
    setWindowRect(readSavedNotesRect(w, h, storageKey));
    const savedDock = readSavedDockState(storageKey, h);
    dockStateRef.current = savedDock;
    setDockStateRaw(savedDock);
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
      const id = requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent('grindboard-overlay-rects-dirty'));
      });
      return () => cancelAnimationFrame(id);
    }
  }, [isStandaloneWindow, storageKey]);

  const applyFloatingRect = (next: NotesWindowRect, persist = true, notifyOverlay = true) => {
    const { w, h } = getBoundsContainer();
    const clamped = clampNotesRect(next, w, h);
    setWindowRect(clamped);
    if (persist) saveNotesRect(clamped, storageKey);
    if (
      notifyOverlay &&
      typeof window !== 'undefined' &&
      window.location.pathname.startsWith('/overlay')
    ) {
      window.dispatchEvent(new CustomEvent('grindboard-overlay-rects-dirty'));
    }
  };

  useEffect(() => {
    const emitDragState = (active: boolean) => {
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
        window.dispatchEvent(new CustomEvent('grindboard-notes-drag-state', { detail: { active } }));
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      const bDrag = bubbleDragRef.current;
      if (bDrag) {
        const dx = e.clientX - bDrag.startClientX;
        const dy = e.clientY - bDrag.startClientY;
        if (!bDrag.moved && Math.hypot(dx, dy) > 5) {
          bDrag.moved = true;
        }
        if (bDrag.moved) {
          const pulledInward =
            (bDrag.side === 'left' && dx > 64) ||
            (bDrag.side === 'right' && dx < -64);
          if (pulledInward) {
            bubbleDragRef.current = null;
            if (bDrag.capturedEl) {
              try {
                bDrag.capturedEl.releasePointerCapture(bDrag.pointerId);
              } catch {}
            }
            updateDockState(null);
            emitDragState(false);
            return;
          }
          const { h } = getBoundsContainer();
          const nextDock: NotesDockState = {
            side: bDrag.side,
            y: clampDockY(bDrag.startY + dy, h),
          };
          dockStateRef.current = nextDock;
          setDockStateRaw(nextDock);
        }
        return;
      }

      const act = interactionRef.current;
      if (!act) return;
      const dx = isStandaloneWindow ? e.screenX - act.startScreenX : e.clientX - act.startClientX;
      const dy = isStandaloneWindow ? e.screenY - act.startScreenY : e.clientY - act.startClientY;
      const s = act.startRect;
      if (act.mode === 'drag') {
        const curX = isStandaloneWindow ? e.screenX : e.clientX;
        const curY = isStandaloneWindow ? e.screenY : e.clientY;
        act.lastCurY = curY;
        if (act.startedFullscreen) {
          if (dy < 16) return;
          const { w, h } = getBoundsContainer();
          const restoredRect = clampNotesRect(
            {
              width: s.width,
              height: s.height,
              x: curX - Math.round(s.width / 2),
              y: Math.max(8, curY - 12),
            },
            w,
            h,
          );
          act.startedFullscreen = false;
          act.startRect = restoredRect;
          act.startScreenX = e.screenX;
          act.startScreenY = e.screenY;
          act.startClientX = e.clientX;
          act.startClientY = e.clientY;
          setIsFullscreen(false);
          setSnapHint(null);
          snapHintRef.current = null;
          applyFloatingRect(restoredRect, false, false);
          return;
        }
        const { w: boundsW } = getBoundsContainer();
        const nextX = s.x + dx;
        const nextY = s.y + dy;
        const dragDist = Math.hypot(dx, dy);
        // Require active drag >= 6px before snap/maximize preview can ever trigger
        let nextSnap: NotesSnapHint = null;
        if (dragDist >= 6) {
          if (curY <= 44 || (nextY <= 10 && dy <= -24)) {
            nextSnap = 'maximize';
          } else if (curX <= 48 || (nextX <= 10 && dx <= -24)) {
            nextSnap = 'snap-left';
          } else if (curX >= boundsW - 48 || (nextX + s.width >= boundsW - 10 && dx >= 24)) {
            nextSnap = 'snap-right';
          }
        }
        if (snapHintRef.current !== nextSnap) {
          snapHintRef.current = nextSnap;
          setSnapHint(nextSnap);
        }
        applyFloatingRect({ ...s, x: nextX, y: nextY }, false, false);
      } else {
        const { w: boundsW, h: boundsH } = getBoundsContainer();
        const maxW = Math.max(MIN_NOTES_WIDTH, boundsW - 16);
        const maxH = Math.max(MIN_NOTES_HEIGHT, boundsH - 16);
        const m = act.mode;
        let nextX = s.x;
        let nextY = s.y;
        let nextW = s.width;
        let nextH = s.height;

        if (m === 'resize-e' || m === 'resize-r' || m === 'resize-ne' || m === 'resize-se' || m === 'resize-br') {
          nextW = Math.min(maxW, Math.max(MIN_NOTES_WIDTH, s.width + dx));
        }
        if (m === 'resize-w' || m === 'resize-nw' || m === 'resize-sw') {
          const rightEdge = s.x + s.width;
          nextW = Math.min(maxW, Math.max(MIN_NOTES_WIDTH, s.width - dx));
          nextX = Math.max(8, rightEdge - nextW);
        }
        if (m === 'resize-s' || m === 'resize-b' || m === 'resize-se' || m === 'resize-sw' || m === 'resize-br') {
          nextH = Math.min(maxH, Math.max(MIN_NOTES_HEIGHT, s.height + dy));
        }
        if (m === 'resize-n' || m === 'resize-nw' || m === 'resize-ne') {
          const bottomEdge = s.y + s.height;
          nextH = Math.min(maxH, Math.max(MIN_NOTES_HEIGHT, s.height - dy));
          nextY = Math.max(8, bottomEdge - nextH);
        }
        applyFloatingRect({ x: nextX, y: nextY, width: nextW, height: nextH }, false, false);
      }
    };
    const onPointerUp = () => {
      const bDrag = bubbleDragRef.current;
      if (bDrag) {
        bubbleDragRef.current = null;
        if (bDrag.capturedEl) {
          try {
            bDrag.capturedEl.releasePointerCapture(bDrag.pointerId);
          } catch {}
        }
        if (!bDrag.moved) {
          updateDockState(null);
        } else if (dockStateRef.current) {
          saveDockState(dockStateRef.current, storageKey);
        }
        emitDragState(false);
        return;
      }

      const act = interactionRef.current;
      if (!act) return;
      interactionRef.current = null;
      if (act.capturedEl) {
        try {
          act.capturedEl.releasePointerCapture(act.pointerId);
        } catch {}
      }
      const chosenSnap = snapHintRef.current;
      snapHintRef.current = null;
      setSnapHint(null);
      if (chosenSnap === 'maximize') {
        updateDockState(null);
        setIsFullscreen(true);
      } else if (chosenSnap === 'snap-left' || chosenSnap === 'snap-right') {
        // Side-drag snaps cleanly to left/right half (never edge-drag-to-minimize)
        const { w, h } = getBoundsContainer();
        const halfW = Math.max(MIN_NOTES_WIDTH, Math.floor((w - 24) / 2));
        updateDockState(null);
        setIsFullscreen(false);
        applyFloatingRect(
          {
            x: chosenSnap === 'snap-left' ? 8 : Math.max(8, w - halfW - 8),
            y: 8,
            width: halfW,
            height: Math.max(MIN_NOTES_HEIGHT, h - 16),
          },
          true,
        );
      } else {
        saveNotesRect(windowRectRef.current, storageKey);
      }
      emitDragState(false);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('blur', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', onPointerUp);
    };
  }, [isStandaloneWindow, storageKey]);

  const startWindowInteraction = (
    mode:
      | 'drag'
      | 'resize-n'
      | 'resize-s'
      | 'resize-e'
      | 'resize-w'
      | 'resize-ne'
      | 'resize-nw'
      | 'resize-se'
      | 'resize-sw'
      | 'resize-r'
      | 'resize-b'
      | 'resize-br',
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (isMobileModal) return;
    if (isFullscreenRef.current && mode !== 'drag') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (mode === 'drag') {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, input, textarea, select, [data-no-drag="true"]')) {
        return;
      }
    }
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    interactionRef.current = {
      mode,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastCurY: isStandaloneWindow ? e.screenY : e.clientY,
      startRect: windowRectRef.current,
      startedFullscreen: isFullscreenRef.current,
      capturedEl: el,
      pointerId: e.pointerId,
    };
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
      window.dispatchEvent(new CustomEvent('grindboard-notes-drag-state', { detail: { active: true } }));
    }
  };

  const startBubbleInteraction = (e: React.PointerEvent<HTMLElement>) => {
    if (isMobileModal || !dockStateRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button[data-no-drag="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    bubbleDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startY: dockStateRef.current.y,
      side: dockStateRef.current.side,
      moved: false,
      capturedEl: el,
    };
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
      window.dispatchEvent(new CustomEvent('grindboard-notes-drag-state', { detail: { active: true } }));
    }
  };

  const applyQuickSize = (preset: 'S' | 'M' | 'L') => {
    setIsFullscreen(false);
    updateDockState(null);
    const dims =
      preset === 'S'
        ? { width: 540, height: 460 }
        : preset === 'M'
          ? { width: 840, height: 600 }
          : { width: 1080, height: 740 };
    applyFloatingRect({ ...windowRectRef.current, ...dims }, true);
  };

  useEffect(() => {
    const onResize = () => {
      const { w, h } = getBoundsContainer();
      setWindowRect((prev) => clampNotesRect(prev, w, h));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isStandaloneWindow]);

  const restoreFromDock = () => {
    const { w, h } = getBoundsContainer();
    setWindowRect(readSavedNotesRect(w, h, storageKey));
    updateDockState(null);
  };

  const minimizeToDock = (side: NotesDockSide = 'right') => {
    const { h } = getBoundsContainer();
    saveNotesRect(windowRectRef.current, storageKey);
    setIsFullscreen(false);
    updateDockState({
      side,
      y: clampDockY(Math.round(h / 2) - 24, h),
    });
  };

  return {
    isMobileModal,
    isFullscreen,
    setIsFullscreen,
    snapHint,
    snapMaximizeHint: snapHint === 'maximize',
    dockState,
    setDockState: updateDockState,
    restoreFromDock,
    minimizeToDock,
    windowRect,
    windowRectRef,
    startWindowInteraction,
    startBubbleInteraction,
    applyQuickSize,
    saveCurrentRect: () => saveNotesRect(windowRectRef.current, storageKey),
  };
}
