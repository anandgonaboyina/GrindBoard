'use client';

import React, { useRef } from 'react';
import { Play, Sparkles, Trophy, Palette, Lock, Unlock, RotateCcw, EyeOff, Eye, BarChart2, X, StickyNote, ListTodo, CalendarDays, Settings as SettingsIcon } from 'lucide-react';

export interface RadialMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  accent?: string;
  onSelect: () => void;
}

interface GrindBotRadialMenuProps {
  centerX: number;
  centerY: number;
  accentHex: string;
  glowRgba: string;
  isMobile: boolean;
  isOverlayMode?: boolean;
  isHiddenMode: boolean;
  isDesktopLocked: boolean;
  hasCustomDesktopPos: boolean;
  hasPendingFocus: boolean;
  onClose: () => void;
  onStartFocus: () => void;
  onOpenSystem: () => void;
  onOpenSkins: () => void;
  onOpenRanks: () => void;
  onToggleFocusMode: () => void;
  onOpenStats: () => void;
  onOpenNotes?: () => void;
  onOpenTasks?: () => void;
  onOpenTimetable?: () => void;
  onOpenSettings?: () => void;
  onToggleDesktopLock: () => void;
  onResetDesktopPos: () => void;
}

export default function GrindBotRadialMenu({
  centerX,
  centerY,
  accentHex,
  glowRgba,
  isMobile,
  isOverlayMode = false,
  isHiddenMode,
  isDesktopLocked,
  hasCustomDesktopPos,
  hasPendingFocus,
  onClose,
  onStartFocus,
  onOpenSystem,
  onOpenSkins,
  onOpenRanks,
  onToggleFocusMode,
  onOpenStats,
  onOpenNotes,
  onOpenTasks,
  onOpenTimetable,
  onOpenSettings,
  onToggleDesktopLock,
  onResetDesktopPos,
}: GrindBotRadialMenuProps) {
  const items: RadialMenuItem[] = isOverlayMode
    ? [
        ...(onOpenNotes
          ? [
              {
                id: 'notes',
                label: 'Notes',
                icon: <StickyNote className="w-4 h-4" />,
                accent: '#fde047',
                onSelect: onOpenNotes,
              },
            ]
          : []),
        ...(onOpenTasks
          ? [
              {
                id: 'tasks',
                label: 'Tasks',
                icon: <ListTodo className="w-4 h-4" />,
                accent: '#38bdf8',
                onSelect: onOpenTasks,
              },
            ]
          : []),
        ...(onOpenTimetable
          ? [
              {
                id: 'timetable',
                label: 'Timetable',
                icon: <CalendarDays className="w-4 h-4" />,
                accent: '#c084fc',
                onSelect: onOpenTimetable,
              },
            ]
          : []),
        {
          id: 'stats',
          label: 'Stats',
          icon: <BarChart2 className="w-4 h-4" />,
          accent: '#60a5fa',
          onSelect: onOpenStats,
        },
        ...(onOpenSettings
          ? [
              {
                id: 'settings',
                label: 'Settings',
                icon: <SettingsIcon className="w-4 h-4" />,
                accent: '#94a3b8',
                onSelect: onOpenSettings,
              },
            ]
          : []),
        {
          id: 'lock',
          label: isDesktopLocked ? 'Unlock Pos' : 'Lock Pos',
          icon: isDesktopLocked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />,
          active: !isDesktopLocked,
          accent: isDesktopLocked ? '#38bdf8' : '#34d399',
          onSelect: onToggleDesktopLock,
        },
        ...(hasCustomDesktopPos
          ? [
              {
                id: 'reset-pos',
                label: 'Reset Pos',
                icon: <RotateCcw className="w-4 h-4" />,
                accent: '#fb7185',
                onSelect: onResetDesktopPos,
              },
            ]
          : []),
      ]
    : [
    {
      id: 'focus',
      label: hasPendingFocus ? 'Focus Quest' : '25m Sprint',
      icon: <Play className="w-4 h-4 fill-current" />,
      accent: '#34d399',
      onSelect: onStartFocus,
    },
    {
      id: 'system',
      label: 'Quests',
      icon: <Sparkles className="w-4 h-4" />,
      accent: accentHex,
      onSelect: onOpenSystem,
    },
    {
      id: 'skins',
      label: 'Switch Hero',
      icon: <Palette className="w-4 h-4" />,
      accent: '#f472b6',
      onSelect: onOpenSkins,
    },
    {
      id: 'ranks',
      label: 'GrindBoard',
      icon: <Trophy className="w-4 h-4" />,
      accent: '#fbbf24',
      onSelect: onOpenRanks,
    },
    {
      id: 'stats',
      label: 'Stats',
      icon: <BarChart2 className="w-4 h-4" />,
      accent: '#60a5fa',
      onSelect: onOpenStats,
    },
    ...(isMobile
      ? [
          {
            id: 'zen',
            label: isHiddenMode ? 'Show UI' : 'Focus Mode',
            icon: isHiddenMode ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />,
            accent: '#a78bfa',
            onSelect: onToggleFocusMode,
          },
        ]
      : [
          {
            id: 'lock',
            label: isDesktopLocked ? 'Move Pos' : 'Lock Pos',
            icon: isDesktopLocked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />,
            active: !isDesktopLocked,
            accent: isDesktopLocked ? '#38bdf8' : '#f59e0b',
            onSelect: onToggleDesktopLock,
          },
          ...(hasCustomDesktopPos
            ? [
                {
                  id: 'reset-pos',
                  label: 'Reset Pos',
                  icon: <RotateCcw className="w-4 h-4" />,
                  accent: '#fb7185',
                  onSelect: onResetDesktopPos,
                },
              ]
            : [
                {
                  id: 'zen',
                  label: isHiddenMode ? 'Show UI' : 'Focus Mode',
                  icon: isHiddenMode ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />,
                  accent: '#a78bfa',
                  onSelect: onToggleFocusMode,
                },
              ]),
        ]),
  ];

  const backdropPointerDownRef = useRef(false);
  const radius = isMobile ? 66 : items.length >= 7 ? 84 : 76;
  const wheelDia = radius * 2 + 64;

  return (
    <div
      data-overlay-interactive="true"
      className="fixed inset-0 z-[9980] bg-black/30 backdrop-blur-[2px] animate-in fade-in duration-150 touch-none pointer-events-auto"
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!backdropPointerDownRef.current) return;
        backdropPointerDownRef.current = false;
        if (e.target === e.currentTarget) onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (backdropPointerDownRef.current) {
          backdropPointerDownRef.current = false;
          onClose();
        }
      }}
    >
      <div
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        style={{
          left: centerX,
          top: centerY,
          width: wheelDia,
          height: wheelDia,
          transform: 'translate(-50%, -50%)',
        }}
        className="fixed pointer-events-auto flex items-center justify-center animate-in zoom-in-75 fade-in duration-200"
      >
        {/* Outer Glowing Circular Orbital Ring */}
        <div
          style={{
            borderColor: `${accentHex}55`,
            boxShadow: `0 0 36px ${glowRgba}, inset 0 0 24px rgba(15, 23, 42, 0.75)`,
          }}
          className="absolute inset-4 rounded-full bg-slate-950/75 border backdrop-blur-xl pointer-events-none"
        />

        {/* Center Hub Close Button */}
        <button
          type="button"
          onClick={onClose}
          style={{
            borderColor: `${accentHex}99`,
            boxShadow: `0 0 18px ${glowRgba}`,
          }}
          className="relative z-20 w-12 h-12 rounded-full bg-slate-900/95 border flex flex-col items-center justify-center text-white/85 hover:text-white hover:scale-105 active:scale-95 transition-all cursor-pointer shadow-lg"
          title="Close Quick Wheel"
        >
          <X className="w-4 h-4" />
          <span className="text-[7px] font-black uppercase tracking-wider text-sky-300 mt-0.5">Menu</span>
        </button>

        {/* Radial Action Nodes */}
        {items.map((item, idx) => {
          const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / items.length;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.onSelect();
                onClose();
              }}
              style={{
                transform: `translate(${x}px, ${y}px)`,
                borderColor: item.active ? item.accent : `${item.accent || accentHex}66`,
                boxShadow: item.active ? `0 0 14px ${item.accent}` : undefined,
              }}
              className="group absolute z-20 w-12 h-12 rounded-full bg-slate-900/90 hover:bg-slate-800 border flex flex-col items-center justify-center text-white transition-all hover:scale-115 active:scale-95 cursor-pointer shadow-xl"
              title={item.label}
            >
              <span style={{ color: item.accent || accentHex }} className="leading-none">
                {item.icon}
              </span>
              <span className="text-[7px] font-extrabold text-white/85 group-hover:text-white leading-none mt-1 whitespace-nowrap px-0.5">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
