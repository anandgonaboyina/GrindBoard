Perform a **read-only codebase analysis** and create **only ONE new file**: `FEATURES.md` at the repository root. Do **not** modify, refactor, delete, format, or commit any existing source file, config, `src-tauri/` file, or `.env`.

### Scan Rules (Save Credits & Protect Secrets)
- **Skip:** `node_modules/`, `.next/`, `src-tauri/target/`, `dist/`, `out/`, `.git/`, lockfiles, binary/media assets, and **all `.env*` files** (never open, read, or print secret values, API keys, passwords, or database URIs).
- **Read:** `package.json`, `src-tauri/Cargo.toml` / `tauri.conf.json`, `app/` routes & APIs, `components/`, `lib/`, `models/` (or schema files), `src-tauri/src/`, existing `README.md`, and `git log -n 40 --oneline` (to capture real engineering milestones and problems solved).
- Report **only** features actually present in the current code—do not include removed features or invent metrics.

### Required Structure for `FEATURES.md`
Write concise, factual, scannable Markdown using these exact sections:

1. **One-Line Pitch & Core Problem**
   - 1-sentence summary + 2–3 bullets on who it's built for and what pain it solves (grounded in the actual UI/landing page).
2. **Tech Stack & High-Level Architecture**
   - Clean compact table covering Frontend, Backend/API, Database, Storage/Media, Desktop Shell (Tauri/Win32), Auth, Billing, and State/Sync.
3. **Complete Feature Inventory** *(grouped by module: Core Productivity, Desktop & Overlay, Companion, Social/Leaderboards, Billing/Plans/Demo Mode, Offline/Sync/Reliability, Admin & Ops)*
   - For each feature:
     - **User-facing summary** (1 short line suitable for README / LinkedIn).
     - **Technical hook** (1 short line suitable for SDE resume / interviews).
     - **Verified location** (route or file path, e.g., `app/api/store/route.ts`).
   - Tag status clearly: `[Live]`, `[Dormant / Gated]` (e.g., behind `PAYMENTS_MODE`), or `[In Progress]`.
4. **Hard Engineering Problems Solved** *(great for interviews & build-in-public posts)*
   - Pull real architectural wins visible in code and `git log` (e.g., offline-first/conflict guards, Win32 overlay/tray behavior, MongoDB connection caching, idempotent payment/webhook handling, Demo Mode isolation).
5. **Project Numbers & Verified Facts**
   - Exact counts derived from the repo only (API route count, page count, DB model count, tier names & limits). If something can't be verified from code, write `unconfirmed`.
6. **Public vs. Internal Guardrail**
   - Explicitly list anything that must **not** be pasted into public READMEs, LinkedIn posts, or resumes (admin emails, personal UPI IDs, env variable names/modes, internal `/admin` workflows, dormant/unlaunched payment code).
7. **Living Changelog (Append Only)**
   - End with a short table (`Date | Area | Change | Public Post Hook?`) seeded with the current release state so future tasks only append 1–2 lines instead of re-scanning the entire repo.

### Verify Safety
- After writing `FEATURES.md`, run `git status` and confirm **only** `FEATURES.md` appears as untracked/new and zero existing files were modified. Do **not** commit or push.
