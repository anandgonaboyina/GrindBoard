'use client';

import type {
  DailyTime,
  GrindCompanionSkin,
  GrindTarget,
  Roadmap,
} from '@/store/dashboardStore/types';
import { getLocalDateString } from '@/utils/date';
import {
  clearDemoSessionStorage,
  DEMO_INSTANT_FLAG_KEY,
  DEMO_STORAGE_KEYS,
  DEMO_TOUR_PENDING_KEY,
  setDemoSessionMeta,
} from './demoSession';

export const DEMO_DURATION_MS = 25 * 60 * 1000;

function dateOffsetKey(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function isoOffsetDate(daysOffset: number, hour = 18): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function todayAt(hour: number, minute: number): number {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

export interface DemoWorkspaceSeed {
  displayName: string;
  companionSkin: GrindCompanionSkin;
  demoExpiresAt: number;
  todayStr: string;
  dashboardState: Record<string, any>;
  tasksState: Record<string, any>;
  notesState: Record<string, any>;
  timetableState: Record<string, any>;
  settingsState: Record<string, any>;
}

const DEMO_TIMETABLE_GRID: Record<string, Record<string, string>> = {
  Mon: {
    '09:00 AM': 'DSA Patterns',
    '10:00 AM': 'System Design',
    '11:00 AM': 'Deep Work Sprint',
    '12:00 PM': 'Lunch & Walk',
    '01:00 PM': 'Full-Stack Build',
    '02:00 PM': 'ML Linear Algebra',
    '03:00 PM': 'Code Review',
    '04:00 PM': 'Spaced Revision',
    '05:00 PM': 'Shutdown & Plan',
  },
  Tue: {
    '09:00 AM': 'Graph Algorithms',
    '10:00 AM': 'Distributed Raft',
    '11:00 AM': 'Deep Work Sprint',
    '12:00 PM': 'Lunch & Walk',
    '01:00 PM': 'API Architecture',
    '02:00 PM': 'Mock Interview',
    '03:00 PM': 'Project Shipping',
    '04:00 PM': 'Spaced Revision',
    '05:00 PM': 'Shutdown & Plan',
  },
  Wed: {
    '09:00 AM': 'DP & Memoization',
    '10:00 AM': 'Attention Geometry',
    '11:00 AM': 'Deep Work Sprint',
    '12:00 PM': 'Lunch & Walk',
    '01:00 PM': 'Rust / Tauri Native',
    '02:00 PM': 'Query Tuning',
    '03:00 PM': 'Project Shipping',
    '04:00 PM': 'Spaced Revision',
    '05:00 PM': 'Shutdown & Plan',
  },
  Thu: {
    '09:00 AM': 'Binary Search & Trees',
    '10:00 AM': 'Consensus & Clocks',
    '11:00 AM': 'Deep Work Sprint',
    '12:00 PM': 'Lunch & Walk',
    '01:00 PM': 'Frontend Polish',
    '02:00 PM': 'Paper Reading',
    '03:00 PM': 'Debugging Clinic',
    '04:00 PM': 'Spaced Revision',
    '05:00 PM': 'Shutdown & Plan',
  },
  Fri: {
    '09:00 AM': 'Timed Problem Set',
    '10:00 AM': 'Architecture Review',
    '11:00 AM': 'Deep Work Sprint',
    '12:00 PM': 'Lunch & Walk',
    '01:00 PM': 'Release Prep',
    '02:00 PM': 'Weekly Retro',
    '03:00 PM': 'Docs & Cleanup',
    '04:00 PM': 'Spaced Revision',
    '05:00 PM': 'Shutdown & Plan',
  },
  Sat: {
    '10:00 AM': 'Weekly Contest',
    '11:00 AM': 'Contest Upsolving',
    '12:00 PM': 'Lunch',
    '01:00 PM': 'Side Project Build',
    '02:00 PM': 'Reading & Notes',
  },
  Sun: {
    '10:00 AM': 'Spaced Recall Sweep',
    '11:00 AM': 'Next Week Roadmap',
    '12:00 PM': 'Lunch',
    '01:00 PM': 'Light Review',
    '02:00 PM': 'Rest & Reset',
  },
};

const NOTE_DP_CONTENT = `\\section*{Dynamic Programming \\& State Compression Playbook}
Dynamic programming turns exponential overlapping subproblems into polynomial DAG evaluation. Every clean DP formulation answers three questions before writing a single loop: \\textbf{state}, \\textbf{transition}, and \\textbf{base case / topological order}.

\\subsection*{1. Core Recurrence Templates}
\\begin{tabular}{|l|l|l|}
\\hline
\\textbf{Family} & \\textbf{Canonical State} & \\textbf{Complexity} \\\\
\\hline
0/1 Knapsack & $dp[i][w] = \\max(dp[i-1][w],\\; v_i + dp[i-1][w-w_i])$ & $O(NW) \\to O(W)$ space \\\\
\\hline
Interval DP & $dp[l][r] = \\min_{l \\le k < r}(dp[l][k] + dp[k+1][r] + cost(l,r))$ & $O(N^3)$ (Knuth: $O(N^2)$) \\\\
\\hline
LIS Patience & $tails[k]$ stores minimum ending value for length $k+1$ & $O(N \\log N)$ time \\\\
\\hline
Bitmask TSP & $dp[mask][u] = \\min_{v \\in mask}(dp[mask \\setminus \\{u\\}][v] + w_{vu})$ & $O(N^2 2^N)$ \\\\
\\hline
\\end{tabular}

\\subsection*{2. Rolling Array Direction Rule}
When compressing 2D DP $dp[i][w]$ into a 1D array $dp[w]$:
\\begin{itemize}
  \\item \\textbf{0/1 Knapsack (each item used at most once):} Iterate $w$ \\emph{downward} from $W$ to $w_i$ so reads reference row $i-1$.
  \\item \\textbf{Unbounded Knapsack (unlimited picks):} Iterate $w$ \\emph{upward} from $w_i$ to $W$ so updated row-$i$ values reuse the same item.
\\end{itemize}

\\subsection*{3. Bottom-Up Python Reference (Space-Optimized)}
\\begin{verbatim}
def min_coins(coins: list[int], target: int) -> int:
    INF = target + 1
    dp = [0] + [INF] * target
    for coin in coins:
        for amt in range(coin, target + 1):
            dp[amt] = min(dp[amt], dp[amt - coin] + 1)
    return -1 if dp[target] >= INF else dp[target]
\\end{verbatim}

\\subsection*{4. Interview Checklist}
\\begin{enumerate}
  \\item Verify optimal substructure and check if greedy fails on a 3-element counterexample.
  \\item State the recurrence mathematically before coding memoization.
  \\item Bound table size: if $N \\cdot W > 10^7$, switch to meet-in-the-middle or coordinate compression.
  \\item Recover the actual path cleanly using a parent pointer array instead of storing full lists per state.
\\end{enumerate}`;

const NOTE_DISTRIBUTED_CONTENT = `\\section*{Distributed Consensus, Raft \\& Clock Skew}
Consensus protocols keep replicated state machines consistent despite crash faults, asymmetric network partitions, and arbitrary packet reordering.

\\subsection*{1. CAP vs. PACELC Tradeoffs}
Under normal operation without partitions ($\\neg P$), systems still trade latency ($L$) against consistency ($C$):
$$\\text{PACELC}:\\; \\text{If } P \\implies (A \\lor C),\\; \\text{Else } (L \\lor C)$$
Quorum reads and writes guarantee strict intersection whenever:
$$R + W > N \\quad \\text{with } W > \\lfloor N / 2 \\rfloor$$

\\subsection*{2. Raft Safety Invariants}
\\begin{itemize}
  \\item \\textbf{Election Safety:} At most one leader can win an election in any given term $t$, because each node grants at most one vote per term on a first-come basis.
  \\item \\textbf{Log Matching:} If two logs contain an entry with the same index and term, all preceding entries up to that index are identical.
  \\item \\textbf{Leader Completeness:} A candidate can only win an election if its log is at least as up-to-date as a majority (higher last term, or equal term and longer log).
  \\item \\textbf{Commit Rule:} A leader only commits entries from its \\emph{current} term via majority replication; older entries commit indirectly once a current-term entry is committed.
\\end{itemize}

\\subsection*{3. Preventing Split-Brain With Fencing Tokens}
Wait pauses (e.g., stop-the-world GC) break wall-clock leases. Every lock acquisition returns a monotonically increasing epoch $e$ (fencing token). Downstream storage servers reject mutations carrying $e_{\\text{req}} < e_{\\text{seen}}$:
\\begin{verbatim}
if request.fence_token < storage.highest_token:
    return Err(StaleLeaderError)
storage.highest_token = request.fence_token
apply_write(request.payload)
\\end{verbatim}

\\subsection*{4. Key Exam \\& System Design Takeaways}
\\begin{tabular}{|l|l|l|}
\\hline
\\textbf{Failure Mode} & \\textbf{Root Cause} & \\textbf{Mitigation} \\\\
\\hline
Stale Read & Read served by partitioned follower & ReadIndex or Read Lease with bounded clock drift \\\\
\\hline
Thundering Herd & Simultaneous follower election timeouts & Randomized election jitter $[T, 2T]$ \\\\
\\hline
Zombie Write & Delayed packet from deposed leader & Monotonic term check + storage fencing token \\\\
\\hline
\\end{tabular}`;

const NOTE_LATEX_MATH_SHOWCASE = `\\section*{LaTeX Math \\& Calculus Equations (Instant Preview)}
Pre-compiled example note ready to view instantly in Guest Mode---zero WASM download or compile step required.

\\subsection*{1. Fundamental Identities \\& Series}
Euler's identity links five foundational constants in one equation:
$$e^{i\\pi} + 1 = 0$$
The Maclaurin expansion of $e^x$, $\\sin x$, and the geometric series:
$$e^x = \\sum_{n=0}^{\\infty} \\frac{x^n}{n!}, \\qquad \\sin x = \\sum_{n=0}^{\\infty} \\frac{(-1)^n x^{2n+1}}{(2n+1)!}, \\qquad \\sum_{k=0}^{n} r^k = \\frac{1 - r^{n+1}}{1 - r} \\; (r \\neq 1)$$

\\subsection*{2. Integrals, Derivatives \\& Gaussian PDF}
Gaussian integral and normalized probability density function $\\mathcal{N}(\\mu, \\sigma^2)$:
$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}, \\qquad f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} \\exp\\!\\left(-\\frac{(x-\\mu)^2}{2\\sigma^2}\\right)$$
Integration by parts and the fundamental theorem of calculus:
$$\\int_a^b u\\,dv = \\Big[uv\\Big]_a^b - \\int_a^b v\\,du, \\qquad \\frac{d}{dx}\\int_a^x f(t)\\,dt = f(x)$$

\\subsection*{3. Linear Algebra, Eigenvalues \\& Matrices}
Characteristic polynomial and $2 \\times 2$ determinant / inverse:
$$\\det(A - \\lambda I) = 0, \\qquad \\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}^{-1} = \\frac{1}{ad - bc} \\begin{bmatrix} d & -b \\\\ -c & a \\end{bmatrix}$$
Cauchy--Schwarz inequality for vectors $u, v \\in \\mathbb{R}^n$:
$$\\left|\\langle u, v \\rangle\\right| \\le \\|u\\|_2 \\, \\|v\\|_2$$

\\subsection*{4. Probability \\& Bayes' Theorem}
$$P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)} = \\frac{P(B \\mid A)\\,P(A)}{\\sum_i P(B \\mid A_i)\\,P(A_i)}$$`;

const NOTE_ML_MATH_CONTENT = `\\section*{Linear Algebra \\& Transformer Attention Geometry}
Understanding transformer memory bottlenecks and gradient stability comes directly from matrix factorizations and variance preservation.

\\subsection*{1. Scaled Dot-Product Attention}
Given queries $Q \\in \\mathbb{R}^{n \\times d_k}$, keys $K \\in \\mathbb{R}^{n \\times d_k}$, and values $V \\in \\mathbb{R}^{n \\times d_v}$:
$$\\text{Attention}(Q, K, V) = \\text{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}} + M\\right)V$$

\\paragraph{Why divide by $\\sqrt{d_k}$?}
If $q_i, k_j \\sim \\mathcal{N}(0, 1)$ independently across $d_k$ coordinates, their dot product has mean $0$ and variance:
$$\\operatorname{Var}(q \\cdot k) = \\sum_{r=1}^{d_k} \\operatorname{Var}(q_r k_r) = d_k$$
Without $1/\\sqrt{d_k}$ scaling, large $d_k$ pushes softmax inputs into saturation regions where $\\frac{\\partial \\text{softmax}}{\\partial z} \\approx 0$, starving gradients early in training.

\\subsection*{2. KV-Cache Memory Budget During Inference}
Autoregressive decoding caches $K$ and $V$ for $L$ layers, $H_{kv}$ key-value heads (GQA), sequence length $S$, head dim $d_h$, and $b$ bytes per element (BF16 = 2 bytes):
$$\\text{KV Bytes} = 2 \\cdot B \\cdot L \\cdot H_{kv} \\cdot S \\cdot d_h \\cdot b$$
Grouped-Query Attention (GQA) shares each KV head across $g$ query heads, shrinking memory bandwidth by factor $g$ with minimal perplexity loss.

\\subsection*{3. Singular Value Decomposition \\& LoRA}
Low-Rank Adaptation freezes $W_0 \\in \\mathbb{R}^{d \\times k}$ and learns $\\Delta W = B A$ where $B \\in \\mathbb{R}^{d \\times r},\\; A \\in \\mathbb{R}^{r \\times k}$ with $r \\ll \\min(d, k)$:
\\begin{verbatim}
# Forward pass with frozen base weights and rank-r adapter
out = x @ W_0.T + (alpha / r) * ((x @ A.T) @ B.T)
\\end{verbatim}
\\begin{itemize}
  \\item Trainable parameters drop from $dk$ to $r(d+k)$ (often $<1\\%$ of base size).
  \\item At inference, $W_{\\text{merged}} = W_0 + \\frac{\\alpha}{r}BA$ folds back into a single GEMM with zero added latency.
\\end{itemize}`;

const NOTE_PLAYBOOK_CONTENT = `\\section*{Deep Work \\& Spaced Execution Playbook}
Consistency compounds faster than isolated 12-hour sprints. This workspace pairs timed focus blocks with automated spaced-repetition intervals so knowledge transfers cleanly from short-term notes to long-term recall.

\\subsection*{1. Daily Execution Protocol}
\\begin{enumerate}
  \\item \\textbf{Start With One Spotlight Quest:} Pick the highest-leverage task before opening chat or feeds.
  \\item \\textbf{Validate Every Focus Block:} Work in uninterrupted 25m–50m sprints; log verified hours rather than raw desk time.
  \\item \\textbf{Close the Loop With Recall:} Write a 3-bullet synthesis after each block instead of re-reading passively.
\\end{enumerate}

\\subsection*{2. Spaced Repetition Intervals}
When a difficult concept or algorithm problem enters your GrindBot Spaced queue, review touches follow expanding gaps:
$$I_k \\in \\{1\\text{d},\\; 3\\text{d},\\; 7\\text{d},\\; 14\\text{d},\\; 30\\text{d}\\}$$
Whenever recall drops below 80\\%, reset the step index cleanly so weak fundamentals get reinforced early.

\\subsection*{3. Evening Shutdown Checklist}
\\begin{itemize}
  \\item[$\\square$] Mark completed quests and push unfinished carryover intentionally to Tomorrow.
  \\item[$\\square$] Verify tomorrow's top deadline and morning timetable block.
  \\item[$\\square$] Capture lingering open loops into the Notes scratchpad so your mind disconnects cleanly.
\\end{itemize}`;

export function createDemoWorkspace(
  rawDisplayName: string,
  companionSkin: GrindCompanionSkin,
  durationMs: number = DEMO_DURATION_MS,
): DemoWorkspaceSeed {
  const displayName = rawDisplayName.trim() || 'Guest Grinder';
  const todayStr = getLocalDateString();
  const yesterdayStr = dateOffsetKey(-1);
  const now = Date.now();
  const demoExpiresAt = now + durationMs;

  // Backfill 14 days of realistic focus minutes (keeps analytics & streaks vibrant immediately)
  const dailyHistoryOffsets = [85, 130, 165, 110, 195, 210, 145, 180, 225, 160, 190, 240, 175];
  const history: Record<string, number> = {};
  for (let i = 0; i < dailyHistoryOffsets.length; i++) {
    const key = dateOffsetKey(-(dailyHistoryOffsets.length - i));
    history[key] = dailyHistoryOffsets[i];
  }
  history[todayStr] = 95; // Active today focus already underway

  // Pre-seed today's wake-up log so DayStartModal never interrupts onboarding Tour
  const dailyTimes: Record<string, DailyTime> = {
    [todayStr]: {
      wakeupTime: todayAt(6, 45),
      workStartedTime: todayAt(7, 30),
    },
    [yesterdayStr]: {
      wakeupTime: todayAt(7, 0) - 86400000,
      workStartedTime: todayAt(7, 45) - 86400000,
      sleepTime: todayAt(23, 15) - 86400000,
    },
  };

  const deadlines = [
    { id: 'demo-dl-1', text: 'Ship Systems Design RFC', date: dateOffsetKey(0), isPinned: true },
    { id: 'demo-dl-2', text: 'Mock Technical Interview', date: dateOffsetKey(1), isPinned: true },
    { id: 'demo-dl-3', text: 'ML Optimization Problem Set', date: dateOffsetKey(3), isPinned: true },
    { id: 'demo-dl-4', text: 'Capstone Architecture Demo', date: dateOffsetKey(6), isPinned: true },
  ];

  const countdowns = [
    { id: 'demo-cd-1', title: 'Technical Onsite', endDate: isoOffsetDate(7, 10) },
    { id: 'demo-cd-2', title: 'v3.8 Product Launch', endDate: isoOffsetDate(21, 18) },
  ];

  const grindTargets: GrindTarget[] = [
    {
      id: 'demo-quest-1',
      title: 'Solve 3 Graph & DP Timed Problems',
      cadence: 'daily',
      category: 'DSA',
      priority: 'high',
      durationMins: 75,
      focusSpentByDate: { [todayStr]: 35 },
      completedDates: [],
      nextDueDate: dateOffsetKey(0),
      createdAt: now - 5 * 86400000,
    },
    {
      id: 'demo-quest-2',
      title: 'Morning Algorithms Warmup (25m Recall)',
      cadence: 'daily',
      category: 'Habit',
      priority: 'normal',
      durationMins: 25,
      focusSpentByDate: { [todayStr]: 25 },
      completedDates: [todayStr, yesterdayStr],
      createdAt: now - 10 * 86400000,
    },
    {
      id: 'demo-quest-3',
      title: 'Raft Consensus & Fencing Tokens Deep Dive',
      cadence: 'weekdays',
      weekdays: [1, 2, 3, 4, 5],
      category: 'Study',
      priority: 'high',
      durationMins: 50,
      focusSpentByDate: { [todayStr]: 20 },
      completedDates: [],
      nextDueDate: dateOffsetKey(1),
      createdAt: now - 4 * 86400000,
    },
    {
      id: 'demo-quest-4',
      title: 'Spaced Review: Attention & KV-Cache Math',
      cadence: 'spaced',
      spacedStepIndex: 2,
      category: 'Revision',
      priority: 'normal',
      durationMins: 40,
      completedDates: [],
      nextDueDate: dateOffsetKey(3),
      createdAt: now - 7 * 86400000,
    },
    {
      id: 'demo-quest-5',
      title: 'Build End-to-End API Rate Limiter',
      cadence: 'interval',
      intervalDays: 2,
      category: 'Work',
      priority: 'normal',
      durationMins: 60,
      completedDates: [],
      nextDueDate: dateOffsetKey(6),
      createdAt: now - 3 * 86400000,
    },
  ];

  const tasks = [
    {
      id: 'demo-task-1',
      title: 'Implement token-bucket middleware + unit tests',
      completed: false,
      duration: 60,
      timeSpent: 25,
      groupId: 0,
    },
    {
      id: 'demo-task-2',
      title: 'Review 3 DP space-compression solutions',
      completed: false,
      duration: 45,
      timeSpent: 15,
      groupId: 0,
    },
    {
      id: 'demo-task-3',
      title: 'Morning recall sweep & roadmap check',
      completed: true,
      duration: 25,
      timeSpent: 25,
      groupId: 1,
    },
    {
      id: 'demo-task-4',
      title: 'Benchmark attention memory formula notes',
      completed: false,
      duration: 40,
      timeSpent: 0,
      groupId: 1,
    },
    {
      id: 'demo-task-5',
      title: 'Draft v3.8 Launch checklist milestones',
      completed: false,
      duration: 50,
      timeSpent: 20,
      groupId: 2,
    },
  ];

  const notes = [
    {
      id: 'demo-note-latex-math',
      title: 'LaTeX Math & Equations Showcase',
      entries: {
        [todayStr]: NOTE_LATEX_MATH_SHOWCASE,
      },
    },
    {
      id: 'demo-note-dp',
      title: 'DP & State Compression',
      entries: {
        [todayStr]: NOTE_DP_CONTENT,
      },
    },
    {
      id: 'demo-note-dist',
      title: 'Distributed Consensus & Raft',
      entries: {
        [todayStr]: NOTE_DISTRIBUTED_CONTENT,
      },
    },
    {
      id: 'demo-note-ml',
      title: 'Linear Algebra & Attention',
      entries: {
        [yesterdayStr]: NOTE_ML_MATH_CONTENT,
      },
    },
    {
      id: 'demo-note-playbook',
      title: 'Deep Work Execution Log',
      entries: {
        [todayStr]: NOTE_PLAYBOOK_CONTENT,
      },
    },
  ];

  const roadmaps: Roadmap[] = [
    {
      id: 'demo-rm-math-latex',
      name: 'Math & LaTeX Equations (Instant Preview)',
      targetDate: dateOffsetKey(18),
      nodes: [
        {
          id: 'rm-math-latex-1',
          title: 'Core Calculus, Matrices & Probability Derivations',
          status: 'completed',
          description: NOTE_LATEX_MATH_SHOWCASE,
        },
        {
          id: 'rm-math-latex-2',
          title: 'Fourier Transform & Parseval Theorem',
          status: 'in-progress',
          description: `\\subsection*{Continuous Fourier Transform}
$$\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)\\,e^{-2\\pi i x \\xi}\\,dx, \\qquad \\int_{-\\infty}^{\\infty} |f(x)|^2\\,dx = \\int_{-\\infty}^{\\infty} |\\hat{f}(\\xi)|^2\\,d\\xi$$`,
        },
      ],
    },
    {
      id: 'demo-rm-systems',
      name: 'Distributed Systems & Backend',
      targetDate: dateOffsetKey(14),
      nodes: [
        {
          id: 'rm-sys-1',
          title: 'Storage Engines & LSM Trees',
          status: 'completed',
          description: `\\subsection*{Write Path vs. Read Amplification}
MemTable ($O(\\log n)$ Red-Black / SkipList) absorbs writes sequentially with WAL durability; SSTables flush immutably to disk and merge via leveled compaction.
\\begin{itemize}
  \\item \\textbf{Bloom Filters:} Reject missing keys in $O(k)$ probes ($m/n \\approx 10$ bits/key gives $\\sim 1\\%$ false positive rate).
  \\item \\textbf{Space vs. Write Amplification:} Size-tiered favors write throughput; leveled bounds space overhead to $\\sim 1.11\\times$.
\\end{itemize}`,
        },
        {
          id: 'rm-sys-2',
          title: 'Raft Consensus & Split-Brain Safety',
          status: 'in-progress',
          description: `\\subsection*{Quorums & Fencing Invariants}
Ensure linearizable state transitions under asymmetric partitions using majority quorums $W > \\lfloor N/2 \\rfloor$ and monotonic fencing epochs $e$.
\\begin{verbatim}
// Reject stale writes from deposed leaders
if req.epoch < state.max_seen_epoch:
    reject("stale leader token")
\\end{verbatim}`,
        },
        {
          id: 'rm-sys-3',
          title: 'Distributed Rate Limiting & Backpressure',
          status: 'pending',
          description: `\\subsection*{Token Bucket + Redis Lua Atomicity}
Atomic refill-and-consume script prevents race conditions across stateless API gateways while bounding tail latency via adaptive circuit breakers.`,
        },
      ],
    },
    {
      id: 'demo-rm-dsa',
      name: 'Algorithms & Interview Mastery',
      targetDate: dateOffsetKey(21),
      nodes: [
        {
          id: 'rm-dsa-1',
          title: 'Sliding Window, Prefix Sums & Monotonic Stack',
          status: 'completed',
          description: `\\subsection*{Amortized Linear Guarantees}
Each element enters and leaves a monotonic deque at most once, yielding strict $O(N)$ worst-case complexity for sliding window extrema and next-greater problems.`,
        },
        {
          id: 'rm-dsa-2',
          title: 'Shortest Paths, Topo Sort & Union-Find',
          status: 'in-progress',
          description: `\\subsection*{Graph Selection Matrix}
\\begin{itemize}
  \\item Unweighted shortest path $\\implies$ BFS $O(V + E)$
  \\item Non-negative edge weights $\\implies$ Dijkstra $O((V + E)\\log V)$
  \\item Negative cycles check $\\implies$ Bellman-Ford $O(VE)$
  \\item Dynamic connectivity $\\implies$ Disjoint Set Union $O(\\alpha(N))$
\\end{itemize}`,
        },
        {
          id: 'rm-dsa-3',
          title: 'Dynamic Programming & Bitmask Transitions',
          status: 'pending',
          description: `\\subsection*{Compression Rules}
Translate recursive state memoization directly to bottom-up topological order and reduce memory one dimension when only row $i-1$ is referenced.`,
        },
      ],
    },
    {
      id: 'demo-rm-ml',
      name: 'Applied ML & Transformer Math',
      targetDate: dateOffsetKey(30),
      nodes: [
        {
          id: 'rm-ml-1',
          title: 'SVD, Eigenvalues & Conditioning',
          status: 'completed',
          description: `\\subsection*{Spectral Geometry}
Every real matrix admits $A = U \\Sigma V^\\top$. Condition number $\\kappa(A) = \\sigma_{\\max}/\\sigma_{\\min}$ governs gradient descent convergence speed along ill-conditioned valleys.`,
        },
        {
          id: 'rm-ml-2',
          title: 'Scaled Attention & KV-Cache Scaling',
          status: 'in-progress',
          description: `\\subsection*{Variance Preservation}
Dividing logits by $\\sqrt{d_k}$ keeps pre-softmax variance at $O(1)$ regardless of width:
$$\\operatorname{Var}\\!\\left(\\frac{q \\cdot k}{\\sqrt{d_k}}\\right) = 1$$`,
        },
      ],
    },
    {
      id: 'demo-rm-launch',
      name: 'GrindBoard Full-Stack Launch',
      targetDate: dateOffsetKey(10),
      nodes: [
        {
          id: 'rm-ln-1',
          title: 'Offline-First Store Hydration & Diff Sync',
          status: 'completed',
          description: `\\subsection*{Zero-Latency Persistence}
Local updates apply immediately at 0ms latency while payload hashing prevents redundant cloud writes during remote hydration.`,
        },
        {
          id: 'rm-ln-2',
          title: 'Native Win32 WorkerW Wallpaper & Overlays',
          status: 'in-progress',
          description: `\\subsection*{Click-Through & Occlusion Auto-Pause}
Floating desktop pills use hit-tested transparency and pause heavy video loops whenever maximized apps cover the desktop.`,
        },
      ],
    },
  ];

  const dashboardState = {
    isDemoMode: true,
    demoDisplayName: displayName,
    demoExpiresAt,
    wallpaper: '/wallpapers/naruto.webp',
    bgIndex: 1,
    peekModeWallpaper: '/wallpapers/defaultWallpaper2.jpeg',
    panicWallpaperSwitch: true,
    customDesktopWallpapers: ['/wallpapers/naruto.webp', '/wallpapers/defaultWallpaper2.jpeg'],
    customMobileWallpapers: ['/wallpapers/defaultWallpaper2.jpeg'],
    activeDesktopCustomIndex: 0,
    activeMobileCustomIndex: 0,
    history,
    dailyTimes,
    deadlines,
    countdowns,
    grindTargets,
    roadmaps,
    grindBotSkin: companionSkin,
    grindBotAutoOpen: 'off',
    grindBotLocked: false,
    grindBotDailyFocusGoalMins: 240,
    idleOverlayEnabled: false,
    grindBotIdleNudgeEnabled: false,
    timerCompleteQuoteEnabled: false,
    intervalQuoteEnabled: false,
    enableAlarmSound: true,
    hasSeenOnboarding: false,
    timetableGrid: DEMO_TIMETABLE_GRID,
    theme: 'dark',
    notesThemeOverride: 'light',
    timetableThemeOverride: 'light',
    isHidden: false,
    isPanicHidden: false,
    timerEndAt: null,
    timerPausedLeft: null,
    stopwatchStartTime: null,
  };

  return {
    displayName,
    companionSkin,
    demoExpiresAt,
    todayStr,
    dashboardState,
    tasksState: {
      tasks,
      tomorrowTasks: [],
      tasksDate: todayStr,
      taskGroupNames: ['Core Tasks', 'Daily Routine', 'Milestones'],
      lastModified: now,
    },
    notesState: {
      notes,
      activeNoteId: notes[0].id,
      lastModified: now,
    },
    timetableState: {
      timetableGrid: DEMO_TIMETABLE_GRID,
      timetableColors: {},
      weekdayTimes: [
        '09:00 AM',
        '10:00 AM',
        '11:00 AM',
        '12:00 PM',
        '01:00 PM',
        '02:00 PM',
        '03:00 PM',
        '04:00 PM',
        '05:00 PM',
      ],
      weekendTimes: ['10:00 AM', '11:00 AM', '12:00 PM', '01:00 PM', '02:00 PM'],
      timetableStartTime: 540,
      timetableWeekendStartTime: 600,
      useTimetableRange: true,
      timetableCategories: [],
    },
    settingsState: {
      wallpaper: '/wallpapers/naruto.webp',
      theme: 'dark',
      hideConfig: {},
      customDesktopWallpapers: ['/wallpapers/naruto.webp', '/wallpapers/defaultWallpaper2.jpeg'],
      lastModified: now,
    },
  };
}

/**
 * Seeds an isolated ephemeral demo sandbox in sessionStorage without ever modifying
 * real user localStorage or touching MongoDB.
 */
export function launchDemoSession(
  rawDisplayName: string,
  companionSkin: GrindCompanionSkin,
): DemoWorkspaceSeed {
  clearDemoSessionStorage();
  const seed = createDemoWorkspace(rawDisplayName, companionSkin);

  if (typeof window !== 'undefined') {
    setDemoSessionMeta({
      isDemoMode: true,
      demoDisplayName: seed.displayName,
      demoCompanionSkin: seed.companionSkin,
      demoExpiresAt: seed.demoExpiresAt,
      startedAt: Date.now(),
    });

    try {
      window.sessionStorage.setItem(
        DEMO_STORAGE_KEYS.dashboard,
        JSON.stringify({ version: 2, state: seed.dashboardState }),
      );
      window.sessionStorage.setItem(
        DEMO_STORAGE_KEYS.tasks,
        JSON.stringify({ version: 0, state: seed.tasksState }),
      );
      window.sessionStorage.setItem(
        DEMO_STORAGE_KEYS.notes,
        JSON.stringify({ version: 0, state: seed.notesState }),
      );
      window.sessionStorage.setItem(
        DEMO_STORAGE_KEYS.timetable,
        JSON.stringify({ version: 0, state: seed.timetableState }),
      );
      window.sessionStorage.setItem(
        DEMO_STORAGE_KEYS.settings,
        JSON.stringify({ version: 0, state: seed.settingsState }),
      );
      window.sessionStorage.setItem(DEMO_INSTANT_FLAG_KEY, '1');
      window.sessionStorage.setItem(DEMO_TOUR_PENDING_KEY, '1');
    } catch {
      /* ignore storage failures */
    }
  }

  return seed;
}
