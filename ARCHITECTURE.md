# GrindBoard Architecture Guide

GrindBoard is an **offline-first, cloud-synced productivity workspace** built with Next.js (App Router), Zustand, MongoDB, and an optional native **Tauri v2 (Rust + Win32)** desktop shell that embeds the app directly behind Windows 10/11 desktop icons.

This guide explains how the pieces fit together, why key architectural trade-offs were made, and where to look when debugging or extending the codebase.

---

## 1. System Overview & Architecture Diagram

The web app and desktop shell share the **same Next.js frontend and API backend**. In desktop mode, Tauri hosts the remote production web app inside WebView2 windows so web deployments update desktop clients automatically without requiring a full installer rebuild.

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        Web["Web / PWA Browser\n(Service Worker + Workbox)"]
        subgraph Desktop["Tauri v2 Windows Shell (src-tauri/)"]
            MainWin["Wallpaper WebView\n(Win32 WorkerW)"]
            OverlayWin["Overlay WebView\n(/overlay — Top Pill & Modals)"]
            IdleWin["Idle Overlay WebView\n(/idle-overlay)"]
            Hooks["Win32 Hooks & Watcher\n(WH_MOUSE_LL / WH_KEYBOARD_LL\nOcclusion + System Tray)"]
        end
    end

    subgraph ClientState["Client State & Local Persistence"]
        Zustand["Zustand Stores\n(dashboard, settings, tasks,\ntimetable, notes, billing)"]
        Local["localStorage (+ .bak)\n/ sessionStorage (Demo Mode)"]
        IDB["IndexedDB + Cache Storage\n(Wallpapers, Audio, LaTeX WASM)"]
    end

    subgraph Backend["Next.js App Router Backend"]
        API["API Route Handlers\n(app/api/**/route.ts)"]
        SyncAPI["Sync & Document Layer\n(/api/store, /api/settings,\nlib/documentSync.ts)"]
        Auth["JWT Auth + Email OTP\n(lib/authServer.ts)"]
    end

    subgraph Data["Database & External Services"]
        Mongo["MongoDB Atlas / Local\n(Native Driver + Mongoose\nDoH SRV + Singleton Cache)"]
        Cloud["Cloudinary\n(Avatars, Custom Companions)"]
        Brevo["Brevo SMTP REST API\n(OTP & Password Reset)"]
        CDN["Static CDN\n(BusyTeX WASM Bundles)"]
    end

    Web <--> Zustand
    MainWin <--> Zustand
    OverlayWin <-- "BroadcastChannel\n(OverlaySyncBridge)" --> MainWin
    IdleWin <-- "BroadcastChannel" --> MainWin
    Hooks -- "WebView2 CDP Input &\nOcclusion Events" --> MainWin
    Hooks -- "Region Hit-Test &\nZ-Order" --> OverlayWin

    Zustand <--> Local
    Zustand <--> IDB
    Web <--> API
    MainWin <--> API
    IDB <-- "Streaming Fetch" --> CDN

    API --> Auth
    API --> SyncAPI
    Auth --> Mongo
    Auth --> Brevo
    SyncAPI --> Mongo
    API --> Cloud
```

---

## 2. Repository & Module Map

If you want to change **X**, start in **Y**:

| Path | Single Responsibility |
| :--- | :--- |
| `app/page.tsx` | Public landing page, hero preview, installer download links, and auth/demo entry modals |
| `app/dashboard/page.tsx` | Main workspace hosting widgets, Timer/Stopwatch, GrindBot, modals, and cloud boot hydration |
| `app/overlay/page.tsx` | Transparent frameless desktop overlay (centered Top Pill + on-top modals) |
| `app/idle-overlay/page.tsx` | Secondary frameless window for idle focus nudges and quote completion popups |
| `app/notes/page.tsx` | Standalone Notes window route |
| `app/pricing/`, `app/privacy/`, `app/terms/`, `app/refund/` | Public pricing storefront and legal policy pages |
| `app/api/**/route.ts` | Next.js REST route handlers (auth, store sync, settings, tasks, timetable, notes, roadmaps, social, exports, billing) |
| `components/` | UI widgets (`Timer.tsx`, `Stopwatch.tsx`, `TaskManager.tsx`, `Timetable.tsx`, `GrindBot.tsx`, `NotesManager.tsx`, `RoadmapManager.tsx`, `OverlaySyncBridge.tsx`, `PersistentTimerAudioManager.tsx`) |
| `components/notes/` | Markdown/KaTeX engine, BusyTeX WASM compiler UI, PDF.js canvas viewer, floating dock bubble, export modal |
| `components/landing/` & `components/modals/` | Landing showcase, Demo entry/session bar, Stats/Burnout/DayStart/Timetable/Roadmap modals |
| `store/` | Zustand stores (`dashboardStore/`, `settingsStore.ts`, `taskStore.ts`, `timetableStore.ts`, `noteStore.ts`, `billingStore.ts`) |
| `lib/` | Core shared engines: `mongodb.ts`, `authServer.ts`, `documentSync.ts`, `demoSession.ts`, `desktopOverlay.ts`, `grindBotEngine.ts`, `grindBotCharacters.ts`, `latexWasmEngine.ts`, `latexCache.ts`, `alarmAudio.ts`, `indexedDB.ts`, `idleState.ts`, `dedupFetch.ts`, `userCleanup.ts`, `cloudinary.ts`, `billing.ts` |
| `models/` | Mongoose schemas (`NoteDoc`, `RoadmapDoc`, `Tasks`, `Timetable`, `PlanConfig`, `Coupon`, `PaymentOrder`) |
| `worker/index.ts` | Custom Service Worker fetch interceptor for offline HTML fallback and byte-range cached media playback |
| `src-tauri/src/lib.rs` | Native Windows shell: `WorkerW` embedding, dual hit-test CDP input hooks, foreground occlusion watcher, WinRT/rodio audio, tray menu, crash-safe desktop icon visibility, zero-WebView native Win32 sleep/lock window (`PixelFormat32bppPARGB` `0x000E200B` `UpdateLayeredWindow`), PBKDF2-HMAC-SHA256 fast-unlock verifier, Start Menu `.lnk`/`.exe` launcher, `tauri-plugin-updater`/`opener`, static `HWND_TOPMOST` overlay, and 39 `#[tauri::command]` IPC handlers |
| `src-tauri/windows/` | Custom 3-screen NSIS installer templates and hooks |

---

## 3. Core Flows

### A. Authentication & Session Flow

Account registration uses a 6-digit email OTP sent via Brevo. Logged-in sessions rely on signed JWT Bearer tokens stored in `localStorage` (`dashboard_sync_token`) and verified by `lib/authServer.ts`.

```mermaid
sequenceDiagram
    participant U as User / Browser
    participant API as Next.js Auth API
    participant Brevo as Brevo Email API
    participant DB as MongoDB

    U->>API: POST /api/auth/register/send-otp
    API->>DB: Upsert 6-digit OTP + expiry (Otp collection)
    API->>Brevo: Send OTP email
    U->>API: POST /api/auth/register (OTP + password)
    API->>DB: Verify OTP, hash password (bcrypt), create User
    API-->>U: Return signed JWT
    U->>API: Authenticated calls (Authorization: Bearer JWT)
    Note over U,API: On Tauri sign-out, Rust clears state & reloads main window to /
```

### B. Offline-First Cloud Sync & Fail-Closed `409 Conflict` Guard

Every UI mutation updates Zustand and persists locally first (`localStorage` + `.bak` recovery snapshot, or `sessionStorage` in Demo Mode). Background sync pushes only deltas (`store/dashboardStore/sync.ts`) or coalesced offline queues (`settings_offline_queue`).

To stop a cold-booting or stale device from silently overwriting newer cloud settings, `/api/settings` enforces a **fail-closed `409 Conflict` check** requiring `clientBootSynced: true` and `baseLastModified >= cloudLastModified` (plus `expectedCloudLastModified` when committing a conflict-modal choice). Boot hydration merges pending `settings_offline_queue` deltas on top of cloud state instead of wiping offline edits across restarts; genuine conflicts or overwrite-wipe risks pause background sync and open `SettingsConflictModal` with a 5-second countdown, Cancel/Swap controls, and a `settings-storage.preconflict.bak` backup.

```mermaid
sequenceDiagram
    participant UI as Dashboard UI
    participant Z as Zustand + localStorage
    participant S as Sync Engine (sync.ts / settingsStore.ts)
    participant API as /api/store & /api/settings
    participant DB as MongoDB

    UI->>Z: Mutate state (instant UI update)
    Z->>Z: Persist JSON + validated .bak snapshot
    S->>API: GET /api/store?localModified=... (HEAD check)
    API->>DB: Project only lastModified across collections
    alt Cloud is newer or cold boot
        API-->>S: Full hydrated snapshot
        S->>Z: Merge cloud state & mark clientBootSynced = true
    end
    S->>API: PATCH /api/settings (actions + clientBootSynced + baseLastModified)
    alt Stale baseLastModified or unsynced client
        API-->>S: 409 Conflict + latest cloud data
        S->>Z: Reconcile cloud snapshot before retrying
    else Fresh write
        API->>DB: Apply dot-notation update + new lastModified
        API-->>S: 200 OK + updated lastModified
    end
```

### C. Desktop `WorkerW` Embedding & Overlay IPC

The desktop shell runs multiple WebView2 windows: the **wallpaper** window parented inside Windows `WorkerW` (behind desktop icons) and frameless **overlay** windows floating on top of active apps.

```mermaid
flowchart TD
    FG["Foreground Window Watcher\n(src-tauri/src/lib.rs)"]
    Check{"Is plain desktop\nor wallpaper focused?"}
    Occluded{"Maximized app\ncovering monitor?"}
    Hook["WH_MOUSE_LL / WH_KEYBOARD_LL\n(non-blocking forwarding)"]
    CDP["WebView2 CDP\nInput Dispatch"]
    Pause["Pause video wallpaper &\nheavy blur (timers stay live)"]
    Overlay["Show /overlay Top Pill\n& sync hit-test rects"]
    HideOv["Hide /overlay so nothing\nduplicates wallpaper"]
    BC["BroadcastChannel\n(OverlaySyncBridge.tsx)"]

    FG --> Check
    Check -- Yes --> HideOv
    Check -- No --> Overlay
    FG --> Occluded
    Occluded -- Yes --> Pause
    Hook -- "Desktop click/drag/wheel" --> CDP
    Overlay <--> BC
    HideOv -.-> BC
```

### D. In-Browser LaTeX WASM Compilation Pipeline

`components/notes/TrueLatexDocumentViewer.tsx` supports instant KaTeX inline previews alongside full offline `pdflatex` / `xelatex` / `lualatex` compilation via BusyTeX WASM:

1. `lib/latexWasmEngine.ts` streams required or full TeX Live asset chunks from a static CDN into browser Cache Storage with resume support, speed, and ETA tracking.
2. Source text is hashed (`hashLatexSource` in `lib/latexCache.ts`) to return cached PDF bytes immediately when unchanged.
3. Compilation executes inside `public/latex-worker/busytex_worker.js` and renders pages onto canvas via `pdfjs-dist` (`public/latex-worker/pdf.worker.min.mjs`).

---

## 4. Data Models & State Stores

### MongoDB Persistence

| Collection / Model | Schema / Driver | Key Fields | Sync Direction |
| :--- | :--- | :--- | :--- |
| `NoteDocs` | Mongoose (`models/NoteDoc.ts`) | `userId`, `noteId`, `title`, `content` (dateKey map), `isPinnedSync`, `sizeBytes`, `sortOrder` | Bidirectional (quota-aware batch sync via `lib/documentSync.ts`) |
| `RoadmapDocs` | Mongoose (`models/RoadmapDoc.ts`) | `userId`, `roadmapId`, `title`, `targetDate`, `content` (nested nodes), `isPinnedSync`, `sizeBytes` | Bidirectional (quota-aware batch sync) |
| `Tasks` | Mongoose (`models/Tasks.ts`) | `userId`, `tasks[]`, `tomorrowTasks[]`, `tasksDate`, `taskGroupNames`, `countdowns`, `deadlines`, `plans`, `lastModified` | Bidirectional delta/queue sync |
| `timetables` | Mongoose (`models/Timetable.ts`) | `userId`, `timetableGrid`, `timetableColors`, `weekdayTimes`, `weekendTimes`, `timetableStartTime`, `timetableWeekendStartTime`, `timetableCategories` | Bidirectional sync |
| `Settings` | Native driver | `userId`, `displaySettings`, `generalSettings`, `hideConfig`, `mobileHideConfig`, `widgetOffsets`, `clockOffsets`, `grindTargets`, `grindBot*`, `lastModified` | Bidirectional with fail-closed `409` guard |
| `Stats` & `DailyRoutine` | Native driver | Focus `history`, `stopwatchSessions`, `dailyTimes`, `lastModified` | Client push (salted focus queue + 5m chunks) & pull |
| `DashboardStorage` | Native driver | Core snapshot fallback & `lastModified` metadata | Bidirectional HEAD check + hydration |
| `User`, `Otp` | Native driver | Auth credentials (bcrypt hash), profile, avatar, streak metadata, plan entitlement, temporary 6-digit OTP | Server-authoritative |
| `Friendship`, `Group`, `GroupRequest`, `Broadcast`, `News`, `Quotes` | Native driver | Social graph, midnight-reset shared group tasks, announcements, custom quotes | Server-authoritative with client fetch dedup |
| `PlanConfigs`, `Coupons`, `PaymentOrders` | Mongoose (`models/`) | Tier quotas, duration pricing, coupon rules, order ledger & audit state | Server-authoritative |

### Client State & Browser Storage

| Store / Storage | File | Persisted Key | Notes |
| :--- | :--- | :--- | :--- |
| Dashboard Store | `store/dashboardStore/` | `dashboard-storage` (`.bak` backup) | Timer, stopwatch, GrindBot, settings, sync engine, and roadmaps |
| Settings Store | `store/settingsStore.ts` | `settings_offline_queue` | Cloud-hydrated settings queue with fail-closed `409` reconciliation |
| Task Store | `store/taskStore.ts` | `tasks-storage` | Daily tasks, tomorrow tasks, groups, and plans |
| Timetable Store | `store/timetableStore.ts` | `timetable-storage` | Weekly grid, slot colors, weekday/weekend blueprints |
| Note Store | `store/noteStore.ts` | `notes-storage` | Notebooks and daily markdown/LaTeX entries |
| Billing Store | `store/billingStore.ts` | Memory (fetched from API) | Public plan catalog, entitlement, active offers |
| Demo Isolation | `lib/demoSession.ts` | `sessionStorage`: `*-storage-demo` | Transparently intercepts all Zustand persistence during 25-minute live demo |
| Media & Offline Cache | `lib/indexedDB.ts`, `worker/index.ts` | IndexedDB `WallpaperDB`, Cache Storage | Custom wallpaper/audio blobs, offline pages, byte-range cached media, BusyTeX WASM chunks |

---

## 5. Key Design Decisions & Trade-offs

| Decision | Why Chosen | Trade-off / Future Upgrade |
| :--- | :--- | :--- |
| **MongoDB DoH SRV resolution + global singleton cache** (`lib/mongodb.ts`) | Bypasses ISP/Wi-Fi DNS blocks on `mongodb+srv://` lookups and prevents concurrent cold-start connection storms in serverless Node runtimes. | Relies on external Cloudflare/Google DoH endpoints on cold start; falls back to the raw URI if DoH fails. |
| **Hybrid native MongoDB + Mongoose** | Keeps legacy high-throughput store/social routes fast while enforcing structured indexes and schemas on newer per-document models (`NoteDocs`, `RoadmapDocs`, `PlanConfigs`). | Two connection handles (`clientPromise` and `dbConnect`) must be maintained; long-term consolidation to a single data-access layer would simplify maintenance. |
| **Offline-first delta sync + fail-closed `409` guard** | Instant UI feedback with zero blocking spinners; protects cloud settings from stale cold-boot overwrites across multiple devices. | More client state complexity (queues, `lastSavedValue`, `baseLastModified`) compared to server-only CRUD. |
| **`sessionStorage` adapter for Demo Mode + `.bak` recovery** | Lets visitors test the full workspace with zero backend writes and zero risk of wiping real user `localStorage`; `.bak` protects real users from reboot JSON truncation. | Demo changes vanish when the tab closes and live LaTeX WASM compilation is disabled in demo mode. |
| **Client-side BusyTeX WASM hosted on static CDN** | Zero server CPU cost for LaTeX compilation and full offline usage once cached in Cache Storage. | Large first-time asset download (hundreds of MB for full TeX Live pack) and requires browser Web Worker/Cache Storage support. |
| **Tauri remote-URL shell + decoupled PWA deploys** | Next.js web deployments immediately update the Windows desktop app UI, assets, and sync fixes without rebuilding/redistributing the `.exe`/`.msi` installer. | Requires internet access for the initial load before the service worker cache warms; desktop-only Win32 behavior still requires a Tauri release build. |

---

## 6. Recruiter & Interview Kit

### 30-Second Pitch
> GrindBoard is an offline-first deep-work workspace that runs both as a PWA and natively behind Windows desktop icons using Tauri v2 and Rust Win32 `WorkerW` embedding. It pairs a floating always-on-top focus pill, a quest companion with spaced repetition, real-time friend leaderboards, and a browser-based WebAssembly LaTeX compiler—backed by a delta-sync engine with fail-closed `409 Conflict` protection and an isolated zero-signup demo sandbox.

### 2-Minute Technical Walkthrough
1. **The Problem & Differentiator:** Browser productivity tabs disappear behind code editors and drain resources or double-count sessions across devices. I built a single Next.js codebase that also compiles into a lightweight Windows desktop shell (`src-tauri/src/lib.rs`) parented to `WorkerW`, with a transparent `/overlay` window floating over active apps and an occlusion watcher that pauses heavy wallpaper video/blur while wall-clock timers stay live.
2. **Offline-First Architecture:** All writes hit Zustand immediately and persist to `localStorage` with a validated `.bak` recovery snapshot (`lib/demoSession.ts`). A background engine (`store/dashboardStore/sync.ts`) sends deltas and coalesced queues to MongoDB, guarded by `clientBootSynced` + `baseLastModified` fail-closed `409` checks (`app/api/settings/route.ts`) so stale devices can never wipe newer cloud settings. Focus minutes live in a salted anti-tamper queue (`unsaved_focus_mins`).
3. **Hardest Engineering Win:** Debugging desktop input forwarding and window lifecycle on Windows—low-level `WH_MOUSE_LL` hooks originally mutated Win32 styles inside the hook callback and caused deadlocks and lost drags. Moving mutations out of the hook, coalescing mouse moves into WebView2 CDP, subclassing NC borders, and guarding topmost z-order eliminated deadlocks while keeping desktop Explorer menus intact.
4. **Key Trade-offs:** Using a remote URL in Tauri trades strict offline first-boot for instant web-deploy updates without reinstalling; hosting BusyTeX WASM on a static CDN trades a larger one-time download for zero server compilation cost and full offline PDF builds.

### Likely Interview Questions & Code-Backed Answers

1. **How do you prevent two open devices or browser tabs from double-counting focus time?**
   - Each running timer/stopwatch stores an owner ID (`timerDeviceId` / `stopwatchDeviceId` via `utils/deviceId.ts`). Only the owning device executes 5-minute chunk saves (`components/Timer.tsx`, `components/Stopwatch.tsx`, `components/PersistentTimerAudioManager.tsx`), while non-owning devices only visually tick using wall-clock `Date.now()` math.
2. **How do you handle concurrent edits and stale cold-boot overwrites in an offline-first app?**
   - `GET /api/store` runs a lightweight HEAD projection checking only `lastModified` across collections before transferring full documents. `PATCH /api/settings` enforces a fail-closed `409 Conflict` if `clientBootSynced !== true` or `baseLastModified < existingLastModified`, forcing the client to hydrate before pushing queued updates (`store/settingsStore.ts`, `app/api/settings/route.ts`).
3. **Why did you use `localStorage` `.bak` snapshots and `sessionStorage` wrappers?**
   - `createDemoAwareStorage` (`lib/demoSession.ts`) solves two problems cleanly: it transparently redirects Demo Mode reads/writes into `sessionStorage` so visitors never touch real accounts, and it writes a validated `.bak` fallback copy for real sessions to recover from truncated JSON after abrupt desktop reboots.
4. **How does the Windows desktop shell stay interactive behind desktop icons without breaking Explorer?**
   - `src-tauri/src/lib.rs` attaches the main window to Windows `WorkerW` behind `SHELLDLL_DefView`. Low-level `WH_MOUSE_LL`/`WH_KEYBOARD_LL` hooks selectively forward desktop pointer/key events into WebView2 CDP while respecting Explorer context menus, drag locks, and the foreground occlusion watcher.
5. **How do you keep a remote-URL desktop app responsive offline (including audio/video playback)?**
   - `next.config.ts` configures Workbox precaching for default wallpapers, companions, and ringtones, while `worker/index.ts` intercepts media requests and synthesizes `206 Partial Content` byte-range responses from Cache Storage so `<audio>` and `<video>` elements seek smoothly offline.
6. **How do you prevent runaway timers if a user falls asleep?**
   - `components/PersistentTimerAudioManager.tsx` checks `DEADMAN_INTERVAL_SECS` (`180 * 60` s = 3 hours). When hit, it triggers a check-in modal and pauses chunk saving; if unacknowledged within the timeout, the session auto-stops without logging idle runaway time.
7. **How does serverless MongoDB cold-start connection caching work, and why is DoH involved?**
   - `lib/mongodb.ts` resolves `mongodb+srv://` URIs via Cloudflare/Google DoH to work around restrictive ISP DNS blocks, and caches the resolved URI promise, `MongoClient` promise, and Mongoose connection promise synchronously on `global` before awaiting so parallel cold-start API routes share one connection.
8. **How did you avoid monolithic document bloat in MongoDB?**
   - Notes and roadmaps migrated from embedded arrays inside `DashboardStorage`/`Notes`/`Roadmaps` into per-document collections (`NoteDocs`, `RoadmapDocs`) with unique `(userId, noteId)` / `(userId, roadmapId)` indexes, base64 inline image stripping, and quota-aware batch syncing (`lib/documentSync.ts`).

---

## 7. Local Dev, Checks & Debugging Map

### Run & Verify

```bash
# Install dependencies
npm install

# Start web dev server (Next.js with webpack)
npm run dev

# Start Tauri v2 desktop shell alongside Next.js dev server
npm run desktop:dev

# Production web build & typecheck verification
npm run build

# Lint check
npm run lint

# Rust shell check (inside src-tauri/)
cargo check --manifest-path src-tauri/Cargo.toml

# Build Windows .exe & .msi release installers
npm run desktop:build

# Publish latest installers into stable public/downloads/ filenames
npm run desktop:publish-installer
```

### Debugging Map ("Symptom → Where to Look First")

| Symptom | Where to Look First |
| :--- | :--- |
| Settings revert or fail to sync on boot | `app/api/settings/route.ts` (`409` guard), `store/settingsStore.ts`, `store/dashboardStore/sync.ts` (`hasHydratedFromCloud`) |
| Multiple duplicate API calls on dashboard load | `lib/dedupFetch.ts`, `store/dashboardStore/sync.ts` (`fetchStoreFromCloudShared`) |
| Desktop overlay invisible, clipped, or showing OS border | `src-tauri/src/lib.rs` (`enforce_borderless_overlay_hwnd`, `apply_overlay_region`, `reassert_overlay_topmost`), `app/overlay/page.tsx` |
| Desktop wallpaper click/drag freezes or misses clicks | `src-tauri/src/lib.rs` (`mouse_ll_proc`, `dispatch_mouse_move_coalesced`, `set_desktop_companion_rect`) |
| Wallpaper vs. overlay state out of sync | `components/OverlaySyncBridge.tsx`, `lib/desktopOverlay.ts` (`BroadcastChannel` commands) |
| Timer/alarm double-plays or fails offline | `lib/alarmAudio.ts`, `components/PersistentTimerAudioManager.tsx`, `worker/index.ts` (Range response handler) |
| Demo session leaks or fails to reset | `lib/demoSession.ts`, `lib/demoSeed.ts`, `components/modals/DemoSessionBar.tsx` |
| LaTeX compilation stuck downloading or fails offline | `lib/latexWasmEngine.ts`, `lib/latexCache.ts`, `public/latex-worker/busytex_worker.js` |
| Cold-start MongoDB SRV timeout | `lib/mongodb.ts` (DoH resolution & `global` promise caching) |
