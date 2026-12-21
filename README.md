# GrindBoard — Direct Windows PC Wallpaper & Deep-Work Companion

An offline-first, cloud-synced deep-work operating system for **students, exam aspirants, and solo developers**—running as a web/PWA dashboard or embedded directly behind Windows 10/11 desktop icons with zero third-party wallpaper host required.

---

## Direct Download — Windows 10 / 11 Desktop App

- **Windows Installer (`.exe` — Recommended):**
  - Web App Direct Download: [`GrindBoard-Wallpaper-Setup.exe`](https://wallpaper-dashboard-cloud.vercel.app/downloads/GrindBoard-Wallpaper-Setup.exe)
  - Repository Path (stable latest): [`public/downloads/GrindBoard-Wallpaper-Setup.exe`](public/downloads/GrindBoard-Wallpaper-Setup.exe)
- **Windows Installer (`.msi`):**
  - Web App Direct Download: [`GrindBoard-Wallpaper-Setup.msi`](https://wallpaper-dashboard-cloud.vercel.app/downloads/GrindBoard-Wallpaper-Setup.msi)
  - Repository Path (stable latest): [`public/downloads/GrindBoard-Wallpaper-Setup.msi`](public/downloads/GrindBoard-Wallpaper-Setup.msi)

> Installer filenames in `public/downloads/` stay identical across releases so direct download links always serve the latest compiled build.

---

## What Sets It Apart (Flagship Features)

- **Direct Windows Wallpaper Layer (`WorkerW`) & Smart Occlusion** — Embeds behind native Windows 10/11 icons with click/drag/scroll forwarding, Explorer context-menu preservation, crash-safe desktop icon auto-hide/restore (NSIS default-checked option, Tray, and Settings), lightweight battery-saving startup lock screen (`Start grind today`), system tray controls, and automatic video/blur pause whenever a maximized app covers the desktop (while wall-clock timers and alarms keep running).
- **Frameless On-Top Focus Pill & Overlay Modals** — A centered expandable Timer/Stopwatch pill floats cleanly over VS Code, Chrome, or any app with zero OS title bars, automatically hiding when you switch to the plain desktop. Launch Notes, Tasks, Timetable, Stats, Leaderboard, or Settings straight on top of your work.
- **GrindBot Companion `[ ! SYSTEM ! ]`** — Drag from 22 built-in companions (plus custom transparent PNG support on Pro) displaying your live rank, daily spotlight quests, 1→3→7→14→30-day spaced-repetition revisions, orbital right-click quick menu, and idle focus nudge.
- **Offline-First Sync Engine with Fail-Closed Conflict Guards** — Instant local-first updates via Zustand (`localStorage` + `.bak` recovery snapshots), delta cloud sync, atomic offline queues, salted focus-minute queue verification, and fail-closed `409 Conflict` guards that prevent stale devices from overwriting newer cloud settings.
- **In-Browser Offline LaTeX Compilation** — Compile real `pdflatex` / `xelatex` / `lualatex` documents straight in your browser using BusyTeX WebAssembly + Web Workers, with streaming chunk downloads into Cache Storage, cached PDF hashes, instant KaTeX preview, and PDF.js rendering.
- **Zero-Signup 25-Minute Live Demo Sandbox** — Try the full pre-seeded workspace right from the landing page inside an isolated `sessionStorage` sandbox without affecting real accounts or cloud data.
- **Cross-Device Wall-Clock Timers & Native Alarms** — Single-owner device tracking prevents double-logged minutes, saves progress in 5-minute chunks, triggers a 3-hour deadman check-in for forgotten sessions, and plays native WinRT/rodio alarms in desktop mode (plus byte-range cached offline audio in the browser).

---

## Other Core Capabilities

| Area | Highlights |
| :--- | :--- |
| **Productivity Suite** | `Today`/`Tomorrow` Task Manager with drag-reorder & group tabs, auto-shifting Master Timetable (weekday/weekend blueprints + stats), target Countdowns, Mini Calendar, Deadline alerts/ticker, daily routine tracking, floating BigClock, panic mode, and guided tour |
| **Notes, Roadmaps & Exports** | Dockable/resizable Markdown + KaTeX notebooks (with standalone `/notes` window & edge-dock bubble), hierarchical Roadmaps with notes & AI helpers, quota-aware per-document cloud sync, and JSON/notes export |
| **Social & Accountability** | Live Today/Week/Month global leaderboards with anonymous alias support, friends & routine comparisons, public or approval-gated Focus Circles (midnight-reset shared tasks), broadcasts, and news cards |
| **Analytics & Customization** | Daily focus heatmap, smoothness gauge, weekday blueprint, burnout radar, timeline archive, custom image/video wallpapers, custom ringtones, quotes engine, and idle/quote overlay window |
| **PWA & Auth** | Installable PWA with offline page & byte-range media caching, JWT auth, Brevo email OTP registration & password reset, and cascading account deletion / data wipe |

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zustand 5, Lucide Icons, Recharts, KaTeX, PDF.js, `react-markdown` |
| **Desktop Shell** | Tauri v2 (Rust), Win32 `WorkerW` embedding, `WH_MOUSE_LL`/`WH_KEYBOARD_LL` → WebView2 CDP forwarding, WinRT/rodio audio, NSIS/MSI |
| **Backend & Database** | Next.js API Routes, MongoDB (native driver + Mongoose), JWT Auth, Brevo SMTP REST API, Cloudinary |
| **Offline & Compilation** | Workbox (`@ducanh2912/next-pwa`), custom byte-range Service Worker, IndexedDB, BusyTeX WASM |

---

## Architecture Snapshot

GrindBoard shares a single Next.js frontend and API backend across web/PWA and Windows desktop clients. Tauri hosts the web app inside WebView2 windows (wallpaper layer + frameless `/overlay` + `/idle-overlay`) connected via `BroadcastChannel` (`OverlaySyncBridge`), while Rust manages Win32 `WorkerW` parenting, occlusion pause, input forwarding, and native audio. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for system diagrams, sync flows, data models, trade-offs, and debugging maps.

---

## Quick Start

### Prerequisites
- Node.js 20+ and npm
- MongoDB database (local or Atlas)
- Rust toolchain + WebView2 *(only required when building the Windows desktop shell)*

### Environment Variables (Names Only)

Configure these in your local environment file (never commit secrets):

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | MongoDB connection string |
| `JWT_SECRET` | Secret used to sign and verify session JWT tokens |
| `BREVO_API_KEY` | Brevo REST API key for OTP and password-reset emails |
| `BREVO_SENDER_EMAIL` | Verified sender email address for Brevo |
| `CLOUDINARY_URL` | Optional Cloudinary URL for cloud image uploads (falls back locally in dev) |
| `NEXT_PUBLIC_LATEX_WASM_URL` | Optional custom base URL for hosting BusyTeX WASM bundles |

### Development & Build Commands

```bash
# Install dependencies
npm install

# Run web app dev server (Next.js)
npm run dev

# Run desktop wallpaper app in dev mode (Tauri v2 + Next.js)
npm run desktop:dev

# Production web build check
npm run build

# Lint check
npm run lint

# Build release Windows .exe & .msi installers
npm run desktop:build

# Copy latest compiled .exe & .msi into stable public/downloads/ paths
npm run desktop:publish-installer
```

---

## Author

Built by **Anand Gonaboyina** — [github.com/anandgonaboyina](https://github.com/anandgonaboyina)
