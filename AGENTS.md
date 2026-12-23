<!-- BEGIN:nextjs-agent-rules -->

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Living Documentation (`FEATURES.md`, `ARCHITECTURE.md`, `README.md`)

Keep these 3 repo-root docs aligned as the single source of truth—**incrementally only**, never by re-scanning the entire repo.

| File | Update When | Never Include |
| :--- | :--- | :--- |
| **`FEATURES.md`** | Any added, changed, or removed feature; status change (`[Live]`, `[Dormant / Gated]`, `[In Progress]`); notable bug fix, architecture win, or milestone | Secrets, `.env*` values, API keys, DB URIs, tokens, private emails, personal payment handles |
| **`ARCHITECTURE.md`** | Changes to data/auth/sync flows, DB models/stores, desktop IPC, folder layout, major trade-offs, or interview-worthy engineering fixes | Everything above **plus** admin-only routes, internal `/admin` workflows, and dormant/gated env flags |
| **`README.md`** | User-facing `[Live]` feature additions/removals, tech stack changes, or setup/run-command changes | Everything banned from `ARCHITECTURE.md` (must remain strictly public & recruiter-safe) |

### When to Skip Updates
- Skip all 3 docs for typos, formatting, comments, routine dependency bumps, or tiny refactors with no functional or architectural impact.
- Do **not** touch `README.md` or `ARCHITECTURE.md` for routine bug fixes unless the fix changes a core flow, trade-off, or public-facing capability.

### How to Update (Incremental & Credit-Safe)
- Read **only** the doc file(s) needing updates plus the source files already modified in this task.
- Document **only** what actually exists in the code right now—no planned features, guesses, or invented metrics/counts.
- **`FEATURES.md`:** update only affected entries (1-line user summary + 1-line technical hook + verified path + status tag), update counts only if a route/page/model was added or removed, add 1–2 lines to *Hard Engineering Problems Solved* for real root-cause wins, and append 1 row to *Living Changelog* (`YYYY-MM-DD | Area | Concise change | Post hook: Yes/No`).
- **`ARCHITECTURE.md`:** update only the affected diagram, module row, data model, decision/trade-off, or debugging row. Keep Mermaid diagrams concise and accurate.
- **`README.md`:** keep highlights scannable and link to `./ARCHITECTURE.md` for deeper technical details.

### Privacy & Secret Guardrail
- Never open, read, print, or store `.env*` files or secret values. Do not create `.env.local` or `.env.example` unless explicitly requested.
- Flag internal/admin-only workflows and gated payment modes inside `FEATURES.md` → `Public vs. Internal Guardrail` so they never leak into public docs or posts.

## Scoped Engineering & Verification Rules
- **Minimal scope:** Inspect relevant files first and change only what is needed for the requested task; do not rewrite unrelated modules or remove working fallbacks silently.
- **Honest verification:** Run the smallest relevant check (`npm run build` / typecheck / `cargo check` for Rust changes) and explicitly list anything that **cannot** be verified automatically (e.g., Windows restart behavior, DWM/tray icons, live production env vars).
- **Learn-as-you-go note:** For bug fixes or architectural changes, include 2–3 short lines explaining the **root cause and why the fix works** (plain English, no fluff).

## Desktop Build & Release Rule
- Whenever any file inside `src-tauri/` (or desktop-only config/Rust code) changes, automatically bump SemVer across `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json` based on change scope (**patch** `x.y.Z` for fixes/small tweaks, **minor** `x.Y.0` for features, **major** `X.0.0` for breaking/major changes) so existing installs receive the auto-update without manual reminders.
- Run `npm run desktop:build` (not just `cargo check`) so the real signed Windows installer and `.sig` under `src-tauri/target/release/bundle/` are updated via `scripts/desktop-build.mjs` (auto-loads `%USERPROFILE%\.tauri\grindboard.key` — never print or commit the private key).
- Generate `src-tauri/target/release/bundle/latest.json` as **UTF-8 without BOM** (use Node `fs.writeFileSync(..., 'utf8')`, never PowerShell 5.1 `Set-Content -Encoding utf8`) with the new tag's `.exe` URL and public `.exe.sig` content.
- Tag `v<version>`, push `main` + tag, and publish the GitHub Release (`--latest`) via `gh release create` with `.exe`, `.exe.sig`, `.msi`, and `latest.json` (verify live `latest.json` first byte is `123` / `{`).
- Never place `.exe`/`.msi` installers in `public/downloads/` or commit `src-tauri/target/`.

### Task Summary
- End every task report with one line:
  `Docs updated: FEATURES.md (<section|skipped>), ARCHITECTURE.md (<section|skipped>), README.md (<section|skipped>)`
