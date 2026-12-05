export const GRINDBOARD_LATEX_RULES = `STRICT GRINDBOARD LATEX RULES (FOLLOW EVERY RULE):
1. OUTPUT PURE LATEX ONLY — NEVER use Markdown syntax anywhere:
   - NO #, ##, ### headings -> use \\section*{...}, \\subsection*{...}, \\subsubsection*{...}
   - NO **bold** or *italic* or ~~strike~~ -> use \\textbf{...}, \\textit{...}, \\sout{...}
   - NO \`inline code\` or \`\`\`fenced blocks\`\`\` -> use \\texttt{...} and \\begin{lstlisting} ... \\end{lstlisting}
   - NO Markdown pipe tables (|---|---|) -> use \\begin{center}\\begin{tabular}{|l|l|} \\hline ... \\hline \\end{tabular}\\end{center} or tabularx
   - NO - / 1. / - [ ] markdown lists or > quotes -> use \\begin{itemize} / \\begin{enumerate} with \\item (or \\item [$\\square$] for tasks) and \\begin{quote}...\\end{quote}
   - NO [text](url) -> use \\href{url}{text}
2. PROSE ESCAPING:
   - Always escape special LaTeX characters in prose, headings, and table text: \\&, \\%, \\#, \\_ (NEVER leave bare & inside \\textbf{...} or sentences!).
3. MATH RULES:
   - Use $...$ for inline math and $$...$$ or \\begin{equation*} / \\begin{align*} for display math.
   - NEVER wrap \\begin{equation*} or \\begin{align*} inside $$...$$.
   - NEVER wrap text formatting like \\LARGE\\textbf{...} inside $$...$$.
4. TIKZ & FOREST DIAGRAM RULES:
   - Supported libraries: arrows.meta, positioning, shapes.multipart, shapes.geometric, calc, fit, trees, matrix, shadows.
   - NEVER put dots (.) inside TikZ node names (e.g. NEVER write (bb\\x) when \\x has decimals like 3.15 -> use integer IDs like bb0, bb1, n1 because TikZ treats '.' as an anchor separator!).
   - Define every custom color (\\definecolor{...}{HTML}{...}) and macro (\\newcommand{...}) before using them.
5. CALLOUT BOXES & PACKAGES:
   - Supported boxes: \\begin{tcolorbox}, \\begin{intuitionbox}[Title], \\begin{complexitybox}, \\begin{pitfallbox}, \\begin{dryrunbox}[Title], \\begin{quote}.
   - Supported standard packages: geometry, inputenc, fontenc, amsmath, amssymb, booktabs, tabularx, longtable, xcolor, enumitem, listings, tikz, forest, tcolorbox, ulem, hyperref, helvet, standalone.
   - Do NOT use shell-escape packages like minted or external files/images (\\includegraphics).`;

export function buildLatexAiRulesPrompt(topicTitle?: string): string {
  const scope = topicTitle?.trim()
    ? `Write clean, complete, compilable study notes for "${topicTitle.trim()}" using strictly pure LaTeX.`
    : 'Format my notes using strictly pure LaTeX so they render and compile cleanly in GrindBoard.';

  return `${scope}

${GRINDBOARD_LATEX_RULES}

RESPONSE FORMAT:
- Return ONLY the complete pure LaTeX code inside a single \`\`\`latex code block so I can click copy and paste it directly.`;
}

function trimLogForPrompt(log: string, maxLen = 2600): string {
  const clean = (log || '').trim();
  if (!clean) return 'Unknown TeX compilation error.';
  if (clean.length <= maxLen) return clean;

  const lines = clean.split('\n');
  const errIdx = lines.findIndex((l) => l.startsWith('! '));
  if (errIdx !== -1) {
    const start = Math.max(0, errIdx - 4);
    const focused = lines.slice(start).join('\n');
    if (focused.length <= maxLen) return focused;
    return focused.slice(0, maxLen) + '\n... [truncated]';
  }
  return clean.slice(-maxLen);
}

export function buildLatexAiRepairPrompt({
  title,
  source,
  log,
}: {
  title?: string;
  source: string;
  log: string;
}): string {
  const safeTitle = title?.trim() || 'Study Note';
  const conciseLog = trimLogForPrompt(log);

  return `My LaTeX note titled "${safeTitle}" failed to compile in GrindBoard's WebAssembly TeXLive compiler (pdflatex / xelatex / lualatex).
Please analyze the compiler error below, replace or rewrite any unsupported/invalid LaTeX constructs with valid supported alternatives, and return a fixed version that compiles cleanly with zero errors while preserving all content, structure, math, tables, boxes, and diagrams.

${GRINDBOARD_LATEX_RULES}

COMPILER ERROR LOG:
\`\`\`text
${conciseLog}
\`\`\`

FAILED LATEX NOTE SOURCE:
\`\`\`latex
${source.trim()}
\`\`\`

RESPONSE FORMAT:
- Return ONLY the complete, corrected pure LaTeX code inside a single \`\`\`latex code block so I can click copy and paste it straight back into GrindBoard.`;
}
