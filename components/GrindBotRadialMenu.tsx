'use client';

import React from 'react';
import { Play, Trophy, Palette, GitBranch, EyeOff, Eye, BarChart2, X, StickyNote, ListTodo, CalendarDays, Settings as SettingsIcon, Moon, Target } from 'lucide-react';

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
  isDesktopLocked?: boolean;
  isPlansOpen?: boolean;
  hasPendingFocus: boolean;
  isTauriRuntime?: boolean;
  onSleep?: () => void;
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
  onToggleDesktopLock?: () => void;
  onToggleRoadmapNotes?: () => void;
}

export default function GrindBotRadialMenu({
  centerX,
  centerY,
  accentHex,
  glowRgba,
  isMobile,
  isOverlayMode = false,
  isHiddenMode,
  isPlansOpen = false,
  hasPendingFocus,
  isTauriRuntime = false,
  onSleep,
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
  onToggleRoadmapNotes,
}: GrindBotRadialMenuProps) {
  const items: RadialMenuItem[] = !isMobile
    ? [
        {
          id: 'system',
          label: 'Overview',
          icon: <Target className="w-4 h-4" />,
          accent: '#38bdf8',
          onSelect: onOpenSystem,
        },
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
        ...(onToggleRoadmapNotes
          ? [
              {
                id: 'roadmap-notes',
                label: 'Roadmap',
                icon: <GitBranch className="w-4 h-4" />,
                active: isPlansOpen,
                accent: '#a78bfa',
                onSelect: onToggleRoadmapNotes,
              },
            ]
          : []),
      ]
    : [
    {
      id: 'system',
      label: 'Overview',
      icon: <Target className="w-4 h-4" />,
      accent: '#38bdf8',
      onSelect: onOpenSystem,
    },
    {
      id: 'focus',
      label: hasPendingFocus ? 'Focus Quest' : '25m Sprint',
      icon: <Play className="w-4 h-4 fill-current" />,
      accent: '#34d399',
      onSelect: onStartFocus,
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
    {
      id: 'zen',
      label: isHiddenMode ? 'Show UI' : 'Focus Mode',
      icon: isHiddenMode ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />,
      accent: '#a78bfa',
      onSelect: onToggleFocusMode,
    },
  ];

  const radius = isMobile ? 74 : items.length >= 7 ? 86 : 76;
  const wheelDia = radius * 2 + 64;

  return (
    <div className="fixed inset-0 z-[9980] bg-transparent pointer-events-none">
      <div
        data-radial-menu="true"
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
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
          className={`absolute inset-4 rounded-full border pointer-events-none ${
            isOverlayMode ? 'bg-slate-950/92' : 'bg-slate-950/75 backdrop-blur-xl'
          }`}
        />

        {/* Center Hub Button: Sleep on Tauri desktop, Close (X) on web */}
        {isTauriRuntime && onSleep ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onSleep();
            }}
            style={{
              borderColor: `${accentHex}99`,
              boxShadow: `0 0 18px ${glowRgba}`,
            }}
            className="relative z-20 w-12 h-12 rounded-full bg-slate-900/95 border flex flex-col items-center justify-center text-sky-200 hover:text-white hover:scale-105 active:scale-95 transition-all cursor-pointer shadow-lg"
            title="Enter Power-Save Sleep Lock Screen"
          >
            <Moon className="w-4 h-4 text-sky-300" />
            <span className="text-[7px] font-black uppercase tracking-wider text-sky-300 mt-0.5">Sleep</span>
          </button>
        ) : (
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
        )}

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
