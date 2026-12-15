'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Map as MapIcon,
  Plus,
  StickyNote,
  X,
} from 'lucide-react';
import { useNoteStore } from '@/store/noteStore';
import { useDashboardStore, type RoadmapItem } from '@/store/dashboardStore';
import { getLocalDateString } from '@/utils/date';
import { broadcastOverlayMessage } from '@/lib/desktopOverlay';

function stripHtmlForQuickEdit(html: string): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function escapeToSimpleHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

function cycleStatus(status: RoadmapItem['status']): RoadmapItem['status'] {
  if (status === 'pending') return 'in-progress';
  if (status === 'in-progress') return 'completed';
  return 'pending';
}

function updateNodeInTree(
  nodes: RoadmapItem[],
  targetId: string,
  nextStatus: RoadmapItem['status'],
): RoadmapItem[] {
  return nodes.map((node) => {
    if (node.id === targetId) {
      return { ...node, status: nextStatus };
    }
    if (node.subItems && node.subItems.length > 0) {
      return { ...node, subItems: updateNodeInTree(node.subItems, targetId, nextStatus) };
    }
    return node;
  });
}

function countStats(nodes: RoadmapItem[]): { total: number; completed: number } {
  let total = 0;
  let completed = 0;
  for (const n of nodes) {
    total += 1;
    if (n.status === 'completed') completed += 1;
    if (n.subItems && n.subItems.length > 0) {
      const sub = countStats(n.subItems);
      total += sub.total;
      completed += sub.completed;
    }
  }
  return { total, completed };
}

export default function CompanionQuickPanels({
  panel,
  onClose,
}: {
  panel: 'notes' | 'roadmap';
  onClose: () => void;
}) {
  const { notes, activeNoteId, setActiveNote, addNote, updateNoteEntry } = useNoteStore();
  const { roadmaps, setRoadmaps } = useDashboardStore();
  const todayKey = getLocalDateString();

  const [selectedDate, setSelectedDate] = useState(todayKey);
  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || notes[0] || null,
    [notes, activeNoteId],
  );
  const [draftText, setDraftText] = useState('');
  const [savedPulse, setSavedPulse] = useState(false);

  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('grindboard_last_active_roadmap_id') || '';
    }
    return '';
  });

  const activeRoadmap = useMemo(
    () => roadmaps.find((r) => r.id === selectedRoadmapId) || roadmaps[0] || null,
    [roadmaps, selectedRoadmapId],
  );

  useEffect(() => {
    void useNoteStore.persist.rehydrate();
    void useDashboardStore.persist.rehydrate();
  }, [panel]);

  useEffect(() => {
    if (!activeNote) {
      setDraftText('');
      return;
    }
    const raw = activeNote.entries?.[selectedDate] || '';
    setDraftText(stripHtmlForQuickEdit(raw));
  }, [activeNote, selectedDate]);

  const handleSaveNote = () => {
    if (!activeNote) return;
    updateNoteEntry(activeNote.id, selectedDate, escapeToSimpleHtml(draftText));
    broadcastOverlayMessage({ type: 'STORE_REHYDRATE', target: 'notes' });
    setSavedPulse(true);
    setTimeout(() => setSavedPulse(false), 1200);
  };

  const handleCycleNodeStatus = (nodeId: string, currentStatus: RoadmapItem['status']) => {
    if (!activeRoadmap) return;
    const nextStatus = cycleStatus(currentStatus);
    const updated = roadmaps.map((rm) =>
      rm.id === activeRoadmap.id
        ? { ...rm, nodes: updateNodeInTree(rm.nodes || [], nodeId, nextStatus) }
        : rm,
    );
    setRoadmaps(updated);
    broadcastOverlayMessage({ type: 'STORE_REHYDRATE', target: 'dashboard' });
  };

  const roadmapStats = useMemo(
    () => (activeRoadmap ? countStats(activeRoadmap.nodes || []) : { total: 0, completed: 0 }),
    [activeRoadmap],
  );
  const pct =
    roadmapStats.total > 0
      ? Math.round((roadmapStats.completed / roadmapStats.total) * 100)
      : 0;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-[310px] max-w-[92vw] rounded-2xl border border-sky-400/35 bg-[#070d1a]/95 backdrop-blur-xl text-white shadow-[0_14px_40px_rgba(0,0,0,0.72)] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 bg-black/50 border-b border-white/10">
        <div className="flex items-center gap-1.5 min-w-0">
          {panel === 'notes' ? (
            <StickyNote className="w-3.5 h-3.5 text-yellow-300 shrink-0" />
          ) : (
            <MapIcon className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
          )}
          <span className="text-[11px] font-black uppercase tracking-wider text-white/95 truncate">
            {panel === 'notes' ? 'Quick Notebook' : 'Quick Roadmap'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              broadcastOverlayMessage({
                type: panel === 'notes' ? 'OPEN_NOTES' : 'OPEN_PLANS',
              });
              onClose();
            }}
            title="Open Full View on Desktop"
            className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[9.5px] font-bold text-sky-200 flex items-center gap-1 cursor-pointer transition-colors"
          >
            <ExternalLink className="w-2.5 h-2.5" />
            <span>Full</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick panel"
            className="p-1 rounded-lg bg-white/5 hover:bg-white/15 text-white/60 hover:text-white cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {panel === 'notes' ? (
        <div className="p-2.5 flex flex-col gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {notes.slice(0, 5).map((n) => {
              const isAct = activeNote?.id === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setActiveNote(n.id)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 border transition-colors cursor-pointer max-w-[110px] truncate ${
                    isAct
                      ? 'bg-yellow-400/20 border-yellow-400/50 text-yellow-100'
                      : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                  }`}
                >
                  {n.title || 'Untitled'}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                addNote();
                broadcastOverlayMessage({ type: 'STORE_REHYDRATE', target: 'notes' });
              }}
              title="New Note"
              className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 shrink-0 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px]">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayKey)}
              className="bg-black/45 border border-white/15 rounded-lg px-2 py-1 text-[10px] text-white/90 outline-none focus:border-sky-400"
            />
            {selectedDate !== todayKey && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayKey)}
                className="text-[9.5px] font-bold text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                Jump Today
              </button>
            )}
          </div>

          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={5}
            placeholder="Jot down a quick thought, formula, or reminder..."
            className="w-full rounded-xl bg-black/50 border border-white/15 focus:border-yellow-400/60 p-2.5 text-[11px] leading-relaxed text-white/90 placeholder:text-white/35 outline-none resize-none"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] text-white/45">
              Syncs directly with Notebook
            </span>
            <button
              type="button"
              onClick={handleSaveNote}
              className={`px-3 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                savedPulse
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-yellow-400/90 hover:bg-yellow-300 text-slate-950'
              }`}
            >
              {savedPulse ? 'Saved ✓' : 'Save Note'}
            </button>
          </div>
        </div>
      ) : (
        <div className="p-2.5 flex flex-col gap-2 max-h-[300px]">
          {roadmaps.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 shrink-0">
              {roadmaps.map((rm) => {
                const isAct = activeRoadmap?.id === rm.id;
                return (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() => setSelectedRoadmapId(rm.id)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 border transition-colors cursor-pointer max-w-[130px] truncate ${
                      isAct
                        ? 'bg-indigo-500/25 border-indigo-400/60 text-indigo-100'
                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {rm.name}
                  </button>
                );
              })}
            </div>
          )}

          {activeRoadmap ? (
            <>
              <div className="flex items-center justify-between gap-2 text-[10px] bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 shrink-0">
                <span className="font-bold text-white/90 truncate">{activeRoadmap.name}</span>
                <span className="font-mono font-black text-indigo-300 shrink-0">
                  {roadmapStats.completed}/{roadmapStats.total} ({pct}%)
                </span>
              </div>

              <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-1.5">
                {(activeRoadmap.nodes || []).length === 0 ? (
                  <p className="text-[10.5px] text-white/45 italic text-center py-4">
                    No nodes in this roadmap yet.
                  </p>
                ) : (
                  (activeRoadmap.nodes || []).map((node) => (
                    <div
                      key={node.id}
                      className="rounded-xl bg-black/40 border border-white/10 p-2 flex flex-col gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleCycleNodeStatus(node.id, node.status)}
                        className="flex items-start gap-2 text-left cursor-pointer group"
                        title="Click to cycle status"
                      >
                        {node.status === 'completed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        ) : node.status === 'in-progress' ? (
                          <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="w-3.5 h-3.5 text-white/35 group-hover:text-white/70 shrink-0 mt-0.5" />
                        )}
                        <span
                          className={`text-[11px] font-bold leading-snug ${
                            node.status === 'completed'
                              ? 'line-through text-white/45'
                              : 'text-white/95'
                          }`}
                        >
                          {node.title}
                        </span>
                      </button>

                      {node.subItems && node.subItems.length > 0 && (
                        <div className="pl-5 flex flex-col gap-1 mt-0.5 border-l border-white/10 ml-1.5">
                          {node.subItems.map((sub) => (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => handleCycleNodeStatus(sub.id, sub.status)}
                              className="flex items-start gap-1.5 text-left cursor-pointer group"
                              title="Click to cycle status"
                            >
                              {sub.status === 'completed' ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                              ) : sub.status === 'in-progress' ? (
                                <Clock className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                              ) : (
                                <Circle className="w-3 h-3 text-white/30 group-hover:text-white/65 shrink-0 mt-0.5" />
                              )}
                              <span
                                className={`text-[10px] leading-snug ${
                                  sub.status === 'completed'
                                    ? 'line-through text-white/40'
                                    : 'text-white/75'
                                }`}
                              >
                                {sub.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <p className="text-[10.5px] text-white/45 italic text-center py-4">
              No roadmaps created yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
