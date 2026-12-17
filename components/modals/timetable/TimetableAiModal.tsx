'use client';

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Sparkles, Copy, Check, Upload, PlusCircle, AlertCircle } from 'lucide-react';
import { useTimetableStore, pushTimetableToDB } from '@/store/timetableStore';
import {
  buildAiRulesPrompt,
  exportAiTimetableSnapshot,
  fillCommaTopicsIntoAvailableSlots,
  parseAndApplyAiImport,
  type TimetableScope,
  type TimetableStoreSnapshot,
} from '@/lib/timetableAiHelper';

interface TimetableAiModalProps {
  isOpen: boolean;
  initialViewMode: 'weekdays' | 'weekends';
  isDark: boolean;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
}

export default function TimetableAiModal({
  isOpen,
  initialViewMode,
  isDark,
  onClose,
  onSuccessToast,
}: TimetableAiModalProps) {
  const {
    timetableGrid,
    timetableColors,
    weekdayTimes,
    weekendTimes,
    timetableStartTime,
    timetableWeekendStartTime,
    timetableCategories,
  } = useTimetableStore();

  const [scope, setScope] = useState<TimetableScope>(initialViewMode);
  const [copiedMode, setCopiedMode] = useState<'rules' | 'json' | null>(null);
  const [topicsInput, setTopicsInput] = useState('');
  const [treatFreeAsOpen, setTreatFreeAsOpen] = useState(true);
  const [jsonInput, setJsonInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const snapshot: TimetableStoreSnapshot = useMemo(
    () => ({
      timetableGrid,
      timetableColors,
      weekdayTimes,
      weekendTimes,
      timetableStartTime,
      timetableWeekendStartTime,
      timetableCategories,
    }),
    [
      timetableGrid,
      timetableColors,
      weekdayTimes,
      weekendTimes,
      timetableStartTime,
      timetableWeekendStartTime,
      timetableCategories,
    ]
  );

  const topicPreview = useMemo(() => {
    if (!topicsInput.trim()) return null;
    return fillCommaTopicsIntoAvailableSlots(topicsInput, snapshot, scope, treatFreeAsOpen);
  }, [topicsInput, snapshot, scope, treatFreeAsOpen]);

  const jsonPreview = useMemo(() => {
    if (!jsonInput.trim()) return null;
    return parseAndApplyAiImport(jsonInput, snapshot);
  }, [jsonInput, snapshot]);

  if (!isOpen || typeof document === 'undefined') return null;

  const copyText = async (text: string, mode: 'rules' | 'json') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 2000);
      onSuccessToast(mode === 'rules' ? 'AI rules + current schedule copied!' : 'Current schedule JSON copied!');
    } catch {
      onSuccessToast('Clipboard copy failed — please allow clipboard access.');
    }
  };

  const handleApplyCommaTopics = () => {
    if (!topicPreview || topicPreview.placed.length === 0) {
      setImportError('No matching available/Free slots found in selected scope.');
      return;
    }
    const patch = { timetableGrid: topicPreview.nextGrid };
    useTimetableStore.setState(patch);
    pushTimetableToDB(patch);
    const leftNote =
      topicPreview.unplaced.length > 0
        ? ` (${topicPreview.unplaced.length} left — add more rows to fit all)`
        : '';
    onSuccessToast(`Added ${topicPreview.placed.length} topic(s) into available slots${leftNote}!`);
    setTopicsInput('');
    setImportError(null);
  };

  const handleApplyJsonImport = () => {
    const res = parseAndApplyAiImport(jsonInput, snapshot);
    if (!res.success || !res.patch) {
      setImportError(res.error || 'Could not import JSON.');
      return;
    }
    useTimetableStore.setState(res.patch as any);
    pushTimetableToDB(res.patch);
    onSuccessToast(res.summary || 'Timetable imported successfully!');
    setJsonInput('');
    setImportError(null);
    onClose();
  };

  return createPortal(
    <div
      data-portal-modal="true"
      className="fixed inset-0 z-[100000] bg-transparent flex items-center justify-center p-2.5 sm:p-5 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        data-overlay-interactive="true"
        onClick={(e) => e.stopPropagation()}
        className={`pointer-events-auto relative w-full max-w-[96vw] sm:max-w-2xl max-h-[88dvh] overflow-hidden rounded-2xl border flex flex-col ${
          isDark
            ? 'bg-[#0a0d16]/98 border-violet-400/35 ring-1 ring-white/10 text-white'
            : 'bg-white/98 border-slate-300 ring-1 ring-black/10 text-slate-900'
        }`}
      >
        {/* Pinned Top Header — Close X always fixed at top-right */}
        <div
          className={`flex flex-nowrap items-start justify-between gap-3 px-4 py-3 sm:px-5 sm:py-4 border-b shrink-0 ${
            isDark ? 'border-white/10 bg-[#0d111d]/95' : 'border-slate-200 bg-slate-50/90'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="p-1.5 rounded-xl bg-violet-500/20 border border-violet-400/30 text-violet-400 shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-black tracking-tight leading-snug">
                AI Timetable Rules, Import &amp; Quick Fill
              </h3>
              <p className={`text-[10.5px] sm:text-xs leading-snug mt-0.5 ${isDark ? 'text-white/55' : 'text-slate-500'}`}>
                Auto-aligns dynamic duration slots — supports Weekdays only, Weekends only, or Both.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 sm:p-2 rounded-xl bg-current/5 hover:bg-current/15 transition-colors cursor-pointer shrink-0"
            aria-label="Close"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3.5 sm:p-5 flex flex-col gap-3.5">

        {/* Scope Selector + Copy AI Rules / Current JSON */}
        <div
          className={`rounded-xl border p-3 flex flex-col gap-2.5 ${
            isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-violet-400">
              1. Copy AI Rules or Current JSON
            </span>
            <div className="flex items-center gap-1 bg-black/20 p-0.5 rounded-lg border border-current/10">
              {(['weekdays', 'weekends', 'both'] as TimetableScope[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setScope(s)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold capitalize transition-all cursor-pointer ${
                    scope === s
                      ? 'bg-violet-500 text-white shadow'
                      : isDark
                        ? 'text-white/60 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => copyText(buildAiRulesPrompt(snapshot, scope), 'rules')}
              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow transition-all active:scale-95 cursor-pointer"
            >
              {copiedMode === 'rules' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'rules' ? 'Copied Prompt & Rules!' : 'Copy AI Rules + Current Schedule'}</span>
            </button>

            <button
              type="button"
              onClick={() => copyText(JSON.stringify(exportAiTimetableSnapshot(snapshot, scope), null, 2), 'json')}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold transition-all active:scale-95 cursor-pointer ${
                isDark
                  ? 'bg-white/5 hover:bg-white/10 border-white/15 text-white'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
              }`}
            >
              {copiedMode === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedMode === 'json' ? 'Copied JSON!' : 'Copy Current JSON'}</span>
            </button>
          </div>
        </div>

        {/* Comma-Separated Quick Slot Fill */}
        <div
          className={`rounded-xl border p-3 flex flex-col gap-2 ${
            isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
              2. Quick Fill Comma-Separated Topics
            </span>
            <label className="flex items-center gap-1.5 text-[10px] font-semibold cursor-pointer select-none">
              <input
                type="checkbox"
                checked={treatFreeAsOpen}
                onChange={(e) => setTreatFreeAsOpen(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>Treat &ldquo;Free&rdquo; cells as available</span>
            </label>
          </div>

          <input
            type="text"
            value={topicsInput}
            onChange={(e) => {
              setTopicsInput(e.target.value);
              setImportError(null);
            }}
            placeholder="e.g. Graphs, Dynamic Programming, System Design, Mock Test"
            className={`w-full rounded-xl border px-3 py-2 text-xs outline-none transition-colors ${
              isDark
                ? 'bg-black/40 border-white/15 focus:border-emerald-400 text-white placeholder:text-white/35'
                : 'bg-white border-slate-300 focus:border-emerald-500 text-slate-900'
            }`}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-[10px] font-medium ${isDark ? 'text-white/60' : 'text-slate-600'}`}>
              {topicPreview
                ? topicPreview.placed.length > 0
                  ? `Ready to fill ${topicPreview.placed.length} slot(s) (${topicPreview.placed.slice(0, 3).map((p) => `${p.day} ${p.slot}`).join(', ')}${topicPreview.placed.length > 3 ? '...' : ''})${topicPreview.unplaced.length > 0 ? ` • ${topicPreview.unplaced.length} unplaced` : ''}`
                  : 'No empty / Free slots available in this scope.'
                : `Scans ${scope} for empty / Free slots automatically.`}
            </span>

            <button
              type="button"
              onClick={handleApplyCommaTopics}
              disabled={!topicPreview || topicPreview.placed.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow transition-all cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Fill Available Slots</span>
            </button>
          </div>
        </div>

        {/* Direct JSON Paste & Smart Dynamic Import */}
        <div
          className={`rounded-xl border p-3 flex flex-col gap-2 ${
            isDark ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-sky-400">
              3. Paste AI JSON to Import
            </span>
            {jsonPreview?.success && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-300">
                Detected: {jsonPreview.updatedScopes?.join(' + ')}
              </span>
            )}
          </div>

          <textarea
            value={jsonInput}
            onChange={(e) => {
              setJsonInput(e.target.value);
              setImportError(null);
            }}
            rows={6}
            placeholder={`Paste AI-generated JSON here (Weekdays only, Weekends only, or Both)...`}
            className={`w-full rounded-xl border px-3 py-2 text-xs font-mono outline-none resize-y transition-colors ${
              isDark
                ? 'bg-black/45 border-white/15 focus:border-sky-400 text-sky-100 placeholder:text-white/30'
                : 'bg-white border-slate-300 focus:border-sky-500 text-slate-900'
            }`}
          />

          {(importError || (jsonPreview && !jsonPreview.success)) && (
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-400">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{importError || jsonPreview?.error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleApplyJsonImport}
              disabled={!jsonInput.trim() || Boolean(jsonPreview && !jsonPreview.success)}
              className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow transition-all cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Timetable JSON</span>
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
