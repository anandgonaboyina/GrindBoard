'use client';

import React, { useState, useRef } from 'react';
import { Sparkles, Copy, Check, Download, X, Bot } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import ConfirmationModal from '@/components/ConfirmationModal';
import ScrollableWithArrows from '@/components/ScrollableWithArrows';

interface AIAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (newRoadmap: any) => void;
}

export default function AIAssistantModal({ isOpen, onClose, onImport }: AIAssistantModalProps) {
  const [formData, setFormData] = useState({
    subject: '',
    goal: '',
    syllabus: '',
    availableTime: '',
    studyHours: '',
    userLevel: '',
    priority: '',
    context: '',
  });

  const [jsonInput, setJsonInput] = useState('');
  const [isCopied, setIsCopied] = useState(false);

  const [dialog, setDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmText?: string;
    onConfirm: (val?: string) => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const pasteAreaRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const showModalAlert = (
    title: string,
    message: React.ReactNode,
    confirmText = 'Got it',
    onConfirm: (val?: string) => void = () => setDialog(prev => ({ ...prev, isOpen: false }))
  ) => {
    setDialog({ isOpen: true, title, message, confirmText, onConfirm });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleAutoResize = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${e.target.scrollHeight}px`;
    handleChange(e);
  };

  const generatePrompt = () => {
    return `Create a complete, structured study roadmap in pure JSON for:

SUBJECT:
${formData.subject || '[SUBJECT_NAME]'}

USER_GOAL:
${formData.goal || 'General Mastery'}

SPECIFIC_SYLLABUS_OR_TOPICS_TO_COVER:
${formData.syllabus || 'None explicitly provided. Deduce standard topics based on the subject.'}
CRITICAL INSTRUCTION: If a syllabus or specific topics are provided above, structure the roadmap heavily around those exact topics.

AVAILABLE_TIME:
${formData.availableTime || 'Not specified'}

STUDY_HOURS:
${formData.studyHours || 'Not specified'}

USER_LEVEL:
${formData.userLevel || 'Not specified'}

PRIORITY_FOCUS:
${formData.priority || 'General Learning'}

IMPORTANT OUTPUT RULES:
1. Return ONLY pure, valid JSON.
2. DO NOT wrap the JSON in \`\`\`json or any Markdown code fences.
3. DO NOT escape brackets (do not use \\[ or \\]).
4. Every "id" must be a unique valid UUID.
5. Use "pending" as the default "status" for every item.
6. HIERARCHY DEPTH: Nesting can go up to 3 sub-levels deep:
   nodes (Main Topic) -> subItems (Level 1) -> subItems (Level 2) -> subItems (Level 3, must have "subItems": []).
   Use deeper levels (Level 2 & Level 3) whenever breaking complex topics into granular sub-concepts, drills, or problem types.
7. Add realistic estimated hours to titles (e.g. "Arrays & Hashing — 6h").
8. NOTES FORMAT ("description" field on every node & sub-item):
   Format every "description" as clean, scannable study notes using:
   - Headings: "## Overview" or "### Key Concepts"
   - Bullet lists: "- **Term:** explanation"
   - Numbered steps: "1. Step one"
   - Inline code: \`code\`
   - LaTeX math/symbols: "$inline$" and "$$display$$"
   CRITICAL JSON ESCAPING: Use "\\n" for line breaks inside "description" and double-escape all LaTeX backslashes (e.g., "\\\\frac{a}{b}", "\\\\sum", "\\\\alpha") so JSON.parse() succeeds without errors.
9. Order topics logically from fundamentals to advanced concepts.

EXACT JSON SCHEMA (UP TO 3 SUB-LEVELS):
{
  "id": "UNIQUE_UUID",
  "name": "${formData.subject || '[SUBJECT_NAME]'}",
  "nodes": [
    {
      "id": "UNIQUE_UUID",
      "title": "[MAIN_TOPIC] — [DURATION]h",
      "status": "pending",
      "description": "## Strategy\\n- **Goal:** Core mastery\\n- **Key Formula:** $O(n \\\\log n)$",
      "subItems": [
        {
          "id": "UNIQUE_UUID",
          "title": "[LEVEL_1_SUBTOPIC] — [HOURS]h",
          "status": "pending",
          "description": "### Key Concepts\\n- **Concept:** Summary note\\n1. Practice core patterns",
          "subItems": [
            {
              "id": "UNIQUE_UUID",
              "title": "[LEVEL_2_DETAIL] — [HOURS]h",
              "status": "pending",
              "description": "### Revision Notes\\n- **Rule:** Important edge case with \`example()\`",
              "subItems": [
                {
                  "id": "UNIQUE_UUID",
                  "title": "[LEVEL_3_LEAF_TASK] — [HOURS]h",
                  "status": "pending",
                  "description": "### Quick Drill\\n- Solve 5 problems using $T(n) = 2T(n/2) + O(n)$",
                  "subItems": []
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}

Do not nest deeper than 3 subItems levels. Final output must be directly parseable with JSON.parse().`;
  };

  const handleCopyPrompt = async () => {
    if (!formData.subject.trim()) {
      showModalAlert(
        "Missing Subject ⚠️",
        <p className="text-sm text-slate-300 font-medium">Please enter at least a <b>Target Subject</b> before generating your blueprint prompt.</p>
      );
      return;
    }

    try {
      await navigator.clipboard.writeText(generatePrompt());
      setIsCopied(true);

      showModalAlert(
        "Prompt Ready! 🚀",
        <div className="flex flex-col gap-3 text-[11px] sm:text-xs text-slate-300 mt-2 font-medium leading-relaxed">
          <p>Your structured 3-level roadmap prompt is copied to your clipboard!</p>
          <div className="flex flex-col gap-2 p-3 bg-slate-800/50 border border-slate-700 rounded-lg shadow-inner">
            <p className="flex gap-2">
              <span className="text-indigo-400 font-black">1.</span> Open ChatGPT, Gemini, or Claude.
            </p>
            <p className="flex gap-2">
              <span className="text-indigo-400 font-black">2.</span> Paste the prompt and send.
            </p>
            <p className="flex gap-2">
              <span className="text-emerald-400 font-black">3.</span> Copy the generated <b>JSON output</b>.
            </p>
            <p className="flex gap-2">
              <span className="text-emerald-400 font-black">4.</span> Paste it into <b>Step 2</b> below to build!
            </p>
          </div>
        </div>,
        "Got it, let's go!",
        () => {
          setDialog(prev => ({ ...prev, isOpen: false }));
          setTimeout(() => {
            pasteAreaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 200);
        }
      );

      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      showModalAlert("Error", <p>Failed to copy to clipboard.</p>);
    }
  };

  // Recursively sanitize IDs and statuses up to 3 nested subItems levels (depth 0 -> 1 -> 2 -> 3)
  const sanitizeNodes = (nodes: any[], depth = 0): any[] => {
    if (!Array.isArray(nodes)) return [];
    return nodes.map((node: any) => ({
      ...node,
      id: uuidv4(),
      title: typeof node.title === 'string' && node.title.trim() ? node.title.trim() : 'Untitled Step',
      status: ['pending', 'in-progress', 'completed'].includes(node.status) ? node.status : 'pending',
      description: typeof node.description === 'string' ? node.description : '',
      subItems: depth < 3 && Array.isArray(node.subItems) ? sanitizeNodes(node.subItems, depth + 1) : [],
    }));
  };

  const sanitizeRoadmapIds = (roadmap: any) => ({
    ...roadmap,
    id: uuidv4(),
    nodes: sanitizeNodes(roadmap.nodes, 0),
  });

  const handleImport = () => {
    if (!jsonInput.trim()) {
      showModalAlert(
        "Missing Data ⚠️",
        <p className="text-sm text-slate-300 font-medium">Please paste the JSON output from your AI before building the roadmap.</p>
      );
      return;
    }

    try {
      let cleaned = jsonInput.trim();
      cleaned = cleaned.replace(/^```(json)?/i, '').replace(/```$/i, '').trim();
      cleaned = cleaned.replace(/\\\[/g, '[').replace(/\\\]/g, ']');
      cleaned = cleaned.replace(/\\{/g, '{').replace(/\\}/g, '}');
      cleaned = cleaned.replace(/\\\s*\n/g, '\n');
      // Auto-escape stray single backslashes from unescaped LaTeX commands (e.g. \alpha, \sum)
      cleaned = cleaned.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');

      const parsedData = JSON.parse(cleaned);

      if (!parsedData.name || !Array.isArray(parsedData.nodes)) {
        throw new Error('Invalid Schema');
      }

      const sanitizedData = sanitizeRoadmapIds(parsedData);
      onImport(sanitizedData);

      setJsonInput('');
      setFormData({ subject: '', goal: '', syllabus: '', availableTime: '', studyHours: '', userLevel: '', priority: '', context: '' });
      onClose();
    } catch (err: any) {
      console.error("JSON Parse Error:", err);
      showModalAlert(
        "Invalid AI Output ❌",
        <div className="flex flex-col gap-2">
          <p className="text-sm text-rose-300 font-medium">The pasted text is not a valid JSON structure.</p>
          <p className="text-xs text-slate-400">Make sure you copied the <b>entire block</b> starting from <code className="text-white bg-black/50 px-1 rounded">{'{'}</code> and ending with <code className="text-white bg-black/50 px-1 rounded">{'}'}</code>.</p>
        </div>,
        "Try Again"
      );
    }
  };

  return (
    <>
      {/* Transparent outer container (no backdrop dim/blur) */}
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center p-2 sm:p-4 bg-transparent pointer-events-auto animate-in fade-in duration-200"
        onClick={onClose}
      >
        <div
          className="w-full max-w-3xl h-[88dvh] sm:h-auto sm:max-h-[88vh] bg-[#0f172a] border border-slate-700/90 rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Compact Header */}
          <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 border-b border-slate-800 flex justify-between items-center bg-slate-900/90 shrink-0">
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-indigo-500/20 text-indigo-400 shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-sm font-black text-white tracking-wider uppercase truncate">AI Roadmap Generator</h2>
                <p className="text-[9px] sm:text-[10px] text-slate-400 font-medium uppercase tracking-widest truncate">3-Level Plan & Formatted Notes</p>
              </div>
            </div>
            <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors bg-slate-800/70 hover:bg-slate-800 p-1.5 sm:p-2 rounded-lg shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>

          <ScrollableWithArrows>
            <div ref={scrollRef} className="p-3 sm:p-5 flex flex-col gap-5 overflow-y-auto custom-scrollbar scroll-smooth h-full">
              
              {/* STEP 1 */}
              <div className="flex flex-col gap-2.5">
                <h3 className="text-[11px] sm:text-xs font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                  <span className="bg-indigo-500 text-white w-4 h-4 sm:w-5 sm:h-5 rounded-full flex items-center justify-center text-[9px] sm:text-[10px] shrink-0">1</span>
                  Configure Parameters
                </h3>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 sm:p-4 rounded-xl bg-slate-800/40 border border-slate-700/60">
                  
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Target Subject *</label>
                    <textarea name="subject" value={formData.subject} onChange={handleAutoResize} rows={1} placeholder="e.g. Master Data Structures & Algorithms" className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors resize-none overflow-hidden" />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Specific Goal (Optional)</label>
                    <textarea name="goal" value={formData.goal} onChange={handleAutoResize} rows={1} placeholder="e.g. Crack SDE Interviews, Pass Midterms..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors resize-none overflow-hidden" />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Current Level (Optional)</label>
                    <input name="userLevel" value={formData.userLevel} onChange={handleChange} placeholder="e.g. Beginner, 3rd Year..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors" />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Priority Focus (Optional)</label>
                    <input name="priority" value={formData.priority} onChange={handleChange} placeholder="e.g. Core Patterns, Exams..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors" />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Time Available (Optional)</label>
                    <input name="availableTime" value={formData.availableTime} onChange={handleChange} placeholder="e.g. 6 Weeks, 3 Months..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors" />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Study Hours (Optional)</label>
                    <input name="studyHours" value={formData.studyHours} onChange={handleChange} placeholder="e.g. 2 hours/day..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors" />
                  </div>

                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label className="text-[9px] sm:text-[10px] font-bold text-slate-400 uppercase">Known Syllabus / Topics (Recommended)</label>
                    <textarea name="syllabus" value={formData.syllabus} onChange={handleAutoResize} rows={2} placeholder="Paste your syllabus, modules, or chapters here..." className="w-full bg-black/40 border border-slate-700 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition-colors resize-none overflow-hidden" />
                  </div>
                </div>

                <button
                  onClick={handleCopyPrompt}
                  className={`flex items-center justify-center gap-2 px-4 py-2.5 sm:py-3 text-[11px] sm:text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-lg active:scale-95 ${
                    isCopied ? 'bg-emerald-500 text-white shadow-emerald-500/20' : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-500/20'
                  }`}
                >
                  {isCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {isCopied ? 'Copied Successfully!' : 'Generate & Copy Prompt'}
                </button>
              </div>

              <div className="w-full h-px bg-slate-800" />

              {/* STEP 2 */}
              <div ref={pasteAreaRef} className="flex flex-col gap-2 pb-2 scroll-mt-4">
                <h3 className="text-[11px] sm:text-xs font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                  <span className="bg-emerald-500 text-white w-4 h-4 sm:w-5 sm:h-5 rounded-full flex items-center justify-center text-[9px] sm:text-[10px] shrink-0">2</span>
                  Import AI Blueprint
                </h3>
                <p className="text-[10px] sm:text-[11px] text-slate-400 font-medium px-0.5 leading-snug">
                  Paste the raw JSON output from ChatGPT, Gemini, or Claude below.
                </p>
                
                <textarea
                  value={jsonInput}
                  onChange={(e) => setJsonInput(e.target.value)}
                  placeholder="Paste the { JSON } output here..."
                  className="w-full h-36 sm:h-44 bg-black/40 border border-slate-700 focus:border-emerald-500 rounded-xl p-3 sm:p-4 text-[10px] sm:text-[11px] text-slate-300 font-mono outline-none transition-colors resize-none custom-scrollbar shadow-inner"
                  spellCheck={false}
                />
              </div>
            </div>
          </ScrollableWithArrows>

          {/* Compact Footer */}
          <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 border-t border-slate-800 bg-slate-900/90 flex justify-between items-center shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 text-[10px] text-slate-400 font-bold uppercase tracking-wider">
              <Bot className="w-3.5 h-3.5 text-indigo-400" /> Supports 3-Depth Trees & LaTeX Notes
            </div>
            <button
              onClick={handleImport}
              className="flex items-center gap-2 px-5 sm:px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-white text-[11px] sm:text-xs font-black uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-emerald-500/20 active:scale-95 w-full sm:w-auto justify-center"
            >
              <Download className="w-4 h-4" />
              Build Roadmap
            </button>
          </div>

        </div>
      </div>

      <ConfirmationModal
        isOpen={dialog.isOpen}
        onClose={() => setDialog(prev => ({ ...prev, isOpen: false }))}
        title={dialog.title}
        message={dialog.message}
        confirmText={dialog.confirmText}
        hideCancel={true}
        onConfirm={dialog.onConfirm}
      />
    </>
  );
}