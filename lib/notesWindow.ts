'use client';

import { useEffect, useRef, useState } from 'react';

export interface NotesWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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

/**
 * Shared desktop/overlay floating window controller:
 * drag-to-move, edge/corner resize, localStorage persistence, and
 * Windows-style drag-to-top-edge maximize + drag-down restore.
 */
export function useFloatingNotesWindow(storageKey: string, isStandaloneWindow = false) {
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false,
  );
  const isOverlayRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay');
  const isMobileModal = isMobileViewport && !isStandaloneWindow && !isOverlayRoute;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snapMaximizeHint, setSnapMaximizeHint] = useState(false);
  const snapMaximizeHintRef = useRef(false);
  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;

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
    mode: 'drag' | 'resize-r' | 'resize-b' | 'resize-br';
    startScreenX: number;
    startScreenY: number;
    startClientX: number;
    startClientY: number;
    startRect: NotesWindowRect;
    startedFullscreen: boolean;
    capturedEl: HTMLElement | null;
    pointerId: number;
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
      const act = interactionRef.current;
      if (!act) return;
      const dx = isStandaloneWindow ? e.screenX - act.startScreenX : e.clientX - act.startClientX;
      const dy = isStandaloneWindow ? e.screenY - act.startScreenY : e.clientY - act.startClientY;
      const s = act.startRect;
      if (act.mode === 'drag') {
        if (act.startedFullscreen) {
          if (dy < 16) return;
          const { w, h } = getBoundsContainer();
          const curX = isStandaloneWindow ? e.screenX : e.clientX;
          const curY = isStandaloneWindow ? e.screenY : e.clientY;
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
          setSnapMaximizeHint(false);
          snapMaximizeHintRef.current = false;
          applyFloatingRect(restoredRect, false, false);
          return;
        }
        const curY = isStandaloneWindow ? e.screenY : e.clientY;
        const nextY = s.y + dy;
        const nearTop = curY <= 44 || (nextY <= 10 && dy <= -24);
        if (snapMaximizeHintRef.current !== nearTop) {
          snapMaximizeHintRef.current = nearTop;
          setSnapMaximizeHint(nearTop);
        }
        applyFloatingRect({ ...s, x: s.x + dx, y: nextY }, false, false);
      } else {
        const nextW = act.mode === 'resize-b' ? s.width : s.width + dx;
        const nextH = act.mode === 'resize-r' ? s.height : s.height + dy;
        applyFloatingRect({ ...s, width: nextW, height: nextH }, false, false);
      }
    };
    const onPointerUp = () => {
      const act = interactionRef.current;
      if (!act) return;
      interactionRef.current = null;
      if (act.capturedEl) {
        try {
          act.capturedEl.releasePointerCapture(act.pointerId);
        } catch {}
      }
      if (snapMaximizeHintRef.current) {
        snapMaximizeHintRef.current = false;
        setSnapMaximizeHint(false);
        setIsFullscreen(true);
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
    mode: 'drag' | 'resize-r' | 'resize-b' | 'resize-br',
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
      startRect: windowRectRef.current,
      startedFullscreen: isFullscreenRef.current,
      capturedEl: el,
      pointerId: e.pointerId,
    };
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/overlay')) {
      window.dispatchEvent(new CustomEvent('grindboard-notes-drag-state', { detail: { active: true } }));
    }
  };

  const applyQuickSize = (preset: 'S' | 'M' | 'L') => {
    setIsFullscreen(false);
    const dims =
      preset === 'S'
        ? { width: 540, height: 460 }
        : preset === 'M'
          ? { width: 840, height: 600 }
          : { width: 1080, height: 740 };
    applyFloatingRect({ ...windowRectRef.current, ...dims }, true);
  };

  return {
    isMobileModal,
    isFullscreen,
    setIsFullscreen,
    snapMaximizeHint,
    windowRect,
    windowRectRef,
    startWindowInteraction,
    applyQuickSize,
    saveCurrentRect: () => saveNotesRect(windowRectRef.current, storageKey),
  };
}
