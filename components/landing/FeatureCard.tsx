'use client';

import React from 'react';
import { LucideIcon } from 'lucide-react';

interface FeatureCardProps {
  title: string;
  description: string;
  badge?: string;
  icon: LucideIcon;
  color: string;
  bg: string;
  border?: string;
  glow?: string;
  isVisible?: boolean;
  index?: number;
}

export default function FeatureCard({
  title,
  description,
  badge,
  icon: Icon,
  color,
  bg,
  border = 'border-white/10',
  glow = '',
  isVisible = true,
  index = 0,
}: FeatureCardProps) {
  // Cap stagger delay so cards lower down still snap in rapidly
  const staggerDelay = `${Math.min(index % 8, 7) * 45}ms`;

  return (
    <article
      style={{ transitionDelay: isVisible ? staggerDelay : '0ms' }}
      className={`group relative rounded-xl sm:rounded-2xl bg-[#090f20]/75 hover:bg-[#0d152b]/95 border border-white/[0.08] hover:border-white/20 p-3 sm:p-4 backdrop-blur-xl transition-all duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] flex flex-col justify-between gap-2.5 overflow-hidden ${glow} ${
        isVisible
          ? 'opacity-100 translate-y-0 scale-100'
          : 'opacity-0 translate-y-5 scale-[0.97]'
      }`}
    >
      {/* Subtle top edge highlight on hover */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"
      />

      {/* Compact Top Row: Icon + Title + Micro Tag */}
      <div className="flex items-start gap-2.5 min-w-0">
        <div
          className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl ${bg} ${border} border flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform duration-300`}
        >
          <Icon className={`w-4 h-4 sm:w-[18px] sm:h-[18px] ${color}`} strokeWidth={2.2} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <h3 className="text-[13px] sm:text-sm font-extrabold tracking-tight text-white group-hover:text-blue-100 transition-colors leading-snug truncate">
              {title}
            </h3>
          </div>
          {badge && (
            <span
              className={`inline-block mt-0.5 text-[9px] sm:text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.2 rounded ${bg} ${color}`}
            >
              {badge}
            </span>
          )}
        </div>
      </div>

      {/* Compact 2-3 Line Description */}
      <p className="text-[11.5px] sm:text-xs text-white/60 group-hover:text-white/75 leading-relaxed transition-colors">
        {description}
      </p>
    </article>
  );
}
