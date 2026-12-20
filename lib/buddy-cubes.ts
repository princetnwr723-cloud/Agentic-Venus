import { b, type BuddyDef, type BuddyGroup, type BuddyMotion } from "@/lib/buddy-kit";

// Fuzzy plush buddies. Each one is a real picture (public/buddies/<shape>[-<colour>].webp, background removed) and the
// colour variants are pre-made recolours of it, so the fur, the glasses and the eyes look exactly like the originals.
// Motion, states and badges are drawn on top (see lib/buddies.ts and components/buddy.css).

type Shape = {
  key: string;
  name: string;
  group: BuddyGroup;
  tags: string;
  /** the colour of the original picture */
  hex: string;
  motion: BuddyMotion;
  /** where the eyes are (only used for the Blocked brows and the badges) */
  eyes: [number, number, number, number?];
};

export const SHAPES: Shape[] = [
  { key: "ears", name: "Teddy square", group: "squares", tags: "square cube ears glasses teddy", hex: "#1fb5ac", motion: "squish", eyes: [50, 52, 36, 1.1] },
  { key: "tile", name: "Plush tile", group: "squares", tags: "square cube tile oval eyes", hex: "#1fc9d6", motion: "jelly", eyes: [50, 52, 30, 1.1] },
  { key: "goggles", name: "Goggle cloud", group: "clouds", tags: "cloud goggles sky pilot", hex: "#4a90e2", motion: "puff", eyes: [50, 60, 34, 1] },
  { key: "shades", name: "Cool cloud", group: "clouds", tags: "cloud sunglasses shades cool", hex: "#b79be0", motion: "drift", eyes: [50, 60, 34, 1] },
  { key: "puff", name: "Happy cloud", group: "clouds", tags: "cloud smile feet happy", hex: "#2f9bf0", motion: "bounce", eyes: [50, 52, 30, 0.8] },
  { key: "googly", name: "Googly cloud", group: "clouds", tags: "cloud googly eyes fuzzy", hex: "#b8a4ea", motion: "sway", eyes: [50, 50, 26, 1] },
  { key: "daisy", name: "Goggle flower", group: "flowers", tags: "flower daisy petals goggles", hex: "#f59e1b", motion: "bloom", eyes: [50, 52, 22, 0.8] },
  { key: "felt", name: "Felt flower", group: "flowers", tags: "flower felt petals dots", hex: "#ff8c1a", motion: "jelly", eyes: [50, 50, 22, 0.9] },
  { key: "hexeyes", name: "Big-eye hexagon", group: "hexagons", tags: "hexagon big eyes smile", hex: "#8e5be0", motion: "squish", eyes: [50, 48, 32, 1.2] },
  { key: "hexbuttons", name: "Button hexagon", group: "hexagons", tags: "hexagon button eyes tall", hex: "#7a3fe0", motion: "puff", eyes: [50, 48, 30, 1.2] },
  { key: "specs", name: "Round-glasses triangle", group: "triangles", tags: "triangle glasses round nerd", hex: "#f6c915", motion: "bounce", eyes: [50, 58, 34, 1] },
  { key: "drop", name: "Gumdrop", group: "triangles", tags: "triangle gumdrop candy dots", hex: "#f6c915", motion: "drift", eyes: [50, 58, 26, 1.1] },
];

/** the colour variants that exist for every shape (see /public/buddies) */
export const VARIANTS: [string, string][] = [
  ["teal", "#1fb5ac"],
  ["sky", "#3b9cf0"],
  ["orange", "#f59e1b"],
  ["lilac", "#b49be8"],
  ["purple", "#8a4fe0"],
  ["sun", "#f6c915"],
  ["pink", "#ff6fa8"],
  ["green", "#4cc97a"],
  ["red", "#ef5350"],
];

export type CubeBuddy = BuddyDef & { group: BuddyGroup };

function mk(id: string, s: Shape, hex: string, name: string): CubeBuddy {
  const def = b(id, name, hex, s.eyes, "", {
    ink: "#ffffff",
    blush: false,
    motion: s.motion as BuddyMotion,
    img: s.key,
    tags: `${s.tags} plush fuzzy ${name}`.toLowerCase(),
  });
  return { ...def, group: s.group };
}

/** the original ids stay valid (bots.ts, landing pages and saved avatars use them): each now points at a plush buddy */
const CLASSIC: [string, string, string][] = [
  ["cw-orange", "daisy", "#f5a524"],
  ["cw-violet", "hexeyes", "#7c4dff"],
  ["cw-blue", "goggles", "#2f6df6"],
  ["cw-pink", "puff", "#e6338f"],
  ["cw-indigo", "ears", "#4f46e5"],
  ["cw-mint", "tile", "#1fb99a"],
  ["cw-red", "specs", "#ef4444"],
  ["cw-sky", "puff", "#38bdf8"],
  ["cw-slab-violet", "hexbuttons", "#8b5cf6"],
  ["cw-slab-orange", "felt", "#fb923c"],
  ["cw-slab-teal", "ears", "#14b8a6"],
  ["cw-tower", "drop", "#6366f1"],
  ["cw-orb", "googly", "#7c6cff"],
  ["cw-visor", "shades", "#5b4cf5"],
];

function make(): CubeBuddy[] {
  const out: CubeBuddy[] = [];
  const byKey = (k: string) => {
    const s = SHAPES.find((x) => x.key === k);
    if (!s) throw new Error("missing plush shape " + k);
    return s;
  };
  for (const [id, key, hex] of CLASSIC) out.push(mk(id, byKey(key), hex, byKey(key).name));
  for (const s of SHAPES) {
    out.push(mk(`fz-${s.key}`, s, s.hex, s.name));
    for (const [cn, hex] of VARIANTS) out.push(mk(`fz-${s.key}-${cn}`, s, hex, `${s.name} (${cn})`));
  }
  return out;
}

export const CUBES: CubeBuddy[] = make();
