// Grainy mesh-gradient art for Marketplace cards and landing tiles. Pure: the same seed always gives the same picture,
// so a listing keeps its look everywhere (landing page, Marketplace, detail window). No images are downloaded.

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Hue sets that look good together (vivid, not muddy). Each row = four hues for the four colour blobs. */
const SETS: number[][] = [
  [330, 22, 300, 350],   // pink / orange / magenta
  [175, 140, 205, 120],  // teal / green / cyan
  [265, 225, 300, 320],  // violet / blue / magenta
  [200, 160, 250, 180],  // sky / mint / indigo
  [45, 20, 340, 60],     // amber / coral / rose
  [140, 95, 175, 60],    // green / lime / teal
  [285, 330, 20, 255],   // purple / pink / orange
  [215, 190, 265, 240],  // blue / cyan / violet
];

/** A CSS `background` value (several radial gradients over a base colour). */
export function gradientArt(seed: string): string {
  const h = hashStr(seed);
  const set = SETS[h % SETS.length];
  const j = (n: number) => ((h >>> n) % 17) - 8; // small per-seed shift so two cards never match exactly
  const [a, b, c, d] = set.map((x, i) => (x + j(i * 3 + 1) + 360) % 360);
  const px = (n: number, lo: number, hi: number) => lo + ((h >>> n) % (hi - lo + 1));
  const x1 = px(2, 5, 30), y1 = px(5, 5, 35);
  const x2 = px(7, 65, 95), y2 = px(9, 5, 40);
  const x3 = px(11, 60, 95), y3 = px(13, 60, 95);
  const x4 = px(15, 5, 40), y4 = px(17, 60, 95);
  const dark = (h >>> 4) % 2 === 0 ? `${px(19, 10, 40)}% ${px(21, 70, 95)}%` : `${px(19, 60, 90)}% ${px(21, 5, 30)}%`;
  return [
    `radial-gradient(38% 34% at ${dark}, hsl(${d} 70% 14% / 0.95), transparent 72%)`,
    `radial-gradient(70% 62% at ${x1}% ${y1}%, hsl(${a} 92% 62%), transparent 72%)`,
    `radial-gradient(66% 62% at ${x2}% ${y2}%, hsl(${b} 92% 60%), transparent 72%)`,
    `radial-gradient(74% 70% at ${x3}% ${y3}%, hsl(${c} 90% 58%), transparent 74%)`,
    `radial-gradient(70% 60% at ${x4}% ${y4}%, hsl(${d} 90% 62%), transparent 72%)`,
    `linear-gradient(135deg, hsl(${b} 85% 55%), hsl(${c} 85% 52%))`,
  ].join(", ");
}

/** The soft white tile colour behind an app logo (logos are drawn for white backgrounds). */
export const LOGO_TILE = "#ffffff";
