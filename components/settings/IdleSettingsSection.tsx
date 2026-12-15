'use client';

import React, { useState } from 'react';
import { BellRing, Clock, Plus, Trash2 } from 'lucide-react';
import { useDashboardStore } from '@/store/dashboardStore';
import { markIdleActivity } from '@/lib/idleState';

const THRESHOLD_PRESETS = [2, 5, 10, 15];
const COOLDOWN_PRESETS = [3, 5, 10, 15];

interface IdleSettingsSectionProps {
  compact?: boolean;
}

export default function IdleSettingsSection({ compact = false }: IdleSettingsSectionProps) {
  const {
    idleOverlayEnabled,
    setIdleOverlayEnabled,
    idleThresholdMins,
    setIdleThresholdMins,
    idleCooldownMins,
    setIdleCooldownMins,
    idleQuoteSource,
    setIdleQuoteSource,
    useDefaultQuotes,
    setUseDefaultQuotes,
    customQuotes,
    setCustomQuotes,
  } = useDashboardStore();

  const [newQuoteText, setNewQuoteText] = useState('');
  const [newQuoteAuthor, setNewQuoteAuthor] = useState('');

  const effectiveThreshold = Math.max(1, Number(idleThresholdMins) || 15);
  const effectiveCooldown = Math.max(1, Number(idleCooldownMins) || 5);
  const effectiveSource = idleQuoteSource || 'both';
  const effectiveDefaultQuotes = useDefaultQuotes ?? true;

  const handleToggleEnabled = () => {
    const next = !idleOverlayEnabled;
    if (next) {
      markIdleActivity();
    }
    setIdleOverlayEnabled(next);
  };

  const handleAddCustomQuote = () => {
    const txt = newQuoteText.trim();
    if (!txt || customQuotes.length >= 50) return;
    setCustomQuotes([...customQuotes, { text: txt, author: newQuoteAuthor.trim() || 'Unknown' }]);
    setNewQuoteText('');
    setNewQuoteAuthor('');
  };

  return (
    <div
      className={
        compact
          ? 'flex flex-col gap-2.5 pt-2 border-t border-white/10'
          : 'bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col min-w-0">
          <span className={compact ? 'text-[10px] text-white/90 font-bold flex items-center gap-1.5' : 'text-xs font-bold text-slate-200 flex items-center gap-1.5'}>
            <BellRing className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            Idle Time &amp; Quote Overlay
          </span>
          <span className={compact ? 'text-[8.5px] text-white/50 leading-snug' : 'text-xs text-slate-400 leading-snug'}>
            Show an always-on-top idle timer &amp; quote modal over any app when no focus session is running.
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(idleOverlayEnabled)}
          onClick={handleToggleEnabled}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 cursor-pointer ${
            idleOverlayEnabled ? 'bg-amber-500' : 'bg-white/20'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              idleOverlayEnabled ? 'translate-x-4.5' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {idleOverlayEnabled && (
        <div className="flex flex-col gap-2.5 pt-1">
          {/* Idle trigger threshold */}
          <div className="flex flex-col gap-1.5 bg-black/30 border border-white/10 rounded-xl p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-white/80 flex items-center gap-1">
                <Clock className="w-3 h-3 text-amber-400" />
                Idle Trigger Time Span
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={effectiveThreshold}
                  onChange={(e) => setIdleThresholdMins(Number(e.target.value))}
                  aria-label="Custom idle trigger minutes"
                  className="w-12 bg-black/50 border border-amber-400/35 rounded px-1.5 py-0.5 text-[11px] font-mono font-bold text-amber-300 text-center outline-none focus:border-amber-400"
                />
                <span className="text-[9.5px] text-white/50 font-semibold">min</span>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {THRESHOLD_PRESETS.map((m) => {
                const active = effectiveThreshold === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setIdleThresholdMins(m)}
                    className={`py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {m}m
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cooldown / Snooze */}
          <div className="flex flex-col gap-1.5 bg-black/30 border border-white/10 rounded-xl p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-white/80">Squeeze Cooldown / Snooze</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={effectiveCooldown}
                  onChange={(e) => setIdleCooldownMins(Number(e.target.value))}
                  aria-label="Custom squeeze cooldown minutes"
                  className="w-12 bg-black/50 border border-sky-400/35 rounded px-1.5 py-0.5 text-[11px] font-mono font-bold text-sky-300 text-center outline-none focus:border-sky-400"
                />
                <span className="text-[9.5px] text-white/50 font-semibold">min</span>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {COOLDOWN_PRESETS.map((m) => {
                const active = effectiveCooldown === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setIdleCooldownMins(m)}
                    className={`py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {m}m
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quote Pool Mode + Default Toggle */}
          <div className="flex flex-col gap-2 bg-black/30 border border-white/10 rounded-xl p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-white/80">Overlay Quote Source</span>
              <button
                type="button"
                onClick={() => setUseDefaultQuotes(!effectiveDefaultQuotes)}
                className={`px-2 py-0.5 rounded-md border text-[9px] font-bold cursor-pointer transition-colors ${
                  effectiveDefaultQuotes
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-white/50'
                }`}
              >
                Default Time Quotes: {effectiveDefaultQuotes ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'custom', label: 'Custom' },
                  { id: 'default', label: 'Default' },
                  { id: 'both', label: 'Both' },
                ] as const
              ).map((opt) => {
                const active = effectiveSource === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIdleQuoteSource(opt.id)}
                    className={`py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                      active
                        ? 'bg-pink-500/20 border-pink-400 text-pink-200'
                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Inline Custom Quotes Manager */}
            <div className="flex flex-col gap-1.5 pt-1 border-t border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] font-bold text-white/65">
                  Custom Quotes ({customQuotes.length}/50)
                </span>
              </div>
              <input
                type="text"
                placeholder="Add custom focus/time quote..."
                value={newQuoteText}
                onChange={(e) => setNewQuoteText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddCustomQuote()}
                className="w-full bg-black/50 border border-white/10 rounded-lg px-2.5 py-1.5 text-[10px] text-white placeholder:text-white/30 outline-none focus:border-pink-400/50"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Author (optional)"
                  value={newQuoteAuthor}
                  onChange={(e) => setNewQuoteAuthor(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddCustomQuote()}
                  className="flex-1 bg-black/50 border border-white/10 rounded-lg px-2.5 py-1 text-[10px] text-white placeholder:text-white/30 outline-none focus:border-pink-400/50"
                />
                <button
                  type="button"
                  onClick={handleAddCustomQuote}
                  disabled={!newQuoteText.trim() || customQuotes.length >= 50}
                  className="px-2.5 py-1 rounded-lg bg-pink-500/20 hover:bg-pink-500/35 disabled:opacity-40 border border-pink-400/40 text-pink-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {customQuotes.length > 0 && (
                <div className="max-h-24 overflow-y-auto custom-scrollbar flex flex-col gap-1 pr-0.5">
                  {customQuotes.slice(0, 6).map((q, idx) => (
                    <div
                      key={`${q.text}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-black/40 border border-white/5 text-[9.5px]"
                    >
                      <span className="truncate text-white/80">
                        &ldquo;{q.text}&rdquo; <span className="text-white/40">— {q.author || 'Unknown'}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setCustomQuotes(customQuotes.filter((_, i) => i !== idx))}
                        className="text-white/35 hover:text-red-400 shrink-0 cursor-pointer"
                        title="Delete quote"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {customQuotes.length > 6 && (
                    <span className="text-[9px] text-white/40 text-center">
                      +{customQuotes.length - 6} more in Settings → Quotes
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
