'use client';

import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

export interface NotesWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const NOTES_RECT_STORAGE_KEY = 'grindboard_notes_window_rect';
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

export function readSavedNotesRect(availW?: number, availH?: number): NotesWindowRect {
  const vw = availW ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const vh = availH ?? (typeof window !== 'undefined' ? window.innerHeight : 800);
  if (typeof window === 'undefined') return getDefaultNotesRect(vw, vh);
  try {
    const raw = localStorage.getItem(NOTES_RECT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotesWindowRect>;
      return clampNotesRect(parsed, vw, vh);
    }
  } catch {}
  return getDefaultNotesRect(vw, vh);
}

export function saveNotesRect(rect: NotesWindowRect): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(NOTES_RECT_STORAGE_KEY, JSON.stringify(rect));
  } catch {}
}

export function openStandaloneNotesWindow(): boolean {
  if (!isTauriDesktop()) return false;
  const rect = readSavedNotesRect(
    typeof window !== 'undefined' ? window.screen?.availWidth || window.innerWidth : 1440,
    typeof window !== 'undefined' ? window.screen?.availHeight || window.innerHeight : 900,
  );
  void tauriInvoke('open_notes_window', {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
  return true;
}

export function toggleStandaloneNotesWindow(): boolean {
  if (!isTauriDesktop()) return false;
  const rect = readSavedNotesRect(
    typeof window !== 'undefined' ? window.screen?.availWidth || window.innerWidth : 1440,
    typeof window !== 'undefined' ? window.screen?.availHeight || window.innerHeight : 900,
  );
  void tauriInvoke('toggle_notes_window', {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
  return true;
}
