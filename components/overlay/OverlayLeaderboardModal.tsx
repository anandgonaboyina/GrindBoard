'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Trophy, X } from 'lucide-react';

const DynamicLeaderboardTab = dynamic(
  () => import('@/components/settings/connectTabSections/LeaderboardTab'),
  { ssr: false },
);

export default function OverlayLeaderboardModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [selectedImageOverlay, setSelectedImageOverlay] = useState<{
    url: string;
    title: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedImageOverlay) {
        setSelectedImageOverlay(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, selectedImageOverlay, onClose]);

  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || selectedImageOverlay) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (cardRef.current?.contains(target)) return;
      if (target.closest('[data-portal-modal="true"]') || target.closest('[data-companion-trigger="true"]')) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => document.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [isOpen, selectedImageOverlay, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9990] pointer-events-none bg-transparent flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
      <div
        ref={cardRef}
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className="pointer-events-auto relative w-full max-w-4xl h-[84dvh] rounded-2xl border border-amber-400/45 bg-[#040b1a]/95 backdrop-blur-2xl text-white shadow-[0_0_60px_rgba(245,158,11,0.22)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#051026]/80 shrink-0">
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
            onClick={onClose}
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
          className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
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
  );
}
