import {
  Monitor,
  Bot,
  Timer,
  Cpu,
  MousePointerClick,
  BellRing,
  Sigma,
  ListTodo,
  CalendarDays,
  Trophy,
  Swords,
  ShieldAlert,
  Lock,
  LayoutGrid,
  WifiOff,
  Flame,
  Sliders,
  Sparkles,
  LucideIcon,
} from 'lucide-react';

export type FeatureCategory = 'All' | 'Desktop OS' | 'Focus & Bot' | 'Planning & Notes' | 'Social & Privacy';

export interface CoreFeatureItem {
  id: string;
  category: Exclude<FeatureCategory, 'All'>;
  badge: string;
  title: string;
  description: string;
  icon: LucideIcon;
  color: string;
  bg: string;
  border: string;
  glow: string;
}

export const FEATURE_CATEGORIES: { id: FeatureCategory; label: string }[] = [
  { id: 'All', label: 'All Capabilities' },
  { id: 'Desktop OS', label: 'Windows OS' },
  { id: 'Focus & Bot', label: 'GrindBot & Focus' },
  { id: 'Planning & Notes', label: 'Planning & Notes' },
  { id: 'Social & Privacy', label: 'Social & Privacy' },
];

export const CORE_FEATURES: CoreFeatureItem[] = [
  // --- DESKTOP OS ---
  {
    id: 'workerw-wallpaper',
    category: 'Desktop OS',
    badge: 'Win32 WorkerW',
    title: 'Native PC Wallpaper Layer',
    description:
      'Embeds directly behind Windows 10/11 desktop icons with zero title bars—no Lively or third-party host needed.',
    icon: Monitor,
    color: 'text-sky-400',
    bg: 'bg-sky-500/10',
    border: 'border-sky-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(56,189,248,0.16)]',
  },
  {
    id: 'smart-occlusion',
    category: 'Desktop OS',
    badge: 'Zero-Lag Idle',
    title: 'Smart Occlusion Auto-Pause',
    description:
      'Automatically pauses video wallpapers, blur, and render loops when a maximized app covers your desktop to save GPU/RAM.',
    icon: Cpu,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10',
    border: 'border-emerald-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(16,185,129,0.16)]',
  },
  {
    id: 'native-passthrough',
    category: 'Desktop OS',
    badge: 'CDP Input',
    title: 'Icon & Widget Pass-Through',
    description:
      'Interact with clocks, timers, and widgets on your wallpaper while keeping native Explorer icon clicks and right-click menus intact.',
    icon: MousePointerClick,
    color: 'text-blue-400',
    bg: 'bg-blue-500/10',
    border: 'border-blue-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(59,130,246,0.16)]',
  },
  {
    id: 'system-tray-autostart',
    category: 'Desktop OS',
    badge: 'Tray Control',
    title: 'System Tray & Boot Launch',
    description:
      'Toggle wallpaper mode, floating widgets, interactive input, or Windows startup instantly from the system tray.',
    icon: Sliders,
    color: 'text-cyan-400',
    bg: 'bg-cyan-500/10',
    border: 'border-cyan-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(34,211,238,0.16)]',
  },
  {
    id: 'freeform-canvas',
    category: 'Desktop OS',
    badge: 'Drag & Scale',
    title: 'Free-Form Modular Canvas',
    description:
      'Drag, resize, and layer floating clocks, docks, and counters anywhere across desktop and mobile viewports.',
    icon: LayoutGrid,
    color: 'text-teal-400',
    bg: 'bg-teal-500/10',
    border: 'border-teal-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(45,212,191,0.16)]',
  },

  // --- FOCUS & BOT ---
  {
    id: 'top-focus-pill',
    category: 'Focus & Bot',
    badge: 'Always-On-Top',
    title: 'Centered Top Focus Pill',
    description:
      'Floats dead-center over Chrome or VS Code with live focus time; click to drop down an inline Timer & Stopwatch drawer.',
    icon: Timer,
    color: 'text-indigo-400',
    bg: 'bg-indigo-500/10',
    border: 'border-indigo-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(99,102,241,0.16)]',
  },
  {
    id: 'grindbot-orbital',
    category: 'Focus & Bot',
    badge: 'Orbital Wheel',
    title: 'GrindBot On-Top Workspace',
    description:
      'Right-click your floating companion over any app to launch Notes, Tasks, Timetable, Stats, or Settings modals on top.',
    icon: Bot,
    color: 'text-violet-400',
    bg: 'bg-violet-500/10',
    border: 'border-violet-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(139,92,246,0.16)]',
  },
  {
    id: 'system-quest-hub',
    category: 'Focus & Bot',
    badge: '[ SYSTEM ] UI',
    title: 'Solo-Leveling Quest Hub',
    description:
      'Left-click Companion to open daily quests, revision streaks, custom skins, and live countdown targets in one glance.',
    icon: Sparkles,
    color: 'text-amber-400',
    bg: 'bg-amber-500/10',
    border: 'border-amber-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(245,158,11,0.16)]',
  },
  {
    id: 'idle-focus-nudge',
    category: 'Focus & Bot',
    badge: 'Auto-Point',
    title: 'Idle Focus Nudge System',
    description:
      'If no timer runs for 15 minutes, Companion glides to the Focus Pill and points until you lock in—or drag aside for a 5m snooze.',
    icon: BellRing,
    color: 'text-rose-400',
    bg: 'bg-rose-500/10',
    border: 'border-rose-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(244,63,94,0.16)]',
  },
  {
    id: 'sound-leader-timers',
    category: 'Focus & Bot',
    badge: 'Wall-Clock Sync',
    title: 'Interval Chimes & Leader Lock',
    description:
      'Date.now()-accurate Pomodoro & Stopwatch with custom ringtones and a cross-tab sound lock so alarms never double-play.',
    icon: Flame,
    color: 'text-orange-400',
    bg: 'bg-orange-500/10',
    border: 'border-orange-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(249,115,22,0.16)]',
  },

  // --- PLANNING & NOTES ---
  {
    id: 'katex-markdown-notes',
    category: 'Planning & Notes',
    badge: 'KaTeX + MD',
    title: 'LaTeX & Markdown Notebook',
    description:
      'Write technical notes with instant KaTeX math rendering, code blocks, and cloud sync—accessible right over any window.',
    icon: Sigma,
    color: 'text-purple-400',
    bg: 'bg-purple-500/10',
    border: 'border-purple-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(168,85,247,0.16)]',
  },
  {
    id: 'plan-your-day-tasks',
    category: 'Planning & Notes',
    badge: 'Today / Tomorrow',
    title: 'Adaptive Task & Revision Queue',
    description:
      'Drag-and-drop Today/Tomorrow task lists with interval alerts, spaced-repetition revisions, and automatic midnight rollover.',
    icon: ListTodo,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10',
    border: 'border-emerald-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(16,185,129,0.16)]',
  },
  {
    id: 'master-timetable',
    category: 'Planning & Notes',
    badge: 'Weekly Grid',
    title: 'Interactive Master Timetable',
    description:
      'Color-coded weekday and weekend hour-by-hour scheduler with live current-slot highlighting and deadline countdowns.',
    icon: CalendarDays,
    color: 'text-blue-400',
    bg: 'bg-blue-500/10',
    border: 'border-blue-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(59,130,246,0.16)]',
  },
  {
    id: 'offline-local-first',
    category: 'Planning & Notes',
    badge: 'Offline-First',
    title: 'Zero-Latency Local Storage',
    description:
      'Every task, note, and timer tick saves locally at 0ms latency and reconciles cleanly with MongoDB cloud upon reconnect.',
    icon: WifiOff,
    color: 'text-cyan-400',
    bg: 'bg-cyan-500/10',
    border: 'border-cyan-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(34,211,238,0.16)]',
  },

  // --- SOCIAL & PRIVACY ---
  {
    id: 'live-rank-leaderboard',
    category: 'Social & Privacy',
    badge: 'Live Rank Pill',
    title: 'Global Ranks & Heatmaps',
    description:
      'Click the Rank badge under Companion to open live daily leaderboards, consistency heatmaps, and anonymous top-grinder stats.',
    icon: Trophy,
    color: 'text-yellow-400',
    bg: 'bg-yellow-500/10',
    border: 'border-yellow-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(234,179,8,0.16)]',
  },
  {
    id: 'squads-rivals',
    category: 'Social & Privacy',
    badge: 'Head-to-Head',
    title: 'Squad Rooms & Daily Rivals',
    description:
      'Compete against friends on wake-up logs and live focus hours, share daily-reset Group Tasks, and chat in real time.',
    icon: Swords,
    color: 'text-rose-400',
    bg: 'bg-rose-500/10',
    border: 'border-rose-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(244,63,94,0.16)]',
  },
  {
    id: 'privacy-panic-mode',
    category: 'Social & Privacy',
    badge: 'Instant Hotkey',
    title: 'Panic Wallpaper & Peek Shield',
    description:
      'Hit a custom shortcut key to swap to a decoy wallpaper or hide sensitive widgets immediately when someone walks by.',
    icon: ShieldAlert,
    color: 'text-red-400',
    bg: 'bg-red-500/10',
    border: 'border-red-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(239,68,68,0.16)]',
  },
  {
    id: 'aes256-cloud-sync',
    category: 'Social & Privacy',
    badge: 'AES-256 Sync',
    title: 'Encrypted Cross-Device Cloud',
    description:
      'End-to-end AES-256 encrypted sync with one-click JSON backup/restore keeps your PC app, browser, and phone in lockstep.',
    icon: Lock,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10',
    border: 'border-emerald-500/25',
    glow: 'hover:shadow-[0_0_24px_rgba(16,185,129,0.16)]',
  },
];
