'use client';

import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Lock, Unlock, RotateCcw, Clock, X } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { useIsMobile } from '@/hooks';

export default function DraggableClock({ children }: { children: React.ReactNode }) {
  const {
    clockOffsets,
    updateClockOffset,
    resetClockOffset,
    lockedWidgets,
    toggleWidgetLock,
    is24HourClock,
    toggle24HourClock,
    isTimetableOpen,
    widgetZIndices,
    bringToFront,
    wallpaper,
    currentBgSrc,
    customDesktopWallpapers,
    activeDesktopCustomIndex,
    customMobileWallpapers,
    activeMobileCustomIndex,
    showClock,
    isHidden,
    hideConfig: baseHideConfig,
    mobileHideConfig,
  } = useDashboardStore();

  const isMobile = useIsMobile(769);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [menuCoords, setMenuCoords] = useState<{ x: number; y: number } | null>(null);

  const startPos = useRef({ x: 0, y: 0 });
  const startOffset = useRef({ x: 0, y: 0 });
  const latestPos = useRef({ x: 0, y: 0 });
  const dragScaleRef = useRef(1);
  const wasDraggedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const backdropPointerDownRef = useRef(false);

  const isClockLocked = lockedWidgets.includes('clock');
  const hideConfig = isMobile ? mobileHideConfig : baseHideConfig;
  const clockVisible = showClock && (!isHidden || !hideConfig.clock);

  // Match VideoBackground logic perfectly for active source
  let activeBgSrc = isMobile ? '/wallpapers/defaultWallpaper2.jpeg' : (currentBgSrc || wallpaper || '/wallpapers/naruto.webp');
  if (isMobile && activeMobileCustomIndex !== null && customMobileWallpapers[activeMobileCustomIndex]) {
    activeBgSrc = customMobileWallpapers[activeMobileCustomIndex];
  } else if (!isMobile && activeDesktopCustomIndex !== null && customDesktopWallpapers[activeDesktopCustomIndex]) {
    activeBgSrc = customDesktopWallpapers[activeDesktopCustomIndex];
  }

  // Sync with store when background changes
  useEffect(() => {
    if (isDragging) return;
    if (activeBgSrc && clockOffsets[activeBgSrc]) {
      setPosition(clockOffsets[activeBgSrc]);
      latestPos.current = clockOffsets[activeBgSrc];
    } else {
      setPosition({ x: 0, y: 0 });
      latestPos.current = { x: 0, y: 0 };
    }
  }, [activeBgSrc, clockOffsets, isDragging]);

  const openClockMenu = (clientX?: number, clientY?: number) => {
    if (typeof window === 'undefined') return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    const rawX = clientX ?? (rect ? rect.left + rect.width / 2 : window.innerWidth / 2);
    const rawY = clientY ?? (rect ? rect.bottom - 12 : window.innerHeight / 2);
    const menuW = 230;
    const menuH = 175;
    setMenuCoords({
      x: Math.max(16, Math.min(window.innerWidth - menuW - 16, rawX - menuW / 2)),
      y: Math.max(16, Math.min(window.innerHeight - menuH - 16, rawY)),
    });
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleWindowMove = (e: PointerEvent) => {
      const dxRaw = e.clientX - startPos.current.x;
      const dyRaw = e.clientY - startPos.current.y;
      if (Math.hypot(dxRaw, dyRaw) > 4) {
        wasDraggedRef.current = true;
      }
      const scale = dragScaleRef.current || 1;
      const newPos = {
        x: Math.round(startOffset.current.x + dxRaw / scale),
        y: Math.round(startOffset.current.y + dyRaw / scale),
      };
      setPosition(newPos);
      latestPos.current = newPos;
    };

    const handleWindowEnd = () => {
      const dragged = wasDraggedRef.current;
      setIsDragging(false);

      if (dragged) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
        if (activeBgSrc) {
          updateClockOffset(activeBgSrc, latestPos.current.x, latestPos.current.y);
        }
      } else {
        toggle24HourClock();
      }
      wasDraggedRef.current = false;
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowEnd);
    window.addEventListener('pointercancel', handleWindowEnd);
    window.addEventListener('blur', handleWindowEnd);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowEnd);
      window.removeEventListener('pointercancel', handleWindowEnd);
      window.removeEventListener('blur', handleWindowEnd);
    };
  }, [isDragging, activeBgSrc, updateClockOffset, toggle24HourClock]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.currentTarget && !e.currentTarget.contains(e.target as Node)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    bringToFront('clock');

    if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('.no-drag')) {
      return;
    }

    wasDraggedRef.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
    startOffset.current = { ...latestPos.current };

    if (isClockLocked) {
      return;
    }

    if (wrapperRef.current && wrapperRef.current.offsetWidth > 0) {
      const rect = wrapperRef.current.getBoundingClientRect();
      const measuredScale = rect.width / wrapperRef.current.offsetWidth;
      dragScaleRef.current = measuredScale > 0.25 && measuredScale < 4 ? measuredScale : 1;
    } else {
      dragScaleRef.current = 1;
    }

    e.preventDefault();
    setIsDragging(true);
  };

  const handleLockedClick = (e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!isClockLocked) return;
    if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('.no-drag')) {
      return;
    }
    toggle24HourClock();
  };

  if (!clockVisible) {
    return <>{children}</>;
  }

  const hasMovedOffset = position.x !== 0 || position.y !== 0;

  return (
    <>
      <div
        ref={wrapperRef}
        className={`relative inline-block w-fit h-fit p-8 pointer-events-auto outline-none focus:outline-none transition-transform ${
          !isDragging ? 'duration-300' : 'duration-0'
        } ${isClockLocked ? 'cursor-pointer' : 'cursor-move'} group`}
        style={{
          transform: isTimetableOpen ? 'none' : `translate(${position.x}px, ${position.y}px)`,
          zIndex: widgetZIndices?.['clock'] || 50,
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
        onPointerDown={handlePointerDown}
        onClick={handleLockedClick}
        onContextMenu={(e) => {
          if (e.currentTarget && !e.currentTarget.contains(e.target as Node)) return;
          e.preventDefault();
          openClockMenu(e.clientX, e.clientY);
        }}
        title={isClockLocked ? 'Click to toggle 12/24h • Right-click for Clock Options' : 'Drag to move clock • Click to toggle 12/24h • Right-click for Clock Options'}
      >
        {isDragging && !isClockLocked && (
          <div className="absolute inset-0 border-2 border-dashed border-sky-400/60 bg-sky-500/5 rounded-3xl pointer-events-none" />
        )}

        <div className="relative pointer-events-auto">{children}</div>
      </div>

      {/* Long-Press / Right-Click Clock Quick Menu */}
      {menuCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9998] bg-transparent touch-none"
            onPointerDown={(e) => {
              backdropPointerDownRef.current = e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (!backdropPointerDownRef.current) return;
              backdropPointerDownRef.current = false;
              if (e.target === e.currentTarget) setMenuCoords(null);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (backdropPointerDownRef.current) {
                backdropPointerDownRef.current = false;
                setMenuCoords(null);
              }
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ left: menuCoords.x, top: menuCoords.y }}
              className="fixed w-[230px] rounded-2xl border border-white/15 ring-1 ring-white/10 bg-slate-950/96 p-2 text-white flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between px-2 py-1 border-b border-white/10 mb-0.5">
                <span className="text-[10px] font-black uppercase tracking-widest text-sky-300 flex items-center gap-1.5">
                  <Clock className="w-3 h-3" /> Clock Options
                </span>
                <button
                  type="button"
                  onClick={() => setMenuCoords(null)}
                  className="p-0.5 rounded-md text-white/50 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  toggleWidgetLock('clock');
                  setMenuCoords(null);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  isClockLocked
                    ? 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/30'
                    : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40'
                }`}
              >
                <span className="flex items-center gap-2">
                  {isClockLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  {isClockLocked ? 'Unlock Position (Move)' : 'Lock Position'}
                </span>
              </button>

              <button
                type="button"
                disabled={!hasMovedOffset}
                onClick={() => {
                  if (activeBgSrc) resetClockOffset(activeBgSrc);
                  setPosition({ x: 0, y: 0 });
                  setMenuCoords(null);
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  hasMovedOffset
                    ? 'hover:bg-rose-500/20 text-rose-200 cursor-pointer'
                    : 'text-white/30 cursor-not-allowed'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Default Position</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggle24HourClock();
                  setMenuCoords(null);
                }}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold text-white/85 hover:bg-white/10 transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-indigo-300" />
                  <span>Time Format</span>
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-indigo-200 font-mono">
                  {is24HourClock ? '24h' : '12h'}
                </span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
