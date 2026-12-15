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
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);
  const wasDraggedRef = useRef(false);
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
    if (activeBgSrc && clockOffsets[activeBgSrc]) {
      setPosition(clockOffsets[activeBgSrc]);
      latestPos.current = clockOffsets[activeBgSrc];
    } else {
      setPosition({ x: 0, y: 0 });
      latestPos.current = { x: 0, y: 0 };
    }
  }, [activeBgSrc, clockOffsets]);

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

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

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.currentTarget && !e.currentTarget.contains(e.target as Node)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    bringToFront('clock');

    if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('.no-drag')) {
      return;
    }

    clearLongPress();
    longPressFiredRef.current = false;
    wasDraggedRef.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
    startOffset.current = { ...position };
    latestPos.current = { ...position };

    if (!isClockLocked) {
      e.preventDefault();
      setIsDragging(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* ignore synthetic events */
      }
    }

    const cx = e.clientX;
    const cy = e.clientY;
    longPressTimerRef.current = setTimeout(() => {
      if (!wasDraggedRef.current) {
        longPressFiredRef.current = true;
        setIsDragging(false);
        openClockMenu(cx, cy);
      }
    }, 420);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const dx = e.clientX - startPos.current.x;
    const dy = e.clientY - startPos.current.y;

    if (Math.hypot(dx, dy) > 6) {
      clearLongPress();
    }

    if (!isDragging || isClockLocked) return;

    if (Math.hypot(dx, dy) > 5) {
      wasDraggedRef.current = true;
    }

    const newPos = {
      x: startOffset.current.x + dx,
      y: startOffset.current.y + dy,
    };
    setPosition(newPos);
    latestPos.current = newPos;
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    clearLongPress();
    const wasDraggingNow = isDragging;
    setIsDragging(false);

    try {
      if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }

    if (e.currentTarget && !e.currentTarget.contains(e.target as Node)) {
      return;
    }

    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }

    if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('.no-drag')) {
      return;
    }

    const dx = Math.abs(e.clientX - startPos.current.x);
    const dy = Math.abs(e.clientY - startPos.current.y);

    if (dx < 5 && dy < 5) {
      // Short click without dragging: toggle 12/24 hour format
      toggle24HourClock();
    } else if (wasDraggingNow && !isClockLocked && activeBgSrc) {
      updateClockOffset(activeBgSrc, latestPos.current.x, latestPos.current.y);
    }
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
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onContextMenu={(e) => {
          if (e.currentTarget && !e.currentTarget.contains(e.target as Node)) return;
          e.preventDefault();
          openClockMenu(e.clientX, e.clientY);
        }}
        title={isClockLocked ? 'Tap to toggle 12/24h • Hold (or right-click) for Lock & Reset menu' : 'Drag to move clock • Hold (or right-click) to Lock'}
      >
        {!isClockLocked && (
          <>
            <div
              className={`absolute inset-0 border-2 border-dashed border-sky-400/50 bg-sky-500/5 rounded-3xl transition-opacity pointer-events-none ${
                isDragging ? 'opacity-100' : 'opacity-65 group-hover:opacity-100'
              }`}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleWidgetLock('clock');
              }}
              className="no-drag absolute top-2 right-2 z-20 flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black shadow-lg cursor-pointer transition-all"
              title="Lock Clock Position"
            >
              <Unlock className="w-3 h-3" />
              <span>Drag • Lock</span>
            </button>
          </>
        )}

        <div className="relative pointer-events-auto">{children}</div>
      </div>

      {/* Long-Press / Right-Click Clock Quick Menu */}
      {menuCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9998] bg-black/25 backdrop-blur-[1px] touch-none"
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
              className="fixed w-[230px] rounded-2xl border border-white/15 bg-slate-950/92 backdrop-blur-xl p-2 shadow-[0_18px_45px_rgba(0,0,0,0.65)] text-white flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150"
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
