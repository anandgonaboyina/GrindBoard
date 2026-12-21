'use client';

import React, { useEffect } from 'react';
import NotesManager from '@/components/NotesManager';
import { useNoteStore } from '@/store/noteStore';
import { useDashboardStore } from '@/store/dashboardStore';
import {
  isTauriDesktop,
  pickSharedOverlayModalsState,
  tauriInvoke,
  writeSharedOverlayModalsState,
} from '@/lib/desktopOverlay';

export default function NotesStandaloneRoutePage() {
  useEffect(() => {
    document.documentElement.classList.add('tauri-overlay-transparent');
    document.body.classList.add('tauri-overlay-transparent');
    useDashboardStore.setState({ isNotesOpen: true });
    void useNoteStore.persist.rehydrate();

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'notes-storage') {
        void useNoteStore.persist.rehydrate();
      }
    };
    window.addEventListener('storage', onStorage);

    const unsub = useDashboardStore.subscribe((state, prev) => {
      if (prev.isNotesOpen && !state.isNotesOpen && isTauriDesktop()) {
        writeSharedOverlayModalsState(pickSharedOverlayModalsState(state), 'overlay');
        void tauriInvoke('close_notes_window').catch(() => {});
      }
    });

    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  return <NotesManager isStandaloneWindow />;
}
