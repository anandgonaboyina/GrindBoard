'use client';

import React from 'react';
import type { GrindCompanionSkin } from '@/store/dashboardStore/types';
import type { GrindBotMood } from '@/lib/grindBotEngine';

interface GrindBotAvatarProps {
  skin?: GrindCompanionSkin;
  mood?: GrindBotMood;
  size?: number;
  isPointing?: boolean;
  className?: string;
}

export const COMPANION_SKINS: { id: GrindCompanionSkin; label: string; tag: string }[] = [
  { id: 'orb', label: 'Chibi Spirit Orb', tag: 'Default' },
  { id: 'fox', label: 'Holo-Fox Sprite', tag: 'Clever' },
  { id: 'ember', label: 'Kawaii Ember', tag: 'Fierce' },
];

function getMoodPalette(mood: GrindBotMood) {
  switch (mood) {
    case 'proud':
      return { primary: '#34d399', secondary: '#059669', glow: 'rgba(52,211,153,0.55)', blush: '#f472b6' };
    case 'focused':
      return { primary: '#38bdf8', secondary: '#2563eb', glow: 'rgba(56,189,248,0.55)', blush: '#fb7185' };
    case 'urgent':
      return { primary: '#fb7185', secondary: '#e11d48', glow: 'rgba(251,113,133,0.6)', blush: '#fda4af' };
    case 'nudge':
    default:
      return { primary: '#60a5fa', secondary: '#6366f1', glow: 'rgba(99,102,241,0.55)', blush: '#f472b6' };
  }
}

function ExpressiveFace({ mood, palette }: { mood: GrindBotMood; palette: ReturnType<typeof getMoodPalette> }) {
  return (
    <g>
      {/* Cute Rosy Cheek Glows */}
      <ellipse cx="22" cy="40" rx="3.4" ry="1.8" fill={palette.blush} opacity="0.55" />
      <ellipse cx="42" cy="40" rx="3.4" ry="1.8" fill={palette.blush} opacity="0.55" />

      {mood === 'proud' ? (
        <>
          {/* Happy ^ ^ eyes */}
          <path d="M 21 35 Q 25 29 29 35" fill="none" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M 35 35 Q 39 29 43 35" fill="none" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" />
          {/* Cute smile */}
          <path d="M 28.5 40.5 Q 32 44.5 35.5 40.5" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
        </>
      ) : mood === 'urgent' ? (
        <>
          {/* Determined angled brows + bright eyes */}
          <path d="M 20 29 L 28 32" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M 44 29 L 36 32" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <ellipse cx="25" cy="35" rx="3.2" ry="3.8" fill="#ffffff" />
          <ellipse cx="39" cy="35" rx="3.2" ry="3.8" fill="#ffffff" />
          <circle cx="26" cy="34" r="1.2" fill={palette.secondary} />
          <circle cx="40" cy="34" r="1.2" fill={palette.secondary} />
          <path d="M 29.5 42 Q 32 39.5 34.5 42" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        </>
      ) : mood === 'focused' ? (
        <>
          {/* Focused bright anime eyes with twinkle */}
          <g className="gb-eye-blink">
            <ellipse cx="25" cy="34.5" rx="3.3" ry="4.2" fill="#ffffff" />
            <ellipse cx="39" cy="34.5" rx="3.3" ry="4.2" fill="#ffffff" />
            <circle cx="26.2" cy="33" r="1.3" fill="#ffffff" />
            <circle cx="40.2" cy="33" r="1.3" fill="#ffffff" />
            <circle cx="24.5" cy="35.6" r="1.3" fill="#0f172a" opacity="0.45" />
            <circle cx="38.5" cy="35.6" r="1.3" fill="#0f172a" opacity="0.45" />
          </g>
          <path d="M 29 41.2 Q 32 43.8 35 41.2" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        </>
      ) : (
        <>
          {/* Curious/nudging big round eyes + small 'o' mouth */}
          <g className="gb-eye-blink">
            <ellipse cx="25" cy="34.5" rx="3.5" ry="4.5" fill="#ffffff" />
            <ellipse cx="39" cy="34.5" rx="3.5" ry="4.5" fill="#ffffff" />
            <circle cx="26.2" cy="32.8" r="1.4" fill="#0ea5e9" />
            <circle cx="40.2" cy="32.8" r="1.4" fill="#0ea5e9" />
          </g>
          <circle cx="32" cy="41.8" r="1.8" fill="none" stroke="#ffffff" strokeWidth="1.9" />
        </>
      )}
    </g>
  );
}

export default function GrindBotAvatar({
  skin = 'orb',
  mood = 'nudge',
  size = 52,
  isPointing = false,
  className = '',
}: GrindBotAvatarProps) {
  const palette = getMoodPalette(mood);
  const gradId = `gb-grad-${skin}-${mood}`;

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
    >
      <style>{`
        @keyframes gbFloat {
          0%, 100% { transform: translateY(0px) scale(1, 1); }
          50% { transform: translateY(-3.5px) scale(0.98, 1.03); }
        }
        @keyframes gbBlink {
          0%, 92%, 100% { transform: scaleY(1); transform-origin: center 34.5px; }
          96% { transform: scaleY(0.12); transform-origin: center 34.5px; }
        }
        @keyframes gbHaloSpin {
          0% { transform: rotate(-6deg); }
          50% { transform: rotate(6deg); }
          100% { transform: rotate(-6deg); }
        }
        .gb-body-float {
          animation: gbFloat 2.8s ease-in-out infinite;
        }
        .gb-eye-blink {
          animation: gbBlink 4.4s ease-in-out infinite;
        }
        .gb-halo-sway {
          animation: gbHaloSpin 3.4s ease-in-out infinite;
          transform-origin: 32px 16px;
        }
      `}</style>

      {/* Ambient Back Glow */}
      <div
        className="absolute inset-0 rounded-full blur-md pointer-events-none transition-colors duration-500"
        style={{ background: palette.glow, opacity: 0.6 }}
      />

      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        className="relative z-10 overflow-visible gb-body-float drop-shadow-[0_4px_12px_rgba(0,0,0,0.45)]"
      >
        <defs>
          <radialGradient id={gradId} cx="35%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.95" />
            <stop offset="38%" stopColor={palette.primary} />
            <stop offset="100%" stopColor="#081229" />
          </radialGradient>
        </defs>

        {skin === 'fox' && (
          <g>
            {/* Holo-Fox / Cat Ears */}
            <path
              d="M 15 26 L 10 8 L 26 17 Z"
              fill={palette.secondary}
              stroke={palette.primary}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M 15 22 L 13 12 L 22 17 Z" fill={palette.blush} opacity="0.65" />
            <path
              d="M 49 26 L 54 8 L 38 17 Z"
              fill={palette.secondary}
              stroke={palette.primary}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M 49 22 L 51 12 L 42 17 Z" fill={palette.blush} opacity="0.65" />
            {/* Main Head */}
            <ellipse
              cx="32"
              cy="35"
              rx="20"
              ry="18"
              fill={`url(#${gradId})`}
              stroke={palette.primary}
              strokeWidth="1.8"
            />
            {/* Forehead System Star */}
            <path d="M 32 21 L 33.5 24 L 36.5 24.5 L 34 26.5 L 34.8 29.5 L 32 27.8 L 29.2 29.5 L 30 26.5 L 27.5 24.5 L 30.5 24 Z" fill="#ffffff" opacity="0.85" />
            <ExpressiveFace mood={mood} palette={palette} />
          </g>
        )}

        {skin === 'ember' && (
          <g>
            {/* Kawaii Flame Crown & Body */}
            <path
              d="M 32 7 C 37 15, 48 21, 50 35 C 51 47, 43 55, 32 55 C 21 55, 13 47, 14 35 C 16 21, 25 17, 27 11 C 29 14, 31 12, 32 7 Z"
              fill={`url(#${gradId})`}
              stroke={palette.primary}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {/* Floating Little Sparkles */}
            <circle cx="14" cy="19" r="1.8" fill={palette.primary} className="animate-pulse" />
            <circle cx="51" cy="17" r="1.5" fill="#ffffff" className="animate-pulse" />
            <ExpressiveFace mood={mood} palette={palette} />
          </g>
        )}

        {skin === 'orb' && (
          <g>
            {/* Floating System Halo Accent */}
            <g className="gb-halo-sway">
              <ellipse
                cx="32"
                cy="12.5"
                rx="11"
                ry="3"
                fill="none"
                stroke={palette.primary}
                strokeWidth="2"
                opacity="0.9"
              />
              <circle cx="43" cy="12.5" r="2" fill="#ffffff" />
            </g>
            {/* Cute Soft Little Side Ear/Wing Nubs */}
            <ellipse cx="11.5" cy="34" rx="3.2" ry="5.5" fill={palette.secondary} stroke={palette.primary} strokeWidth="1.5" />
            <ellipse cx="52.5" cy="34" rx="3.2" ry="5.5" fill={palette.secondary} stroke={palette.primary} strokeWidth="1.5" />
            {/* Main Chibi Spirit Orb */}
            <circle
              cx="32"
              cy="35"
              r="19.5"
              fill={`url(#${gradId})`}
              stroke={palette.primary}
              strokeWidth="2"
            />
            {/* Glossy Top Highlight */}
            <ellipse cx="25" cy="24" rx="6.5" ry="3" transform="rotate(-22 25 24)" fill="#ffffff" opacity="0.28" />
            <ExpressiveFace mood={mood} palette={palette} />
          </g>
        )}

        {isPointing && (
          <g transform="translate(46, 6)">
            <circle cx="8" cy="8" r="7" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="1.5" />
            <path d="M 8 11 L 8 5 M 5 7.5 L 8 4.5 L 11 7.5" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        )}
      </svg>
    </div>
  );
}
