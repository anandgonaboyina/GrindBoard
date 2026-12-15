'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Layers, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import {
  CORE_FEATURES,
  FEATURE_CATEGORIES,
  FeatureCategory,
} from './featureData';

export default function FeatureShowcase() {
  const [activeCategory, setActiveCategory] = useState<FeatureCategory>('All');
  const [showAll, setShowAll] = useState(false);
  const [visibleIds, setVisibleIds] = useState<Record<string, boolean>>({});
  const listRef = useRef<HTMLDivElement>(null);

  const filteredFeatures = useMemo(() => {
    if (activeCategory === 'All') return CORE_FEATURES;
    return CORE_FEATURES.filter((item) => item.category === activeCategory);
  }, [activeCategory]);

  // Show top 6 by default so the hero stays clean, with 1-click expand for all 18
  const displayedFeatures = useMemo(() => {
    if (showAll || activeCategory !== 'All') return filteredFeatures;
    return filteredFeatures.slice(0, 6);
  }, [filteredFeatures, showAll, activeCategory]);

  useEffect(() => {
    const containerEl = listRef.current;
    if (!containerEl) return;

    if (typeof IntersectionObserver === 'undefined') {
      const all: Record<string, boolean> = {};
      displayedFeatures.forEach((f) => {
        all[f.id] = true;
      });
      setVisibleIds((prev) => ({ ...prev, ...all }));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('data-cap-id');
            if (id) {
              setVisibleIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
              observer.unobserve(entry.target);
            }
          }
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -20px 0px' }
    );

    const nodes = containerEl.querySelectorAll('[data-cap-id]');
    nodes.forEach((n) => observer.observe(n));

    return () => observer.disconnect();
  }, [displayedFeatures]);

  return (
    <div className="w-full flex flex-col gap-2.5 sm:gap-3 text-left">
      {/* Compact Header + Category Pills */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-wider text-blue-300 bg-blue-500/10 border border-blue-400/25 px-2.5 py-1 rounded-full">
            <Layers className="w-3 h-3 text-blue-400" />
            <span>System Capabilities ({CORE_FEATURES.length})</span>
          </span>
        </div>

        {/* Horizontal Filter Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
          {FEATURE_CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-bold whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-blue-500/20 text-white border border-blue-400/40'
                    : 'text-white/45 hover:text-white/80 bg-white/[0.02] border border-white/[0.06]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Vertical Stacked List (Compact Rows) */}
      <div ref={listRef} className="flex flex-col gap-1.5 sm:gap-2">
        {displayedFeatures.map((feat, idx) => {
          const Icon = feat.icon;
          const isVisible = !!visibleIds[feat.id];
          const delay = `${Math.min(idx % 6, 5) * 40}ms`;

          return (
            <div
              key={feat.id}
              data-cap-id={feat.id}
              style={{ transitionDelay: isVisible ? delay : '0ms' }}
              className={`group flex items-start gap-2.5 sm:gap-3 rounded-xl bg-[#090f20]/70 hover:bg-[#0e162e]/95 border border-white/[0.07] hover:border-white/20 p-2.5 sm:p-3 backdrop-blur-md transition-all duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
                isVisible
                  ? 'opacity-100 translate-y-0'
                  : 'opacity-0 translate-y-3'
              }`}
            >
              {/* Left Icon Box */}
              <div
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg ${feat.bg} ${feat.border} border flex items-center justify-center shrink-0 mt-0.5 group-hover:scale-105 transition-transform`}
              >
                <Icon className={`w-4 h-4 ${feat.color}`} strokeWidth={2.2} />
              </div>

              {/* Right Content */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <h3 className="text-xs sm:text-[13px] font-extrabold text-white group-hover:text-blue-100 transition-colors leading-snug">
                    {feat.title}
                  </h3>
                  <span
                    className={`text-[9px] sm:text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.2 rounded ${feat.bg} ${feat.color}`}
                  >
                    {feat.badge}
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-white/60 group-hover:text-white/75 leading-relaxed mt-0.5">
                  {feat.description}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Expand / Collapse All 18 Capabilities */}
      {activeCategory === 'All' && CORE_FEATURES.length > 6 && (
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          className="w-full py-2 rounded-xl text-[11px] sm:text-xs font-bold text-blue-200 hover:text-white bg-blue-500/10 hover:bg-blue-500/20 border border-blue-400/25 transition-all flex items-center justify-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5 text-blue-400" />
          <span>
            {showAll
              ? 'Collapse Capability List'
              : `View All ${CORE_FEATURES.length} Built-In Capabilities`}
          </span>
          {showAll ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      )}
    </div>
  );
}
