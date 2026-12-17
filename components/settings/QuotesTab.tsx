'use client';

import React, { useState, useCallback } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { markIdleActivity } from '@/lib/idleState';
import {
  BellRing,
  Check,
  Clock,
  Code,
  Copy,
  Edit3,
  FileJson,
  MessageSquare,
  Plus,
  Sparkles,
  Timer as TimerIcon,
  Trash2,
  X,
} from 'lucide-react';
import ScrollableWithArrows from '../ScrollableWithArrows';

interface QuotesTabProps {
  showAlertModal: (title: string, message: React.ReactNode, onConfirm?: () => void) => void;
}

const THRESHOLD_PRESETS = [2, 5, 10, 15, 30];
const COOLDOWN_PRESETS = [3, 5, 10, 15];

export default React.memo(function QuotesTab({ showAlertModal }: QuotesTabProps) {
  const {
    idleOverlayEnabled,
    setIdleOverlayEnabled,
    timerCompleteQuoteEnabled,
    setTimerCompleteQuoteEnabled,
    intervalQuoteEnabled,
    setIntervalQuoteEnabled,
    idleThresholdMins,
    setIdleThresholdMins,
    idleCooldownMins,
    setIdleCooldownMins,
    customQuotes,
    setCustomQuotes,
    idleQuoteSource,
    setIdleQuoteSource,
    useDefaultQuotes,
    setUseDefaultQuotes,
  } = useDashboardStore();

  const effectiveEnabled = Boolean(idleOverlayEnabled);
  const effectiveTimerCompleteQuote = Boolean(timerCompleteQuoteEnabled);
  const effectiveIntervalQuote = Boolean(intervalQuoteEnabled);
  const effectiveThreshold = Math.max(1, Number(idleThresholdMins) || 15);
  const effectiveCooldown = Math.max(1, Number(idleCooldownMins) || 5);
  const effectiveSource = idleQuoteSource || 'both';
  const effectiveDefaultQuotes = useDefaultQuotes ?? true;

  const [newQuoteText, setNewQuoteText] = useState('');
  const [newQuoteAuthor, setNewQuoteAuthor] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [showBulkAddModal, setShowBulkAddModal] = useState(false);
  const [bulkQuotesJson, setBulkQuotesJson] = useState('');
  const [copiedJson, setCopiedJson] = useState(false);

  const handleToggleEnabled = () => {
    const next = !effectiveEnabled;
    if (next) {
      markIdleActivity();
    }
    setIdleOverlayEnabled(next);
  };

  const handleCopyJsonExample = useCallback(() => {
    const example = '[\n  {"text": "Stay hungry, stay foolish.", "author": "Steve Jobs"}\n]';
    navigator.clipboard.writeText(example);
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  }, []);

  const handleAddQuote = useCallback(() => {
    if (!newQuoteText.trim()) return;
    const author = newQuoteAuthor.trim() || 'Unknown';
    if (customQuotes.length >= 50) return showAlertModal('Limit Reached', 'Maximum 50 custom quotes allowed.');
    setCustomQuotes([...customQuotes, { text: newQuoteText.trim(), author }]);
    setNewQuoteText('');
    setNewQuoteAuthor('');
  }, [newQuoteText, newQuoteAuthor, customQuotes, setCustomQuotes, showAlertModal]);

  const handleStartEdit = (idx: number) => {
    const q = customQuotes[idx];
    if (!q) return;
    setEditingIndex(idx);
    setEditText(q.text || '');
    setEditAuthor(q.author || '');
  };

  const handleSaveEdit = () => {
    if (editingIndex === null) return;
    const trimmed = editText.trim();
    if (!trimmed) return;
    const next = customQuotes.map((q, idx) =>
      idx === editingIndex ? { text: trimmed, author: editAuthor.trim() || 'Unknown' } : q,
    );
    setCustomQuotes(next);
    setEditingIndex(null);
    setEditText('');
    setEditAuthor('');
  };

  const handleBulkAddQuotes = useCallback(() => {
    try {
      const parsed = JSON.parse(bulkQuotesJson);
      if (!Array.isArray(parsed)) throw new Error('Must be an array of objects.');
      const validQuotes = parsed
        .filter((q: any) => q.text && typeof q.text === 'string')
        .map((q: any) => ({
          text: q.text.trim(),
          author: q.author && typeof q.author === 'string' ? q.author.trim() : 'Unknown',
        }));
      if (validQuotes.length === 0) return showAlertModal('Import Failed', 'No valid quotes found in JSON.');
      const newQuotes = [...customQuotes, ...validQuotes].slice(0, 50);
      setCustomQuotes(newQuotes);
      setShowBulkAddModal(false);
      setBulkQuotesJson('');
      showAlertModal('Quotes Imported', `Successfully added ${validQuotes.length} quotes! (Max 50)`);
    } catch {
      showAlertModal(
        'Invalid Format',
        'Invalid JSON format. Please provide an array of objects like: [{"text": "Quote", "author": "Author"}]',
      );
    }
  }, [bulkQuotesJson, customQuotes, setCustomQuotes, showAlertModal]);

  const handleDeleteQuote = useCallback(
    (index: number) => {
      setCustomQuotes(customQuotes.filter((_, i) => i !== index));
      if (editingIndex === index) setEditingIndex(null);
    },
    [customQuotes, editingIndex, setCustomQuotes],
  );

  const handleDeleteAllQuotes = useCallback(() => {
    showAlertModal('Clear All Quotes', 'Are you sure you want to delete all custom quotes? This cannot be undone.', () => {
      setCustomQuotes([]);
      setEditingIndex(null);
    });
  }, [setCustomQuotes, showAlertModal]);

  return (
    <div className="flex flex-col gap-3 md:gap-4 min-h-[50vh] animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 px-1">
        <div className="flex flex-col">
          <h3 className="text-sm md:text-base font-bold text-white/90 tracking-tight">Quote Settings</h3>
          <p className="text-white/50 text-[10px] md:text-[11px] leading-snug break-words mt-0.5">
            Configure motivational quote popups for idle checks, timer completions, interval beeps, squeeze cooldowns, and custom quote pools.
          </p>
        </div>
      </div>

      {/* 1. Master Toggle */}
      <div
        role="switch"
        aria-checked={effectiveEnabled}
        onClick={handleToggleEnabled}
        className="group flex flex-row items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/10 hover:border-amber-400/35 gap-3 shadow-sm transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`p-2 rounded-lg border shrink-0 transition-colors ${effectiveEnabled ? 'bg-amber-500/20 border-amber-400/40' : 'bg-white/5 border-white/10'}`}>
            <BellRing className={`w-4 h-4 transition-colors ${effectiveEnabled ? 'text-amber-300' : 'text-white/45'}`} />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold text-[11px] md:text-xs text-white/95">
              Enable Quote &amp; Idle Time Overlay
            </span>
            <span className="text-[9px] md:text-[10px] text-white/50 leading-snug mt-0.5">
              Show an always-on-top elapsed idle timer &amp; quote modal over any app when no focus timer is running (default OFF).
            </span>
          </div>
        </div>
        <button
          type="button"
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 outline-none ${effectiveEnabled ? 'bg-amber-500' : 'bg-white/15 group-hover:bg-white/25'}`}
        >
          <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${effectiveEnabled ? 'translate-x-4.5' : 'translate-x-1'}`} />
        </button>
      </div>

      {/* Motivational Quote Popups for Timer Completion & Interval Beeps (Both Default OFF) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          role="switch"
          aria-checked={effectiveTimerCompleteQuote}
          onClick={() => setTimerCompleteQuoteEnabled(!effectiveTimerCompleteQuote)}
          className="group flex flex-row items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/10 hover:border-rose-400/35 gap-3 shadow-sm transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-lg border shrink-0 transition-colors ${effectiveTimerCompleteQuote ? 'bg-rose-500/20 border-rose-400/40' : 'bg-white/5 border-white/10'}`}>
              <Sparkles className={`w-4 h-4 transition-colors ${effectiveTimerCompleteQuote ? 'text-rose-300' : 'text-white/45'}`} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[11px] text-white/95">
                Quote Popup on Timer End
              </span>
              <span className="text-[9.5px] text-white/50 leading-snug mt-0.5">
                Show big motivational quote with Stop button when focus timer completes (default OFF).
              </span>
            </div>
          </div>
          <button
            type="button"
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 outline-none ${effectiveTimerCompleteQuote ? 'bg-rose-500' : 'bg-white/15 group-hover:bg-white/25'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${effectiveTimerCompleteQuote ? 'translate-x-4.5' : 'translate-x-1'}`} />
          </button>
        </div>

        <div
          role="switch"
          aria-checked={effectiveIntervalQuote}
          onClick={() => setIntervalQuoteEnabled(!effectiveIntervalQuote)}
          className="group flex flex-row items-center justify-between p-3 rounded-xl bg-white/[0.03] border border-white/10 hover:border-sky-400/35 gap-3 shadow-sm transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-lg border shrink-0 transition-colors ${effectiveIntervalQuote ? 'bg-sky-500/20 border-sky-400/40' : 'bg-white/5 border-white/10'}`}>
              <TimerIcon className={`w-4 h-4 transition-colors ${effectiveIntervalQuote ? 'text-sky-300' : 'text-white/45'}`} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[11px] text-white/95">
                Quote Popup on Interval Beeps
              </span>
              <span className="text-[9.5px] text-white/50 leading-snug mt-0.5">
                Show big motivational quote with Continue button on interval beeps (default OFF).
              </span>
            </div>
          </div>
          <button
            type="button"
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 outline-none ${effectiveIntervalQuote ? 'bg-sky-500' : 'bg-white/15 group-hover:bg-white/25'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${effectiveIntervalQuote ? 'translate-x-4.5' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      {/* 2. Interval / Trigger Time Span */}
      <div className="flex flex-col gap-2.5 p-3 rounded-xl bg-white/[0.02] border border-white/10 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0">
            <span className="font-bold text-[11px] md:text-xs text-white/90 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              Interval / Trigger Time Span
            </span>
            <span className="text-[9px] md:text-[10px] text-white/50 mt-0.5">
              Measured from the last time a focus timer ran; triggers every interval while away from focus.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="number"
              min={1}
              max={180}
              value={effectiveThreshold}
              onChange={(e) => setIdleThresholdMins(Number(e.target.value))}
              aria-label="Custom interval trigger minutes"
              className="w-14 bg-black/50 border border-amber-400/40 rounded-lg px-2 py-1 text-xs font-mono font-bold text-amber-300 text-center outline-none focus:border-amber-400"
            />
            <span className="text-[10px] text-white/50 font-semibold">min</span>
          </div>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {THRESHOLD_PRESETS.map((m) => {
            const active = effectiveThreshold === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setIdleThresholdMins(m)}
                className={`py-1.5 rounded-lg border text-[10px] md:text-[11px] font-bold cursor-pointer transition-colors ${
                  active
                    ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                    : 'bg-black/30 border-white/10 text-white/65 hover:text-white'
                }`}
              >
                {m}m
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Squeeze Cooldown Time Span (idle overlay stays open & keeps counting until user squeezes/skips) */}
      <div className="flex flex-col gap-2 p-3 rounded-xl bg-white/[0.02] border border-white/10 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0">
            <span className="font-bold text-[11px] md:text-xs text-white/90 flex items-center gap-1.5">
              <TimerIcon className="w-3.5 h-3.5 text-sky-400" />
              Squeeze Cooldown Span
            </span>
            <span className="text-[9px] md:text-[10px] text-white/50 mt-0.5">
              Stays visible &amp; counting until you Squeeze or Start Focus; snooze delay before reappearing.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="number"
              min={1}
              max={120}
              value={effectiveCooldown}
              onChange={(e) => setIdleCooldownMins(Number(e.target.value))}
              aria-label="Custom squeeze cooldown minutes"
              className="w-14 bg-black/50 border border-sky-400/40 rounded-lg px-2 py-1 text-xs font-mono font-bold text-sky-300 text-center outline-none focus:border-sky-400"
            />
            <span className="text-[10px] text-white/50 font-semibold">min</span>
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
                className={`py-1.5 rounded-lg border text-[10px] md:text-[11px] font-bold cursor-pointer transition-colors ${
                  active
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-black/30 border-white/10 text-white/65 hover:text-white'
                }`}
              >
                {m}m
              </button>
            );
          })}
        </div>
      </div>

      {/* 5. Quote Source & Custom Quotes Manager */}
      <div className="flex flex-col gap-2.5 p-3 rounded-xl bg-white/[0.02] border border-white/10 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col min-w-0">
            <span className="font-bold text-[11px] md:text-xs text-white/90">Quote Source Pool</span>
            <span className="text-[9px] md:text-[10px] text-white/50 leading-snug mt-0.5">
              Pick non-repeating quotes from Custom Quotes, Default Time Quotes, or Both.
            </span>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'custom', label: 'Custom Quotes', desc: 'Your saved list' },
              { id: 'default', label: 'Default Time Quotes', desc: 'Built-in focus quotes' },
              { id: 'both', label: 'Both Pools', desc: 'Combined rotation' },
            ] as const
          ).map((opt) => {
            const active = effectiveSource === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setIdleQuoteSource(opt.id)}
                className={`p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-pink-500/20 border-pink-400/70 text-white'
                    : 'bg-black/30 border-white/10 text-white/65 hover:text-white hover:border-white/20'
                }`}
              >
                <div className="text-[10px] md:text-[11px] font-bold leading-tight">{opt.label}</div>
                <div className="text-[8.5px] md:text-[9px] text-white/50 mt-0.5">{opt.desc}</div>
              </button>
            );
          })}
        </div>

        <div
          className="group flex flex-row items-center justify-between p-2.5 rounded-xl bg-black/30 border border-white/5 hover:border-white/10 gap-3 transition-colors cursor-pointer"
          onClick={() => setUseDefaultQuotes(!effectiveDefaultQuotes)}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-1.5 rounded-lg border shrink-0 transition-colors ${effectiveDefaultQuotes ? 'bg-emerald-500/20 border-emerald-500/30' : 'bg-white/5 border-white/10'}`}>
              <MessageSquare className={`w-3.5 h-3.5 transition-colors ${effectiveDefaultQuotes ? 'text-emerald-400' : 'text-white/40'}`} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[10.5px] md:text-[11px] text-white/90">Include Default Time Quotes</span>
              <span className="text-[9px] text-white/50 leading-snug">Keep curated focus &amp; time-awareness quotes enabled in rotation</span>
            </div>
          </div>
          <button
            type="button"
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 outline-none ${effectiveDefaultQuotes ? 'bg-emerald-500' : 'bg-white/10 group-hover:bg-white/20'}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${effectiveDefaultQuotes ? 'translate-x-4.5' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      {/* Custom Quotes CRUD Manager */}
      <div className="flex flex-col gap-2.5 p-2.5 md:p-3 rounded-xl bg-black/20 border border-white/10">
        <div className="bg-black/40 border border-white/5 rounded-xl p-2.5 md:p-3 flex flex-col gap-2 shadow-inner">
          <h4 className="text-[10px] md:text-[11px] font-bold text-white/80 uppercase tracking-widest flex items-center gap-1.5">
            <Plus className="w-3 h-3 text-pink-400" /> Add Custom Quote
          </h4>
          <input
            type="text"
            placeholder="Quote text..."
            value={newQuoteText}
            onChange={(e) => setNewQuoteText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddQuote();
            }}
            className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-[10px] md:text-xs outline-none focus:border-pink-500/50 placeholder:text-white/30 text-white font-medium shadow-inner transition-colors"
          />
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Author (optional)"
              value={newQuoteAuthor}
              onChange={(e) => setNewQuoteAuthor(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddQuote();
              }}
              className="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-[10px] md:text-xs outline-none focus:border-pink-500/50 placeholder:text-white/30 text-white font-medium shadow-inner transition-colors"
            />
            <button
              type="button"
              onClick={handleAddQuote}
              disabled={!newQuoteText.trim() || customQuotes.length >= 50}
              className="bg-pink-500/20 border border-pink-500/30 hover:bg-pink-500 disabled:opacity-50 disabled:hover:bg-pink-500/20 text-pink-300 hover:text-white px-4 py-2 rounded-lg text-[10px] md:text-xs font-bold transition-all active:scale-95 shrink-0 cursor-pointer"
            >
              Add
            </button>
          </div>
        </div>

        <div className="flex justify-between items-center px-1 pt-1 border-t border-white/5 mt-1">
          <span className="text-[10px] md:text-[11px] font-bold text-white/70">Your Custom Quotes ({customQuotes.length}/50)</span>
          <div className="flex gap-2">
            {customQuotes.length > 0 && (
              <button
                type="button"
                onClick={handleDeleteAllQuotes}
                className="flex items-center gap-1 text-[9px] md:text-[10px] text-red-400 hover:text-red-300 font-bold bg-red-500/10 hover:bg-red-500/20 px-2 py-1.5 rounded border border-red-500/20 transition-all cursor-pointer"
              >
                <Trash2 className="w-3 h-3" /> Clear All
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowBulkAddModal(true)}
              className="flex items-center gap-1 text-[9px] md:text-[10px] text-pink-400 hover:text-white font-bold bg-pink-500/10 hover:bg-pink-500/30 px-2 py-1.5 rounded border border-pink-500/20 transition-all cursor-pointer"
            >
              <FileJson className="w-3 h-3" /> Bulk Add JSON
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 h-[24vh] md:h-[28vh]">
          <ScrollableWithArrows className="custom-scrollbar pr-1">
            <div className="flex flex-col gap-1.5">
              {customQuotes.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-white/30 bg-black/20 rounded-xl border border-white/5 px-2">
                  <MessageSquare className="w-6 h-6 opacity-20" />
                  <span className="text-[10px] md:text-xs italic text-center">No custom quotes added.<br />Add some above!</span>
                </div>
              ) : (
                customQuotes.map((q, idx) => (
                  <div key={idx} className="group flex flex-col p-3 bg-black/30 border border-white/5 hover:border-white/10 rounded-xl gap-2 transition-colors shadow-sm">
                    {editingIndex === idx ? (
                      <div className="flex flex-col gap-1.5">
                        <input
                          type="text"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          placeholder="Quote text..."
                          className="w-full bg-black/50 border border-pink-400/40 rounded-lg px-2.5 py-1.5 text-[10px] md:text-xs text-white outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editAuthor}
                            onChange={(e) => setEditAuthor(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveEdit();
                            }}
                            placeholder="Author"
                            className="flex-1 bg-black/50 border border-white/15 rounded-lg px-2.5 py-1 text-[10px] md:text-xs text-white outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSaveEdit}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingIndex(null)}
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 text-[10px] font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-col min-w-0 pr-2">
                          <span className="text-[10px] md:text-[11px] text-white/90 break-words leading-snug font-medium group-hover:text-white">&ldquo;{q.text}&rdquo;</span>
                          <span className="text-[8px] md:text-[9px] text-pink-300/80 font-bold tracking-wide mt-1.5">&mdash; {q.author || 'Unknown'}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(idx)}
                            className="p-1.5 text-white/50 hover:text-sky-300 bg-white/5 hover:bg-sky-500/15 rounded-lg transition-all cursor-pointer"
                            title="Edit Quote"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuote(idx)}
                            className="p-1.5 text-white/50 hover:text-red-400 bg-white/5 hover:bg-red-500/15 rounded-lg transition-all cursor-pointer"
                            title="Delete Quote"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </ScrollableWithArrows>
        </div>
      </div>

      {/* GRINDBOT CONTEXT-AWARE QUOTES INFO */}
      <div className="flex items-start gap-2.5 mt-1 bg-sky-500/10 border border-sky-400/25 rounded-xl p-3 shadow-sm">
        <div className="p-1.5 bg-sky-500/15 text-sky-400 rounded-lg border border-sky-400/30 shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
        <div className="flex flex-col min-w-0">
          <h4 className="font-bold text-[11px] md:text-xs text-sky-300 tracking-tight">
            GrindBot Dynamic System Prompts
          </h4>
          <p className="text-[9.5px] md:text-[10.5px] text-white/65 leading-snug mt-0.5 break-words">
            GrindBot&apos;s Solo Leveling System quotes update automatically inside the Companion System modal based on time of day, focus hours, leaderboard rank, and pending quests.
          </p>
        </div>
      </div>

      {/* Bulk Add Quotes JSON Modal */}
      {showBulkAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 animate-in fade-in" onClick={() => setShowBulkAddModal(false)} />
          <div className="relative w-full max-w-lg bg-slate-950/98 border border-white/15 ring-1 ring-white/10 rounded-2xl flex flex-col p-5 animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-4 bg-white/5 p-3 rounded-xl border border-white/10">
              <div className="flex items-center gap-2.5">
                <Code className="text-pink-400 w-4 h-4" />
                <h4 className="text-xs md:text-sm font-bold uppercase tracking-widest text-white/90">Bulk Import JSON</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkAddModal(false)}
                className="p-1.5 text-white/50 hover:text-white bg-black/40 hover:bg-white/10 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[10px] md:text-[11px] text-white/60 mb-2 px-1 break-words">Format must be valid JSON matching this exact structure:</p>
            <div className="flex items-center justify-between bg-black/60 px-3 py-2.5 rounded-lg border border-white/5 mb-3">
              <code className="text-pink-300 text-[9px] md:text-[10px] font-mono break-all pr-2">
                {`[{"text": "Stay hungry, stay foolish.", "author": "Steve Jobs"}]`}
              </code>
              <button
                type="button"
                onClick={handleCopyJsonExample}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[9px] md:text-[10px] font-bold text-white/70 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-md transition-all active:scale-95 shrink-0"
              >
                {copiedJson ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedJson ? <span className="text-green-400">Copied!</span> : 'Copy Format'}
              </button>
            </div>
            <textarea
              value={bulkQuotesJson}
              onChange={(e) => setBulkQuotesJson(e.target.value)}
              className="w-full h-48 bg-black/40 border border-pink-500/20 rounded-xl p-3 md:p-4 text-[10px] md:text-xs font-mono outline-none focus:border-pink-500/50 text-pink-100/80 resize-none custom-scrollbar shadow-inner transition-colors"
              placeholder='[&#10;  {"text": "Stay hungry, stay foolish.", "author": "Steve Jobs"}&#10;]'
            />
            <div className="flex justify-end gap-3 mt-4">
              <button
                type="button"
                onClick={() => setShowBulkAddModal(false)}
                className="px-5 py-2.5 rounded-xl text-[11px] md:text-xs font-bold text-white/60 hover:text-white hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkAddQuotes}
                disabled={!bulkQuotesJson.trim()}
                className="bg-pink-500 hover:bg-pink-400 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl text-[11px] md:text-xs font-bold transition-all shadow-lg shadow-pink-500/20 active:scale-95"
              >
                Import JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
