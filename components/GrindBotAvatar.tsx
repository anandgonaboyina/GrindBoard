'use client';

import React from 'react';
import type { GrindCompanionSkin } from '@/store/dashboardStore/types';
import type { GrindBotMood } from '@/lib/grindBotEngine';
import {
  getCompanionMeta,
  type CompanionAuraEffect,
  type CompanionMotionType,
} from '@/lib/grindBotCharacters';
import { useBillingStore } from '@/store/billingStore';

export type GrindBotAvatarSize = number | 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface GrindBotAvatarProps {
  skin: GrindCompanionSkin | string;
  mood: GrindBotMood;
  size?: GrindBotAvatarSize;
  isPointing?: boolean;
  showEmote?: boolean;
  customImageUrl?: string | null;
  className?: string;
}

const SIZE_PX: Record<Exclude<GrindBotAvatarSize, number>, number> = {
  xs: 44,
  sm: 58,
  md: 76,
  lg: 96,
  xl: 120,
};

function getBodyMotionClass(motion: CompanionMotionType, mood: GrindBotMood): string {
  if (mood === 'nudge') return 'animate-[gb-sleepy_4.6s_ease-in-out_infinite]';
  if (mood === 'proud') return 'animate-[gb-victory_2.2s_ease-in-out_infinite]';
  if (mood === 'urgent') {
    return motion === 'flash'
      ? 'animate-[gb-flash_1.8s_ease-in-out_infinite]'
      : 'animate-[gb-urgent_1.35s_ease-in-out_infinite]';
  }
  switch (motion) {
    case 'youth':
      return 'animate-[gb-youth_1.8s_cubic-bezier(0.28,0.84,0.42,1)_infinite]';
    case 'flash':
      return 'animate-[gb-flash_2.6s_ease-in-out_infinite]';
    case 'calm':
      return 'animate-[gb-calm_4s_ease-in-out_infinite]';
    case 'flutter':
      return 'animate-[gb-flutter_3s_ease-in-out_infinite]';
    case 'zap':
      return 'animate-[gb-zap_1.6s_ease-in-out_infinite]';
    case 'spin':
      return 'animate-[gb-spin_2.5s_ease-in-out_infinite]';
    default:
      return 'animate-[gb-float_3.4s_ease-in-out_infinite]';
  }
}

const MOOD_META: Record<GrindBotMood, { icon: string; chipText: string; filter: string }> = {
  proud: {
    icon: '✨',
    chipText: 'Cleared!',
    filter: 'brightness(1.08) saturate(1.18)',
  },
  focused: {
    icon: '🔥',
    chipText: 'In Flow',
    filter: 'contrast(1.05) saturate(1.12)',
  },
  nudge: {
    icon: '💤',
    chipText: 'Waiting...',
    filter: 'brightness(0.94) saturate(0.86)',
  },
  urgent: {
    icon: '💢',
    chipText: 'Lock In!',
    filter: 'contrast(1.08) saturate(1.16)',
  },
};

function renderAuraParticles(aura: CompanionAuraEffect, accentHex: string, px: number) {
  if (px < 46) return null;

  if (aura === 'chidori' || aura === 'lightning') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <svg
          viewBox="0 0 24 24"
          className="absolute -left-1 top-2 w-4 h-4 text-cyan-300 animate-[gb-spark_0.9s_ease-in-out_infinite]"
          fill="currentColor"
        >
          <path d="M13 2L4 14h6l-1 8 10-12h-6l0-8z" />
        </svg>
        <svg
          viewBox="0 0 24 24"
          className="absolute -right-1 bottom-4 w-3.5 h-3.5 text-sky-400 animate-[gb-spark_1.15s_ease-in-out_infinite_0.3s]"
          fill="currentColor"
        >
          <path d="M13 2L4 14h6l-1 8 10-12h-6l0-8z" />
        </svg>
      </div>
    );
  }

  if (aura === 'petals') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20 overflow-visible">
        <span className="absolute -top-1 left-2 text-[11px] animate-[gb-petal_3.2s_ease-in-out_infinite]">🌸</span>
        <span className="absolute top-3 -right-1 text-[10px] animate-[gb-petal_3.6s_ease-in-out_infinite_0.9s]">🌸</span>
      </div>
    );
  }

  if (aura === 'crows') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <svg
          viewBox="0 0 24 24"
          className="absolute -left-1.5 top-3 w-4 h-4 text-rose-500/90 animate-[gb-petal_3s_ease-in-out_infinite]"
          fill="currentColor"
        >
          <path d="M21 3c-5 1-9 4-12 8-2 3-4 6-6 9 4-1 7-3 10-6 3-3 6-7 8-11z" />
        </svg>
        <svg
          viewBox="0 0 24 24"
          className="absolute -right-1 bottom-5 w-3.5 h-3.5 text-slate-900 stroke-rose-500 animate-[gb-petal_3.5s_ease-in-out_infinite_0.8s]"
          strokeWidth="1.4"
          fill="currentColor"
        >
          <path d="M21 3c-5 1-9 4-12 8-2 3-4 6-6 9 4-1 7-3 10-6 3-3 6-7 8-11z" />
        </svg>
      </div>
    );
  }

  if (aura === 'gates') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 bottom-3 text-[11px] animate-[gb-rise_1.8s_ease-out_infinite]" style={{ color: accentHex }}>
          🔥
        </span>
        <span className="absolute -right-1 top-2 text-[12px] text-amber-300 animate-[gb-twinkle_1.4s_ease-in-out_infinite]">
          ✦
        </span>
      </div>
    );
  }

  if (aura === 'rasengan') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <div className="absolute -left-1.5 bottom-4 w-4 h-4 rounded-full border-2 border-cyan-300/90 bg-sky-400/40 shadow-[0_0_10px_rgba(56,189,248,0.95)] animate-spin" />
        <span className="absolute -right-0.5 top-2 text-[10px] text-orange-300 animate-[gb-twinkle_1.6s_ease-in-out_infinite]">
          ✦
        </span>
      </div>
    );
  }

  if (aura === 'flash') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 top-2 text-[11px] text-amber-300 animate-[gb-spark_1.2s_ease-in-out_infinite]">⚡</span>
        <span className="absolute -right-1 bottom-4 text-[11px] text-yellow-200 animate-[gb-twinkle_1.5s_ease-in-out_infinite]">✦</span>
      </div>
    );
  }

  if (aura === 'leaf' || aura === 'heal') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 top-2 text-[11px] animate-[gb-petal_3.4s_ease-in-out_infinite]">
          {aura === 'leaf' ? '🍃' : '💚'}
        </span>
        <span className="absolute -right-1 bottom-4 text-[10px] text-emerald-300 animate-[gb-twinkle_1.8s_ease-in-out_infinite]">
          ✦
        </span>
      </div>
    );
  }

  if (aura === 'butterfly') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 top-1 text-[12px] animate-[gb-flutter_3s_ease-in-out_infinite]">🦋</span>
        <span className="absolute -right-1 bottom-4 text-[10px] text-purple-300 animate-[gb-twinkle_1.7s_ease-in-out_infinite]">✦</span>
      </div>
    );
  }

  if (aura === 'demon') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 top-2 text-[11px] text-pink-400 animate-[gb-twinkle_1.4s_ease-in-out_infinite]">🌸</span>
        <span className="absolute -right-1 bottom-3 text-[11px] text-rose-400 animate-[gb-rise_2.2s_ease-out_infinite]">✦</span>
      </div>
    );
  }

  if (aura === 'burst') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1.5 bottom-3 text-[13px] text-blue-400 animate-spin" style={{ animationDuration: '2s' }}>🌀</span>
        <span className="absolute -right-0.5 top-2 text-[11px] text-sky-300 animate-[gb-twinkle_1.4s_ease-in-out_infinite]">✦</span>
      </div>
    );
  }

  if (aura === 'sage' || aura === 'beast' || aura === 'chains') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 bottom-3 text-[11px] animate-[gb-rise_1.9s_ease-out_infinite]" style={{ color: accentHex }}>
          🔥
        </span>
        <span className="absolute -right-1 top-2 text-[11px] animate-[gb-spark_1.2s_ease-in-out_infinite]" style={{ color: accentHex }}>
          ✦
        </span>
      </div>
    );
  }

  if (aura === 'system') {
    return (
      <div className="absolute inset-0 pointer-events-none z-20">
        <span className="absolute -left-1 top-2 text-[11px] text-cyan-300 animate-[gb-twinkle_1.8s_ease-in-out_infinite]">◆</span>
        <span className="absolute -right-1 bottom-4 text-[10px] text-sky-300 animate-[gb-twinkle_2.1s_ease-in-out_infinite_0.5s]">✦</span>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 pointer-events-none z-20">
      <span
        className="absolute -right-0.5 top-2 text-[11px] animate-[gb-twinkle_1.6s_ease-in-out_infinite]"
        style={{ color: accentHex }}
      >
        ✦
      </span>
    </div>
  );
}

export const GrindBotAvatar: React.FC<GrindBotAvatarProps> = ({
  skin,
  mood,
  size = 76,
  isPointing = false,
  showEmote = true,
  customImageUrl,
  className = '',
}) => {
  const storeCustomUrl = useBillingStore((s) => s.userEntitlement.customCompanionUrl);
  const cachedCustomUrl =
    typeof window !== 'undefined' && !isNaN(Number('0'))
      ? (() => {
          try {
            return window.localStorage.getItem('grindboard_custom_companion_url');
          } catch {
            return null;
          }
        })()
      : null;
  const resolvedCustomUrl = customImageUrl ?? storeCustomUrl ?? cachedCustomUrl;
  const effectiveSkin = skin === 'custom' && !resolvedCustomUrl ? 'orb' : skin;
  const char = getCompanionMeta(effectiveSkin);
  const avatarSrc = effectiveSkin === 'custom' && resolvedCustomUrl ? resolvedCustomUrl : char.image;
  const moodMeta = MOOD_META[mood] || MOOD_META.nudge;
  const motionClass = getBodyMotionClass(char.motion, mood);
  const px = typeof size === 'number' ? size : SIZE_PX[size];
  const isCompact = px <= 46;

  return (
    <div
      style={{ width: px, height: px }}
      className={`relative flex items-center justify-center select-none shrink-0 overflow-visible ${className}`}
      aria-label={`${char.name} companion (${mood})`}
    >
      <style>{`
        @keyframes gb-float {
          0%, 100% { transform: translateY(0px) rotate(0deg) scale(1.12); }
          50% { transform: translateY(-5px) rotate(1.4deg) scale(1.13); }
        }
        @keyframes gb-sleepy {
          0%, 100% { transform: translateY(0px) rotate(-2deg) scale(1.10); }
          50% { transform: translateY(-2px) rotate(2.5deg) scale(1.11); }
        }
        @keyframes gb-victory {
          0%, 100% { transform: translateY(0px) rotate(0deg) scale(1.12); }
          25% { transform: translateY(-8px) rotate(-3deg) scale(1.16); }
          50% { transform: translateY(0px) rotate(0deg) scale(1.11); }
          75% { transform: translateY(-5px) rotate(3deg) scale(1.15); }
        }
        @keyframes gb-urgent {
          0%, 100% { transform: translateY(0px) scale(1.12); }
          20% { transform: translateY(-6px) rotate(-2deg) scale(1.15); }
          40% { transform: translateY(1px) rotate(2deg) scale(1.10); }
          60% { transform: translateY(-4px) rotate(-1.5deg) scale(1.14); }
          80% { transform: translateY(0px) scale(1.12); }
        }
        @keyframes gb-youth {
          0%, 100% { transform: translateY(0px) scale(1.12, 1.12); }
          20% { transform: translateY(-7px) scale(1.11, 1.16); }
          40% { transform: translateY(0px) scale(1.15, 1.08); }
          58% { transform: translateY(-4px) scale(1.11, 1.14); }
          75% { transform: translateY(0px) scale(1.13, 1.10); }
        }
        @keyframes gb-flash {
          0%, 78%, 100% { transform: translate(0px, 0px) scale(1.12); opacity: 1; }
          82% { transform: translate(-5px, -2px) scale(1.15); opacity: 0.72; }
          86% { transform: translate(5px, -2px) scale(1.16); opacity: 1; }
          91% { transform: translate(0px, -3px) scale(1.13); opacity: 1; }
        }
        @keyframes gb-calm {
          0%, 100% { transform: translateY(0px) scale(1.12); }
          50% { transform: translateY(-3.5px) scale(1.135); }
        }
        @keyframes gb-flutter {
          0%, 100% { transform: translate(0px, 0px) rotate(-1.5deg) scale(1.12); }
          33% { transform: translate(3px, -5px) rotate(1.8deg) scale(1.14); }
          66% { transform: translate(-3px, -3px) rotate(-0.5deg) scale(1.12); }
        }
        @keyframes gb-zap {
          0%, 70%, 100% { transform: translate(0px, 0px) scale(1.12); }
          74% { transform: translate(-2.5px, -3px) rotate(-2deg) scale(1.15); }
          78% { transform: translate(2.5px, -3px) rotate(2deg) scale(1.15); }
          82% { transform: translate(-1.5px, -1px) scale(1.13); }
        }
        @keyframes gb-spin {
          0%, 100% { transform: translateY(0px) rotate(0deg) scale(1.12); }
          40% { transform: translateY(-5px) rotate(-4deg) scale(1.14); }
          75% { transform: translateY(-2px) rotate(4deg) scale(1.14); }
        }
        @keyframes gb-zzz {
          0% { transform: translate(0px, 4px) scale(0.75); opacity: 0; }
          30% { opacity: 1; }
          100% { transform: translate(9px, -12px) scale(1.15); opacity: 0; }
        }
        @keyframes gb-vein {
          0%, 100% { transform: scale(1) rotate(0deg); }
          50% { transform: scale(1.26) rotate(-6deg); }
        }
        @keyframes gb-twinkle {
          0%, 100% { transform: scale(0.75) rotate(0deg); opacity: 0.5; }
          50% { transform: scale(1.25) rotate(22deg); opacity: 1; }
        }
        @keyframes gb-spark {
          0%, 100% { transform: scale(0.85) rotate(-6deg); opacity: 0.45; }
          50% { transform: scale(1.2) rotate(8deg); opacity: 1; }
        }
        @keyframes gb-petal {
          0% { transform: translate(0px, -4px) rotate(0deg); opacity: 0; }
          25% { opacity: 0.95; }
          100% { transform: translate(-8px, 18px) rotate(65deg); opacity: 0; }
        }
        @keyframes gb-rise {
          0% { transform: translateY(4px) scale(0.8); opacity: 0; }
          35% { opacity: 0.95; }
          100% { transform: translateY(-16px) scale(1.15); opacity: 0; }
        }
      `}</style>

      {/* Character-colored chakra / energy halo */}
      <div
        className={`absolute inset-0 rounded-full ${showEmote ? '' : 'blur-md'} pointer-events-none transition-all duration-500 ${
          mood === 'urgent' ? 'animate-pulse opacity-95' : mood === 'nudge' ? 'opacity-45' : 'opacity-80'
        }`}
        style={{
          background: `radial-gradient(circle, ${char.glowRgba} 0%, transparent 72%)`,
        }}
      />

      {/* Focused / Urgent crisp rotating or pulsing energy aura ring */}
      {!isCompact && (mood === 'focused' || mood === 'urgent' || mood === 'proud') && (
        <div
          className={`absolute inset-0 rounded-full border pointer-events-none transition-opacity duration-300 ${
            mood === 'urgent' ? 'animate-ping opacity-40' : 'opacity-35'
          }`}
          style={{ borderColor: mood === 'urgent' ? '#f43f5e' : char.accentHex }}
        />
      )}

      {/* Character sprite */}
      <img
        src={avatarSrc}
        alt={char.name}
        draggable={false}
        className={`relative z-10 w-full h-full bg-transparent object-contain pointer-events-none select-none transition-transform duration-300 ${motionClass}`}
        style={{
          WebkitUserDrag: 'none',
          filter: `${moodMeta.filter} drop-shadow(0 6px 12px rgba(0, 0, 0, 0.58)) drop-shadow(0 0 9px ${char.glowRgba})`,
        } as React.CSSProperties}
      />

      {/* Character-specific anime jutsu / element FX in Focused & Proud modes */}
      {!isCompact && (mood === 'focused' || mood === 'proud') && renderAuraParticles(char.auraEffect, char.accentHex, px)}

      {/* Mood Facial Expression Anime Overlays */}
      {!isCompact && mood === 'nudge' && (
        <div className="absolute inset-0 pointer-events-none z-20">
          <span className="absolute -top-1 right-0 text-[11px] font-black text-sky-300 drop-shadow animate-[gb-zzz_2.4s_ease-out_infinite]">
            Z
          </span>
          <span className="absolute -top-2.5 -right-2 text-[9px] font-black text-sky-200 drop-shadow animate-[gb-zzz_2.4s_ease-out_infinite_0.9s]">
            z
          </span>
          <span className="absolute top-3 -left-1 text-[11px] drop-shadow animate-bounce">💧</span>
        </div>
      )}

      {!isCompact && mood === 'urgent' && (
        <div className="absolute inset-0 pointer-events-none z-20">
          {/* Classic anime cross-vein pop near forehead */}
          <svg
            viewBox="0 0 24 24"
            className="absolute -top-0.5 right-0 w-5 h-5 text-rose-500 drop-shadow-[0_0_6px_rgba(244,63,94,0.95)] animate-[gb-vein_0.75s_ease-in-out_infinite]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
          >
            <path d="M5 9c2.5 0 4-1.5 4-4M19 9c-2.5 0-4-1.5-4-4M5 15c2.5 0 4 1.5 4 4M19 15c-2.5 0-4 1.5-4 4" />
          </svg>
        </div>
      )}

      {!isCompact && mood === 'proud' && (
        <div className="absolute inset-0 pointer-events-none z-20">
          <span className="absolute -top-1 left-0 text-[12px] text-amber-300 drop-shadow animate-[gb-twinkle_1.4s_ease-in-out_infinite]">
            ✦
          </span>
          <span className="absolute top-1 -right-1 text-[13px] text-yellow-200 drop-shadow animate-[gb-twinkle_1.7s_ease-in-out_infinite_0.5s]">
            ✨
          </span>
        </div>
      )}

      {/* Pointing focus direction badge */}
      {isPointing && (
        <div
          className="absolute -left-3 top-1/2 -translate-y-1/2 z-30 flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-black text-white shadow-lg animate-bounce"
          style={{
            backgroundColor: char.accentHex,
            boxShadow: `0 0 12px ${char.glowRgba}`,
          }}
          title="Look here!"
        >
          <span>👈</span>
        </div>
      )}

      {/* Floating Mood + Character Signature Status Pill */}
      {showEmote && !isCompact && (
        <div
          className="absolute -bottom-1 -right-1 z-30 flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-slate-950/95 border text-[9px] font-extrabold text-white leading-none shadow-md"
          style={{
            borderColor: mood === 'urgent' ? '#f43f5e' : `${char.accentHex}cc`,
            boxShadow: `0 2px 8px ${char.glowRgba}`,
          }}
          title={`${char.name}: ${moodMeta.chipText}`}
        >
          <span>{mood === 'proud' ? char.badgeIcon : moodMeta.icon}</span>
          {px >= 72 && <span className="text-[8px] tracking-tight opacity-90">{moodMeta.chipText}</span>}
        </div>
      )}
    </div>
  );
};

export default GrindBotAvatar;
