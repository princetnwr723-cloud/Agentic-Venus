// Buddies engine: catalog, value parsing and the SVG builder.
// (All buddies are fuzzy plush characters, see lib/buddy-cubes.ts.)

import { lum, mix, normHex } from "@/lib/avatar-theme";
import {
  BUDDY_FACES,
  type BuddyDef,
  type BuddyFace,
  type BuddyGroup,
  type BuddyValue,
} from "@/lib/buddy-kit";
import { CUBES, SHAPES, VARIANTS } from "@/lib/buddy-cubes";
import { stateOverlays } from "@/lib/buddy-fluffy";

export type { BuddyFace, BuddyGroup, BuddyValue, BuddyDef } from "@/lib/buddy-kit";
export {
  BUDDY_STATES,
  BUDDY_STATE_LABELS,
  stateClasses,
  type BuddyState,
} from "@/lib/buddy-fluffy";

export type BuddyEntry = BuddyDef & { group: BuddyGroup };

export const BUDDIES: BuddyEntry[] = CUBES;

export const BUDDY_MAP: Record<string, BuddyEntry> = Object.fromEntries(
  BUDDIES.map((d) => [d.id, d])
);

export const DEFAULT_BUDDY = "cw-visor";

const RE = /^bd\.([a-z0-9-]+)(?:\.([a-z]+))?:(#[0-9a-fA-F]{6})$/;

/**
 * Avatars saved before the plush update used other shapes (cubes, cats, pizza...). Those ids no longer exist, so each one
 * is mapped to the same plush buddy every time (keeping the colour the person chose) and no avatar ever goes blank.
 */
function resolveId(id: string): string {
  if (Object.prototype.hasOwnProperty.call(BUDDY_MAP, id)) return id;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return CUBES[Math.abs(h) % CUBES.length].id;
}

export function isBuddy(value: string | null | undefined): boolean {
  return RE.test(String(value ?? "").trim());
}

export type ParsedBuddy = { def: BuddyEntry; face: BuddyFace; hex: string };

export function parseBuddy(value: string | null | undefined): ParsedBuddy | null {
  const m = RE.exec(String(value ?? "").trim());
  if (!m) return null;
  const def = BUDDY_MAP[resolveId(m[1])];
  const face = m[2] && (BUDDY_FACES as string[]).includes(m[2]) ? (m[2] as BuddyFace) : def.face;
  return { def, face, hex: m[3].toLowerCase() };
}

export function makeBuddy(id: string, hex: string, face?: BuddyFace): BuddyValue {
  const def = BUDDY_MAP[id] ?? BUDDY_MAP[DEFAULT_BUDDY];
  const h = (normHex(hex) ?? def.hex).toLowerCase();
  const f = face && face !== def.face ? `.${face}` : "";
  return `bd.${def.id}${f}:${h}` as BuddyValue;
}

export function searchBuddies(q: string, group: BuddyGroup | "all"): BuddyEntry[] {
  const s = q.trim().toLowerCase();
  return BUDDIES.filter(
    (d) =>
      (group === "all" || d.group === group) &&
      (!s || d.name.toLowerCase().includes(s) || d.id.includes(s) || d.tags.includes(s))
  );
}

// ---------------------------------------------------------------- colours

const FIXED: Record<string, string> = {
  k: "#1c1a26",
  w: "#ffffff",
  p: "#ff9db8",
  y: "#ffd23f",
  o: "#ff9a3d",
  r: "#ff5a5f",
  g: "#4cd08a",
  b: "#58b0ff",
  s: "#8fd8ff",
  t: "#f3d9b1",
  n: "#8a5a3b",
};

function palette(hex: string, id: string): Record<string, string> {
  return {
    ...FIXED,
    c: hex,
    d: mix(hex, "#000000", 0.22),
    a: mix(hex, "#000000", 0.06),
    e: mix(hex, "#000000", 0.12),
    f: mix(hex, "#000000", 0.17),
    h: mix(hex, "#000000", 0.3),
    i: mix(hex, "#000000", 0.38),
    l: mix(hex, "#ffffff", 0.42),
    u: `${id}-${hex.slice(1)}`,
  };
}

function paint(markup: string, pal: Record<string, string>): string {
  return markup.replace(/@([a-z])(?![a-z])/g, (m, k: string) => pal[k] ?? m);
}

const n2 = (n: number) => String(+n.toFixed(2));

// ---------------------------------------------------------------- faces

function eye(
  face: BuddyFace,
  x: number,
  y: number,
  s: number,
  ink: string,
  hl: string,
  side: 0 | 1
): string {
  const arc = `<path d="M${n2(x - 4.2 * s)} ${n2(y + 2 * s)} Q${n2(x)} ${n2(y - 5.4 * s)} ${n2(x + 4.2 * s)} ${n2(y + 2 * s)}" fill="none" stroke="${ink}" stroke-width="${n2(2.6 * s)}" stroke-linecap="round"/>`;
  const round = `<g class="bd-blink"><circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(5 * s)}" fill="${ink}"/><circle cx="${n2(x - 1.6 * s)}" cy="${n2(y - 1.8 * s)}" r="${n2(1.7 * s)}" fill="${hl}"/></g>`;
  switch (face) {
    case "round":
      return round;
    case "joy":
      return arc;
    case "wink":
      return side === 1 ? arc : round;
    case "sleepy":
      return `<path d="M${n2(x - 4.2 * s)} ${n2(y - 1 * s)} Q${n2(x)} ${n2(y + 4.6 * s)} ${n2(x + 4.2 * s)} ${n2(y - 1 * s)}" fill="none" stroke="${ink}" stroke-width="${n2(2.4 * s)}" stroke-linecap="round"/>`;
    case "wow":
      return `<g class="bd-blink"><circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(5.6 * s)}" fill="${ink}"/><circle cx="${n2(x - 1.8 * s)}" cy="${n2(y - 2 * s)}" r="${n2(2 * s)}" fill="${hl}"/></g>`;
    case "love":
      return `<path class="bd-heart" d="M${n2(x)} ${n2(y + 5.4 * s)} C${n2(x - 9 * s)} ${n2(y - 0.5 * s)} ${n2(x - 5.5 * s)} ${n2(y - 7 * s)} ${n2(x)} ${n2(y - 2.4 * s)} C${n2(x + 5.5 * s)} ${n2(y - 7 * s)} ${n2(x + 9 * s)} ${n2(y - 0.5 * s)} ${n2(x)} ${n2(y + 5.4 * s)} Z" fill="#ff4f7d"/>`;
    case "cool":
      return ""; // the sunglasses are drawn once, see shades()
    case "sparkle":
      return `<path class="bd-twinkle" d="M${n2(x)} ${n2(y - 6.4 * s)} Q${n2(x + 1 * s)} ${n2(y - 1 * s)} ${n2(x + 6.4 * s)} ${n2(y)} Q${n2(x + 1 * s)} ${n2(y + 1 * s)} ${n2(x)} ${n2(y + 6.4 * s)} Q${n2(x - 1 * s)} ${n2(y + 1 * s)} ${n2(x - 6.4 * s)} ${n2(y)} Q${n2(x - 1 * s)} ${n2(y - 1 * s)} ${n2(x)} ${n2(y - 6.4 * s)} Z" fill="#ffd23f"/>`;
    default:
      return `<rect class="bd-blink" x="${n2(x - 2.6 * s)}" y="${n2(y - 4.6 * s)}" width="${n2(5.2 * s)}" height="${n2(9.2 * s)}" rx="${n2(2.6 * s)}" fill="${ink}"/>`;
  }
}

function shades(x1: number, x2: number, y: number, s: number, single: boolean): string {
  const w = 12.5 * s;
  const h = 8.6 * s;
  const lens = (cx: number) =>
    `<rect x="${n2(cx - w / 2)}" y="${n2(y - h / 2 - 1 * s)}" width="${n2(w)}" height="${n2(h)}" rx="${n2(3.2 * s)}" fill="#14131c"/><path d="M${n2(cx - w / 2 + 2.2 * s)} ${n2(y - h / 2 + 0.6 * s)} l${n2(3 * s)} 0 l${n2(-2 * s)} ${n2(3.6 * s)} l${n2(-3 * s)} 0 z" fill="#fff" opacity=".35"/>`;
  if (single) return lens(x1);
  return (
    lens(x1) +
    lens(x2) +
    `<path d="M${n2(x1 + w / 2)} ${n2(y - 1.4 * s)} L${n2(x2 - w / 2)} ${n2(y - 1.4 * s)}" stroke="#14131c" stroke-width="${n2(1.8 * s)}" stroke-linecap="round"/>`
  );
}

function mouth(face: BuddyFace, ex: number, ey: number, s: number, ink: string, yAt?: number): string {
  const y = yAt ?? ey + 9.5 * s;
  switch (face) {
    case "joy":
    case "sparkle":
      return `<g class="bd-mouth"><path d="M${n2(ex - 4.6 * s)} ${n2(y - 0.5 * s)} Q${n2(ex)} ${n2(y + 9 * s)} ${n2(ex + 4.6 * s)} ${n2(y - 0.5 * s)} Z" fill="${ink}"/><path d="M${n2(ex - 2.4 * s)} ${n2(y + 3.6 * s)} Q${n2(ex)} ${n2(y + 1.6 * s)} ${n2(ex + 2.4 * s)} ${n2(y + 3.6 * s)} Q${n2(ex)} ${n2(y + 6.2 * s)} ${n2(ex - 2.4 * s)} ${n2(y + 3.6 * s)} Z" fill="#ff7a9c"/></g>`;
    case "wink":
    case "love":
      return `<path d="M${n2(ex - 3.6 * s)} ${n2(y)} Q${n2(ex)} ${n2(y + 4.6 * s)} ${n2(ex + 3.6 * s)} ${n2(y)}" fill="none" stroke="${ink}" stroke-width="${n2(1.9 * s)}" stroke-linecap="round"/>`;
    case "wow":
      return `<ellipse class="bd-mouth" cx="${n2(ex)}" cy="${n2(y + 2 * s)}" rx="${n2(2.8 * s)}" ry="${n2(3.6 * s)}" fill="${ink}"/>`;
    case "cool":
      return `<path d="M${n2(ex - 3.8 * s)} ${n2(y + 1.4 * s)} Q${n2(ex + 1 * s)} ${n2(y + 4.4 * s)} ${n2(ex + 4.6 * s)} ${n2(y - 0.6 * s)}" fill="none" stroke="${ink}" stroke-width="${n2(1.9 * s)}" stroke-linecap="round"/>`;
    default:
      return "";
  }
}

function eyesFor(face: BuddyFace, def: BuddyDef, ink: string, hl: string): string {
  const [ex, ey, gap, sc] = def.eyes;
  const s = sc ?? 1;
  const single = gap === 0;
  const x1 = single ? ex : ex - gap / 2;
  const x2 = ex + gap / 2;
  let out = "";
  if (face === "cool") {
    out += `<g class="bd-glasses">${shades(x1, x2, ey, s, single)}</g>`;
  } else {
    out += eye(face, x1, ey, s, ink, hl, 0);
    if (!single) out += eye(face, x2, ey, s, ink, hl, 1);
  }
  if (face === "sleepy") {
    out += `<g class="bd-zzz"><path d="M${n2(x2 + 5 * s)} ${n2(ey - 9 * s)} h${n2(5 * s)} l${n2(-5 * s)} ${n2(6 * s)} h${n2(5 * s)}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return out;
}

const SMILE_INK = "#1c1a26";

function faceSvg(def: BuddyDef, face: BuddyFace, hex: string): string {
  const [ex, ey, gap, sc] = def.eyes;
  const s = sc ?? 1;
  const dark = lum(hex) < 0.3;
  const ink = def.ink ?? (dark ? "#ffffff" : "#1d1b29");
  const hl = ink === "#ffffff" ? "#1d1b29" : "#ffffff";
  const single = gap === 0;
  const x1 = single ? ex : ex - gap / 2;
  const x2 = ex + gap / 2;

  const cheeks = def.blush
    ? `<g class="bd-cheek" fill="#ff6f9c" opacity=".38"><ellipse cx="${n2(x1 - 2.4 * s)}" cy="${n2(ey + 7.4 * s)}" rx="${n2(4 * s)}" ry="${n2(2.6 * s)}"/>${
        single ? "" : `<ellipse cx="${n2(x2 + 2.4 * s)}" cy="${n2(ey + 7.4 * s)}" rx="${n2(4 * s)}" ry="${n2(2.6 * s)}"/>`
      }</g>`
    : "";

  const joyInk = def.ink ?? (dark ? "#ffffff" : "#1d1b29");
  const joyEyes =
    eye("joy", x1, ey, s, joyInk, hl, 0) + (single ? "" : eye("joy", x2, ey, s, joyInk, hl, 1));

  // plush buddies with glasses / big eyes keep their mouth clear of the frames
  const smileArc =
    def.smile !== undefined
      ? `<path class="bd-smile" d="M${n2(ex - 4.6 * s)} ${n2(def.smile)} Q${n2(ex)} ${n2(def.smile + 4.8 * s)} ${n2(ex + 4.6 * s)} ${n2(def.smile)}" fill="none" stroke="${SMILE_INK}" stroke-width="${n2(2 * s)}" stroke-linecap="round"/>`
      : "";
  const mainMouth = mouth(face, ex, ey, s, ink, def.smile) || smileArc;

  const inner =
    cheeks +
    `<g class="bd-eyes-main"><g class="bd-look">${eyesFor(face, def, ink, hl)}</g>${mainMouth}</g>` +
    `<g class="bd-eyes-joy">${joyEyes}${mouth("joy", ex, ey, s, joyInk, def.smile)}</g>`;

  // 3D bodies: lay the face flat on the sloped side of the cube
  if (def.skew) {
    const deg = n2((Math.atan(def.skew) * 180) / Math.PI);
    return `<g class="bd-face"><g transform="translate(${n2(ex)} ${n2(ey)}) skewY(${deg}) translate(${n2(-ex)} ${n2(-ey)})">${inner}</g></g>`;
  }
  return `<g class="bd-face">${inner}</g>`;
}

/** Working (Dots style, Prince final 21 Dec): the buddy itself comes alive - hops, squishes,
 *  tilts and glances around while soft bubbles float up around it. */
const ORBIT =
  `<g class="bd-orbit">` +
  `<circle class="bd-bubble" cx="12" cy="82" r="4.5" fill="none" stroke="#ff96c8" stroke-width="2"/>` +
  `<circle class="bd-bubble bd-b2" cx="88" cy="86" r="3.6" fill="none" stroke="#82c8ff" stroke-width="2"/>` +
  `<circle class="bd-bubble bd-b3" cx="6" cy="52" r="3" fill="none" stroke="#aaffc8" stroke-width="1.8"/>` +
  `<circle class="bd-bubble bd-b4" cx="94" cy="48" r="5" fill="none" stroke="#ffdc82" stroke-width="2"/>` +
  `<circle class="bd-bubble bd-b5" cx="24" cy="94" r="2.6" fill="#ff96c8"/>` +
  `<circle class="bd-bubble bd-b6" cx="78" cy="96" r="2.2" fill="#82c8ff"/>` +
  `</g>`;

const DOTS =
  `<g class="bd-dots" fill="#9aa0ad"><circle cx="76" cy="10" r="2.2"/><circle cx="83" cy="6" r="2.9" style="animation-delay:.2s"/><circle cx="91" cy="2" r="3.6" style="animation-delay:.4s"/></g>`;

// ---------------------------------------------------------------- picture buddies

function hsv(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const bl = parseInt(hex.slice(5, 7), 16) / 255;
  const mx = Math.max(r, g, bl);
  const d = mx - Math.min(r, g, bl);
  let h = 0;
  if (d) h = mx === r ? ((g - bl) / d + 6) % 6 : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, mx ? d / mx : 0, mx];
}

/**
 * Pick the picture whose colour is closest to the wanted colour, then nudge it the rest of the way with a hue turn and
 * a brightness step. Greys, black and white use the picture's own shading in grayscale.
 */
function pictureFor(key: string, hex: string): { file: string; style: string } {
  const own = SHAPES.find((x) => x.key === key);
  const cands: [string, string][] = [[key, own ? own.hex : "#808080"], ...VARIANTS.map(([cn, h]): [string, string] => [`${key}-${cn}`, h])];
  const [h, sat, v] = hsv(hex);
  if (sat < 0.12) {
    const br = Math.max(0.25, Math.min(2.2, v * 1.25));
    return { file: key, style: `filter:grayscale(1) brightness(${n2(br)})` };
  }
  let best = cands[0];
  let bestD = Infinity;
  let bestC: [number, number, number] = hsv(cands[0][1]);
  for (const c of cands) {
    const [ch, cs, cv] = hsv(c[1]);
    const dh = Math.min(Math.abs(h - ch), 360 - Math.abs(h - ch));
    const d = dh / 60 + Math.abs(sat - cs) * 0.8 + Math.abs(v - cv) * 0.8;
    if (d < bestD) (bestD = d), (best = c), (bestC = [ch, cs, cv]);
  }
  let dh = h - bestC[0];
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const br = Math.max(0.55, Math.min(1.6, v / Math.max(bestC[2], 0.2)));
  const parts: string[] = [];
  if (Math.abs(dh) > 3) parts.push(`hue-rotate(${Math.round(dh)}deg)`);
  if (Math.abs(br - 1) > 0.04) parts.push(`brightness(${n2(br)})`);
  return { file: best[0], style: parts.length ? `filter:${parts.join(" ")}` : "" };
}

/** the inside of the <svg> (viewBox 0 0 100 100) for one buddy. */
export function buddyInner(def: BuddyDef, hexIn: string, face: BuddyFace): string {
  const hex = normHex(hexIn) ?? def.hex;
  if (def.img) {
    const pic = pictureFor(def.img, hex);
    return (
      `<ellipse class="bd-shadow" cx="50" cy="93" rx="30" ry="3.6" fill="#000" opacity=".18"/>` +
      `<g class="bd-body"><image href="/buddies/${pic.file}.webp" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid meet"${pic.style ? ` style="${pic.style}"` : ""}/></g>` +
      ORBIT +
      DOTS +
      stateOverlays(def.eyes)
    );
  }
  const pal = palette(hex, def.id);
  return (
    `<ellipse class="bd-shadow" cx="50" cy="94" rx="34" ry="4" fill="#000" opacity=".18"/>` +
    `<g class="bd-body">${paint(def.svg, pal)}${paint(faceSvg(def, face, hex), pal)}</g>` +
    ORBIT +
    DOTS +
    stateOverlays(def.eyes)
  );
}
