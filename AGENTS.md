<!-- BEGIN:nextjs-agent-rules -->

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->
## Living Documentation (`FEATURES.md`)

Keep `FEATURES.md` at the repo root updated as the single source of truth for READMEs, launch posts, resumes, and interviews.

### When to Update
- **Update** after completing any added, changed, or removed feature; status change (`[Live]`, `[Dormant / Gated]`, `[In Progress]`); notable bug fix or architecture/performance win; or milestone change.
- **Skip** typos, formatting, comments, routine dependency bumps, or tiny internal refactors with no functional or engineering impact.

### How to Update (Incremental Only)
- **Do not re-scan the entire repo.** Read only `FEATURES.md` and the files already modified in this task.
- **If `FEATURES.md` does not exist yet,** create it with these headings: `One-Line Pitch & Core Problem`, `Tech Stack & High-Level Architecture`, `Complete Feature Inventory`, `Hard Engineering Problems Solved`, `Project Numbers & Verified Facts`, `Public vs. Internal Guardrail`, and `Living Changelog`.
- **Update only affected sections:**
  - *Complete Feature Inventory:* keep each entry to a 1-line user-facing summary, 1-line technical hook, verified file/route path, and status tag. Remove or update entries for deleted features.
  - *Hard Engineering Problems Solved:* add 1–2 lines only when fixing a real root cause (race condition, crash, security gate, OS/hardware quirk).
  - *Project Numbers & Verified Facts:* adjust a count only if this task added or removed a page, API route, model, or module; otherwise leave it untouched. Never estimate or invent metrics.
  - *Living Changelog:* append one row (`YYYY-MM-DD | Area | Concise change | Post hook: Yes/No`).
- Document **only** what actually exists in the code right now—no planned or guessed features.

### Privacy & Secret Guardrail
- Never open, print, or store `.env*` files, secrets, API keys, database URIs, tokens, personal payment handles, or private emails in `FEATURES.md`.
- Flag admin-only routes, gated flags, and internal workflows inside `Public vs. Internal Guardrail` so public posts and READMEs never leak them.

### Task Summary
- End every task report with one line: `FEATURES.md updated: <section / changelog row>` (or `FEATURES.md: skipped (<reason>)`).
