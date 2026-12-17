'use client';

import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';

declare global {
  interface Window {
    __gbFileDialogActive?: boolean;
  }
}

let filePickerActive = false;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
let listenersAttached = false;

function syncFileDialogFlag(active: boolean) {
  filePickerActive = active;
  if (typeof window !== 'undefined') {
    window.__gbFileDialogActive = active;
  }
  if (isTauriDesktop()) {
    void tauriInvoke('set_file_dialog_active', { active });
  }
}

export function isFilePickerActive(): boolean {
  if (typeof window !== 'undefined' && window.__gbFileDialogActive) return true;
  return filePickerActive;
}

export function markFilePickerOpen(): void {
  if (clearTimer) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  syncFileDialogFlag(true);
}

export function scheduleFilePickerClose(graceMs = 500): void {
  if (clearTimer) {
    clearTimeout(clearTimer);
  }
  clearTimer = setTimeout(() => {
    clearTimer = null;
    syncFileDialogFlag(false);
  }, graceMs);
}

export function ensureGlobalFilePickerListeners(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || listenersAttached) return;
  listenersAttached = true;

  const isFileInputTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    if (el instanceof HTMLInputElement && el.type === 'file') return true;
    const label = el.closest('label');
    if (label) {
      if (label.htmlFor) {
        const linked = document.getElementById(label.htmlFor);
        if (linked instanceof HTMLInputElement && linked.type === 'file') return true;
      }
      if (label.querySelector('input[type="file"]')) return true;
    }
    return false;
  };

  document.addEventListener(
    'click',
    (e) => {
      if (isFileInputTarget(e.target)) {
        markFilePickerOpen();
      }
    },
    true,
  );

  document.addEventListener(
    'change',
    (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'file') {
        scheduleFilePickerClose(550);
      }
    },
    true,
  );

  document.addEventListener(
    'cancel',
    (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'file') {
        scheduleFilePickerClose(550);
      }
    },
    true,
  );

  window.addEventListener('focus', () => {
    if (isFilePickerActive()) {
      scheduleFilePickerClose(450);
    }
  });
}
