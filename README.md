# GrindBoard — Direct Windows PC Wallpaper & Deep-Work Companion

GrindBoard turns your Windows 10/11 desktop background into an interactive, cloud-synced deep-work operating system—complete with an always-accessible floating **Focus Pill**, an animated **GrindBot Companion** with on-top workspaces, real-time friend leaderboards, KaTeX Markdown notes, daily task planning, master timetables, and ultra-low idle GPU/RAM usage.

---

## Direct Download — Windows 10 / 11 Desktop Wallpaper App

No third-party wallpaper host (like Lively) is required. GrindBoard runs natively behind your desktop icons via Windows `WorkerW` and stays synced across your PC and browser.

- **Windows Installer (`.exe` — Recommended):**
  - Web App Direct Download: [`GrindBoard-Wallpaper-Setup.exe`](https://wallpaper-dashboard-cloud.vercel.app/downloads/GrindBoard-Wallpaper-Setup.exe)
  - Repository Path (stable latest): [`public/downloads/GrindBoard-Wallpaper-Setup.exe`](public/downloads/GrindBoard-Wallpaper-Setup.exe)
- **Windows Installer (`.msi`):**
  - Web App Direct Download: [`GrindBoard-Wallpaper-Setup.msi`](https://wallpaper-dashboard-cloud.vercel.app/downloads/GrindBoard-Wallpaper-Setup.msi)
  - Repository Path (stable latest): [`public/downloads/GrindBoard-Wallpaper-Setup.msi`](public/downloads/GrindBoard-Wallpaper-Setup.msi)

> The installer filenames in `public/downloads/` stay identical across releases so direct download links in the login page, Settings, and this README always serve the latest compiled build.

---

## What's Inside the Desktop Wallpaper Workspace

### 1. Direct Windows PC Wallpaper Layer (`WorkerW`)
- Embeds cleanly behind native Windows desktop icons with zero OS borders or title bars.
- Clicks, double-clicks, drags, and wheel scrolling pass seamlessly to your wallpaper widgets while preserving native Explorer desktop selection and right-click context menus.
- **Smart Occlusion Pause:** When a maximized app covers your desktop, video wallpapers, background blur, and animation loops automatically pause to keep idle GPU and RAM minimal—while wall-clock (`Date.now()`) timers, interval chimes, and completion alarms continue uninterrupted.
- **System Tray Controls:** Toggle Wallpaper Mode, toggle Floating Widgets, toggle Interactive Input, Start with Windows, Reload, or Quit directly from the tray.

### 2. Animated GrindBot Companion & On-Top Workspace
- **Direct Drag & Right-Click Menu:** Grab and drag Companion directly anywhere over the desktop or other apps (no lock icon clutter). Right-click Companion anytime to open its orbital quick wheel:
  - **Notes** — Full Markdown + KaTeX math notebook modal on top of any app.
  - **Tasks (`Plan your Day`)** — Compact, adaptive-height Task Manager & Group Tasks modal on top of any app.
  - **Timetable** — Full weekly weekday/weekend schedule editor on top.
  - **Stats** — Focus history, Daily Rival, streak, and heatmap modal on top.
  - **Settings** — Full app Preferences, Sound, Wallpapers, Connect, and Backup modal on top.
  - **Lock / Unlock Pos & Reset Pos** — Toggle movement lock or snap back to default cleanly.
- **One-Click `[ SYSTEM ]` Overview:** Left-clicking Companion opens the Solo-Leveling-inspired daily quest, deadlines, countdowns, and companion skin/goal hub right on top.
- **Live Rank Pill -> Leaderboard:** Clicking the Rank badge beneath Companion opens the live **GrindBoard Leaderboard** modal directly on top.
- **Idle Focus Nudge (Auto-Point):** Enabled by default (`15 min`, customizable in **Settings → Preferences**). If no Timer or Stopwatch runs for the configured idle time, Companion glides beside the Focus Pill and points until focus starts—or drag Companion aside for a `5 min` cooldown.

### 3. Centered Expandable Top Focus Pill
- Anchored dead-center at top of screen by default (movable and lockable via right-click).
- Displays today's live focus time, time remaining today, and active countdown/stopwatch ticker.
- Clicking expands an inline **Timer & Stopwatch** drawer directly below the pill—floating smoothly over Chrome, VS Code, or any open app with zero window title bars, and automatically hiding when you switch to the plain desktop so nothing duplicates.

### 4. Full Cross-Device Cloud Productivity Suite
- **Focus Timer & Stopwatch** with interval chimes, custom alarm sounds, offline resilience, and cross-tab sound-leader lock so alarms never double-play.
- **Task Manager & Groups:** Personal tabs (`Today` / `Tomorrow`), interval alerts, drag-and-drop ordering, and daily-reset shared Group Tasks.
- **Master Timetable, Target Countdowns & Mini Calendar** with deadline reminders.
- **Real-Time Social & Rivals:** Friends, live daily rankings, routine timelines, and synced group rooms.

---

## Development & Building

```bash
# Install dependencies
npm install

# Run web app dev server (Next.js)
npm run dev

# Run desktop wallpaper app in dev mode (Tauri v2 + Next.js)
npm run desktop:dev

# Production web build check
npm run build

# Build release Windows .exe & .msi installers
npm run desktop:build

# Copy latest compiled .exe & .msi into stable public/downloads/ paths
npm run desktop:publish-installer
```

## Tech Stack
- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Zustand, Lucide Icons, KaTeX, Recharts
- **Desktop Wrapper:** Tauri v2 (Rust), Win32 `WorkerW` embedding, WebView2 CDP forwarding, lightweight foreground occlusion watcher
- **Backend & Sync:** Next.js API Routes, MongoDB / Mongoose, JWT Auth
