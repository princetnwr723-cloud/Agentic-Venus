import { b, type BuddyDef } from "@/lib/buddy-kit";

// "Coworker" buddies: the glossy 3D cubes with a dark visor, in the style of a modern AI-workspace.
// Every one takes ANY colour (top = lighter, left = main, right = darker), so they work in Night and Light mode.

const CUBE =
  `<path d="M12 38 L50 56 L50 90 L12 72Z" fill="@c" stroke="@c" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 56 L88 38 L88 72 L50 90Z" fill="@d" stroke="@d" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 20 L88 38 L50 56 L12 38Z" fill="@l" stroke="@l" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M30 36 L48 28" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>` +
  `<path d="M18 55 L46 68 L46 80 L18 67Z" fill="@k" stroke="@k" stroke-width="3" stroke-linejoin="round"/>`;

const SLAB =
  `<path d="M10 50 L50 66 L50 84 L10 68Z" fill="@c" stroke="@c" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 66 L90 50 L90 68 L50 84Z" fill="@d" stroke="@d" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 34 L90 50 L50 66 L10 50Z" fill="@l" stroke="@l" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M28 48 L46 41" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>` +
  `<path d="M15 56 L45 68 L45 78 L15 66Z" fill="@k" stroke="@k" stroke-width="3" stroke-linejoin="round"/>`;

const TOWER =
  `<path d="M16 28 L50 44 L50 92 L16 76Z" fill="@c" stroke="@c" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 44 L84 28 L84 76 L50 92Z" fill="@d" stroke="@d" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M50 12 L84 28 L50 44 L16 28Z" fill="@l" stroke="@l" stroke-width="6" stroke-linejoin="round"/>` +
  `<path d="M30 26 L46 19" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>` +
  `<path d="M21 42 L45 53 L45 64 L21 53Z" fill="@k" stroke="@k" stroke-width="3" stroke-linejoin="round"/>`;

const ORB =
  `<circle cx="50" cy="52" r="38" fill="@d"/>` +
  `<circle cx="47" cy="48" r="36" fill="@c"/>` +
  `<ellipse cx="38" cy="30" rx="17" ry="9" transform="rotate(-24 38 30)" fill="#fff" opacity=".28"/>` +
  `<rect x="20" y="38" width="60" height="26" rx="13" fill="@k"/>`;

const VISOR =
  `<rect x="10" y="12" width="80" height="78" rx="24" fill="@d"/>` +
  `<rect x="10" y="8" width="80" height="78" rx="24" fill="@c"/>` +
  `<path d="M20 22 Q50 8 80 22" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" opacity=".35"/>` +
  `<rect x="22" y="36" width="56" height="28" rx="14" fill="@k"/>`;

const cube = (id: string, name: string, hex: string, tags: string, motion: BuddyDef["motion"] = "bob") =>
  b(id, name, hex, [32, 67.5, 14, 0.75], CUBE, { ink: "#ffffff", blush: false, motion, tags: `coworker cube 3d ${tags}` });

const slab = (id: string, name: string, hex: string, tags: string) =>
  b(id, name, hex, [30, 67, 12, 0.65], SLAB, { ink: "#ffffff", blush: false, tags: `coworker slab chip 3d ${tags}` });

export const COWORKERS: BuddyDef[] = [
  cube("cw-orange", "Cube · orange", "#f5a524", "sales rep amber gold"),
  cube("cw-violet", "Cube · violet", "#7c4dff", "analyst marketing purple", "float"),
  cube("cw-blue", "Cube · blue", "#2f6df6", "content marketer"),
  cube("cw-pink", "Cube · pink", "#e6338f", "support customer magenta", "hop"),
  cube("cw-indigo", "Cube · indigo", "#4f46e5", "revenue analyst"),
  cube("cw-mint", "Cube · mint", "#1fb99a", "ops admin green teal", "sway"),
  cube("cw-red", "Cube · red", "#ef4444", "alert security"),
  cube("cw-sky", "Cube · sky", "#38bdf8", "research"),
  slab("cw-slab-violet", "Slab · violet", "#8b5cf6", "community manager"),
  slab("cw-slab-orange", "Slab · orange", "#fb923c", "builder"),
  slab("cw-slab-teal", "Slab · teal", "#14b8a6", "finance"),
  b("cw-tower", "Tower", "#6366f1", [33, 53, 12, 0.7], TOWER, { ink: "#ffffff", blush: false, tags: "coworker tower tall 3d database" }),
  b("cw-orb", "Chief orb", "#7c6cff", [50, 51, 18, 0.95], ORB, { ink: "#ffffff", blush: false, motion: "float", tags: "coworker chief of staff orb ball boss" }),
  b("cw-visor", "Visor tile", "#5b4cf5", [50, 50, 16, 0.85], VISOR, { ink: "#ffffff", blush: false, tags: "coworker app icon tile logo visor" }),
];
