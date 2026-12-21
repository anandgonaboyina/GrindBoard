# GrindBoard — Features & Verified Inventory

> Single source of truth for what actually exists in the codebase right now (commit `0ce6957`, app release label `v3.8.1`, package version `2.3.0`).  
> Internal-only notes and gated modes are flagged in **Section 7 (Public vs. Internal Guardrail)** and must not be copied into public docs, resumes, or posts.

---

## 1. Identity, Pitch & Why It Exists

- **1-sentence pitch:** GrindBoard is an offline-first, cloud-synced deep-work operating system that runs as a web/PWA dashboard and embeds directly behind Windows 10/11 desktop icons with floating always-on-top focus controls, a quest companion, real-time friend leaderboards, and in-browser LaTeX compilation.
- **Target user & core pain solved:**
  - **Students, exam aspirants, and solo developers** who lose focus switching between a timer tab, notes app, weekly timetable, and chat groups.
  - **Distraction & honesty gap:** Browser timers vanish behind full-screen windows, get double-counted across tabs, or keep counting overnight when someone forgets to stop them.
  - **Desktop friction:** Generic wallpaper hosts (e.g., Lively) require third-party setup and drain GPU/RAM even when hidden behind maximized apps.
- **Key differentiator vs. generic alternatives:** Instead of another CRUD productivity web app, GrindBoard pairs a native Rust/Win32 `WorkerW` wallpaper layer and frameless on-top overlay with an offline-first delta-sync engine, an isolated live demo sandbox, and a client-side WebAssembly LaTeX compiler.

---

## 2. Tech Stack & High-Level Architecture

| Layer | Technology / Implementation |
| :--- | :--- |
| **Frontend** | Next.js `16.2.9` (App Router, `--webpack`), React `19.2.4`, TypeScript `5`, Tailwind CSS `4`, Lucide Icons, Recharts `3.10.1`, `react-markdown` + `remark-gfm`, KaTeX, `pdfjs-dist`, `html-to-image`, `qrcode.react` |
| **Backend / API** | Next.js App Router API Routes (`app/api/**/route.ts`), serverless Node runtime with MongoDB DoH + singleton connection caching |
| **Database** | MongoDB (hybrid native `mongodb` driver `7.3.0` + `mongoose` `9.9.5` schemas), split per-domain collections (`NoteDocs`, `RoadmapDocs`, `Tasks`, `Timetable`, `Settings`, `DashboardStorage`, etc.) |
| **Storage / Media** | Cloudinary (`cloudinary` `2.11.0`, with local `/uploads/` dev fallback), IndexedDB (`WallpaperDB` for custom audio/wallpapers + LaTeX cache), Cache Storage (`next-pwa` Workbox + BusyTeX WASM chunks) |
| **Desktop Shell** | Tauri v2 (`tauri` `2`, Rust 2021), Win32 `WorkerW` wallpaper embedding, `WH_MOUSE_LL` / `WH_KEYBOARD_LL` hooks, WebView2 CDP input forwarding, WinRT/rodio native audio, foreground occlusion watcher, NSIS & MSI installers |
| **Auth** | JWT Bearer tokens (`jsonwebtoken` `9.0.3`, stored client-side in `localStorage` as `dashboard_sync_token`), `bcryptjs` password hashing, Brevo REST API 6-digit email OTP registration & password reset |
| **Billing** | Prepaid pass tiers (`Free`, `Plus`, `Pro`) stored in `PlanConfigs`, coupon validation in `Coupons`, order records in `PaymentOrders`, pluggable adapter (`lib/paymentAdapter.ts`) with manual mode active by default and Razorpay SDK (`razorpay` `2.9.8`) gated behind server flags |
| **State / Sync** | Zustand `5.0.14` (`persist` middleware across 5 stores), delta-diff sync engine (`store/dashboardStore/sync.ts`), atomic offline queues, fail-closed `409 Conflict` guards, `BroadcastChannel` cross-window bridge (`OverlaySyncBridge`) |

---

## 3. Flagship / Standout Features (The Differentiators)

1. **Direct Windows Desktop Wallpaper Layer (`WorkerW`) & Smart Occlusion Engine** `[Live]`
   - **Headline:** Turns Windows 10/11 desktops into an interactive, zero-third-party-host deep-work canvas behind native icons.
   - **Why it stands out:** No Lively/Wallpaper Engine required; desktop clicks, drags, and wheel scrolling forward into the webview while Explorer selection and context menus keep working. Maximized apps automatically trigger occlusion pause to cut GPU/RAM while wall-clock timers and alarms keep running.
   - **Technical hook:** Rust/Win32 `WorkerW` parenting + low-level `WH_MOUSE_LL`/`WH_KEYBOARD_LL` hooks forwarding into WebView2 CDP, paired with a foreground occlusion watcher and system tray controller.
   - **Verified location:** `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src-tauri/windows/installer.nsi`

2. **Frameless On-Top Focus Pill & Overlay Workspace Modals** `[Live]`
   - **Headline:** Centered expandable Timer/Stopwatch pill and full Notes/Tasks/Timetable/Stats modals floating cleanly over VS Code, Chrome, or any app.
   - **Why it stands out:** Transparent, borderless Win32 overlay hides automatically when viewing the plain desktop so nothing duplicates the wallpaper layer, and forwards outside clicks and region hit-testing cleanly.
   - **Technical hook:** Dedicated `/overlay` route synced over `BroadcastChannel` (`OverlaySyncBridge`), Win32 region hit-testing (`set_overlay_interactive_rects`), subclassed NC frame suppression (`enforce_borderless_overlay_hwnd`), and drag-lock guards.
   - **Verified location:** `app/overlay/page.tsx`, `lib/desktopOverlay.ts`, `components/OverlaySyncBridge.tsx`, `src-tauri/src/lib.rs`

3. **GrindBot Companion `[ ! SYSTEM ! ]` with Daily Quests & Spaced Repetition** `[Live]`
   - **Headline:** Draggable animated focus companion (22 built-in skins + Pro custom PNG) displaying live rank, daily spotlight quests, and idle focus nudges.
   - **Why it stands out:** Replaces passive checklists with an interactive orbital quick-menu (Notes, Tasks, Timetable, Stats, Settings), `[ SYSTEM ]` daily quest view, 1→3→7→14→30-day spaced repetition, and an auto-pointing idle focus nudge with drag-aside cooldown.
   - **Technical hook:** Pure scheduling engine in `lib/grindBotEngine.ts` (daily/weekday/interval/spaced cadences), character aura registry in `lib/grindBotCharacters.ts`, and desktop hit-rect syncing via `set_desktop_companion_rect`.
   - **Verified location:** `components/GrindBot.tsx`, `components/GrindBotAvatar.tsx`, `components/GrindBotRadialMenu.tsx`, `components/GrindBotSystemViews.tsx`, `lib/grindBotEngine.ts`, `lib/grindBotCharacters.ts`

4. **Offline-First Delta Sync Engine with Fail-Closed `409` Guards & Anti-Tamper Focus Queue** `[Live]`
   - **Headline:** Zero-latency local-first writes across devices that never lose offline work or silently overwrite newer cloud state.
   - **Why it stands out:** UI updates happen immediately in Zustand while deltas and atomic offline queues sync in the background; cold-boot truncation is mitigated via automatic `.bak` snapshot recovery, and focus minutes are integrity-checked before syncing.
   - **Technical hook:** Delta diffing against `lastSavedValue`, `baseLastModified` + `clientBootSynced` fail-closed `409 Conflict` checks on `/api/settings`, salted focus queue (`unsaved_focus_mins`) verification, and in-flight request deduplication (`dedupJsonFetch`).
   - **Verified location:** `store/dashboardStore/sync.ts`, `store/settingsStore.ts`, `app/api/store/route.ts`, `app/api/settings/route.ts`, `lib/dedupFetch.ts`

5. **In-Browser Offline LaTeX Compilation (BusyTeX WASM + KaTeX + PDF.js)** `[Live]`
   - **Headline:** Compile real `pdflatex` / `xelatex` / `lualatex` documents straight in the browser with offline caching and instant KaTeX preview.
   - **Why it stands out:** Eliminates server compile queues and cloud lock-in by streaming BusyTeX WASM bundles from a CDN into Cache Storage with resume/ETA tracking and compiling inside a Web Worker.
   - **Technical hook:** Single-flight streaming downloader with chunk caching, `hashLatexSource` compiled-PDF cache (`lib/latexCache.ts`), worker bridge (`public/latex-worker/busytex_worker.js`), and `pdfjs-dist` canvas rendering (`public/latex-worker/pdf.worker.min.mjs`).
   - **Verified location:** `lib/latexWasmEngine.ts`, `lib/latexCache.ts`, `components/notes/TrueLatexDocumentViewer.tsx`, `components/notes/LatexMarkdownEngine.tsx`, `components/notes/LatexEngineControl.tsx`

6. **Ephemeral Client-Side Live Demo Sandbox (`sessionStorage` Isolation)** `[Live]`
   - **Headline:** Zero-signup, 25-minute pre-seeded workspace that lets visitors test every feature without touching real accounts or MongoDB.
   - **Why it stands out:** Visitors experience populated quests, notes, roadmaps, timetable, and pre-compiled LaTeX previews immediately while any existing logged-in `localStorage` remains completely untouched.
   - **Technical hook:** Transparent Zustand `StateStorage` adapter (`createDemoAwareStorage`) redirecting reads/writes to `sessionStorage` keys (`*-storage-demo`) when a demo session is active, plus `.bak` corruption recovery for real sessions.
   - **Verified location:** `lib/demoSession.ts`, `lib/demoSeed.ts`, `components/landing/DemoEntryModal.tsx`, `components/modals/DemoSessionBar.tsx`

7. **Cross-Device Audio, Deadman Switch & Wall-Clock Focus Engine** `[Live]`
   - **Headline:** Wall-clock-accurate timers, interval chimes, and native desktop alarms that survive sleep, app occlusion, and forgotten overnight sessions.
   - **Why it stands out:** Tracks device ownership so multi-device views never double-log minutes, writes progress in 5-minute chunks, and auto-pauses runaway sessions after a 3-hour deadman check-in if unacknowledged.
   - **Technical hook:** `timerDeviceId` ownership, `Date.now()` anchor math, native WinRT/rodio playback in Tauri (`play_alarm_sound` / `stop_alarm_sound`) with Web Audio fallback, and bundled MP3 ringtones + IndexedDB custom audio.
   - **Verified location:** `components/PersistentTimerAudioManager.tsx`, `components/Timer.tsx`, `components/Stopwatch.tsx`, `lib/alarmAudio.ts`, `lib/timerSession.ts`, `src-tauri/src/lib.rs`

---

## 4. Supporting Capabilities (Rolled Up by Module)

| Module | Summary | Verified Path(s) | Status |
| :--- | :--- | :--- | :--- |
| **Core Productivity** | Task Manager (`Today`/`Tomorrow`, drag-reorder, group tabs, durations), auto-shifting weekday/weekend Master Timetable with AI helper & stats, Countdown targets, Mini Calendar, Deadline alerts/ticker, Morning/Night daily routine tracking, quote engine, floating BigClock, panic mode, and guided tour. | `components/TaskManager.tsx`, `components/Timetable.tsx`, `components/Countdown.tsx`, `components/MiniCalendar.tsx`, `components/DeadlineAlerts.tsx`, `components/DeadlineTickerWidget.tsx`, `components/BigClock.tsx`, `components/GuidedTour.tsx`, `app/api/tasks/route.ts`, `app/api/timetable/route.ts`, `app/api/countdowns/route.ts`, `app/api/deadlines/route.ts`, `app/api/daily-routine/route.ts`, `app/api/quotes/route.ts` | `[Live]` |
| **Notes, Roadmaps & Exports** | Dockable/resizable Markdown + KaTeX notebooks (with edge-dock bubble and 8-handle resizing inside `/overlay`), nested hierarchical Roadmaps with notes/AI assistant modals, per-document quota-aware cloud sync (`NoteDocs`/`RoadmapDocs`), and full JSON/notes export plus temporary single-use download echo. | `components/NotesManager.tsx`, `components/RoadmapManager.tsx`, `components/notes/FloatingNotesDockBubble.tsx`, `components/notes/NoteExportModal.tsx`, `lib/notesWindow.ts`, `lib/documentSync.ts`, `app/notes/page.tsx`, `app/api/notes/route.ts`, `app/api/roadmap/route.ts`, `app/api/export/route.ts`, `app/api/export/notes/route.ts`, `app/api/download-echo/route.ts` | `[Live]` |
| **Social, Leaderboards & Groups** | Live Today/Week/Month global leaderboards with anonymous alias support, friend search/requests/stats/timetable/task viewing, public or approval-gated Focus Circles (groups) with midnight-reset shared tasks, global broadcasts, and news card stack. | `components/GroupTaskManager.tsx`, `components/settings/connectTabSections/`, `components/NewsCardStack.tsx`, `components/NewsModal.tsx`, `components/GlobalBroadcastPopup.tsx`, `app/api/friends/`, `app/api/groups/`, `app/api/leaderboard/`, `app/api/broadcasts/route.ts`, `app/api/news/` | `[Live]` |
| **Analytics & Streaks** | Daily focus heatmap, smoothness gauge, weekday blueprint, timeline archive, burnout radar, public stats modal, and streak tracking (`users/streak`). | `components/modals/StatsModal.tsx`, `components/modals/BurnoutRadar.tsx`, `components/stats/`, `app/api/users/streak/route.ts` | `[Live]` |
| **Idle & Quote Overlay** | Frameless secondary `/idle-overlay` window triggered after configurable inactivity (or timer/interval completion) with squeeze/snooze cooldown and quote source selection. | `app/idle-overlay/page.tsx`, `components/IdleOverlayController.tsx`, `components/IdleOverlayModal.tsx`, `components/QuotePopup.tsx`, `lib/idleState.ts`, `utils/quoteEngine.ts` | `[Live]` |
| **Settings, Wallpapers & Backup** | Tabbed preferences, custom desktop/mobile image & video wallpapers (IndexedDB local storage + Cloudinary cloud upload for Pro assets), sound/ringtone manager, connect/profile tabs, JSON backup/restore, and custom wallpaper preview. | `components/SettingsModal.tsx`, `components/settings/`, `components/VideoBackground.tsx`, `lib/indexedDB.ts`, `lib/cloudinary.ts`, `app/api/companion/upload/route.ts`, `app/api/upload/avatar/route.ts` | `[Live]` |
| **Auth & Account Lifecycle** | Email OTP registration, login, forgot/reset password via Brevo SMTP REST API, `/api/auth/me` session check, and cascading account deletion / data wipe (cleans Cloudinary assets, friendships, groups, anonymizes `PaymentOrders`). | `components/auth/`, `app/api/auth/`, `lib/authServer.ts`, `lib/authLogout.ts`, `lib/userCleanup.ts` | `[Live]` |
| **Billing — Catalog & Manual Flow** | Public `/pricing` page, legal pages (`/privacy`, `/terms`, `/refund`), `PlanConfigs` tier quotas (`Free`/`Plus`/`Pro`), server quote calculation with coupon support, floating offer widget & spotlight modal, user receipt history, and manual payment activation flow. | `app/pricing/page.tsx`, `app/privacy/page.tsx`, `app/terms/page.tsx`, `app/refund/page.tsx`, `components/billing/`, `store/billingStore.ts`, `lib/billing.ts`, `app/api/billing/plans/route.ts`, `app/api/billing/quote/route.ts`, `app/api/billing/orders/route.ts` | `[Live]` |
| **Billing — Automated Razorpay Checkout & Webhooks** | Official Razorpay SDK order creation, timing-safe HMAC signature verification, atomic fulfillment, idempotent webhook deduplication with amount/currency validation, and dev-only mock confirmation route. | `lib/paymentAdapter.ts`, `lib/razorpayClient.ts`, `app/api/billing/checkout/route.ts`, `app/api/billing/verify/route.ts`, `app/api/billing/mock-confirm/route.ts`, `app/api/webhooks/razorpay/route.ts` | `[Dormant / Gated]` |
| **PWA & Desktop Distribution** | Workbox service worker (`@ducanh2912/next-pwa`) + custom offline fetch worker supporting HTTP byte-range responses for cached audio/video/wallpapers, remote-URL Tauri shell enabling web-deploy updates without reinstalling, and branded 3-screen NSIS installer with stable `.exe`/`.msi` download paths. | `next.config.ts`, `worker/index.ts`, `app/manifest.ts`, `components/PwaRegister.tsx`, `components/StartupUpdateChecker.tsx`, `public/downloads/`, `scripts/generate-nsis-artwork.ps1`, `src-tauri/windows/` | `[Live]` |
| **Admin & Internal Ops** | Standalone `/admin` window/page for managing billing plans, flash offers, offer banner PNG uploads, coupons, orders, users, and news posts. **Internal only — keep out of public docs.** | `app/admin/page.tsx`, `components/admin/News/AdminNewsManager.tsx`, `app/api/admin/billing/`, `app/api/upload/news/route.ts` | `[Live]` *(Internal)* |

---

## 5. Hard Engineering Problems Solved

- **Fail-closed settings sync & `409 Conflict` guard (`0ce6957`, `b1816c4`, `6cf980b`):** Prevented cold-boot/stale desktop clients from wiping cloud settings by requiring `clientBootSynced: true` and valid `baseLastModified` on `PATCH /api/settings`, failing closed with `409` + cloud snapshot until hydrated, and eliminating one-step-behind stale state across Zustand and `OverlaySyncBridge`.
- **Win32 `WH_MOUSE_LL` drag recovery & main-thread deadlock removal (`860c5d7`, `6dd6672`, `e4a5c45`, `7e7a719`, `7030540`):** Removed Win32 style mutations from inside the low-level mouse hook to stop desktop deadlocks, preserved swallowed desktop mouse drags with auto-recovery, and stabilized top Focus Pill dragging without cursor lock.
- **Borderless frameless overlay z-order & hit-testing (`b1816c4`, `27f0d08`, `1b359a3`, `c83fbe5`):** Subclassed overlay NC events to suppress stray OS frames, reasserted topmost z-order safely, portaled overlay modals to avoid clipping, and eliminated duplicate tray icons + Windows autostart duplicates (`deduplicate_windows_autostart`).
- **MongoDB SRV resolution via DoH & cold-start promise caching (`e4a5c45`):** Resolved `mongodb+srv://` URIs via Cloudflare/Google DNS-over-HTTPS (DoH) to bypass restrictive local ISP DNS blocks, caching both the resolved URI promise and Mongoose/MongoClient connection promises synchronously on `global` to prevent concurrent cold-start connection storms.
- **Boot API storm deduplication (`e4a5c45`):** Added `dedupJsonFetch` with in-flight promise sharing and short fresh TTL caching so simultaneous component mounts and React Strict Mode double-effects collapse to one HTTP request.
- **`.bak` storage corruption recovery & Demo Mode isolation (`8851380`, `b1816c4`):** Guarded against sudden reboot truncation of `localStorage` JSON by writing validated `.bak` snapshots in `createDemoAwareStorage`, while transparently isolating Demo Mode to `sessionStorage`.
- **Automated billing hardening (`471d40d`, `b238a0e`):** Implemented timing-safe HMAC verification for checkout and raw-body webhooks, event ID deduplication (`webhookEvents`), and strict webhook amount/currency cross-checking against `PaymentOrders`.
- **Tauri sign-out reload consistency (`41a0664`):** Fixed stale desktop overlay state on sign-out by invoking `sign_out_grindboard` to clear and reload the main window directly to the landing page with the auth modal.

---

## 6. Project Numbers & Verified Facts

All counts verified directly from the current repository tree:

| Metric | Verified Value | Source |
| :--- | :--- | :--- |
| **Next.js App Router pages** | `10` (`/`, `/dashboard`, `/overlay`, `/idle-overlay`, `/notes`, `/pricing`, `/privacy`, `/terms`, `/refund`, `/admin`) | `app/**/page.tsx` |
| **API route handlers** | `49` | `app/api/**/route.ts` |
| **Mongoose models** | `7` (`Coupon`, `NoteDoc`, `PaymentOrder`, `PlanConfig`, `RoadmapDoc`, `Tasks`, `Timetable`) | `models/*.ts` |
| **Distinct MongoDB collection names referenced in code** | `26` (includes active, Mongoose, and legacy migration/cleanup references: `Broadcast`, `Countdowns`, `Coupons`, `DailyRoutine`, `DashboardStorage`, `Deadlines`, `Feedback`, `Friendship`, `Group`, `GroupRequest`, `HealthRecord`, `News`, `NoteDocs`, `Notes`, `Otp`, `PaymentOrders`, `PlanConfigs`, `Quotes`, `RoadmapDocs`, `Roadmaps`, `Settings`, `Stats`, `Tasks`, `TempExports`, `timetables`, `User`) | `app/api/`, `lib/`, `models/` |
| **Zustand stores** | `5` (`dashboardStore`, `settingsStore`, `taskStore`, `timetableStore`, `noteStore`, plus `billingStore` = **6** files total under `store/`) | `store/` |
| **Tauri Rust commands (`#[tauri::command]`)** | `40` | `src-tauri/src/lib.rs` |
| **Built-in GrindBot companion characters** | `22` (`orb` + 21 character skins; Pro adds custom transparent PNG upload) | `lib/grindBotCharacters.ts` |
| **Bundled MP3 ringtones** | `7` | `public/ringtones/*.mp3` |
| **Demo sandbox session duration** | `25 minutes` (`DEMO_DURATION_MS = 25 * 60 * 1000`) | `lib/demoSeed.ts` |
| **Timer / Stopwatch deadman switch interval** | `3 hours` (`DEADMAN_INTERVAL_SECS = 180 * 60`) in code *(Note: landing page copy in `app/page.tsx` currently mentions "2-hour Timer & 1-hour Stopwatch" — mismatch noted, code is source of truth)* | `components/PersistentTimerAudioManager.tsx` |
| **Plan tiers & default quotas** | **Free:** `1` synced note, `1` synced roadmap, `250 KB` max item size, `30 days` history, no cloud audio/wallpaper, no custom companion.<br>**Plus:** `20` notes, `10` roadmaps, `2048 KB`, `180 days`, default base `₹30/mo` (`₹149/6m`, `₹249/12m`, `₹499` lifetime; USD `$1/$5/$9/$19`).<br>**Pro:** Unlimited (`-1`) notes/roadmaps/history, `10240 KB`, cloud audio/wallpaper & custom companion enabled, default base `₹59/mo` (`₹279/6m`, `₹499/12m`, `₹999` lifetime; USD `$2/$10/$18/$35`). | `lib/billing.ts` |
| **Active production user count / revenue** | `unconfirmed` (not stored in repo) | — |

---

## 7. Public vs. Internal Guardrail

Never include any of the following in `README.md`, `ARCHITECTURE.md`, LinkedIn posts, portfolios, or resumes:

- **Internal routes & consoles:** `/admin` (`app/admin/page.tsx`), `/api/admin/billing/*`, and `/api/upload/news`.
- **Admin identity config & personal contact fallbacks:** `ADMIN_EMAILS`, `ADMIN_USERNAME`, `MANUAL_SUPPORT_EMAIL`, or any hardcoded personal email addresses / support addresses / personal payment handles (UPI IDs, QR images).
- **Dormant / gated payment flags & internals:** `PAYMENTS_MODE` (`manual|sandbox|live`), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_ENABLE_USD_CHECKOUT`, `/api/billing/mock-confirm`, and unlaunched automated checkout states.
- **Secrets & environment values:** All `.env*` contents, `DATABASE_URL`, `JWT_SECRET`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `CLOUDINARY_URL`.
- **Unlaunched / internal operational details:** Internal flash-offer admin controls, coupon creation mechanics, and user-tier management screens.

---

## 8. Living Changelog (Append Only)

| Date | Area | Change | Public Post Hook? |
| :--- | :--- | :--- | :--- |
| 2026-12-19 | Baseline (`v3.8.1` / `0ce6957`) | Initial verified inventory created: Windows `WorkerW` desktop shell, frameless overlay modals, GrindBot `[ ! SYSTEM ! ]`, offline-first delta sync + fail-closed `409` settings guard, BusyTeX WASM offline LaTeX compiler, ephemeral Demo sandbox, social leaderboards/groups, and prepaid billing architecture (manual active / Razorpay gated). | Yes |
| 2026-12-19 | Repo Cleanup (`v4.0.0` prep) | Removed unreferenced one-off root scripts (`patch_timer.js`, `test-db.js`). | No |
| 2026-12-19 | Security Batch 1 | Removed unauthenticated `/api/clean-db`, centralized fail-closed `JWT_SECRET` verification in `lib/authServer.ts`, hardened `/api/download-echo` (auth, 5 MB cap, single-use token, `ObjectId` check, filename sanitization), hardened `/api/auth/register/send-otp` (regex escape, `crypto.randomInt`, 60s cooldown), and restored standard Mongoose caching in `models/Tasks.ts`. | No |
| 2026-12-19 | Sync Batch 2 | Shared `SETTING_ARRAY_KEYS` via `lib/syncKeys.ts`, unified `settings_offline_queue` flushing in `lib/settingsQueue.ts` (ack-only pruning + 409 preserve/retry), normalized `ObjectId`/string `userId` in `GET /api/store` HEAD check, and converted `PATCH /api/settings` to atomic conditional `findOneAndUpdate`. | Yes |
| 2026-12-21 | Fixes #6/#2/#4/#3/#1/#7/#8/#5 | Offline→shutdown→online settings delta-merge + Settings Conflict Resolution Modal (5s countdown, Cancel/Swap, `.preconflict.bak`, `expectedCloudLastModified`), offline timer finite/boot-reconcile protection, `/overlay` TaskManager `START_TASK_TIMER` relay + portal `data-portal-modal`, Demo Mode instant LaTeX math showcase in Notes & Roadmaps, NotesModal click-to-front z-order + Win32 Pin-to-Top + side-snap + header Minimize/Close, dedicated Companion settings section with L/R click-swap, NSIS default-checked crash-safe Windows desktop icon hider, and Tauri-only lightweight startup lock screen (`Start grind today`, monotonic timer, optional quotes). | Yes |
| 2026-12-21 | v4.1 Follow-up Fixes | True Rust+React Sleep power-save mode (`set_sleep_power_save`, hides all overlays & pauses watcher polling, compositor-only swipe-up cue, separate IndexedDB wallpaper, salted SHA-256 lock password + account fallback, icons toggle), Companion radial menu `Sleep` (Tauri) / `Close ×` (web) + top-level `Companion` settings tab, both Notes & RoadmapNotes modals (normal Windows unpinned Z-order, verified Win32 Pin on Tauri desktop only, top hover handle controls, `ResizeObserver` narrow drawer auto-collapse), and Tauri-only mini Desktop Icons toggle above BG switcher with Tour Guide step. | Yes |
| 2026-12-21 | v4.2 Desktop & Release Hardening | Zero-WebView native Win32 sleep/lock window (`prevent_exit` + serialized destroy/recreate + single-instance guard), Lock Screen Wallpaper moved to Wallpaper settings, `Alt+Tab` `WS_EX_APPWINDOW` unowned Notes/Roadmap modals, dual desktop interactivity (widget rect hit-test pass-through + default-ON boot sync), bottom-center Desktop Icons toggle independent of Navbar, hover handle active-drag `>= 6px` guard, PBKDF2-HMAC-SHA256 (`600k`) Fast Unlock using GrindBoard account password + Forgot Password reset (separate lock password removed), `tauri-plugin-updater` silent overlay modal, `tauri-plugin-opener` + Start Menu `.lnk`/`.exe` Dock app picker, ConfirmationModal arrow/Enter/Escape accessibility, and GitHub Releases download links (removed `public/downloads/` binaries, added `.vercelignore`). | Yes |
| 2026-12-21 | Native Sleep Screen Fixes | Mounted zero-WebView native sleep screen strictly on `WorkerW` behind apps/icons (no `TOPMOST`/Alt+Tab), replaced raw Win32 controls with double-buffered GDI+ dark-glass pills + inline Fast Unlock card, routed click/swipe/password cleanly via `WH_MOUSE_LL`/`WH_KEYBOARD_LL` + `[sleep]` logging, and added `save_lock_wallpaper`/`clear_lock_wallpaper`/`sync_lock_screen_prefs` with bundled JPEG fallback decoded once into a cover-fit `HBITMAP`. | Yes |
| 2026-12-21 | 2-HWND Sleep, Wipe-Only Conflict, Notes Decoupling & Dock Icons | Split native sleep into Window A (`WorkerW` display-only wallpaper) + Window B (non-topmost `WS_EX_LAYERED` `LWA_COLORKEY` controls above `SHELLDLL_DefView`) with `sleep-debug.log`; narrowed conflict widget via `isFullWipeConflict` to rare full-wipe risks + non-blocking bottom-right widget (10s timer, cancel token, swap); decoupled `NotesModal` into standalone unowned `"notes"` window (minimized hides from Alt+Tab) keeping `"overlay"` Focus Pill/Companion permanently `HWND_TOPMOST`; enabled 8-handle resizing on both Notes & RoadmapNotes modals; fixed `opener:allow-open-url` scheme globs (`tg:*`, `vscode:*`, `whatsapp:*`) + `ShellExecuteW` fallback, hide-only default dock apps with restore button, and cached `windows-icons` `0.4.0` PNG extraction under `app-icons/`. | Yes |
| 2026-12-21 | Sleep Glass, Custom Wallpaper, Win+D & Notes Simplification | Removed `LWA_COLORKEY` magenta masking on native sleep Window B in favor of true 32-bit premultiplied BGRA `CreateDIBSection` + `UpdateLayeredWindow` (`AC_SRC_ALPHA`, grayscale `TextRenderingHintAntiAlias`, neutral dark glass + clock/date drop shadow + quote backing pill); added `get_lock_wallpaper_status`, auto-migration from IndexedDB, thumbnail preview, and full `sleep-debug.log` decode/fallback logging; owned Window B to `Progman`/`GetShellWindow()` + blocked `SC_MINIMIZE` + 1s visibility recovery for `Win + D` / Show Desktop; dropped `Alt+Tab` mode for `NotesModal` (strictly `WS_EX_TOOLWINDOW` + `skip_taskbar(true)` + idempotent bounds-clamped open + fixed side-bubble rendering inside standalone `"notes"` window) keeping `"overlay"` Focus Pill/Companion permanently `HWND_TOPMOST`. | Yes |
| 2026-12-21 | Sleep PARGB Fix & Static Always-on-Top Notes | Fixed invalid GDI+ `PixelFormat32bppPARGB` enum (`0x000E200A` -> `0x000E200B`) that made `GdipCreateBitmapFromScan0` fail silently and left Sleep Window B completely transparent (`alpha=0`); added full Win32 diagnostic logging (`Gdip*`, `UpdateLayeredWindow`, `CreateWindowExW`, `SetParent`, `SetWindowPos`, `ShowWindow`, `IsWindowVisible`, `GetWindowRect`, `GetLastError`) + `NATIVE_CONTROLS_ULW_OK` gate before closing WebViews; routed `NotesManager` back into `/overlay` (`isStandaloneWindow=false`) to restore drag-and-move matching `RoadmapNotesModal`; removed Pin button, `set_window_pinned` IPC, and dynamic `HWND_NOTOPMOST` demotion so `"overlay"` (Focus Pill, Companion, Notes, RoadmapNotes) stays permanently static `HWND_TOPMOST`. | Yes |
| 2026-12-21 | Sleep Wallpaper Persistence & Refresh Wipe Guard | Added `GdiFlush()`, `GdipDrawImageRectRect` status check, temp-DC persistent `HBITMAP` fallback on `WM_PAINT`, and capped `[sleep-wp]` logs (`hbitmap ready`, `WM_PAINT blitted`, `WM_ERASEBKGND skipped`) without altering the working Window A/B lifecycle; added bi-directional nested default-aware `detectRefreshWipeConflict` across `fileStorage.getItem`, `reconcileCloudAfterBootFailure`, and `useSettingsStore.fetchSettings`, plus chained conflict handlers so refresh wipes trigger the 10s non-blocking side widget while routine deltas stay silent. | Yes |
