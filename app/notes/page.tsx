'use client';

import React, { useEffect } from 'react';
import NotesManager from '@/components/NotesManager';

export default function NotesStandaloneRoutePage() {
  useEffect(() => {
    document.documentElement.classList.add('tauri-overlay-transparent');
    document.body.classList.add('tauri-overlay-transparent');
    return () => {
      document.documentElement.classList.remove('tauri-overlay-transparent');
      document.body.classList.remove('tauri-overlay-transparent');
    };
  }, []);

  return <NotesManager isStandaloneWindow />;
}
