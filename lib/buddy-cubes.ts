import { b, type BuddyDef, type BuddyFace, type BuddyGroup, type BuddyMotion } from "@/lib/buddy-kit";

// Fuzzy plush buddies: 12 hand-built shapes (square, cloud, flower, hexagon, triangle), each in many colours.
// Every body is drawn as a soft felt toy: a base colour, a round light/shade pass, a short-hair texture and a
// fuzzy edge. Colour tokens (@c main, @d darker, @l lighter, @a @e @f @h @i in-between shades) are swapped for real
// colours at render time (see lib/buddies.ts). @u is a per-buddy-and-colour id so several buddies can share a page.

const f1 = (n: number) => String(+n.toFixed(1));
const INK = "#14131c";

type Built = { svg: string; eyes: [number, number, number, number?] };

/** one plush layer stack for a shape (the shape markup has no fill of its own) */
function plush(shape: string, k: string, defs = true): string {
  const id = `b${k}-@u`;
  const d = defs
    ? `<radialGradient id="g-@u" gradientUnits="userSpaceOnUse" cx="35" cy="28" r="85"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></radialGradient>` +
      `<pattern id="f-@u" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">` +
      `<path d="M1 1.2l.9 2.4M4 .2l.7 2M3.6 4.4l.8 1.6M.2 4.6l.5 1.4" stroke="@l" stroke-width=".7" stroke-linecap="round" fill="none" opacity=".5"/>` +
      `<path d="M2.4 .4l.4 1.2M5 3.2l.5 1.5M1.8 5l.3 .9" stroke="@h" stroke-width=".6" stroke-linecap="round" fill="none" opacity=".35"/></pattern>`
    : "";
  // the fuzzy edge is drawn first and the fill covers its inner half, so no seams show inside joined shapes
  return (
    `<defs>${d}<g id="${id}">${shape}</g></defs>` +
    `<use href="#${id}" fill="none" stroke="@l" stroke-width="5.4" stroke-dasharray=".6 1.7" stroke-linecap="round" opacity=".6"/>` +
    `<use href="#${id}" fill="@c" stroke="@c" stroke-width="2.4" stroke-linejoin="round"/>` +
    `<use href="#${id}" fill="url(#g-@u)"/>` +
    `<use href="#${id}" fill="url(#f-@u)"/>`
  );
}

/** polygon with rounded corners */
function roundPoly(pts: [number, number][], r: number): string {
  const n = pts.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const toward = (a: [number, number], c: [number, number]): [number, number] => {
      const dx = c[0] - a[0];
      const dy = c[1] - a[1];
      const len = Math.hypot(dx, dy);
      return [a[0] + (dx / len) * Math.min(r, len / 2), a[1] + (dy / len) * Math.min(r, len / 2)];
    };
    const a = toward(p1, p0);
    const c = toward(p1, p2);
    d += `${i === 0 ? "M" : "L"}${f1(a[0])} ${f1(a[1])}Q${f1(p1[0])} ${f1(p1[1])} ${f1(c[0])} ${f1(c[1])}`;
  }
  return `<path d="${d}Z"/>`;
}

const circ = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
function petals(n: number, dist: number, r: number, start: number): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    const a = ((start + (360 / n) * i) * Math.PI) / 180;
    out += circ(+(50 + dist * Math.cos(a)).toFixed(1), +(50 + dist * Math.sin(a)).toFixed(1), r);
  }
  return out;
}
const ring = (x: number, y: number, r: number, w = 4.6) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${INK}" stroke-width="${w}"/>`;
const lens = (x: number, y: number, r: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK}"/><ellipse cx="${x - r * 0.35}" cy="${y - r * 0.4}" rx="${r * 0.22}" ry="${r * 0.14}" transform="rotate(-30 ${x - r * 0.35} ${y - r * 0.4})" fill="#fff" opacity=".7"/>`;
const gear = (x: number, y: number, rx: number, ry: number) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx + 4}" ry="${ry + 4}" fill="#2a2833"/><ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${INK}"/><ellipse cx="${x - rx * 0.3}" cy="${y - ry * 0.4}" rx="${rx * 0.25}" ry="${ry * 0.15}" transform="rotate(-28 ${x - rx * 0.3} ${y - ry * 0.4})" fill="#fff" opacity=".6"/>`;

type Shape = {
  key: string;
  name: string;
  group: BuddyGroup;
  tags: string;
  hex: string;
  motion: BuddyMotion;
  face: BuddyFace;
  ink: string;
  smile?: number;
  blush?: boolean;
  build: () => Built;
};

const SHAPES: Shape[] = [
  // ---- squares
  {
    key: "ears", name: "Teddy square", group: "squares", tags: "square cube ears glasses teddy", hex: "#1fb5ac",
    motion: "squish", face: "round", ink: "#ffffff", smile: 77,
    build: () => ({
      svg:
        `<g class="a-ear ob">${plush(circ(22, 26, 9), "e1")}</g><g class="a-ear ob" style="animation-delay:.4s">${plush(circ(78, 26, 9), "e2", false)}</g>` +
        plush(`<rect x="12" y="22" width="76" height="68" rx="21"/>`, "m", false) +
        `<g class="bd-specs">${ring(34, 54, 14)}${ring(66, 54, 14)}<path d="M48 52Q50 49 52 52" stroke="${INK}" stroke-width="4.4" fill="none"/>${lens(34, 54, 11)}${lens(66, 54, 11)}</g>`,
      eyes: [50, 54, 32, 1],
    }),
  },
  {
    key: "tile", name: "Plush tile", group: "squares", tags: "square cube tile oval eyes", hex: "#1fc9d6",
    motion: "jelly", face: "dot", ink: INK,
    build: () => ({ svg: plush(`<rect x="12" y="12" width="76" height="76" rx="25"/>`, "m"), eyes: [50, 52, 28, 1.25] }),
  },
  // ---- clouds
  {
    key: "goggles", name: "Goggle cloud", group: "clouds", tags: "cloud goggles sky pilot", hex: "#4a90e2",
    motion: "puff", face: "round", ink: "#ffffff",
    build: () => ({
      svg:
        plush(circ(50, 40, 22) + circ(30, 52, 18) + circ(70, 50, 20) + circ(20, 68, 13) + circ(80, 68, 13) + `<rect x="18" y="56" width="64" height="32" rx="16"/>`, "m") +
        `<g class="bd-specs"><rect x="12" y="58" width="76" height="9" rx="4" fill="#2a2833"/>${gear(34, 62, 14, 12)}${gear(66, 62, 14, 12)}<rect x="46" y="59" width="8" height="6" fill="#2a2833"/></g>`,
      eyes: [50, 62, 32, 0.9],
    }),
  },
  {
    key: "shades", name: "Cool cloud", group: "clouds", tags: "cloud sunglasses shades cool", hex: "#b79be0",
    motion: "drift", face: "cool", ink: INK, blush: false,
    build: () => ({
      svg: plush(circ(50, 36, 22) + circ(28, 48, 17) + circ(72, 48, 19) + circ(20, 66, 12) + circ(82, 68, 12) + `<rect x="16" y="52" width="68" height="36" rx="17"/>`, "m"),
      eyes: [50, 62, 32, 1.2],
    }),
  },
  {
    key: "puff", name: "Happy cloud", group: "clouds", tags: "cloud smile feet happy", hex: "#2f9bf0",
    motion: "bounce", face: "round", ink: INK, smile: 73,
    build: () => ({
      svg: plush(circ(50, 38, 22) + circ(30, 52, 18) + circ(70, 52, 18) + circ(50, 62, 26) + circ(20, 68, 12) + circ(80, 68, 12) + circ(33, 80, 11) + circ(67, 80, 11), "m"),
      eyes: [50, 58, 32, 0.7],
    }),
  },
  {
    key: "googly", name: "Googly cloud", group: "clouds", tags: "cloud googly eyes fuzzy", hex: "#b8a4ea",
    motion: "sway", face: "round", ink: "#2f1a6b", blush: false,
    build: () => ({
      svg:
        plush(circ(34, 40, 16) + circ(56, 34, 18) + circ(76, 46, 16) + circ(80, 66, 14) + circ(62, 78, 14) + circ(38, 78, 14) + circ(22, 64, 15) + circ(50, 58, 26), "m") +
        `<ellipse cx="38" cy="58" rx="9.5" ry="11.5" fill="#fff"/><ellipse cx="64" cy="58" rx="9.5" ry="11.5" fill="#fff"/>`,
      eyes: [51, 60, 26, 1.05],
    }),
  },
  // ---- flowers
  {
    key: "daisy", name: "Goggle flower", group: "flowers", tags: "flower daisy petals goggles", hex: "#f59e1b",
    motion: "bloom", face: "round", ink: "#ffffff", smile: 71,
    build: () => ({
      svg:
        `<g class="a-petals">${plush(petals(7, 28, 17, -90), "p")}</g>` +
        plush(circ(50, 50, 25), "m", false) +
        `<g class="bd-specs"><rect x="29" y="47" width="42" height="7" rx="3" fill="#2a2833"/>${gear(41, 50, 8, 8)}${gear(59, 50, 8, 8)}</g>`,
      eyes: [50, 50, 18, 0.65],
    }),
  },
  {
    key: "felt", name: "Felt flower", group: "flowers", tags: "flower felt petals dots", hex: "#ff8c1a",
    motion: "jelly", face: "round", ink: INK, blush: false,
    build: () => ({
      svg: `<g class="a-petals">${plush(petals(6, 27, 20, -90), "p")}</g>` + plush(circ(50, 50, 24), "m", false),
      eyes: [50, 52, 24, 1.1],
    }),
  },
  // ---- hexagons
  {
    key: "hexeyes", name: "Big-eye hexagon", group: "hexagons", tags: "hexagon big eyes smile", hex: "#8e5be0",
    motion: "squish", face: "round", ink: "#25232f", smile: 76,
    build: () => ({
      svg:
        plush(roundPoly([[28, 14], [72, 14], [94, 50], [72, 86], [28, 86], [6, 50]], 12), "m") +
        `<g class="bd-specs"><circle cx="34" cy="52" r="13.5" fill="${INK}"/><circle cx="66" cy="52" r="13.5" fill="${INK}"/></g>`,
      eyes: [50, 52, 32, 1.3],
    }),
  },
  {
    key: "hexbuttons", name: "Button hexagon", group: "hexagons", tags: "hexagon button eyes tall", hex: "#7a3fe0",
    motion: "puff", face: "round", ink: INK, blush: false,
    build: () => ({
      svg: plush(roundPoly([[50, 6], [88, 28], [88, 72], [50, 94], [12, 72], [12, 28]], 12), "m"),
      eyes: [50, 56, 34, 1.4],
    }),
  },
  // ---- triangles
  {
    key: "specs", name: "Round-glasses triangle", group: "triangles", tags: "triangle glasses round nerd", hex: "#f6c915",
    motion: "bounce", face: "round", ink: INK, blush: false,
    build: () => ({
      svg:
        plush(roundPoly([[50, 8], [94, 86], [6, 86]], 14), "m") +
        `<g class="bd-specs">${ring(35, 64, 13.5, 4)}${ring(65, 64, 13.5, 4)}<path d="M47 63Q50 60 53 63" stroke="${INK}" stroke-width="3.6" fill="none"/></g>`,
      eyes: [50, 64, 30, 1.05],
    }),
  },
  {
    key: "drop", name: "Gumdrop", group: "triangles", tags: "triangle gumdrop candy dots", hex: "#f6c915",
    motion: "drift", face: "dot", ink: INK, blush: false,
    build: () => ({
      svg: plush(roundPoly([[50, 8], [92, 88], [8, 88]], 26), "m"),
      eyes: [50, 62, 28, 1.25],
    }),
  },
];

// ---------------------------------------------------------------- colours (every shape comes in all of these)

const COLORS: [string, string][] = [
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
  const built = s.build();
  const def = b(id, name, hex, built.eyes, built.svg, {
    ink: s.ink,
    blush: s.blush ?? false,
    motion: s.motion,
    face: s.face,
    smile: s.smile,
    tags: `${s.tags} plush fuzzy ${name}`.toLowerCase(),
  });
  return { ...def, group: s.group };
}

/** the original ids stay valid (bots.ts, landing pages and saved avatars use them): each now points at a new plush buddy */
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
    for (const [cn, hex] of COLORS) {
      if (hex.toLowerCase() === s.hex.toLowerCase()) continue;
      out.push(mk(`fz-${s.key}-${cn}`, s, hex, `${s.name} (${cn})`));
    }
  }
  return out;
}

export const CUBES: CubeBuddy[] = make();
