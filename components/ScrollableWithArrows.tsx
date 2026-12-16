'use client';

import { useState, useEffect, useRef } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';
import { useIsLivelyWallpaper } from '@/lib/desktopOverlay';

interface ScrollableWithArrowsProps {
  children: React.ReactNode;
  className?: string;
  hideArrows?: boolean;
  downArrowOffset?: string;
  persistKey?: string;
  dragScrollMode?: boolean;
  enableRightClickDrag?: boolean;
}

export default function ScrollableWithArrows({ children, className = '', hideArrows = false, downArrowOffset = 'bottom-0', persistKey, dragScrollMode = false, enableRightClickDrag = false }: ScrollableWithArrowsProps) {
  const isLivelyHost = useIsLivelyWallpaper();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  // Drag to scroll refs
  const isDragging = useRef(false);
  const hasMoved = useRef(false);
  const startY = useRef(0);
  const startScrollTop = useRef(0);
  const dragMode = useRef<'content' | 'scrollbar'>('content');
  const dragButton = useRef<number>(0);
  const suppressContextMenu = useRef(false);

  useEffect(() => {
    if (persistKey && scrollRef.current) {
      const saved = sessionStorage.getItem(persistKey);
      if (saved) {
        requestAnimationFrame(() => {
          if (scrollRef.current) {
            scrollRef.current.scrollTop = parseInt(saved, 10);
            checkScroll();
          }
        });
      }
    }
  }, [persistKey]);

  const checkScroll = () => {
    if (scrollRef.current) {
      const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
      setCanScrollUp(scrollTop > 0);
      setCanScrollDown(Math.ceil(scrollTop + clientHeight) < scrollHeight);
      if (persistKey) {
        sessionStorage.setItem(persistKey, scrollTop.toString());
      }
    }
  };

  const scrollBy = (direction: 'up' | 'down') => {
    if (scrollRef.current) {
      scrollRef.current.scrollBy({ top: direction === 'up' ? -150 : 150, behavior: 'smooth' });
    }
  };

  const scrollRafRef = useRef<number | null>(null);
  const scrollStartTimeout = useRef<NodeJS.Timeout | null>(null);

  const stopArrowScroll = () => {
    if (scrollStartTimeout.current) {
      clearTimeout(scrollStartTimeout.current);
      scrollStartTimeout.current = null;
    }
    if (scrollRafRef.current) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  };

  const handleArrowPointerDown = (direction: 'up' | 'down', e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stopArrowScroll();
    scrollBy(direction);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (err) { }

    scrollStartTimeout.current = setTimeout(() => {
      const scrollStep = () => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop += direction === 'up' ? -20 : 20;
          checkScroll();
        }
        scrollRafRef.current = requestAnimationFrame(scrollStep);
      };
      scrollRafRef.current = requestAnimationFrame(scrollStep);
    }, 300);
  };

  const handleArrowPointerUpOrLeave = (e?: React.PointerEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (err) { }
    }
    stopArrowScroll();
  };

  const releaseDragLocks = () => {
    isDragging.current = false;
    hasMoved.current = false;
    if (scrollRef.current) {
      scrollRef.current.style.cursor = '';
      scrollRef.current.style.userSelect = '';
    }
  };

  useEffect(() => {
    const handleGlobalPointerUp = () => {
      stopArrowScroll();
      releaseDragLocks();
    };
    
    // Globally catch releases to ensure neither arrows nor dragging gets stuck
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', handleGlobalPointerUp);
    
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('pointercancel', handleGlobalPointerUp);
      stopArrowScroll();
      releaseDragLocks();
    };
  }, []);

  useEffect(() => {
    const timeout = setTimeout(checkScroll, 100);
    window.addEventListener('resize', checkScroll);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('resize', checkScroll);
    };
  }, [children]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!isLivelyHost) return;
    stopArrowScroll();
    const target = e.target as HTMLElement;
    const currentTarget = e.currentTarget as HTMLElement;

    const isRightClickDrag = enableRightClickDrag && e.button === 2;
    const isLeftDrag = e.button === 0;

    if (!isRightClickDrag && !isLeftDrag) return;
    if (target.closest('button') || target.closest('a')) return;

    if (isLeftDrag && !dragScrollMode) {
      const tag = target.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target.isContentEditable || target.closest('[contenteditable="true"]')) {
        return;
      }
    }

    if (isLeftDrag && dragScrollMode) {
      // Prevent textarea / contentEditable from grabbing focus or starting text selection in Scroll Mode
      e.preventDefault();
    }

    e.stopPropagation(); 
    isDragging.current = true;
    hasMoved.current = false;
    dragButton.current = e.button;
    if (isRightClickDrag) suppressContextMenu.current = false;
    
    if (scrollRef.current) {
      startY.current = e.pageY;
      startScrollTop.current = scrollRef.current.scrollTop;

      const scrollbarWidth = currentTarget.offsetWidth - currentTarget.clientWidth;
      if (isLeftDrag && scrollbarWidth > 0 && e.clientX >= currentTarget.getBoundingClientRect().right - scrollbarWidth) {
        dragMode.current = 'scrollbar';
        try {
          currentTarget.setPointerCapture(e.pointerId);
        } catch (err) { }
      } else {
        dragMode.current = 'content';
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging.current || !scrollRef.current) return;

    // FAILSAFE: If it is a mouse, but no buttons are actively held down, release the lock immediately!
    // This catches the bug where you let go of the mouse outside the browser window.
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      handlePointerUpOrLeave(e);
      return;
    }

    const y = e.pageY;
    const walk = y - startY.current;
    if (!hasMoved.current && Math.abs(walk) < 4) return;

    e.stopPropagation();
    e.preventDefault(); 

    if (!hasMoved.current) {
      hasMoved.current = true;
      if (dragButton.current === 2) {
        suppressContextMenu.current = true;
      }
      if (dragMode.current === 'content') {
        scrollRef.current.style.cursor = 'grabbing';
        scrollRef.current.style.userSelect = 'none';
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch (err) { }
      }
    }

    if (dragMode.current === 'scrollbar') {
      const ratio = scrollRef.current.scrollHeight / scrollRef.current.clientHeight;
      scrollRef.current.scrollTop = startScrollTop.current + (walk * ratio);
    } else {
      scrollRef.current.scrollTop = startScrollTop.current - (walk * 1.5);
    }
  };

  const handlePointerUpOrLeave = (e: React.PointerEvent) => {
    if (isDragging.current) {
      e.stopPropagation();
    }
    releaseDragLocks();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (err) { }
  };

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col group/scrollable h-full">

      <div
        ref={scrollRef}
        data-scroll-container="true"
        onScroll={checkScroll}
        onPointerDown={isLivelyHost ? handlePointerDown : undefined}
        onPointerMove={isLivelyHost ? handlePointerMove : undefined}
        onPointerUp={isLivelyHost ? handlePointerUpOrLeave : undefined}
        onPointerLeave={isLivelyHost ? handlePointerUpOrLeave : undefined}
        onPointerCancel={isLivelyHost ? handlePointerUpOrLeave : undefined}
        onContextMenu={(e) => {
          if (isLivelyHost && suppressContextMenu.current) {
            e.preventDefault();
            suppressContextMenu.current = false;
          }
        }}
        onWheel={
          isLivelyHost
            ? (e) => {
                e.stopPropagation();
                e.currentTarget.scrollTop += e.deltaY;
                checkScroll();
              }
            : undefined
        }
        className={`flex-1 min-h-0 overflow-y-auto ${
          isLivelyHost
            ? `hidden-scrollbar ${dragScrollMode ? 'cursor-grab active:cursor-grabbing select-none' : ''}`
            : ''
        } ${className}`}
      >
        {children}
      </div>

      {isLivelyHost && !hideArrows && canScrollUp && (
        <button
          onPointerDown={(e) => handleArrowPointerDown('up', e)}
          onPointerUp={handleArrowPointerUpOrLeave}
          onPointerLeave={handleArrowPointerUpOrLeave}
          onPointerCancel={handleArrowPointerUpOrLeave}
          className="absolute top-0 right-0 z-10 flex items-center justify-center w-7 h-7 md:w-8 md:h-8 bg-black/50 hover:bg-black/80 text-white rounded-l-xl opacity-80 hover:opacity-100 md:opacity-0 md:group-hover/scrollable:opacity-100 transition-all backdrop-blur-md border border-r-0 border-white/15 shadow-lg select-none"
        >
          <ChevronUp className="w-4 h-4 md:w-5 md:h-5" />
        </button>
      )}

      {isLivelyHost && !hideArrows && canScrollDown && (
        <button
          onPointerDown={(e) => handleArrowPointerDown('down', e)}
          onPointerUp={handleArrowPointerUpOrLeave}
          onPointerLeave={handleArrowPointerUpOrLeave}
          onPointerCancel={handleArrowPointerUpOrLeave}
          className={`absolute ${downArrowOffset} right-0 z-10 flex items-center justify-center w-7 h-7 md:w-8 md:h-8 bg-black/50 hover:bg-black/80 text-white rounded-l-xl opacity-80 hover:opacity-100 md:opacity-0 md:group-hover/scrollable:opacity-100 transition-all backdrop-blur-md border border-r-0 border-white/15 shadow-lg select-none`}
        >
          <ChevronDown className="w-4 h-4 md:w-5 md:h-5" />
        </button>
      )}
    </div>
  );
}