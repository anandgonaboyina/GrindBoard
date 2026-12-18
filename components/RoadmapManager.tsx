"use client";

import React, { useState, useEffect, useRef } from 'react';
import { useDashboardStore, RoadmapItem, Roadmap } from '@/store/dashboardStore';
import ConfirmationModal from './ConfirmationModal';
import {
  ChevronUp, ChevronDown, Plus, Target, Sparkles, CheckCircle2, X, Circle,
  ArrowRightCircle, MoreVertical, Trash2, Edit3, Link as LinkIcon,
  FoldVertical, UnfoldVertical, Search, ListTodo, FileText,
  Sun, Moon, Layers, Network, GitBranch, ChevronLeft, ChevronRight, Focus,
  ClipboardCopy, Copy, Cloud, CloudOff
} from 'lucide-react';
import AIAssistantModal from '@/components/modals/roadmap/AIAssistantModal';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';
import RoadmapNotesModal from '@/components/modals/roadmap/RoadmapNotesModal';
import { InlineLatexPreview, useKatex } from '@/components/notes/LatexMarkdownEngine';
import { CopyExportDropdown, NoteExportModal } from '@/components/notes/NoteExportModal';
import {
  PENDING_ROADMAP_RESTORE_NOTE_KEY,
  readSessionRoadmapNote,
  saveSessionRoadmapNote,
} from '@/lib/desktopOverlay';

const ROADMAP_THEME_KEY = 'grindboard_roadmap_theme';
const LAST_ROADMAP_ID_KEY = 'grindboard_last_active_roadmap_id';
const ROADMAP_VIEW_STATE_KEY = 'grindboard_roadmap_view_states_v1';

interface SavedRoadmapViewState {
  viewMode: 'tree' | 'sections' | 'mindmap';
  selectedSectionIndex: number;
  mindMapFocusId: string | null;
}

const loadAllRoadmapViewStates = (): Record<string, SavedRoadmapViewState> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(ROADMAP_VIEW_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const loadRoadmapViewState = (roadmapId: string): SavedRoadmapViewState | null => {
  if (!roadmapId) return null;
  const all = loadAllRoadmapViewStates();
  const s = all[roadmapId];
  if (!s || typeof s !== 'object') return null;
  const viewMode: 'tree' | 'sections' | 'mindmap' =
    s.viewMode === 'sections' || s.viewMode === 'mindmap' ? s.viewMode : 'tree';
  const selectedSectionIndex = typeof s.selectedSectionIndex === 'number' && s.selectedSectionIndex >= 0
    ? s.selectedSectionIndex
    : 0;
  const mindMapFocusId = typeof s.mindMapFocusId === 'string' && s.mindMapFocusId.trim()
    ? s.mindMapFocusId
    : null;
  return { viewMode, selectedSectionIndex, mindMapFocusId };
};

const saveRoadmapViewState = (roadmapId: string, state: SavedRoadmapViewState) => {
  if (typeof window === 'undefined' || !roadmapId) return;
  try {
    const all = loadAllRoadmapViewStates();
    all[roadmapId] = state;
    localStorage.setItem(ROADMAP_VIEW_STATE_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
};

const hasNodeInTree = (nodes: RoadmapItem[], targetId: string): boolean =>
  nodes.some(n => n.id === targetId || (n.subItems ? hasNodeInTree(n.subItems, targetId) : false));

const findNodeInTree = (nodes: RoadmapItem[], targetId: string): RoadmapItem | null => {
  for (const n of nodes) {
    if (n.id === targetId) return n;
    if (n.subItems) {
      const found = findNodeInTree(n.subItems, targetId);
      if (found) return found;
    }
  }
  return null;
};

// --- Helper Functions ---
const generateId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).substring(2, 15);

const getFormattedTimeLeft = (targetDate?: string) => {
  if (!targetDate) return null;
  const diffTime = new Date(targetDate).getTime() - new Date().getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return '0d';
  if (diffDays > 30) return `${Math.floor(diffDays / 30)}m ${diffDays % 30}d`;
  return `${diffDays}d`;
};

// Recursively apply status to a node and all nested subItems
const applyStatusRecursively = (
  item: RoadmapItem,
  newStatus: 'pending' | 'in-progress' | 'completed'
): RoadmapItem => ({
  ...item,
  status: newStatus,
  subItems: item.subItems
    ? item.subItems.map((child) => applyStatusRecursively(child, newStatus))
    : undefined,
});

// Count total and completed nodes inside any subtree
const getSubtreeStats = (node: RoadmapItem): { total: number; completed: number } => {
  let total = 1;
  let completed = node.status === 'completed' ? 1 : 0;
  if (node.subItems && node.subItems.length > 0) {
    for (const child of node.subItems) {
      const childStats = getSubtreeStats(child);
      total += childStats.total;
      completed += childStats.completed;
    }
  }
  return { total, completed };
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

// Normalize a note body so exported pure LaTeX stays balanced and compiles cleanly to PDF
const normalizeDocumentSectionBody = (raw: string): string => {
  const text = raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return '';

  // Ensure blank lines around display blocks so sections & environments don't merge
  const padded = text
    .replace(/([^\n])\n(\$\$|\\begin\{)/g, '$1\n\n$2')
    .replace(/(\$\$|\\end\{[^}]+\})\n([^\n])/g, '$1\n\n$2');

  return padded.replace(/\n{3,}/g, '\n\n').trim();
};

// Collect notes for a node and all descendants in exact Tree View pre-order
const formatNodeTreeNotes = (node: RoadmapItem, depth = 0): string => {
  const cmd = depth === 0 ? '\\section*' : depth === 1 ? '\\subsection*' : '\\subsubsection*';
  const heading = `${cmd}{${node.title}}`;
  const desc = normalizeDocumentSectionBody(node.description || '');
  const childSections = (node.subItems || [])
    .map((child) => formatNodeTreeNotes(child, depth + 1))
    .filter(Boolean);

  if (!desc && childSections.length === 0) return '';

  const parts = [heading];
  if (desc) parts.push(desc);
  if (childSections.length > 0) {
    const separator = depth === 0 ? '\n\n\\hrule\n\n' : '\n\n';
    parts.push(childSections.join(separator));
  }
  return parts.join('\n\n');
};

const formatRoadmapTreeNotes = (roadmap: Roadmap): string => {
  const nodeSections = (roadmap.nodes || [])
    .map((node) => formatNodeTreeNotes(node, 0))
    .filter(Boolean);
  if (nodeSections.length === 0) return '';
  return `\\section*{${roadmap.name}}\n\n\\hrule\n\n${nodeSections.join('\n\n\\hrule\n\n')}`;
};

// --- Sub-Component 1: Vertical Timeline TreeNode ---
interface TreeNodeProps {
  item: RoadmapItem;
  depth: number;
  index: number;
  expandedNodes: Set<string>;
  toggleExpand: (id: string, e: React.MouseEvent) => void;
  activeMenuId: string | null;
  setActiveMenuId: (id: string | null) => void;
  handleAdd: (parentId: string | null) => void;
  handleDeleteNode: (node: RoadmapItem) => void;
  setEditingNode: (node: RoadmapItem | null) => void;
  setFullScreenNote: (node: RoadmapItem | null) => void;
  onCopyNodeNotes: (node: RoadmapItem, e: React.MouseEvent) => void;
  onExportNodePdf?: (node: RoadmapItem) => void;
  copiedNodeId: string | null;
  toggleStatus: (item: RoadmapItem, e: React.MouseEvent) => void;
  isLight?: boolean;
  isLast?: boolean;
  katexReady?: boolean;
}

const TreeNode = ({
  item, depth = 0, expandedNodes, toggleExpand, activeMenuId,
  setActiveMenuId, handleAdd, handleDeleteNode, setEditingNode, setFullScreenNote, onCopyNodeNotes, onExportNodePdf, copiedNodeId, toggleStatus, isLight, isLast, katexReady
}: TreeNodeProps) => {
  const isExpanded = expandedNodes.has(item.id);
  const hasChildren = item.subItems && item.subItems.length > 0;
  const isRoot = depth === 0;

  const completedCount = item.subItems?.filter(c => c.status === 'completed').length || 0;
  const totalCount = item.subItems?.length || 0;
  const progressPercent = totalCount === 0
    ? (item.status === 'completed' ? 100 : 0)
    : Math.round((completedCount / totalCount) * 100);

  const isMenuPath = (node: RoadmapItem): boolean => {
    if (node.id === activeMenuId) return true;
    if (node.subItems) return node.subItems.some(isMenuPath);
    return false;
  };
  const activePath = isMenuPath(item);

  return (
    <div id={`node-${item.id}`} className="relative w-full group/node">
      {!isLast && (
        <div
          className={`absolute w-[2px] z-0 transition-colors duration-500
          ${isRoot ? 'left-[11px] top-[26px] bottom-[-10px]' : 'left-[9px] top-[20px] bottom-[-8px]'}
          ${item.status === 'completed' ? 'bg-green-500/80' : isLight ? 'bg-slate-300 border-dashed border-l-2 border-slate-300 bg-transparent' : 'bg-slate-700/50 border-dashed border-l-2 border-slate-600 bg-transparent'}
        `}
        />
      )}

      <div className={`relative flex items-start ${isRoot ? 'mb-2.5' : 'mb-2'} ${activePath ? 'z-50' : 'z-10'}`}>
        <button
          onClick={(e) => toggleStatus(item, e)}
          title="Click to cycle status (marking Done completes all sub-steps)"
          className={`relative shrink-0 flex items-center justify-center z-10 rounded-full transition-all duration-300 cursor-pointer
          ${isRoot ? 'w-6 h-6 mt-0.5 border-2' : 'w-5 h-5 mt-0.5 border-[1.5px]'}
          ${item.status === 'completed'
              ? (isLight ? 'bg-green-500 border-green-200 text-white' : 'bg-green-500 border-green-800 text-white')
              : item.status === 'in-progress'
              ? (isLight ? 'bg-blue-500 border-blue-200 shadow-[0_0_10px_rgba(59,130,246,0.6)] ring-2 ring-blue-100 text-white animate-pulse' : 'bg-blue-500 border-blue-900 shadow-[0_0_10px_rgba(59,130,246,0.6)] ring-2 ring-blue-500/30 text-white animate-pulse')
              : (isLight ? 'bg-white border-slate-300 text-slate-300 hover:border-slate-400' : 'bg-slate-800 border-slate-600 text-slate-500 hover:border-slate-400')
          }
        `}
        >
          {item.status === 'completed' ? <CheckCircle2 className={isRoot ? "w-3.5 h-3.5" : "w-3 h-3"} /> :
           item.status === 'in-progress' ? <ArrowRightCircle className={isRoot ? "w-3.5 h-3.5" : "w-3 h-3"} /> :
           <Circle className={isRoot ? "w-2 h-2" : "w-1.5 h-1.5"} />}
        </button>

        <div
          className={`flex-1 ml-2 sm:ml-3 rounded-xl border p-2.5 sm:p-3.5 transition-all duration-300
           ${item.status === 'completed' ? (isLight ? 'bg-slate-50 border-slate-200 opacity-75' : 'bg-slate-800/30 border-white/5 opacity-65') :
             item.status === 'in-progress' ? (isLight ? 'bg-white border-blue-400 shadow-sm' : 'bg-slate-800 border-blue-500/50 shadow-[0_2px_10px_rgba(59,130,246,0.1)]') :
             (isLight ? 'bg-white border-slate-200' : 'bg-slate-800/60 border-white/10')
           }
        `}
        >
          <div className="flex justify-between items-start gap-1.5">
            <div className="flex-1 min-w-0" onClick={(e) => { if (hasChildren) toggleExpand(item.id, e); else setEditingNode(item); }}>
              <div className="flex items-center gap-1.5 mb-0.5">
                <span
                  className={`text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md ${
                    item.status === 'completed' ? 'bg-green-500/20 text-green-600' :
                    item.status === 'in-progress' ? 'bg-blue-500/20 text-blue-500' :
                    isLight ? 'bg-slate-200 text-slate-500' : 'bg-slate-700 text-slate-400'
                  }`}
                >
                  {item.status === 'completed' ? 'Done' : item.status === 'in-progress' ? 'Focus' : 'Pending'}
                </span>
                {hasChildren && (
                  <span className={`text-[9px] font-bold ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>
                    {completedCount}/{totalCount} steps
                  </span>
                )}
              </div>
              <h3 className={`font-bold text-xs sm:text-sm leading-tight break-words cursor-pointer ${item.status === 'completed' ? 'line-through' : ''} ${isLight ? 'text-slate-800' : 'text-white'}`}>
                {item.title}
              </h3>
              {item.description && (
                <div
                  onClick={(e) => { e.stopPropagation(); setFullScreenNote(item); }}
                  title="Click to open notes"
                  className={`mt-1 text-[10px] sm:text-xs leading-snug break-words font-medium line-clamp-2 cursor-pointer transition-colors ${isLight ? 'text-slate-500 hover:text-blue-600' : 'text-slate-400 hover:text-blue-300'}`}
                >
                  <InlineLatexPreview text={item.description} katexReady={!!katexReady} isLight={!!isLight} />
                </div>
              )}
            </div>

            <div className="shrink-0 flex items-center gap-0.5 sm:gap-1 relative z-20">
              {onExportNodePdf ? (
                <CopyExportDropdown
                  compact
                  title={item.title}
                  getContent={() => formatNodeTreeNotes(item)}
                  isLight={!!isLight}
                  onEmpty={() => onCopyNodeNotes(item, { stopPropagation: () => {} } as React.MouseEvent)}
                  onOpenPdfExport={() => onExportNodePdf(item)}
                />
              ) : (
                <button
                  onClick={(e) => onCopyNodeNotes(item, e)}
                  title="Copy notes for this node & all sub-nodes"
                  className={`p-1.5 rounded-lg transition-colors ${
                    copiedNodeId === item.id
                      ? isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'
                      : isLight ? 'hover:bg-slate-100 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  {copiedNodeId === item.id ? <CheckCircle2 className="w-4 h-4" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); setFullScreenNote(item); }}
                title="Open Notes"
                className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-blue-50 text-blue-500' : 'hover:bg-blue-500/20 text-blue-400'}`}
              >
                <FileText className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); setActiveMenuId(activeMenuId === item.id ? null : item.id); }}
                className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-slate-400'}`}
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {activeMenuId === item.id && (
                <div onClick={(e) => e.stopPropagation()} className={`absolute right-0 top-8 w-36 border rounded-xl shadow-xl z-[9999] flex flex-col overflow-hidden backdrop-blur-xl ${isLight ? 'bg-white/95 border-slate-200' : 'bg-slate-900/95 border-slate-700'}`}>
                  {depth < 3 && (
                    <button onClick={() => handleAdd(item.id)} className={`px-3 py-2.5 text-left text-[11px] font-bold flex items-center gap-2 transition-colors ${isLight ? 'hover:bg-slate-50 text-slate-700' : 'hover:bg-slate-800 text-white'}`}>
                      <Plus className="w-3.5 h-3.5" /> Add sub topic
                    </button>
                  )}
                  <button onClick={() => { setEditingNode(item); setActiveMenuId(null); }} className={`px-3 py-2.5 text-left text-[11px] font-bold flex items-center gap-2 transition-colors ${isLight ? 'hover:bg-slate-50 text-slate-700' : 'hover:bg-slate-800 text-white'}`}>
                    <Edit3 className="w-3.5 h-3.5" /> Edit Title
                  </button>
                  <button onClick={() => handleDeleteNode(item)} className={`px-3 py-2.5 text-left text-[11px] font-bold flex items-center gap-2 transition-colors border-t ${isLight ? 'hover:bg-red-50 text-red-600 border-slate-100' : 'hover:bg-red-900/30 text-red-400 border-slate-700'}`}>
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              )}
            </div>
          </div>

          {item.links && item.links.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {item.links.map(link => (
                <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" className={`text-[9px] px-1.5 py-0.5 rounded font-bold transition-transform active:scale-95 flex items-center gap-1 ${isLight ? 'bg-indigo-50 text-indigo-600 border border-indigo-100' : 'bg-indigo-500/10 text-indigo-300 border border-indigo-500/20'}`}>
                  <LinkIcon className="w-2 h-2" /> {link.label}
                </a>
              ))}
            </div>
          )}

          {hasChildren && (
            <div className="mt-2.5">
              <div className="flex justify-between items-center text-[8px] mb-1 font-black uppercase tracking-widest">
                <span className={isLight ? 'text-slate-400' : 'text-slate-500'}>Progress</span>
                <span className={progressPercent === 100 ? 'text-green-500' : isLight ? 'text-blue-600' : 'text-blue-400'}>{progressPercent}%</span>
              </div>
              <div className={`w-full h-1.5 rounded-full overflow-hidden shadow-inner ${isLight ? 'bg-slate-200' : 'bg-slate-900'}`}>
                <div className={`h-full transition-all duration-500 ease-out shadow-[0_0_8px_rgba(59,130,246,0.6)] ${progressPercent === 100 ? 'bg-green-500 shadow-green-500/50' : 'bg-blue-500'}`} style={{ width: `${progressPercent}%` }} />
              </div>
            </div>
          )}

          {hasChildren && (
            <div className={`mt-2 pt-2 border-t flex justify-center ${isLight ? 'border-slate-100' : 'border-white/5'}`}>
              <button onClick={(e) => toggleExpand(item.id, e)} className={`text-[9px] font-black uppercase tracking-wider px-3 py-1 rounded-md transition-colors flex items-center gap-1 ${isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-slate-400 hover:bg-slate-700/50'}`}>
                {isExpanded ? <><ChevronUp className="w-3 h-3" /> Hide Steps</> : <><ChevronDown className="w-3 h-3" /> Show {item.subItems!.length} Steps</>}
              </button>
            </div>
          )}
        </div>
      </div>

      {isExpanded && hasChildren && (
        <div className="ml-2.5 sm:ml-4 pl-2 sm:pl-3 pt-0.5 pb-0.5">
          {item.subItems!.map((child, i) => (
            <TreeNode
              key={child.id} item={child} depth={depth + 1} index={i} expandedNodes={expandedNodes}
              toggleExpand={toggleExpand} activeMenuId={activeMenuId} setActiveMenuId={setActiveMenuId}
              handleAdd={handleAdd} handleDeleteNode={handleDeleteNode} setEditingNode={setEditingNode}
              setFullScreenNote={setFullScreenNote}
              onCopyNodeNotes={onCopyNodeNotes}
              onExportNodePdf={onExportNodePdf}
              copiedNodeId={copiedNodeId}
              toggleStatus={toggleStatus} isLight={isLight} isLast={i === item.subItems!.length - 1}
              katexReady={katexReady}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// --- Sub-Component 2: Visual Mind-Map Branch Node ---
interface MindMapBranchProps {
  node: RoadmapItem;
  depth: number;
  isLast: boolean;
  isLight: boolean;
  onToggleStatus: (item: RoadmapItem, e: React.MouseEvent) => void;
  onOpenNote: (item: RoadmapItem) => void;
  onCopyNodeNotes: (item: RoadmapItem, e: React.MouseEvent) => void;
  onExportNodePdf?: (item: RoadmapItem) => void;
  copiedNodeId: string | null;
  onFocusBranch: (item: RoadmapItem) => void;
  onAddSub: (parentId: string) => void;
  onEdit: (item: RoadmapItem) => void;
  katexReady?: boolean;
}

const MindMapBranch = ({
  node, depth, isLast, isLight, onToggleStatus, onOpenNote, onCopyNodeNotes, onExportNodePdf, copiedNodeId, onFocusBranch, onAddSub, onEdit, katexReady
}: MindMapBranchProps) => {
  const [collapsed, setCollapsed] = useState(false);
  const hasChildren = node.subItems && node.subItems.length > 0;
  const stats = getSubtreeStats(node);
  const pct = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;

  return (
    <div className="relative flex flex-col">
      <div className="relative flex items-center group">
        {/* Horizontal branch arm from parent spine */}
        {depth > 0 && (
          <div className="relative flex items-center shrink-0 w-5 sm:w-8 h-full">
            {/* Vertical spine segment */}
            <div
              className={`absolute left-0 w-[2px] ${isLast ? 'top-0 h-1/2' : 'top-0 bottom-0'} ${
                node.status === 'completed'
                  ? 'bg-emerald-500/70'
                  : isLight
                  ? 'bg-slate-300'
                  : 'bg-slate-700'
              }`}
            />
            {/* Horizontal connector line */}
            <div
              className={`w-full h-[2px] ${
                node.status === 'completed'
                  ? 'bg-emerald-500/70'
                  : isLight
                  ? 'bg-slate-300'
                  : 'bg-slate-700'
              }`}
            />
          </div>
        )}

        {/* Mind Map Node Pill / Card */}
        <div
          className={`flex-1 my-1.5 rounded-xl border p-2.5 sm:p-3 transition-all flex items-center justify-between gap-2 ${
            node.status === 'completed'
              ? isLight
                ? 'bg-emerald-50/70 border-emerald-200 text-slate-700'
                : 'bg-emerald-950/25 border-emerald-500/30 text-slate-300'
              : node.status === 'in-progress'
              ? isLight
                ? 'bg-blue-50/80 border-blue-400 shadow-sm text-slate-900'
                : 'bg-blue-950/35 border-blue-500/60 shadow-[0_0_15px_rgba(59,130,246,0.15)] text-white'
              : isLight
              ? 'bg-white border-slate-200 hover:border-slate-300 text-slate-800 shadow-xs'
              : 'bg-slate-900/90 border-slate-700/80 hover:border-slate-600 text-slate-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              onClick={(e) => onToggleStatus(node, e)}
              title="Toggle Status (Done cascades to sub-nodes)"
              className={`shrink-0 w-5 h-5 rounded-full flex items-center justify-center border transition-transform active:scale-90 ${
                node.status === 'completed'
                  ? 'bg-emerald-500 border-emerald-400 text-white'
                  : node.status === 'in-progress'
                  ? 'bg-blue-500 border-blue-400 text-white animate-pulse'
                  : isLight
                  ? 'bg-slate-100 border-slate-300 text-slate-400'
                  : 'bg-slate-800 border-slate-600 text-slate-500'
              }`}
            >
              {node.status === 'completed' ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : node.status === 'in-progress' ? (
                <ArrowRightCircle className="w-3 h-3" />
              ) : (
                <Circle className="w-2 h-2" />
              )}
            </button>

            <div className="min-w-0 flex-1 cursor-pointer" onClick={() => onEdit(node)}>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`font-bold text-xs sm:text-sm leading-snug break-words ${
                    node.status === 'completed' ? 'line-through opacity-75' : ''
                  }`}
                >
                  {node.title}
                </span>
                {hasChildren && (
                  <span
                    className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${
                      pct === 100
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : isLight
                        ? 'bg-slate-100 text-slate-600'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {pct}%
                  </span>
                )}
              </div>
              {node.description && (
                <div
                  onClick={(e) => { e.stopPropagation(); onOpenNote(node); }}
                  title="Click to open notes"
                  className={`text-[10px] line-clamp-2 mt-0.5 cursor-pointer transition-colors ${isLight ? 'text-slate-500 hover:text-blue-600' : 'text-slate-400 hover:text-blue-300'}`}
                >
                  <InlineLatexPreview text={node.description} katexReady={!!katexReady} isLight={!!isLight} />
                </div>
              )}
            </div>
          </div>

          {/* Quick Actions on Mind Map Node */}
          <div className="flex items-center gap-1 shrink-0">
            {onExportNodePdf ? (
              <CopyExportDropdown
                compact
                title={node.title}
                getContent={() => formatNodeTreeNotes(node)}
                isLight={!!isLight}
                onEmpty={() => onCopyNodeNotes(node, { stopPropagation: () => {} } as React.MouseEvent)}
                onOpenPdfExport={() => onExportNodePdf(node)}
              />
            ) : (
              <button
                onClick={(e) => onCopyNodeNotes(node, e)}
                title="Copy notes for this node & all sub-nodes"
                className={`p-1.5 rounded-lg transition-colors ${
                  copiedNodeId === node.id
                    ? isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/20 text-emerald-400'
                    : isLight ? 'hover:bg-slate-100 text-slate-500 hover:text-slate-800' : 'hover:bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {copiedNodeId === node.id ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              onClick={() => onOpenNote(node)}
              title="Open Notes"
              className={`p-1.5 rounded-lg transition-colors ${
                isLight ? 'hover:bg-blue-50 text-blue-600' : 'hover:bg-blue-500/20 text-blue-400'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
            </button>

            {depth < 3 && (
              <button
                onClick={() => onAddSub(node.id)}
                title="Add Sub-Branch"
                className={`p-1.5 rounded-lg transition-colors ${
                  isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}

            {hasChildren && (
              <>
                <button
                  onClick={() => onFocusBranch(node)}
                  title="Isolate / Zoom into this branch"
                  className={`p-1.5 rounded-lg transition-colors ${
                    isLight ? 'hover:bg-indigo-50 text-indigo-600' : 'hover:bg-indigo-500/20 text-indigo-400'
                  }`}
                >
                  <Focus className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setCollapsed(!collapsed)}
                  title={collapsed ? 'Expand Branch' : 'Collapse Branch'}
                  className={`p-1.5 rounded-lg transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-slate-800 text-slate-400'
                  }`}
                >
                  {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Recursive Children Branches */}
      {hasChildren && !collapsed && (
        <div className={`${depth > 0 ? 'ml-5 sm:ml-8' : 'ml-3 sm:ml-6'} flex flex-col`}>
          {node.subItems!.map((child, idx) => (
            <MindMapBranch
              key={child.id}
              node={child}
              depth={depth + 1}
              isLast={idx === node.subItems!.length - 1}
              isLight={isLight}
              onToggleStatus={onToggleStatus}
              onOpenNote={onOpenNote}
              onCopyNodeNotes={onCopyNodeNotes}
              onExportNodePdf={onExportNodePdf}
              copiedNodeId={copiedNodeId}
              onFocusBranch={onFocusBranch}
              onAddSub={onAddSub}
              onEdit={onEdit}
              katexReady={katexReady}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// --- Main Layout Export ---
export default function RoadmapManager() {
  const { roadmaps, setRoadmaps, fetchRoadmaps, toggleRoadmapPinSync, syntheticDeadlines, setSyntheticDeadline, isPlansOpen, togglePlans, _hasHydrated, isDemoMode } = useDashboardStore();
  const katexReady = useKatex();

  // Theme state persisted in localStorage (default: 'dark')
  const [roadmapTheme, setRoadmapTheme] = useState<'dark' | 'light'>('dark');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const [showAIModal, setShowAIModal] = useState(false);

  // Initialize activeRoadmapId from localStorage so last opened roadmap stays selected
  const [activeRoadmapId, setActiveRoadmapId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const savedId = localStorage.getItem(LAST_ROADMAP_ID_KEY);
      if (savedId) return savedId;
    }
    return roadmaps && roadmaps.length > 0 ? roadmaps[0].id : '';
  });

  // 3-Way View Mode: 'tree' (All), 'sections' (1 Main Topic at a time), 'mindmap' (Visual Branch Map)
  const [viewMode, setViewMode] = useState<'tree' | 'sections' | 'mindmap'>(() => loadRoadmapViewState(activeRoadmapId)?.viewMode || 'tree');
  const [selectedSectionIndex, setSelectedSectionIndex] = useState<number>(() => loadRoadmapViewState(activeRoadmapId)?.selectedSectionIndex ?? 0);
  const [mindMapFocusId, setMindMapFocusId] = useState<string | null>(() => loadRoadmapViewState(activeRoadmapId)?.mindMapFocusId ?? null);

  const restoredForIdRef = useRef<string | null>(null);
  const skipNextViewSaveRef = useRef(false);
  const wasPlansOpenRef = useRef(isPlansOpen);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedTheme = localStorage.getItem(ROADMAP_THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') {
      setRoadmapTheme(savedTheme);
    } else {
      setRoadmapTheme('dark');
    }
  }, []);

  const toggleRoadmapTheme = () => {
    const next = roadmapTheme === 'dark' ? 'light' : 'dark';
    setRoadmapTheme(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(ROADMAP_THEME_KEY, next);
    }
  };

  const isLight = roadmapTheme === 'light';

  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [editingNode, setEditingNode] = useState<RoadmapItem | null>(null);
  const [fullScreenNote, setFullScreenNote] = useState<RoadmapItem | null>(null);

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [isRoadmapSwitcherOpen, setIsRoadmapSwitcherOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'in-progress' | 'completed' | null>(null);
  const [copiedNodeId, setCopiedNodeId] = useState<string | null>(null);
  const [exportTarget, setExportTarget] = useState<{ title: string; content: string } | null>(null);
  const [copiedRoadmapNotes, setCopiedRoadmapNotes] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startY, setStartY] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);

  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean; title: string; message: React.ReactNode; requireText?: string;
    isDestructive?: boolean; isPrompt?: boolean; promptPlaceholder?: string;
    confirmText?: string; hideCancel?: boolean; onConfirm: (val?: string) => void;
  }>({ isOpen: false, title: '', message: '', onConfirm: () => {} });

  const showAlertModal = (title: string, message: React.ReactNode) => {
    setConfirmModal({ isOpen: true, title, message, hideCancel: true, confirmText: 'Got it', onConfirm: () => setConfirmModal(prev => ({ ...prev, isOpen: false })) });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!scrollRef.current) return;
    setIsDragging(true);
    setStartY(e.pageY - scrollRef.current.offsetTop);
    setScrollTop(scrollRef.current.scrollTop);
  };
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !scrollRef.current) return;
    e.preventDefault();
    scrollRef.current.scrollTop = scrollTop - ((e.pageY - scrollRef.current.offsetTop) * 1.5);
  };

  const applySavedViewForRoadmap = (targetRoadmap: Roadmap) => {
    const saved = loadRoadmapViewState(targetRoadmap.id);
    skipNextViewSaveRef.current = true;
    restoredForIdRef.current = targetRoadmap.id;
    if (saved) {
      setViewMode(saved.viewMode);
      const maxIdx = Math.max(0, targetRoadmap.nodes.length - 1);
      setSelectedSectionIndex(Math.min(maxIdx, Math.max(0, saved.selectedSectionIndex)));
      setMindMapFocusId(
        saved.mindMapFocusId && hasNodeInTree(targetRoadmap.nodes, saved.mindMapFocusId)
          ? saved.mindMapFocusId
          : null
      );
    } else {
      setViewMode('tree');
      const firstActiveIdx = targetRoadmap.nodes.findIndex(n => n.status !== 'completed');
      setSelectedSectionIndex(firstActiveIdx !== -1 ? firstActiveIdx : 0);
      setMindMapFocusId(null);
    }
  };

  useEffect(() => {
    if (!_hasHydrated || isDemoMode) return;
    if (isPlansOpen) {
      void fetchRoadmaps();
    }
  }, [_hasHydrated, isPlansOpen, isDemoMode, fetchRoadmaps]);

  // Sync activeRoadmapId & saved view state with store only after Zustand hydration
  useEffect(() => {
    if (!_hasHydrated) return;
    if (!roadmaps || roadmaps.length === 0) {
      const defaultRoadmap: Roadmap = { id: 'default', name: 'Master Plan', nodes: [] };
      useDashboardStore.setState({ roadmaps: [defaultRoadmap] });
      setActiveRoadmapId(defaultRoadmap.id);
      restoredForIdRef.current = defaultRoadmap.id;
      if (typeof window !== 'undefined') localStorage.setItem(LAST_ROADMAP_ID_KEY, defaultRoadmap.id);
    } else {
      const savedId = typeof window !== 'undefined' ? localStorage.getItem(LAST_ROADMAP_ID_KEY) : null;
      const targetRoadmap =
        (savedId && roadmaps.find(r => r.id === savedId))
        || roadmaps.find(r => r.id === activeRoadmapId)
        || roadmaps[0];
      const targetId = targetRoadmap.id;

      if (targetId !== activeRoadmapId) {
        setActiveRoadmapId(targetId);
      }
      if (typeof window !== 'undefined' && targetId) {
        localStorage.setItem(LAST_ROADMAP_ID_KEY, targetId);
      }

      const justOpened = !wasPlansOpenRef.current && isPlansOpen;
      if (restoredForIdRef.current !== targetId || justOpened) {
        applySavedViewForRoadmap(targetRoadmap);
      }

      if (justOpened && typeof window !== 'undefined') {
        try {
          if (localStorage.getItem(PENDING_ROADMAP_RESTORE_NOTE_KEY) === '1') {
            localStorage.removeItem(PENDING_ROADMAP_RESTORE_NOTE_KEY);
            const savedNote = readSessionRoadmapNote();
            if (savedNote) {
              const targetRm = roadmaps.find(r => r.id === savedNote.roadmapId);
              const foundNode = targetRm ? findNodeInTree(targetRm.nodes, savedNote.nodeId) : null;
              if (targetRm && foundNode) {
                setActiveRoadmapId(targetRm.id);
                localStorage.setItem(LAST_ROADMAP_ID_KEY, targetRm.id);
                setFullScreenNote(foundNode);
              }
            }
          }
        } catch {}
      }
      if (!isPlansOpen) {
        setFullScreenNote(null);
      }
    }
    wasPlansOpenRef.current = isPlansOpen;
  }, [_hasHydrated, isPlansOpen, roadmaps, activeRoadmapId, setRoadmaps]);

  useEffect(() => {
    if (!fullScreenNote || !activeRoadmapId) return;
    saveSessionRoadmapNote(activeRoadmapId, fullScreenNote.id);
  }, [fullScreenNote?.id, activeRoadmapId]);

  const selectRoadmap = (id: string) => {
    setActiveRoadmapId(id);
    if (typeof window !== 'undefined') {
      localStorage.setItem(LAST_ROADMAP_ID_KEY, id);
    }
    const targetRoadmap = roadmaps?.find(r => r.id === id);
    if (targetRoadmap) {
      applySavedViewForRoadmap(targetRoadmap);
    } else {
      restoredForIdRef.current = id;
      setViewMode('tree');
      setSelectedSectionIndex(0);
      setMindMapFocusId(null);
    }
  };

  const activeRoadmapRaw = roadmaps?.find(r => r.id === activeRoadmapId) || roadmaps?.[0];

  // Persist current roadmap's view mode, selected section, and focused mind-map node
  useEffect(() => {
    if (!_hasHydrated || !activeRoadmapRaw) return;
    if (restoredForIdRef.current !== activeRoadmapRaw.id) return;
    if (skipNextViewSaveRef.current) {
      skipNextViewSaveRef.current = false;
      return;
    }
    saveRoadmapViewState(activeRoadmapRaw.id, {
      viewMode,
      selectedSectionIndex,
      mindMapFocusId,
    });
  }, [_hasHydrated, activeRoadmapRaw?.id, viewMode, selectedSectionIndex, mindMapFocusId]);

  const displayedRoadmap = React.useMemo(() => {
    if (statusFilter) {
      const filterNodeByStatus = (node: RoadmapItem, forceKeep = false): RoadmapItem | null => {
        let newSubItems: RoadmapItem[] = [];
        const matchesFilter = node.status === statusFilter;
        if (node.subItems) {
          for (const child of node.subItems) {
            const fc = filterNodeByStatus(child, matchesFilter || forceKeep);
            if (fc) newSubItems.push(fc);
          }
        }
        if (matchesFilter || forceKeep || newSubItems.length > 0) return { ...node, subItems: newSubItems.length > 0 ? newSubItems : undefined };
        return null;
      };
      const syntheticNodes: RoadmapItem[] = [];
      roadmaps.forEach(r => { r.nodes.forEach(n => { const f = filterNodeByStatus(n); if (f) syntheticNodes.push(f); }); });
      return { id: `synthetic-${statusFilter}`, name: `${statusFilter.toUpperCase()} TASKS`, targetDate: syntheticDeadlines?.[statusFilter] || undefined, nodes: syntheticNodes } as Roadmap;
    }

    if (searchQuery && activeRoadmapRaw) {
      const query = searchQuery.toLowerCase();
      const filterBySearch = (node: RoadmapItem): RoadmapItem | null => {
        let newSubItems: RoadmapItem[] = [];
        const matches = node.title.toLowerCase().includes(query) || (node.description || '').toLowerCase().includes(query);
        if (node.subItems) {
          for (const child of node.subItems) {
            const fc = filterBySearch(child);
            if (fc) newSubItems.push(fc);
          }
        }
        if (matches || newSubItems.length > 0) return { ...node, subItems: newSubItems.length > 0 ? newSubItems : undefined };
        return null;
      };
      const filteredNodes = activeRoadmapRaw.nodes.map(filterBySearch).filter(Boolean) as RoadmapItem[];
      return { ...activeRoadmapRaw, nodes: filteredNodes };
    }
    return activeRoadmapRaw;
  }, [statusFilter, roadmaps, syntheticDeadlines, searchQuery, activeRoadmapRaw]);

  // Keep selectedSectionIndex within bounds when nodes change
  useEffect(() => {
    if (!displayedRoadmap) return;
    if (selectedSectionIndex >= displayedRoadmap.nodes.length) {
      setSelectedSectionIndex(Math.max(0, displayedRoadmap.nodes.length - 1));
    }
  }, [displayedRoadmap, selectedSectionIndex]);

  const daysLeft = displayedRoadmap ? getFormattedTimeLeft(displayedRoadmap.targetDate) : null;

  const calculateOverallProgress = () => {
    if (!activeRoadmapRaw || activeRoadmapRaw.nodes.length === 0) return 0;
    let total = 0, completed = 0;
    const traverse = (n: RoadmapItem) => {
      total++;
      if (n.status === 'completed') completed++;
      if (n.subItems) n.subItems.forEach(traverse);
    };
    activeRoadmapRaw.nodes.forEach(traverse);
    return total === 0 ? 0 : Math.round((completed / total) * 100);
  };
  const overallProgress = calculateOverallProgress();

  // --- Auto-Scroll & Expand Engine ---
  useEffect(() => {
    if (!isPlansOpen || !displayedRoadmap || displayedRoadmap.nodes.length === 0) return;

    let targetId: string | null = null;
    const expandPath = new Set<string>();

    const findActiveNode = (nodes: RoadmapItem[]) => {
      for (const node of nodes) {
        if (node.status === 'in-progress' || node.status === 'pending') {
          targetId = node.id;
          expandPath.add(node.id);
          if (node.subItems && node.subItems.length > 0) {
            findActiveNode(node.subItems);
          }
          return true;
        }
      }
      return false;
    };

    findActiveNode(displayedRoadmap.nodes);
    setExpandedNodes(expandPath);

    // Only auto-select first active section when no saved view state exists for this roadmap
    if (activeRoadmapRaw && !loadRoadmapViewState(activeRoadmapRaw.id)) {
      const firstActiveSectionIdx = displayedRoadmap.nodes.findIndex(n => n.status !== 'completed');
      if (firstActiveSectionIdx !== -1) {
        setSelectedSectionIndex(firstActiveSectionIdx);
      }
    }

    if (targetId && viewMode === 'tree') {
      setTimeout(() => {
        const el = document.getElementById(`node-${targetId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 300);
    }
  }, [isPlansOpen, activeRoadmapId]);

  const toggleExpandAll = () => {
    if (expandedNodes.size > 0) setExpandedNodes(new Set());
    else {
      const allIds = new Set<string>();
      const traverse = (nodes: RoadmapItem[]) => {
        nodes.forEach(n => {
          if (n.subItems?.length) {
            allIds.add(n.id);
            traverse(n.subItems);
          }
        });
      };
      traverse(displayedRoadmap?.nodes || []);
      setExpandedNodes(allIds);
    }
  };

  if (!isPlansOpen || !displayedRoadmap) return null;

  const createNewRoadmap = () =>
    setConfirmModal({
      isOpen: true,
      title: 'New Plan',
      message: 'What is the goal of this plan?',
      isPrompt: true,
      promptPlaceholder: 'e.g. Master React, Fitness Goals...',
      onConfirm: (name?: string) => {
        if (!name?.trim()) return;
        const nr: Roadmap = { id: generateId(), name: name.trim(), nodes: [] };
        setRoadmaps([...roadmaps, nr]);
        selectRoadmap(nr.id);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      },
    });

  const deleteActiveRoadmap = () => {
    if (roadmaps.length === 1) return showAlertModal("Cannot Delete", "You must have at least one active plan.");
    setConfirmModal({
      isOpen: true,
      title: 'Delete Plan?',
      message: `Permanently delete "${activeRoadmapRaw?.name}"?`,
      requireText: 'DELETE',
      isDestructive: true,
      onConfirm: () => {
        const f = roadmaps.filter(r => r.id !== activeRoadmapId);
        setRoadmaps(f);
        selectRoadmap(f[0].id);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      },
    });
  };

  const updateTargetDate = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (statusFilter) setSyntheticDeadline(statusFilter, e.target.value);
    else setRoadmaps(roadmaps.map(r => r.id === activeRoadmapId ? { ...r, targetDate: e.target.value } : r));
  };

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const n = new Set(expandedNodes);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setExpandedNodes(n);
  };

  const handleAdd = (parentId: string | null) => {
    if ((statusFilter || searchQuery) && !parentId) return;
    const newNode: RoadmapItem = { id: generateId(), title: 'New Step', status: 'pending', subItems: [] };
    if (!parentId) {
      const updatedNodes = [...(activeRoadmapRaw?.nodes || []), newNode];
      setRoadmaps(roadmaps.map(r => r.id === activeRoadmapId ? { ...r, nodes: updatedNodes } : r));
      setSelectedSectionIndex(updatedNodes.length - 1);
      return;
    }
    const addGlobalNode = (nodes: RoadmapItem[]): RoadmapItem[] =>
      nodes.map(n => {
        if (n.id === parentId) return { ...n, subItems: [...(n.subItems || []), newNode] };
        if (n.subItems) return { ...n, subItems: addGlobalNode(n.subItems) };
        return n;
      });
    setRoadmaps(roadmaps.map(r => ({ ...r, nodes: addGlobalNode(r.nodes) })));
    setExpandedNodes(new Set([...expandedNodes, parentId]));
    setActiveMenuId(null);
  };

  const handleDeleteNode = (node: RoadmapItem) => {
    const isRootNode = activeRoadmapRaw?.nodes.some(n => n.id === node.id);
    const performDelete = () => {
      const del = (nodes: RoadmapItem[]): RoadmapItem[] =>
        nodes.filter(n => n.id !== node.id).map(n => {
          if (n.subItems) return { ...n, subItems: del(n.subItems) };
          return n;
        });
      setRoadmaps(roadmaps.map(r => ({ ...r, nodes: del(r.nodes) })));
      if (mindMapFocusId === node.id) setMindMapFocusId(null);
      setActiveMenuId(null);
      setConfirmModal(prev => ({ ...prev, isOpen: false }));
    };
    setConfirmModal({ isOpen: true, title: isRootNode ? 'Delete Step' : 'Remove Step', message: `Remove "${node.title}"?`, isDestructive: true, onConfirm: performDelete });
  };

  const handleSaveNode = (updatedItem: RoadmapItem) => {
    const updateGlobalTree = (nodes: RoadmapItem[]): RoadmapItem[] =>
      nodes.map(n => {
        if (n.id === updatedItem.id) {
          return {
            ...n,
            ...updatedItem,
            subItems: updatedItem.subItems !== undefined ? updatedItem.subItems : n.subItems,
          };
        }
        if (n.subItems) return { ...n, subItems: updateGlobalTree(n.subItems) };
        return n;
      });
    setRoadmaps(roadmaps.map(r => ({ ...r, nodes: updateGlobalTree(r.nodes) })));
    setEditingNode(null);
    setFullScreenNote(null);
  };

  const handleAutoSaveNode = (updatedItem: RoadmapItem) => {
    const { roadmaps: latestRoadmaps, setRoadmaps: updateRoadmaps } = useDashboardStore.getState();
    const updateGlobalTree = (nodes: RoadmapItem[]): RoadmapItem[] =>
      nodes.map(n => {
        if (n.id === updatedItem.id) {
          return {
            ...n,
            ...updatedItem,
            subItems: updatedItem.subItems !== undefined ? updatedItem.subItems : n.subItems,
          };
        }
        if (n.subItems) return { ...n, subItems: updateGlobalTree(n.subItems) };
        return n;
      });
    updateRoadmaps(latestRoadmaps.map(r => ({ ...r, nodes: updateGlobalTree(r.nodes) })));
  };

  const handleCopyNodeNotes = async (node: RoadmapItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const formatted = formatNodeTreeNotes(node);
    if (!formatted) {
      showAlertModal('No Notes to Copy', `No notes found inside "${node.title}" or its sub-nodes yet.`);
      return;
    }
    if (await copyTextToClipboard(formatted)) {
      setCopiedNodeId(node.id);
      setTimeout(() => setCopiedNodeId((curr) => (curr === node.id ? null : curr)), 1800);
    }
  };

  const handleCopyRoadmapNotes = async () => {
    if (!displayedRoadmap) return;
    const formatted = formatRoadmapTreeNotes(displayedRoadmap);
    if (!formatted) {
      showAlertModal('No Notes to Copy', `No notes found in "${displayedRoadmap.name}" yet.`);
      return;
    }
    if (await copyTextToClipboard(formatted)) {
      setCopiedRoadmapNotes(true);
      setTimeout(() => setCopiedRoadmapNotes(false), 1800);
    }
  };

  // Marking a parent node 'completed' cascades 'completed' to all nested subItems (and 'pending' resets them)
  const toggleStatus = (item: RoadmapItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextStatus =
      item.status === 'pending'
        ? 'in-progress'
        : item.status === 'in-progress'
        ? 'completed'
        : 'pending';

    if (nextStatus === 'completed' || nextStatus === 'pending') {
      handleSaveNode(applyStatusRecursively(item, nextStatus));
    } else {
      handleSaveNode({ ...item, status: nextStatus });
    }
  };

  // Helper to locate a focused branch and its breadcrumb path for Mind Map view
  const findNodePath = (nodes: RoadmapItem[], targetId: string, path: RoadmapItem[] = []): RoadmapItem[] | null => {
    for (const n of nodes) {
      const nextPath = [...path, n];
      if (n.id === targetId) return nextPath;
      if (n.subItems) {
        const found = findNodePath(n.subItems, targetId, nextPath);
        if (found) return found;
      }
    }
    return null;
  };

  const focusedPath = mindMapFocusId ? findNodePath(displayedRoadmap.nodes, mindMapFocusId) : null;
  const focusedRootNode = focusedPath ? focusedPath[focusedPath.length - 1] : null;
  const currentSectionNode = displayedRoadmap.nodes[selectedSectionIndex] || null;

  return (
    <>
      {!fullScreenNote && (
        <div className={`fixed inset-0 sm:inset-2 md:inset-3 z-[1000] flex items-center justify-center animate-in fade-in duration-200 pointer-events-none ${isLight ? 'text-slate-800' : 'text-white'}`}>
          <div data-overlay-interactive="true" className={`pointer-events-auto relative w-full h-[90vh] md:max-w-6xl flex flex-col rounded-none sm:rounded-2xl overflow-hidden animate-in zoom-in-95 duration-200 font-sans ${isLight ? 'bg-slate-50 sm:border sm:border-slate-200 ring-1 ring-black/10' : 'bg-[#090e17] sm:border sm:border-slate-800 ring-1 ring-white/10'}`}>

        {/* --- HEADER --- */}
        <div className={`px-3 sm:px-5 py-2.5 sm:py-3 border-b shrink-0 flex justify-between items-center gap-2 relative z-50 ${isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-[#0f172a]'}`}>
          
          {/* Left: Roadmap Switcher & Delete */}
          <div className="flex items-center gap-1.5 min-w-0">
            <button onClick={() => setIsRoadmapSwitcherOpen(true)} className={`group flex items-center gap-1.5 sm:gap-2 px-2 py-1.5 rounded-lg transition-colors -ml-1 min-w-0 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800'}`}>
              <h1 className="text-sm sm:text-lg font-black tracking-tight truncate">{displayedRoadmap.name}</h1>
              <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-blue-500 transition-colors shrink-0" />
            </button>
            
            {roadmaps.length > 1 && !statusFilter && !searchQuery && (
              <button onClick={deleteActiveRoadmap} title="Delete Plan" className={`p-1.5 rounded-lg transition-colors shrink-0 ${isLight ? 'text-red-500 hover:bg-red-50' : 'text-red-400/80 hover:text-red-400 hover:bg-red-500/10'}`}>
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Right: Search, AI Build, Theme Switcher, Close */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            
            {isSearchExpanded ? (
              <div className={`flex items-center gap-1.5 px-2 py-1.5 rounded-full border shadow-inner animate-in slide-in-from-right-4 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900 border-slate-700'}`}>
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  autoFocus
                  type="text"
                  placeholder="Search tasks..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-24 sm:w-44 bg-transparent text-[10px] sm:text-xs outline-none"
                />
                <button onClick={() => { setIsSearchExpanded(false); setSearchQuery(''); }} className="p-0.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0">
                  <X className="w-3 h-3 text-slate-500" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setIsSearchExpanded(true)}
                title="Search Roadmap"
                className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
              >
                <Search className="w-4 h-4" />
              </button>
            )}

            <CopyExportDropdown
              title={displayedRoadmap.name}
              getContent={() => formatRoadmapTreeNotes(displayedRoadmap)}
              isLight={isLight}
              label="Copy / Export"
              onEmpty={() => handleCopyRoadmapNotes()}
              onOpenPdfExport={(txt, t) => setExportTarget({ title: t, content: txt })}
            />

            {/* AI Build with Info Button */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => showAlertModal("Auto-Build via AI ✨", "Don't know where to start? Paste your syllabus, subject, or exam topics into the AI generator, and it will automatically build a structured, 3-level study plan with formatted notes for you.")}
                className={`hidden sm:flex items-center justify-center w-6 h-6 rounded-full transition-colors ${isLight ? 'bg-indigo-50 text-indigo-500 hover:bg-indigo-100' : 'bg-indigo-500/10 text-indigo-400 hover:bg-indigo-500/20'}`}
              >
                <span className="text-[10px] font-black italic">i</span>
              </button>
              <button onClick={() => setShowAIModal(true)} className="flex items-center gap-1.5 bg-indigo-500 hover:bg-indigo-600 text-white text-[10px] sm:text-xs font-bold px-2.5 sm:px-3 py-1.5 rounded-lg transition-colors shadow-md shadow-indigo-500/20 active:scale-95 whitespace-nowrap">
                <Sparkles className="w-3.5 h-3.5" /> <span className="hidden sm:inline">AI Build</span><span className="sm:hidden">AI</span>
              </button>
            </div>

            {/* Theme Switcher Button (Dark / White saved to localStorage, default Dark) */}
            <button
              onClick={toggleRoadmapTheme}
              title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              className={`p-1.5 rounded-lg transition-colors ${
                isLight
                  ? 'hover:bg-slate-100 text-slate-600'
                  : 'hover:bg-slate-800 text-amber-400 hover:text-amber-300'
              }`}
            >
              {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            <button
              onClick={() => {
                if (typeof window !== 'undefined' && activeRoadmapId) {
                  localStorage.setItem(LAST_ROADMAP_ID_KEY, activeRoadmapId);
                  saveRoadmapViewState(activeRoadmapId, {
                    viewMode,
                    selectedSectionIndex,
                    mindMapFocusId,
                  });
                }
                togglePlans();
              }}
              title="Close"
              className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* --- 3-WAY VIEW SWITCHER & CONTROLS BAR --- */}
        <div className={`px-3 sm:px-5 py-2 border-b shrink-0 flex flex-wrap items-center justify-between gap-2 z-40 ${isLight ? 'bg-slate-100/80 border-slate-200' : 'bg-slate-900/70 border-slate-800'}`}>
          {/* 3-Way View Mode Toggle */}
          <div className={`flex items-center p-0.5 rounded-xl border shadow-inner ${isLight ? 'bg-slate-200/80 border-slate-300/60' : 'bg-slate-950 border-slate-800'}`}>
            <button
              onClick={() => setViewMode('tree')}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                viewMode === 'tree'
                  ? isLight ? 'bg-white text-blue-600 shadow-sm' : 'bg-blue-600 text-white shadow-sm'
                  : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-slate-400 hover:text-white'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Full Tree</span>
            </button>

            <button
              onClick={() => setViewMode('sections')}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                viewMode === 'sections'
                  ? isLight ? 'bg-white text-indigo-600 shadow-sm' : 'bg-indigo-600 text-white shadow-sm'
                  : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Sections</span>
            </button>

            <button
              onClick={() => setViewMode('mindmap')}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                viewMode === 'mindmap'
                  ? isLight ? 'bg-white text-emerald-600 shadow-sm' : 'bg-emerald-600 text-white shadow-sm'
                  : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              <span>Mind Map</span>
            </button>
          </div>

          {/* Right Side Filters & Expand/Collapse */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className={`text-[9px] sm:text-[10px] flex gap-2.5 px-2.5 py-1.5 rounded-full border shadow-sm ${isLight ? 'border-slate-200 text-slate-500 bg-white' : 'bg-slate-900/90 border-slate-700 text-slate-400'}`}>
              <span onClick={() => { setStatusFilter(statusFilter === 'pending' ? null : 'pending'); setSearchQuery(''); }} className={`cursor-pointer transition-all ${statusFilter === 'pending' ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : 'hover:opacity-80'}`}>⚪ Pending</span>
              <span onClick={() => { setStatusFilter(statusFilter === 'in-progress' ? null : 'in-progress'); setSearchQuery(''); }} className={`cursor-pointer transition-all ${statusFilter === 'in-progress' ? 'text-blue-500 font-bold' : 'hover:opacity-80'}`}>🔵 Active</span>
              <span onClick={() => { setStatusFilter(statusFilter === 'completed' ? null : 'completed'); setSearchQuery(''); }} className={`cursor-pointer transition-all ${statusFilter === 'completed' ? 'text-green-500 font-bold' : 'hover:opacity-80'}`}>✅ Done</span>
            </div>

            {viewMode !== 'mindmap' && (
              <button onClick={toggleExpandAll} className={`text-[9px] sm:text-[10px] flex items-center gap-1 px-2.5 py-1.5 rounded-full border transition-colors ${isLight ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50' : 'bg-slate-900/90 border-slate-700 text-slate-300 hover:bg-slate-800'}`}>
                {expandedNodes.size > 0 ? <><FoldVertical className="w-3 h-3" /> Collapse</> : <><UnfoldVertical className="w-3 h-3" /> Expand</>}
              </button>
            )}
          </div>
        </div>

        {/* --- MAIN SCROLLABLE AREA (Full-Width Responsive, No max-w-x constraints) --- */}
        <div className="relative flex-1 flex overflow-hidden w-full">
          <ScrollableWithArrows>
            <div
              ref={scrollRef}
              className={`relative flex-1 w-full overflow-y-auto overflow-x-hidden px-2.5 sm:px-6 lg:px-8 py-3 flex flex-col ${isDragging ? 'cursor-grabbing select-none' : ''}`}
              onClick={() => setActiveMenuId(null)}
              onMouseDown={handleMouseDown}
              onMouseLeave={() => setIsDragging(false)}
              onMouseUp={() => setIsDragging(false)}
              onMouseMove={handleMouseMove}
            >
              {/* Overall Progress & Deadline Strip */}
              <div className="w-full mb-4 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4 shrink-0">
                {!statusFilter && !searchQuery && (
                  <div className={`relative inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[10px] sm:text-xs font-black uppercase tracking-wider shadow-sm border cursor-pointer transition-transform hover:scale-105 active:scale-95 shrink-0 self-start ${isLight ? 'bg-white border-blue-200 text-blue-600' : 'bg-slate-900 border-blue-500/30 text-blue-400'}`}>
                    <Target className="w-3.5 h-3.5 text-blue-500" />
                    <span>{daysLeft !== null ? `${daysLeft} Left` : 'Set Deadline'}</span>
                    <input type="date" value={displayedRoadmap.targetDate || ''} onChange={updateTargetDate} onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) e.currentTarget.showPicker(); } catch (err) {} }} className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10" />
                  </div>
                )}

                <div className="flex-1 flex flex-col justify-center min-w-0">
                  <div className="flex justify-between items-center text-[10px] sm:text-xs font-bold mb-1 opacity-80">
                    <span>Overall Mastery</span>
                    <span>{overallProgress}%</span>
                  </div>
                  <div className={`w-full h-3 sm:h-3.5 rounded-full overflow-hidden shadow-inner ${isLight ? 'bg-slate-200' : 'bg-slate-800/80 border border-white/5'}`}>
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${
                        overallProgress === 100
                          ? 'bg-green-500 shadow-[0_0_10px_rgba(34,197,94,0.6)]'
                          : 'bg-gradient-to-r from-blue-600 to-cyan-400 shadow-[0_0_10px_rgba(6,182,212,0.5)]'
                      }`}
                      style={{ width: `${overallProgress}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* EMPTY STATE */}
              {displayedRoadmap.nodes.length === 0 ? (
                <div className={`text-center py-14 text-sm font-medium ${isLight ? 'text-slate-400' : 'text-slate-500'}`}>
                  {searchQuery ? 'No tasks match your search.' : 'Empty roadmap. Click "Add main topic" below to begin!'}
                </div>
              ) : (
                <>
                  {/* ========================================================= */}
                  {/* VIEW 1: FULL TREE (Original Timeline View, Full Width)    */}
                  {/* ========================================================= */}
                  {viewMode === 'tree' && (
                    <div className="w-full relative pb-24">
                      {displayedRoadmap.nodes.map((node, index) => (
                        <TreeNode
                          key={node.id}
                          item={node}
                          index={index}
                          depth={0}
                          expandedNodes={expandedNodes}
                          toggleExpand={toggleExpand}
                          activeMenuId={activeMenuId}
                          setActiveMenuId={setActiveMenuId}
                          handleAdd={handleAdd}
                          handleDeleteNode={handleDeleteNode}
                          setEditingNode={setEditingNode}
                          setFullScreenNote={setFullScreenNote}
                          onCopyNodeNotes={handleCopyNodeNotes}
                          onExportNodePdf={(n) => {
                            const formatted = formatNodeTreeNotes(n);
                            if (!formatted) {
                              showAlertModal('No Notes to Export', `No notes found inside "${n.title}" or its sub-nodes yet.`);
                              return;
                            }
                            setExportTarget({ title: n.title, content: formatted });
                          }}
                          copiedNodeId={copiedNodeId}
                          toggleStatus={toggleStatus}
                          isLight={isLight}
                          isLast={index === displayedRoadmap.nodes.length - 1}
                          katexReady={katexReady}
                        />
                      ))}
                    </div>
                  )}

                  {/* ========================================================= */}
                  {/* VIEW 2: SECTIONS (One Main Top-Level Topic at a Time)     */}
                  {/* ========================================================= */}
                  {viewMode === 'sections' && (
                    <div className="w-full flex flex-col gap-4 pb-24">
                      {/* Horizontal Main Topic Tabs */}
                      <div className="w-full flex items-center gap-2 overflow-x-auto custom-scrollbar pb-1.5">
                        {displayedRoadmap.nodes.map((secNode, idx) => {
                          const isSelected = idx === selectedSectionIndex;
                          const secStats = getSubtreeStats(secNode);
                          const secDone = secNode.status === 'completed';

                          return (
                            <button
                              key={secNode.id}
                              onClick={() => {
                                setSelectedSectionIndex(idx);
                                setExpandedNodes(prev => new Set([...prev, secNode.id]));
                              }}
                              className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-xl border text-left transition-all ${
                                isSelected
                                  ? isLight
                                    ? 'bg-indigo-600 border-indigo-500 text-white shadow-md shadow-indigo-500/20'
                                    : 'bg-indigo-600 border-indigo-400 text-white shadow-md shadow-indigo-500/30'
                                  : isLight
                                  ? 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'
                                  : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-700'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 ${
                                  secDone
                                    ? 'bg-emerald-500 text-white'
                                    : isSelected
                                    ? 'bg-white/20 text-white'
                                    : isLight
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {secDone ? '✓' : idx + 1}
                              </span>
                              <span className="text-xs font-bold max-w-[180px] sm:max-w-[240px] truncate">
                                {secNode.title}
                              </span>
                              <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${isSelected ? 'bg-black/20 text-white' : 'opacity-60'}`}>
                                {secStats.completed}/{secStats.total}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Prev / Next Section Navigation Bar */}
                      {currentSectionNode && (
                        <>
                          <div className={`flex items-center justify-between px-3 py-2 rounded-xl border ${isLight ? 'bg-white border-slate-200' : 'bg-slate-900/60 border-slate-800'}`}>
                            <button
                              disabled={selectedSectionIndex <= 0}
                              onClick={() => setSelectedSectionIndex(i => Math.max(0, i - 1))}
                              className={`flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg transition-colors disabled:opacity-30 ${isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-slate-800 text-slate-300'}`}
                            >
                              <ChevronLeft className="w-4 h-4" /> Prev Topic
                            </button>

                            <span className={`text-[10px] sm:text-xs font-black uppercase tracking-wider ${isLight ? 'text-indigo-600' : 'text-indigo-400'}`}>
                              Section {selectedSectionIndex + 1} of {displayedRoadmap.nodes.length}
                            </span>

                            <button
                              disabled={selectedSectionIndex >= displayedRoadmap.nodes.length - 1}
                              onClick={() => setSelectedSectionIndex(i => Math.min(displayedRoadmap.nodes.length - 1, i + 1))}
                              className={`flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg transition-colors disabled:opacity-30 ${isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-slate-800 text-slate-300'}`}
                            >
                              Next Topic <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Isolated Single-Section Tree */}
                          <div className="w-full">
                            <TreeNode
                              key={currentSectionNode.id}
                              item={currentSectionNode}
                              index={selectedSectionIndex}
                              depth={0}
                              expandedNodes={expandedNodes}
                              toggleExpand={toggleExpand}
                              activeMenuId={activeMenuId}
                              setActiveMenuId={setActiveMenuId}
                              handleAdd={handleAdd}
                              handleDeleteNode={handleDeleteNode}
                              setEditingNode={setEditingNode}
                              setFullScreenNote={setFullScreenNote}
                              onCopyNodeNotes={handleCopyNodeNotes}
                              onExportNodePdf={(n) => {
                                const formatted = formatNodeTreeNotes(n);
                                if (!formatted) {
                                  showAlertModal('No Notes to Export', `No notes found inside "${n.title}" or its sub-nodes yet.`);
                                  return;
                                }
                                setExportTarget({ title: n.title, content: formatted });
                              }}
                              copiedNodeId={copiedNodeId}
                              toggleStatus={toggleStatus}
                              isLight={isLight}
                              isLast={true}
                              katexReady={katexReady}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* ========================================================= */}
                  {/* VIEW 3: VISUAL MIND MAP (Branch Tree + Click-to-Isolate)  */}
                  {/* ========================================================= */}
                  {viewMode === 'mindmap' && (
                    <div className="w-full flex flex-col gap-3 pb-24">
                      {/* Breadcrumb Navigation when zoomed into a specific branch */}
                      {focusedPath && (
                        <div className={`flex items-center gap-1.5 flex-wrap px-3 py-2 rounded-xl border text-xs font-bold ${isLight ? 'bg-indigo-50/70 border-indigo-200 text-indigo-800' : 'bg-indigo-950/30 border-indigo-500/30 text-indigo-300'}`}>
                          <button
                            onClick={() => setMindMapFocusId(null)}
                            className="hover:underline flex items-center gap-1 font-black"
                          >
                            <Network className="w-3.5 h-3.5" /> Full Map
                          </button>
                          {focusedPath.map((crumb, idx) => (
                            <React.Fragment key={crumb.id}>
                              <ChevronRight className="w-3.5 h-3.5 opacity-50" />
                              <button
                                onClick={() => setMindMapFocusId(crumb.id)}
                                className={`truncate max-w-[160px] sm:max-w-[240px] ${
                                  idx === focusedPath.length - 1 ? 'underline font-black' : 'hover:underline opacity-80'
                                }`}
                              >
                                {crumb.title}
                              </button>
                            </React.Fragment>
                          ))}
                        </div>
                      )}

                      {/* Central Mind-Map Root Hub */}
                      <div className={`p-3.5 sm:p-4 rounded-2xl border-2 flex items-center justify-between gap-3 ${isLight ? 'bg-gradient-to-r from-blue-50 to-indigo-50 border-blue-300 text-slate-900' : 'bg-gradient-to-r from-slate-900 to-indigo-950/50 border-blue-500/40 text-white shadow-lg'}`}>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="p-2 rounded-xl bg-blue-600 text-white shrink-0">
                            <Network className="w-4 h-4 sm:w-5 sm:h-5" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-[9px] font-black uppercase tracking-widest text-blue-400 block">
                              {focusedRootNode ? 'Focused Branch Map' : 'Root Mind Map'}
                            </span>
                            <h2 className="text-sm sm:text-base font-black truncate">
                              {focusedRootNode ? focusedRootNode.title : displayedRoadmap.name}
                            </h2>
                          </div>
                        </div>

                        {focusedRootNode && (
                          <button
                            onClick={() => setMindMapFocusId(null)}
                            className={`px-3 py-1.5 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider shrink-0 transition-colors ${isLight ? 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'}`}
                          >
                            Reset Zoom
                          </button>
                        )}
                      </div>

                      {/* Visual Branch Hierarchy */}
                      <div className="w-full pl-1 sm:pl-3">
                        {(focusedRootNode ? [focusedRootNode] : displayedRoadmap.nodes).map((branchNode, idx, arr) => (
                          <MindMapBranch
                            key={branchNode.id}
                            node={branchNode}
                            depth={0}
                            isLast={idx === arr.length - 1}
                            isLight={isLight}
                            onToggleStatus={toggleStatus}
                            onOpenNote={setFullScreenNote}
                            onCopyNodeNotes={handleCopyNodeNotes}
                            onExportNodePdf={(n) => {
                              const formatted = formatNodeTreeNotes(n);
                              if (!formatted) {
                                showAlertModal('No Notes to Export', `No notes found inside "${n.title}" or its sub-nodes yet.`);
                                return;
                              }
                              setExportTarget({ title: n.title, content: formatted });
                            }}
                            copiedNodeId={copiedNodeId}
                            onFocusBranch={(item) => setMindMapFocusId(item.id)}
                            onAddSub={(parentId) => handleAdd(parentId)}
                            onEdit={(item) => setEditingNode(item)}
                            katexReady={katexReady}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </ScrollableWithArrows>

          {/* --- FLOATING "ADD TOPIC" BUBBLE (Bottom Right) --- */}
          {!statusFilter && !searchQuery && (
            <div className="absolute bottom-4 right-4 sm:bottom-6 sm:right-6 z-[150] pointer-events-auto">
              <button
                onClick={() => handleAdd(null)}
                className={`flex items-center justify-center gap-2 px-4 py-3 sm:px-6 sm:py-3.5 rounded-full text-xs sm:text-sm font-black tracking-wider uppercase shadow-2xl transition-all hover:scale-105 active:scale-95 border ${isLight ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/30 border-blue-500' : 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-600/40 border-blue-500/50'}`}
              >
                <Plus className="w-4 h-4 sm:w-5 sm:h-5" /> Add main topic
              </button>
            </div>
          )}
        </div>

      </div>

      {/* --- POLISHED SWITCHER MODAL --- */}
      {isRoadmapSwitcherOpen && (
        <div data-portal-modal="true" className="fixed inset-0 z-[2000] pointer-events-auto flex items-center justify-center p-3 bg-transparent" onClick={() => setIsRoadmapSwitcherOpen(false)}>
          <div data-overlay-interactive="true" className={`rounded-2xl p-4 sm:p-5 w-full sm:w-[440px] border ${isLight ? 'bg-white border-slate-200 ring-1 ring-black/10' : 'bg-slate-900 border-slate-700 ring-1 ring-white/10'}`} onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <h2 className={`text-sm sm:text-base font-black uppercase tracking-wider ${isLight ? 'text-slate-800' : 'text-white'}`}>Your Plans</h2>
              <button onClick={() => setIsRoadmapSwitcherOpen(false)} className={`p-1.5 rounded-lg transition-colors ${isLight ? 'text-slate-400 hover:bg-slate-100' : 'text-slate-500 hover:bg-slate-800'}`}>
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto pr-1 custom-scrollbar">
              {roadmaps.map(r => (
                <div
                  key={r.id}
                  onClick={() => { selectRoadmap(r.id); setIsRoadmapSwitcherOpen(false); setStatusFilter(null); setSearchQuery(''); }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRoadmap(r.id); setIsRoadmapSwitcherOpen(false); setStatusFilter(null); setSearchQuery(''); } }}
                  className={`w-full text-left px-4 py-3 rounded-xl text-xs sm:text-sm font-bold flex justify-between items-center transition-all cursor-pointer ${activeRoadmapId === r.id ? (isLight ? 'bg-blue-50 border-2 border-blue-200 text-blue-700 shadow-sm' : 'bg-blue-500/10 border-2 border-blue-500/40 text-blue-400 shadow-inner') : (isLight ? 'bg-slate-50 text-slate-600 border-2 border-transparent hover:border-slate-200' : 'bg-slate-800/40 text-slate-300 border-2 border-transparent hover:border-slate-700')}`}
                >
                  <span className="flex items-center gap-2 min-w-0 flex-1 pr-2">
                    <ListTodo className="w-4 h-4 opacity-50 shrink-0" />
                    <span className="flex flex-col min-w-0">
                      <span className="truncate">{r.name}</span>
                      {(r.syncStatus === 'local_only' || r.syncStatus === 'oversized') && (
                        <span className="text-[10px] font-semibold text-amber-400 truncate">
                          {r.syncStatus === 'oversized' ? 'Too large · Upgrade to Sync' : 'Local only · Upgrade to Sync'}
                        </span>
                      )}
                    </span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleRoadmapPinSync(r.id);
                      }}
                      title={r.isPinnedSync === false ? 'Pin to Cloud Sync Slot' : 'Pinned for Cloud Sync'}
                      className={`p-1.5 rounded-lg transition-colors ${
                        r.syncStatus === 'local_only' || r.syncStatus === 'oversized'
                          ? 'text-amber-400 hover:bg-amber-500/15'
                          : 'text-sky-400 hover:bg-sky-500/15'
                      }`}
                    >
                      {r.syncStatus === 'local_only' || r.syncStatus === 'oversized' ? (
                        <CloudOff className="w-4 h-4" />
                      ) : (
                        <Cloud className="w-4 h-4" />
                      )}
                    </button>
                    {activeRoadmapId === r.id && <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 pt-4 border-t flex gap-2 border-slate-200 dark:border-slate-800">
              <button onClick={() => { createNewRoadmap(); setIsRoadmapSwitcherOpen(false); }} className={`flex-1 py-3 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95 ${isLight ? 'bg-slate-900 hover:bg-slate-800 text-white shadow-lg' : 'bg-white hover:bg-slate-200 text-slate-900 shadow-[0_0_15px_rgba(255,255,255,0.1)]'}`}>
                <Plus className="w-4 h-4" /> Start New
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- EDIT TITLE MODAL --- */}
      {editingNode && (
        <div data-portal-modal="true" className="fixed inset-0 z-[2000] pointer-events-auto flex items-center justify-center p-3 bg-transparent">
          <div data-overlay-interactive="true" className={`rounded-2xl p-5 w-full sm:w-[400px] border ${isLight ? 'bg-white border-slate-200 ring-1 ring-black/10' : 'bg-slate-900 border-slate-700 ring-1 ring-white/10'}`}>
            <h2 className={`text-base font-black mb-4 ${isLight ? 'text-slate-800' : 'text-white'}`}>Edit Title</h2>
            <input
              type="text"
              value={editingNode.title}
              autoFocus
              onChange={(e) => setEditingNode({ ...editingNode, title: e.target.value })}
              className={`w-full rounded-xl p-3.5 text-sm font-bold outline-none border focus:ring-2 focus:ring-blue-500/50 ${isLight ? 'bg-slate-50 border-slate-200 text-slate-800' : 'bg-slate-800 border-slate-700 text-white'}`}
            />
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setEditingNode(null)} className={`px-4 py-2 rounded-xl text-xs font-bold ${isLight ? 'text-slate-600 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800'}`}>Cancel</button>
              <button onClick={() => handleSaveNode(editingNode)} className="px-6 py-2 bg-blue-600 rounded-xl text-white hover:bg-blue-500 text-xs font-black shadow-lg">Save</button>
            </div>
          </div>
        </div>
      )}
        </div>
      )}

      {/* --- EXPORT RAW / PDF MODAL --- */}
      <NoteExportModal
        isOpen={Boolean(exportTarget)}
        onClose={() => setExportTarget(null)}
        title={exportTarget?.title || ''}
        content={exportTarget?.content || ''}
        isLight={isLight}
      />

      {/* --- FULLSCREEN NOTE EDITOR --- */}
      {fullScreenNote && (
        <RoadmapNotesModal
          note={fullScreenNote}
          roadmapNodes={activeRoadmapRaw?.nodes || displayedRoadmap.nodes}
          roadmapName={activeRoadmapRaw?.name || displayedRoadmap.name}
          onSelectNote={(targetNode) => setFullScreenNote(targetNode)}
          isLight={isLight}
          onClose={() => setFullScreenNote(null)}
          onSave={handleSaveNode}
          onAutoSave={handleAutoSaveNode}
        />
      )}

      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        title={confirmModal.title}
        message={confirmModal.message}
        requireText={confirmModal.requireText}
        isDestructive={confirmModal.isDestructive}
        isPrompt={confirmModal.isPrompt}
        promptPlaceholder={confirmModal.promptPlaceholder}
        confirmText={confirmModal.confirmText || 'Confirm'}
        hideCancel={confirmModal.hideCancel}
        onConfirm={confirmModal.onConfirm}
      />

      <AIAssistantModal
        isOpen={showAIModal}
        onClose={() => setShowAIModal(false)}
        onImport={(importedRoadmap) => {
          setRoadmaps([...roadmaps, importedRoadmap]);
          selectRoadmap(importedRoadmap.id);
        }}
      />
    </>
  );
}