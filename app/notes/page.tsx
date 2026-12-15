'use client';

import React, { useEffect } from 'react';
import NotesManager from '@/components/NotesManager';
import { useNoteStore } from '@/store/noteStore';

export default function NotesStandaloneRoutePage() {
  useEffect(() => {
    document.documentElement.classList.add('tauri-overlay-transparent');
    document.body.classList.add('tauri-overlay-transparent');
    void useNoteStore.persist.rehydrate();

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'notes-storage') {
        void useNoteStore.persist.rehydrate();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  return <NotesManager isStandaloneWindow />;
}
