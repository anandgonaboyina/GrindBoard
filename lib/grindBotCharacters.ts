import type { GrindCompanionSkin } from '@/store/dashboardStore/types';
import type { GrindBotMood } from './grindBotEngine';

export type CompanionMotionType =
  | 'float'
  | 'youth'
  | 'zap'
  | 'flutter'
  | 'flash'
  | 'spin'
  | 'calm';

export type CompanionAuraEffect =
  | 'rasengan'
  | 'chidori'
  | 'flash'
  | 'chains'
  | 'heal'
  | 'susanoo'
  | 'crows'
  | 'petals'
  | 'gates'
  | 'leaf'
  | 'sage'
  | 'butterfly'
  | 'lightning'
  | 'beast'
  | 'demon'
  | 'burst'
  | 'system';

export const CHARACTER_AURA_MAP: Record<GrindCompanionSkin, CompanionAuraEffect> = {
  custom: 'system',
  orb: 'system',
  naruto: 'rasengan',
  kakashi: 'chidori',
  minato: 'flash',
  kushina: 'chains',
  rin: 'heal',
  madara: 'susanoo',
  itachi: 'crows',
  sasuke: 'chidori',
  sakura: 'petals',
  rocklee: 'gates',
  guy: 'gates',
  hashirama: 'leaf',
  jiraiya: 'sage',
  tsunade: 'heal',
  shinobu: 'butterfly',
  zenitsu: 'lightning',
  inosuke: 'beast',
  nezuko: 'demon',
  pikachu: 'lightning',
  eevee: 'petals',
  valt: 'burst',
};

export const READY_COMPANION_IDS = new Set<GrindCompanionSkin>([
  'orb',
  'naruto',
  'kakashi',
  'minato',
  'kushina',
  'rin',
  'madara',
  'itachi',
  'sasuke',
  'sakura',
  'rocklee',
  'guy',
  'hashirama',
  'jiraiya',
  'tsunade',
  'shinobu',
  'zenitsu',
  'inosuke',
  'nezuko',
  'pikachu',
  'eevee',
  'valt',
]);

export const CUSTOM_COMPANION_META = {
  id: 'custom' as GrindCompanionSkin,
  name: 'Custom Companion',
  series: 'Pro Custom',
  tag: 'Transparent PNG',
  image: '/companions/orb.png',
  accentHex: '#38bdf8',
  glowRgba: 'rgba(56, 189, 248, 0.58)',
  motion: 'float' as CompanionMotionType,
  badgeIcon: '✦',
  tickerPrefix: 'Custom!',
  moodLines: {
    proud: 'All targets cleared! Looking sharp today.',
    focused: 'Locked in beside your active timer.',
    nudge: 'Ready when you are — kick off a 25m sprint.',
    urgent: 'Focus check: tackle your top priority quest now!',
  },
  auraEffect: 'system' as CompanionAuraEffect,
  available: true,
};

export interface CompanionCharacterMeta {
  id: GrindCompanionSkin;
  name: string;
  series: string;
  tag: string;
  image: string;
  accentHex: string;
  glowRgba: string;
  motion: CompanionMotionType;
  badgeIcon: string;
  moodLines: Record<GrindBotMood, string>;
  tickerPrefix: string;
}

const RAW_GRINDBOT_CHARACTERS: CompanionCharacterMeta[] = [
  {
    id: 'orb',
    name: 'System Hunter',
    series: 'Universal',
    tag: 'Universal Hero',
    image: '/companions/orb.png',
    accentHex: '#38bdf8',
    glowRgba: 'rgba(56, 189, 248, 0.55)',
    motion: 'float',
    badgeIcon: '⚔️',
    tickerPrefix: 'System',
    moodLines: {
      proud: '[SYSTEM CLEAR] Every quest completed today! Your discipline aura is glowing.',
      focused: 'Steady focus aura active. Lock onto the spotlight quest and beat yesterday!',
      nudge: '0m logged so far — ignite the focus timer and claim your first sprint.',
      urgent: 'Pending quests stacking up! Knock out just one 25m sprint right now.',
    },
  },
  {
    id: 'naruto',
    name: 'Naruto (Classic)',
    series: 'Naruto',
    tag: 'Genin',
    image: '/companions/naruto.png',
    accentHex: '#fb923c',
    glowRgba: 'rgba(251, 146, 60, 0.55)',
    motion: 'youth',
    badgeIcon: '🍥',
    tickerPrefix: 'Believe it!',
    moodLines: {
      proud: "Believe it!! We cleared everything today — that's my Ninja Way!",
      focused: "Yeah! Keep charging that focus chakra, don't back down now!",
      nudge: "Hey! Zero minutes?! Come on, I'm not letting you slack — start the timer!",
      urgent: 'No excuses! Shadow Clone focus mode — finish the next quest right now!',
    },
  },
  {
    id: 'kakashi',
    name: 'Kakashi',
    series: 'Naruto',
    tag: 'Copy Ninja',
    image: '/companions/kakashi.png',
    accentHex: '#94a3b8',
    glowRgba: 'rgba(148, 163, 184, 0.55)',
    motion: 'calm',
    badgeIcon: '⚡',
    tickerPrefix: 'Yo',
    moodLines: {
      proud: 'Not bad at all. Clean execution — take a well-earned breather.',
      focused: 'Good pace. Focus on precision over rushing through targets.',
      nudge: 'Yo. Looks like the timer is still at zero. Shall we warm up for 25 minutes?',
      urgent: 'Time is slipping away. Stop procrastinating and clear that spotlight target.',
    },
  },
  {
    id: 'minato',
    name: 'Minato',
    series: 'Naruto',
    tag: 'Yellow Flash',
    image: '/companions/minato.png',
    accentHex: '#facc15',
    glowRgba: 'rgba(250, 204, 21, 0.55)',
    motion: 'flash',
    badgeIcon: '⚜️',
    tickerPrefix: 'Flash',
    moodLines: {
      proud: 'Swift as the Yellow Flash! Every single target finished ahead of pace.',
      focused: 'Marking each goal cleanly — keep flashing forward minute by minute.',
      nudge: 'Let us throw our first kunai onto the board — start a 25m focus session!',
      urgent: 'In a tight spot, speed and clarity win. Hit Focus on the #1 quest now.',
    },
  },
  {
    id: 'kushina',
    name: 'Kushina',
    series: 'Naruto',
    tag: 'Red Habanero',
    image: '/companions/kushina.png',
    accentHex: '#f43f5e',
    glowRgba: 'rgba(244, 63, 94, 0.55)',
    motion: 'youth',
    badgeIcon: '🌶️',
    tickerPrefix: 'Ya know!',
    moodLines: {
      proud: "Look at you go, ya know! You crushed every single plan today — I'm proud!",
      focused: 'Keep that fiery spirit burning bright, you are doing amazing!',
      nudge: "Don't just stare at the screen with 0m logged — get moving right now, ya know!",
      urgent: "Hey! Finish those pending quests before I lose my temper, ya know!!",
    },
  },
  {
    id: 'rin',
    name: 'Rin',
    series: 'Naruto',
    tag: 'Support',
    image: '/companions/rin.png',
    accentHex: '#c084fc',
    glowRgba: 'rgba(192, 132, 252, 0.55)',
    motion: 'float',
    badgeIcon: '💜',
    tickerPrefix: 'Cheering',
    moodLines: {
      proud: "You did it! I knew you'd finish everything cleanly today.",
      focused: "I'm watching over your streak — keep going steadily, step by step!",
      nudge: "Take a calm breath and start your first focus timer — I'll cheer you on!",
      urgent: "Let's tackle just one small quest first so your day feels lighter.",
    },
  },
  {
    id: 'madara',
    name: 'Madara',
    series: 'Naruto',
    tag: 'Ghost Uchiha',
    image: '/companions/madara.png',
    accentHex: '#ef4444',
    glowRgba: 'rgba(239, 68, 68, 0.6)',
    motion: 'calm',
    badgeIcon: '👁️',
    tickerPrefix: 'Uchiha',
    moodLines: {
      proud: 'Adequate. You have proven worthy of standing atop today’s leaderboard.',
      focused: 'True focus admits no distraction. Maintain this intensity.',
      nudge: 'Do not disappoint me with 0 minutes. Show me your real focus power.',
      urgent: 'Weakness is leaving quests unfinished. Crush every remaining target now.',
    },
  },
  {
    id: 'itachi',
    name: 'Itachi',
    series: 'Naruto',
    tag: 'Anbu',
    image: '/companions/itachi.png',
    accentHex: '#dc2626',
    glowRgba: 'rgba(220, 38, 38, 0.55)',
    motion: 'calm',
    badgeIcon: '🪶',
    tickerPrefix: 'Calm',
    moodLines: {
      proud: 'Composure and sacrifice lead to mastery. Every duty is fulfilled today.',
      focused: 'Keep your eyes sharp and steady. Do not let illusions break your flow.',
      nudge: 'Hesitation wastes time. Begin your focus block quietly and decisively.',
      urgent: 'Every minute left unspent weighs on tomorrow. Clear your quests cleanly.',
    },
  },
  {
    id: 'sasuke',
    name: 'Sasuke (Classic)',
    series: 'Naruto',
    tag: 'Genin',
    image: '/companions/sasuke.png',
    accentHex: '#6366f1',
    glowRgba: 'rgba(99, 102, 241, 0.55)',
    motion: 'calm',
    badgeIcon: '🔥',
    tickerPrefix: 'Rival',
    moodLines: {
      proud: 'Hmph... not bad. Still, don’t slack off tomorrow.',
      focused: 'Keep climbing. I am aiming for Rank #1 — stay sharp.',
      nudge: '0 minutes? You won’t beat your rival moving like that. Start now.',
      urgent: 'Tch. Too many pending targets left. Finish them before midnight.',
    },
  },
  {
    id: 'sakura',
    name: 'Sakura (Classic)',
    series: 'Naruto',
    tag: 'Cha!',
    image: '/companions/sakura.png',
    accentHex: '#ec4899',
    glowRgba: 'rgba(236, 72, 153, 0.55)',
    motion: 'youth',
    badgeIcon: '🌸',
    tickerPrefix: 'Cha!',
    moodLines: {
      proud: 'Cha!! Perfect score today — every single study target is done!',
      focused: 'Smart planning + solid focus hours — keep crushing it!',
      nudge: 'Hey! Open your notes and hit Start Focus — zero minutes won’t cut it!',
      urgent: 'Don’t leave all those revisions waiting! Smash one right now — CHA!',
    },
  },
  {
    id: 'rocklee',
    name: 'Rock Lee',
    series: 'Naruto',
    tag: 'Hard Work',
    image: '/companions/rocklee.png',
    accentHex: '#22c55e',
    glowRgba: 'rgba(34, 197, 94, 0.55)',
    motion: 'youth',
    badgeIcon: '💚',
    tickerPrefix: 'Youth!',
    moodLines: {
      proud: '1,000 SQUATS OF FOCUS COMPLETE!! Genius of Hard Work triumphs today!',
      focused: 'Open the Gates of Focus!! Effort always beats talent!',
      nudge: 'If I miss 1 sprint, I do 500 reps! Let us start the timer right now!!',
      urgent: 'NOW is the moment Youth burns brightest!! Clear these quests immediately!',
    },
  },
  {
    id: 'guy',
    name: 'Guy Sensei',
    series: 'Naruto',
    tag: 'Springtime',
    image: '/companions/guy.png',
    accentHex: '#10b981',
    glowRgba: 'rgba(16, 185, 129, 0.6)',
    motion: 'youth',
    badgeIcon: '👍',
    tickerPrefix: 'Nice Guy!',
    moodLines: {
      proud: 'MAGNIFICENT!! The Springtime of Youth shines at full brightness today! *sparkle*',
      focused: 'Keep pumping those focus hours — I believe in you 1000%, my student!',
      nudge: 'A true warrior never sits at 0m! Give me a sparkling thumbs-up & start!',
      urgent: 'Unleash the Dynamic Focus Entry!! Conquer every quest before sunset!',
    },
  },
  {
    id: 'hashirama',
    name: 'Hashirama',
    series: 'Naruto',
    tag: 'First Hokage',
    image: '/companions/hashirama.png',
    accentHex: '#16a34a',
    glowRgba: 'rgba(22, 163, 74, 0.55)',
    motion: 'float',
    badgeIcon: '🌿',
    tickerPrefix: 'Hokage',
    moodLines: {
      proud: 'Haha! Truly wonderful discipline! Your consistency grows like a mighty forest.',
      focused: 'Roots go deep when you focus daily — stay steady and strong!',
      nudge: 'Come on, let’s plant the first seed of focus today with one 25m sprint!',
      urgent: 'Don’t worry about the whole mountain — focus steadily on one target first!',
    },
  },
  {
    id: 'jiraiya',
    name: 'Jiraiya',
    series: 'Naruto',
    tag: 'Toad Sage',
    image: '/companions/jiraiya.png',
    accentHex: '#dc2626',
    glowRgba: 'rgba(220, 38, 38, 0.58)',
    motion: 'youth',
    badgeIcon: '🐸',
    tickerPrefix: 'Toad Sage!',
    moodLines: {
      proud: 'HAHAHA!! That’s the spirit of a true shinobi author! Every quest conquered, dattebayo!',
      focused: 'Entering Sage Mode — stillness of mind, unstoppable focus power!',
      nudge: 'Oi oi! Even a Toad Sage needs ink on the page — start your first 25m quest!',
      urgent: 'No peeking at distractions! Summon Chief Toad discipline and clear that top quest!',
    },
  },
  {
    id: 'tsunade',
    name: 'Tsunade',
    series: 'Naruto',
    tag: 'Fifth Hokage',
    image: '/companions/tsunade.png',
    accentHex: '#84cc16',
    glowRgba: 'rgba(132, 204, 22, 0.55)',
    motion: 'calm',
    badgeIcon: '💎',
    tickerPrefix: 'Boss',
    moodLines: {
      proud: 'Now that’s what a top contender looks like! Clean sweep today.',
      focused: 'Steady focus wins high-stakes battles — keep pushing those hours.',
      nudge: 'Don’t bet on luck when you have 0m logged! Put real focus on the board.',
      urgent: 'Stop stalling and crush that top quest with one clean blow!',
    },
  },
  {
    id: 'shinobu',
    name: 'Shinobu Kocho',
    series: 'Demon Slayer',
    tag: 'Insect Hashira',
    image: '/companions/shinobu.png',
    accentHex: '#a855f7',
    glowRgba: 'rgba(168, 85, 247, 0.55)',
    motion: 'flutter',
    badgeIcon: '🦋',
    tickerPrefix: 'Ara ara~',
    moodLines: {
      proud: 'Moshi moshi~ Every single task completed so gracefully. Well done!',
      focused: 'Floating swiftly like a butterfly — keep that gentle, lethal precision.',
      nudge: 'Ara ara~ Zero focus minutes today? Leaving work undone isn’t very nice~',
      urgent: 'Tick-tock~ Let us finish your remaining quests before things get painful~',
    },
  },
  {
    id: 'zenitsu',
    name: 'Zenitsu',
    series: 'Demon Slayer',
    tag: 'Thunder',
    image: '/companions/zenitsu.png',
    accentHex: '#eab308',
    glowRgba: 'rgba(234, 179, 8, 0.6)',
    motion: 'zap',
    badgeIcon: '⚡',
    tickerPrefix: 'Thunder!',
    moodLines: {
      proud: 'W-WE ACTUALLY DID IT?! Everything is cleared!! I’m so relieved!!',
      focused: 'Thunder Breathing: First Form — LOCKED IN!! *lightning crackle*',
      nudge: 'Eeeek!! Still at 0m?! Please start a short 25m timer before we fall behind!!',
      urgent: 'AAAAH SO MANY QUESTS!! Focus on just ONE thing — Thunderclap & Flash!!',
    },
  },
  {
    id: 'inosuke',
    name: 'Inosuke',
    series: 'Demon Slayer',
    tag: 'Beast King',
    image: '/companions/inosuke.png',
    accentHex: '#38bdf8',
    glowRgba: 'rgba(56, 189, 248, 0.55)',
    motion: 'youth',
    badgeIcon: '🐗',
    tickerPrefix: 'Hahahaha!',
    moodLines: {
      proud: 'HAHAHA!! LORD INOSUKE DEFEATED EVERY QUEST TODAY!! BOW BEFORE MY RANK!!',
      focused: 'CHARGE STRAIGHT AHEAD!! Beast Breathing focus rampage!!',
      nudge: 'HEY! WHY IS THAT CLOCK AT ZERO?! FIGHT THIS QUEST RIGHT NOW!!',
      urgent: 'MORE TARGETS TO SMASH?! BRING IT ON!! HIT FOCUS AND ATTACK!!',
    },
  },
  {
    id: 'nezuko',
    name: 'Cute Nezuko',
    series: 'Demon Slayer',
    tag: 'Mmph!',
    image: '/companions/nezuko.png',
    accentHex: '#f472b6',
    glowRgba: 'rgba(244, 114, 182, 0.55)',
    motion: 'float',
    badgeIcon: '🎋',
    tickerPrefix: 'Mmph! 🌸',
    moodLines: {
      proud: 'Mmph~ ✨ *happy head-pat bounce!* Every single target is complete!',
      focused: 'Mmph! *determined sparkle* — cheering happily beside your focus timer!',
      nudge: 'Mmm... *gently tugs your sleeve* — ready to start your first 25m sprint?',
      urgent: 'Mmph!! *puffs cheeks with pink flame* — let’s clear one quest together!',
    },
  },
  {
    id: 'pikachu',
    name: 'Pikachu',
    series: 'Pokémon',
    tag: 'Electric',
    image: '/companions/pikachu.png',
    accentHex: '#facc15',
    glowRgba: 'rgba(250, 204, 21, 0.65)',
    motion: 'zap',
    badgeIcon: '⚡',
    tickerPrefix: 'Pika!',
    moodLines: {
      proud: 'Pikachu!! ⚡ *happy electric sparkles!* All goals shocked & cleared today!',
      focused: 'Pika-pi! *cheeks sparking bright* — charging super-effective focus hours!',
      nudge: 'Pika...? *tilts ears* Zero voltage today — plug in the timer for 25m!',
      urgent: 'PIKA-CHUUU!! ⚡ Time for a Thunderbolt sprint on the remaining targets!',
    },
  },
  {
    id: 'eevee',
    name: 'Eevee',
    series: 'Pokémon',
    tag: 'Adapt',
    image: '/companions/eevee.png',
    accentHex: '#d97706',
    glowRgba: 'rgba(217, 119, 6, 0.55)',
    motion: 'float',
    badgeIcon: '🦊',
    tickerPrefix: 'Vee!',
    moodLines: {
      proud: 'Eevui!! ✨ *happy tail wag!* Your study evolution leveled up today!',
      focused: 'Vee-vee! Soft steady focus — every 5m block makes you stronger!',
      nudge: 'Eevui~ *perks fluffy ears* Let’s begin our first cozy focus quest!',
      urgent: 'Vee! *paws eagerly at spotlight target* Let’s finish these quests together!',
    },
  },
  {
    id: 'valt',
    name: 'Valt Aoi',
    series: 'Beyblade Burst',
    tag: 'Valkyrie',
    image: '/companions/valt.png',
    accentHex: '#3b82f6',
    glowRgba: 'rgba(59, 130, 246, 0.6)',
    motion: 'spin',
    badgeIcon: '🌀',
    tickerPrefix: 'Let it Rip!',
    moodLines: {
      proud: 'YEAHHH!! BURST FINISH!! Every quest conquered — champion focus today!!',
      focused: 'Keep spinning at top speed! Rush Launch into the #1 focus rank!',
      nudge: '3... 2... 1... LET IT RIP!! Start your first 25m focus launch right now!',
      urgent: 'Don’t stop spinning now!! One mega Rush Launch finishes these targets!',
    },
  },
];

export const GRINDBOT_CHARACTERS = RAW_GRINDBOT_CHARACTERS.map((char) => ({
  ...char,
  auraEffect: CHARACTER_AURA_MAP[char.id] || 'system',
  available: READY_COMPANION_IDS.has(char.id),
}));

export const AVAILABLE_GRINDBOT_CHARACTERS = GRINDBOT_CHARACTERS.filter((c) => c.available);
export const PENDING_QUOTA_CHARACTERS = GRINDBOT_CHARACTERS.filter((c) => !c.available);

export function getCompanionMeta(skin: GrindCompanionSkin | string | undefined) {
  if (skin === 'custom') return CUSTOM_COMPANION_META;
  return AVAILABLE_GRINDBOT_CHARACTERS.find((c) => c.id === skin) || AVAILABLE_GRINDBOT_CHARACTERS[0];
}
