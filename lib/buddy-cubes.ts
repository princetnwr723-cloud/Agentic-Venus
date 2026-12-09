import { b, type BuddyDef, type BuddyFace, type BuddyGroup, type BuddyMotion } from "@/lib/buddy-kit";

// 3D cube-style buddies. Every body is built from real 3-tone faces (top = lighter, left = main, right = darker)
// with a dark visor on the front, so they look like glossy little 3D toys and work in Night and Light mode.
//
//   27 body shapes  x  12 toppers (none, antenna, ears, horns, crown, halo...)  =  324 buddies
//   + the 14 classic coworkers (ids cw-*), now drawn bigger with the same engine.
//
// All shapes are plain SVG in a 100 x 100 box. Colour tokens (@c main, @d darker, @l lighter, @k ink ...) are
// swapped for real colours at render time (see lib/buddies.ts), so ANY colour works.

const CX = 50;
const GROUND = 92; // lowest point of every body
const f1 = (n: number) => String(+n.toFixed(1));
const pt = (x: number, y: number) => `${f1(x)} ${f1(y)}`;

type Anchor = {
  /** y of the middle of the top surface (where toppers stand) */
  y: number;
  /** topper scale (1 = made for a cube that is 84 wide) */
  k: number;
  /** headphone cups: y and half distance between them */
  cupY: number;
  cupHW: number;
};

type Built = {
  svg: string;
  eyes: [number, number, number, number?];
  skew?: number;
  anchor: Anchor;
};

type Layer = { hw: number; hh: number; h: number; hw2?: number; hh2?: number };

/** eye size so the eyes + mouth fit a visor of height H and width W */
const eyeScale = (H: number, W: number, cap = 0.95) => Math.max(0.4, Math.min((H * 0.9) / 24.6, W * 0.031, cap));

const GLOSS = (d: string, w = 2.6, o = 0.5) =>
  `<path d="${d}" stroke="#fff" stroke-width="${w}" stroke-linecap="round" fill="none" opacity="${o}"/>`;

// ---------------------------------------------------------------- prisms (cubes, slabs, towers, stacks)

function prisms(layers: Layer[], faceLayer: number, opt: { sw?: number; vTop?: number; vBot?: number; k?: number } = {}): Built {
  const sw = opt.sw ?? 6;
  let svg = "";
  let yBot = GROUND - (layers[0].hh2 ?? layers[0].hh);
  let eyes: Built["eyes"] = [50, 60, 14, 0.7];
  let skew = 0.5;
  let topY = 0;
  let topHW = 0;
  let topHH = 0;

  layers.forEach((l, i) => {
    const hw2 = l.hw2 ?? l.hw;
    const hh2 = l.hh2 ?? l.hh;
    const yTop = yBot - l.h;
    const L: [number, number] = [CX - l.hw, yTop];
    const T: [number, number] = [CX, yTop - l.hh];
    const R: [number, number] = [CX + l.hw, yTop];
    const B: [number, number] = [CX, yTop + l.hh];
    const Lb: [number, number] = [CX - hw2, yBot];
    const Bb: [number, number] = [CX, yBot + hh2];
    const Rb: [number, number] = [CX + hw2, yBot];
    const st = (c: string) => `fill="${c}" stroke="${c}" stroke-width="${sw}" stroke-linejoin="round"`;

    svg += `<path d="M${pt(...L)}L${pt(...B)}L${pt(...Bb)}L${pt(...Lb)}Z" ${st("@c")}/>`;
    svg += `<path d="M${pt(...B)}L${pt(...R)}L${pt(...Rb)}L${pt(...Bb)}Z" ${st("@d")}/>`;
    svg += `<path d="M${pt(...T)}L${pt(...R)}L${pt(...B)}L${pt(...L)}Z" ${st("@l")}/>`;

    // top-left edge shine + front edge shine
    const ax = L[0] + (T[0] - L[0]) * 0.22;
    const ay = L[1] + (T[1] - L[1]) * 0.22;
    const bx = L[0] + (T[0] - L[0]) * 0.7;
    const by = L[1] + (T[1] - L[1]) * 0.7;
    const inx = (CX - ax) * 0.1;
    const iny = (yTop - ay) * 0.1;
    svg += GLOSS(`M${pt(ax + inx, ay + iny)}L${pt(bx + inx, by + iny)}`);
    if (l.h > 16) svg += GLOSS(`M${pt(CX - 1.6, B[1] + 5)}L${pt(CX - 1.6, Bb[1] - 5)}`, 1.6, 0.2);

    if (i === faceLayer) {
      const u0 = 0.13;
      const u1 = 0.87;
      const v0 = opt.vTop ?? 0.3;
      const v1 = opt.vBot ?? 0.9;
      const P = (u: number, v: number): [number, number] => {
        const tx = CX - l.hw + u * l.hw;
        const ty = yTop + u * l.hh;
        const bx2 = CX - hw2 + u * hw2;
        const by2 = yBot + u * hh2;
        return [tx + (bx2 - tx) * v, ty + (by2 - ty) * v];
      };
      const a = P(u0, v0);
      const bb = P(u1, v0);
      const c = P(u1, v1);
      const d = P(u0, v1);
      svg += `<path d="M${pt(...a)}L${pt(...bb)}L${pt(...c)}L${pt(...d)}Z" fill="@k" stroke="@k" stroke-width="4" stroke-linejoin="round"/>`;
      svg += GLOSS(`M${pt(a[0] + 5, a[1] + 3.5)}L${pt(a[0] + 12, a[1] + 6.4)}`, 1.8, 0.28);
      const uc = (u0 + u1) / 2;
      const vc = v0 + (v1 - v0) * 0.4;
      const ctr = P(uc, vc);
      const H = (v1 - v0) * (l.h + uc * (hh2 - l.hh));
      const W = (u1 - u0) * l.hw;
      const s = eyeScale(H, W);
      eyes = [ctr[0], ctr[1], 18 * s, s];
      skew = l.hh / l.hw;
    }
    topY = yTop;
    topHW = l.hw;
    topHH = l.hh;
    yBot = yTop;
  });

  void topHH;
  return { svg, eyes, skew, anchor: { y: topY, k: opt.k ?? Math.min(1.15, Math.max(0.7, topHW / 42)), cupY: topY + 10, cupHW: topHW + 3 } };
}

// ---------------------------------------------------------------- hexagon prisms

function hexPrism(hw: number, hh: number, h: number): Built {
  const yBot = GROUND - hh;
  const yT = yBot - h;
  const A = [CX - hw / 2, yT - hh];
  const B = [CX + hw / 2, yT - hh];
  const C = [CX + hw, yT];
  const D = [CX + hw / 2, yT + hh];
  const E = [CX - hw / 2, yT + hh];
  const F = [CX - hw, yT];
  const dn = (p: number[]) => [p[0], p[1] + h];
  const st = (c: string) => `fill="${c}" stroke="${c}" stroke-width="6" stroke-linejoin="round"`;
  const poly = (...ps: number[][]) => `M${ps.map((p) => pt(p[0], p[1])).join("L")}Z`;
  let svg = "";
  svg += `<path d="${poly(F, E, dn(E), dn(F))}" ${st("@c")}/>`;
  svg += `<path d="${poly(D, C, dn(C), dn(D))}" ${st("@d")}/>`;
  svg += `<path d="${poly(E, D, dn(D), dn(E))}" ${st("@c")}/>`;
  svg += `<path d="${poly(E, D, dn(D), dn(E))}" fill="#000" opacity=".1"/>`;
  svg += `<path d="${poly(A, B, C, D, E, F)}" ${st("@l")}/>`;
  svg += GLOSS(`M${pt(F[0] + 7, F[1] - 3)}L${pt(A[0] + 3, A[1] + 5)}`);
  const vx0 = E[0] + 5;
  const vx1 = D[0] - 5;
  const vy0 = yT + hh + h * 0.26;
  const vy1 = yT + hh + h * 0.9;
  svg += `<rect x="${f1(vx0)}" y="${f1(vy0)}" width="${f1(vx1 - vx0)}" height="${f1(vy1 - vy0)}" rx="7" fill="@k" stroke="@k" stroke-width="3"/>`;
  svg += GLOSS(`M${pt(vx0 + 5, vy0 + 4)}L${pt(vx0 + 12, vy0 + 4)}`, 1.8, 0.28);
  const H = vy1 - vy0;
  const s = eyeScale(H, vx1 - vx0);
  return { svg, eyes: [CX, vy0 + H * 0.4, 18 * s, s], anchor: { y: yT, k: Math.min(1.1, Math.max(0.7, hw / 42)), cupY: yT + 8, cupHW: hw + 3 } };
}

// ---------------------------------------------------------------- gems (octahedra)

function gem(hw: number, top: number, mid: number, bottom: number, k: number): Built {
  const A = [CX, top];
  const L = [CX - hw, mid];
  const R = [CX + hw, mid];
  const F = [CX, mid + (bottom - mid) * 0.22];
  const D = [CX, bottom];
  const poly = (...ps: number[][]) => `M${ps.map((p) => pt(p[0], p[1])).join("L")}Z`;
  const st = (c: string) => `fill="${c}" stroke="${c}" stroke-width="5" stroke-linejoin="round"`;
  let svg = "";
  svg += `<path d="${poly(L, F, D)}" ${st("@c")}/>`;
  svg += `<path d="${poly(L, F, D)}" fill="#000" opacity=".1"/>`;
  svg += `<path d="${poly(F, R, D)}" ${st("@d")}/>`;
  svg += `<path d="${poly(A, F, R)}" ${st("@c")}/>`;
  svg += `<path d="${poly(A, L, F)}" ${st("@l")}/>`;
  svg += GLOSS(`M${pt(CX - hw * 0.55, mid - (mid - top) * 0.32)}L${pt(CX - hw * 0.2, mid - (mid - top) * 0.62)}`, 2.8, 0.55);
  const W = hw * 1.1;
  const H = 24;
  const vy = mid - 6;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${H}" rx="9" fill="@k" stroke="@k" stroke-width="3"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: top + 4, k, cupY: mid - 2, cupHW: hw - 2 } };
}

// ---------------------------------------------------------------- cylinders

function can(rx: number, ry: number, h: number, vTop = 0.18, vBot = 0.82, k = 0.9): Built {
  const yBot = GROUND - ry;
  const yTop = yBot - h;
  let svg = "";
  svg += `<path d="M${pt(CX - rx, yTop)}L${pt(CX - rx, yBot)}A${f1(rx)} ${f1(ry)} 0 0 0 ${pt(CX + rx, yBot)}L${pt(CX + rx, yTop)}Z" fill="@c" stroke="@c" stroke-width="5" stroke-linejoin="round"/>`;
  // soft shading bands on the right side
  const band = (t: number, op: number) => {
    const xa = CX + rx * t;
    const yb = yBot + ry * Math.sqrt(1 - t * t);
    return `<path d="M${pt(xa, yTop)}L${pt(CX + rx, yTop)}L${pt(CX + rx, yBot)}A${f1(rx)} ${f1(ry)} 0 0 1 ${pt(xa, yb)}Z" fill="@d" opacity="${op}"/>`;
  };
  svg += band(0.15, 0.4) + band(0.5, 0.5) + band(0.8, 0.6);
  svg += `<ellipse cx="${CX}" cy="${f1(yTop)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="@l" stroke="@l" stroke-width="4"/>`;
  svg += `<ellipse cx="${CX}" cy="${f1(yTop)}" rx="${f1(rx * 0.78)}" ry="${f1(ry * 0.74)}" fill="none" stroke="@c" stroke-width="1.8" opacity=".55"/>`;
  svg += GLOSS(`M${pt(CX - rx * 0.62, yTop + 4)}L${pt(CX - rx * 0.62, yBot - 4)}`, 3, 0.28);
  // visor band that follows the curve
  const w = rx * 0.76;
  const q = Math.sqrt(1 - (w / rx) ** 2);
  const y0 = yTop + h * vTop;
  const y1 = yTop + h * vBot;
  const cTop = y0 + 2 * ry - ry * q;
  const cBot = y1 + 2 * ry - ry * q;
  svg += `<path d="M${pt(CX - w, y0 + ry * q)}Q${pt(CX, cTop)} ${pt(CX + w, y0 + ry * q)}L${pt(CX + w, y1 + ry * q)}Q${pt(CX, cBot)} ${pt(CX - w, y1 + ry * q)}Z" fill="@k" stroke="@k" stroke-width="3" stroke-linejoin="round"/>`;
  const H = y1 - y0;
  const s = eyeScale(H, w * 2);
  return { svg, eyes: [CX, y0 + ry + H * 0.4, 18 * s, s], anchor: { y: yTop, k, cupY: yTop + 8, cupHW: rx + 3 } };
}

// ---------------------------------------------------------------- round bodies

function orb(r: number, k: number): Built {
  const cy = GROUND - r;
  let svg = "";
  svg += `<circle cx="${CX + 2}" cy="${cy + 2}" r="${r}" fill="@d"/>`;
  svg += `<circle cx="${CX}" cy="${cy}" r="${r}" fill="@c"/>`;
  svg += `<path d="M${pt(CX - r * 0.62, cy - r * 0.55)}A${f1(r * 0.82)} ${f1(r * 0.82)} 0 0 1 ${pt(CX + r * 0.1, cy - r * 0.84)}" stroke="#fff" stroke-width="${f1(r * 0.12)}" stroke-linecap="round" fill="none" opacity=".4"/>`;
  svg += `<ellipse cx="${f1(CX - r * 0.42)}" cy="${f1(cy - r * 0.62)}" rx="${f1(r * 0.2)}" ry="${f1(r * 0.1)}" transform="rotate(-35 ${f1(CX - r * 0.42)} ${f1(cy - r * 0.62)})" fill="#fff" opacity=".55"/>`;
  const H = r * 0.72;
  const W = r * 1.6;
  const vy = cy - r * 0.3;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${f1(H)}" rx="${f1(H / 2)}" fill="@k"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: cy - r + 2, k, cupY: cy - 4, cupHW: r + 2 } };
}

function egg(rx: number, ry: number, k: number): Built {
  const cy = GROUND - ry;
  let svg = "";
  svg += `<ellipse cx="${CX + 2}" cy="${cy + 2}" rx="${rx}" ry="${ry}" fill="@d"/>`;
  svg += `<ellipse cx="${CX}" cy="${cy}" rx="${rx}" ry="${ry}" fill="@c"/>`;
  svg += `<ellipse cx="${f1(CX - rx * 0.4)}" cy="${f1(cy - ry * 0.58)}" rx="${f1(rx * 0.2)}" ry="${f1(ry * 0.12)}" transform="rotate(-38 ${f1(CX - rx * 0.4)} ${f1(cy - ry * 0.58)})" fill="#fff" opacity=".55"/>`;
  const W = rx * 1.55;
  const H = Math.min(28, ry * 0.7);
  const vy = cy - ry * 0.18;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${f1(H)}" rx="${f1(H / 2)}" fill="@k"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: cy - ry + 2, k, cupY: cy - ry * 0.2, cupHW: rx + 2 } };
}

function pill(w: number, h: number, k: number): Built {
  const x = CX - w / 2;
  const y = GROUND - h;
  let svg = "";
  svg += `<rect x="${f1(x + 3)}" y="${f1(y + 2)}" width="${w}" height="${h}" rx="${w / 2}" fill="@d"/>`;
  svg += `<rect x="${f1(x)}" y="${f1(y)}" width="${w}" height="${h}" rx="${w / 2}" fill="@c"/>`;
  svg += GLOSS(`M${pt(x + 8, y + w * 0.55)}L${pt(x + 8, y + h * 0.55)}`, 4, 0.32);
  const W = w * 0.8;
  const H = 28;
  const vy = y + h * 0.36;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${H}" rx="${H / 2}" fill="@k"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: y + 2, k, cupY: y + w * 0.5, cupHW: w / 2 + 2 } };
}

function dome(r: number, rh: number, k: number): Built {
  const ry = 12;
  const yb = GROUND - ry;
  let svg = "";
  svg += `<ellipse cx="${CX}" cy="${yb}" rx="${r}" ry="${ry}" fill="@d" stroke="@d" stroke-width="4"/>`;
  svg += `<path d="M${pt(CX - r, yb)}A${r} ${rh} 0 0 1 ${pt(CX + r, yb)}A${r} ${ry} 0 0 1 ${pt(CX - r, yb)}Z" fill="@c" stroke="@c" stroke-width="4" stroke-linejoin="round"/>`;
  const xs = CX + r * 0.62;
  const ys = yb - rh * 0.785;
  const yBa = yb + ry * 0.785;
  svg += `<path d="M${pt(xs, ys)}A${r} ${rh} 0 0 1 ${pt(CX + r, yb)}A${r} ${ry} 0 0 1 ${pt(xs, yBa)}Z" fill="@d" opacity=".5"/>`;
  svg += `<path d="M${pt(CX - r * 0.66, yb - rh * 0.52)}A${f1(r * 0.8)} ${f1(rh * 0.8)} 0 0 1 ${pt(CX - r * 0.08, yb - rh * 0.88)}" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".4"/>`;
  const W = r * 1.45;
  const H = 27;
  const vy = yb - rh * 0.5;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${H}" rx="${H / 2}" fill="@k"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: yb - rh + 3, k, cupY: yb - rh * 0.3, cupHW: r - 2 } };
}

function tile(w: number, h: number, k: number): Built {
  const x = CX - w / 2;
  const y = GROUND - h - 6;
  let svg = "";
  svg += `<rect x="${f1(x)}" y="${f1(y + 6)}" width="${w}" height="${h}" rx="${f1(h * 0.34)}" fill="@d"/>`;
  svg += `<rect x="${f1(x)}" y="${f1(y)}" width="${w}" height="${h}" rx="${f1(h * 0.34)}" fill="@c"/>`;
  svg += GLOSS(`M${pt(x + h * 0.3, y + 7)}L${pt(x + w - h * 0.4, y + 7)}`, 4, 0.35);
  const W = w * 0.74;
  const H = h * 0.5;
  const vy = y + h * 0.28;
  svg += `<rect x="${f1(CX - W / 2)}" y="${f1(vy)}" width="${f1(W)}" height="${f1(H)}" rx="${f1(H / 2)}" fill="@k"/>`;
  const s = eyeScale(H, W);
  return { svg, eyes: [CX, vy + H * 0.4, 18 * s, s], anchor: { y: y + 2, k, cupY: y + h * 0.3, cupHW: w / 2 + 2 } };
}

// ---------------------------------------------------------------- toppers (drawn on the top surface, origin = middle of the top)

type Topper = { key: string; name: string; tags: string; svg: (a: Anchor) => string };

const mir = (s: string) => `<g transform="scale(-1 1)">${s}</g>`;
const at = (a: Anchor, inner: string) => `<g transform="translate(${CX} ${f1(a.y)}) scale(${a.k})">${inner}</g>`;

const TOPPERS: Topper[] = [
  { key: "", name: "", tags: "plain", svg: () => "" },
  {
    key: "antenna",
    name: "Antenna",
    tags: "robot signal bot",
    svg: (a) =>
      at(
        a,
        `<g class="a-swing ob"><path d="M0 -2 L0 -19" stroke="@k" stroke-width="3" stroke-linecap="round"/><circle class="a-glow" cx="0" cy="-24" r="5.5" fill="@y" stroke="#e0a800" stroke-width="1.5"/></g>`
      ),
  },
  {
    key: "cat",
    name: "Cat ears",
    tags: "cat kitten ears pet",
    svg: (a) => {
      const ear = `<path d="M-37 -3 L-33 -23 L-14 -9 Z" fill="@c" stroke="@c" stroke-width="5" stroke-linejoin="round"/><path d="M-32 -8 L-31 -17 L-23 -11 Z" fill="@p"/>`;
      return at(a, `<g class="a-twitch otl">${ear}</g>` + mir(ear));
    },
  },
  {
    key: "bunny",
    name: "Bunny ears",
    tags: "bunny rabbit ears long",
    svg: (a) => {
      const ear = `<g transform="rotate(-10 -15 0)"><ellipse cx="-15" cy="-17" rx="6.4" ry="15" fill="@c" stroke="@c" stroke-width="3"/><ellipse cx="-15" cy="-16" rx="3" ry="10" fill="@p"/></g>`;
      return at(a, `<g class="a-wave ob">${ear}</g>` + mir(ear));
    },
  },
  {
    key: "horns",
    name: "Little horns",
    tags: "devil horns imp",
    svg: (a) => {
      const horn = `<path d="M-30 -2 Q-38 -14 -26 -24 Q-25 -12 -16 -5 Z" fill="@r" stroke="#c53b40" stroke-width="1.6" stroke-linejoin="round"/>`;
      return at(a, horn + mir(horn));
    },
  },
  {
    key: "crown",
    name: "Crown",
    tags: "king queen royal gold boss",
    svg: (a) =>
      at(
        a,
        `<g class="a-bounce"><path d="M-19 -3 L-19 -19 L-10 -10 L0 -22 L10 -10 L19 -19 L19 -3 Z" fill="@y" stroke="#e0a800" stroke-width="2" stroke-linejoin="round"/><rect x="-19" y="-7" width="38" height="5" fill="#f0b400"/><circle cx="0" cy="-12" r="2.8" fill="@r"/><circle cx="-11" cy="-5" r="2" fill="@b"/><circle cx="11" cy="-5" r="2" fill="@g"/></g>`
      ),
  },
  {
    key: "halo",
    name: "Halo",
    tags: "angel ring gold",
    svg: (a) =>
      at(
        a,
        `<g class="a-drift"><g class="a-glow"><ellipse cx="0" cy="-24" rx="17" ry="5.5" fill="none" stroke="#e0a800" stroke-width="4.6"/><ellipse cx="0" cy="-24" rx="17" ry="5.5" fill="none" stroke="@y" stroke-width="3.2"/></g></g>`
      ),
  },
  {
    key: "prop",
    name: "Propeller",
    tags: "propeller beanie copter fly",
    svg: (a) =>
      at(
        a,
        `<path d="M0 -2 L0 -14" stroke="@k" stroke-width="3" stroke-linecap="round"/><g class="a-spin" style="animation-duration:1.1s"><ellipse cx="-11" cy="-16" rx="11" ry="3.2" fill="@r"/><ellipse cx="11" cy="-16" rx="11" ry="3.2" fill="@b"/></g><circle cx="0" cy="-16" r="3.2" fill="@y"/>`
      ),
  },
  {
    key: "sprout",
    name: "Sprout",
    tags: "plant leaf grow green",
    svg: (a) =>
      at(
        a,
        `<g class="a-swing ob"><path d="M0 -2 Q1 -12 0 -18" stroke="#3aa65b" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M0 -17 Q-14 -24 -18 -12 Q-6 -10 0 -17Z" fill="@g"/><path d="M0 -17 Q14 -26 20 -14 Q8 -10 0 -17Z" fill="#6fdc8c"/></g>`
      ),
  },
  {
    key: "phones",
    name: "Headphones",
    tags: "headphones music audio dj",
    svg: (a) => {
      const hw = a.cupHW / a.k;
      const dy = (a.cupY - a.y) / a.k;
      const cup = `<rect x="${f1(-hw - 5)}" y="${f1(dy - 9)}" width="10" height="18" rx="5" fill="#2b2a36" stroke="#14131c" stroke-width="1.4"/><rect x="${f1(-hw - 2.4)}" y="${f1(dy - 4)}" width="4" height="8" rx="2" fill="@l"/>`;
      return at(a, `<path d="M${f1(-hw)} ${f1(dy - 6)} C${f1(-hw)} -30 ${f1(hw)} -30 ${f1(hw)} ${f1(dy - 6)}" stroke="#2b2a36" stroke-width="4.6" fill="none" stroke-linecap="round"/>` + cup + mir(cup));
    },
  },
  {
    key: "party",
    name: "Party hat",
    tags: "party hat birthday celebrate cone",
    svg: (a) =>
      at(
        a,
        `<g class="a-twitch ob"><path d="M-13 -2 L0 -30 L13 -2 Z" fill="#ff7ab8" stroke="#ff7ab8" stroke-width="3" stroke-linejoin="round"/><path d="M-9 -11 L9 -11 M-5 -20 L5 -20" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle class="a-pop" cx="0" cy="-32" r="4" fill="@y"/></g>`
      ),
  },
  {
    key: "wizard",
    name: "Wizard hat",
    tags: "wizard witch magic hat mage",
    svg: (a) =>
      at(
        a,
        `<ellipse cx="0" cy="-3" rx="23" ry="6" fill="#4b3a9e" stroke="#4b3a9e" stroke-width="2"/><path d="M-13 -4 Q-9 -20 7 -31 Q4 -19 13 -4 Z" fill="#5b4cf5" stroke="#5b4cf5" stroke-width="3" stroke-linejoin="round"/><path d="M-13 -6 Q0 -2 13 -6" stroke="@y" stroke-width="3" fill="none"/><path class="a-twinkle" d="M-1 -17 l1.4 3 3 .4 -2.3 2 .7 3.1 -2.8 -1.7 -2.8 1.7 .7 -3.1 -2.3 -2 3 -.4Z" fill="@y"/>`
      ),
  },
];

// ---------------------------------------------------------------- the body catalogue

type Body = { key: string; name: string; group: BuddyGroup; tags: string; build: () => Built };

const BODIES: Body[] = [
  { key: "cube", name: "Cube", group: "cubes", tags: "cube box block", build: () => prisms([{ hw: 42, hh: 20, h: 38 }], 0) },
  { key: "slab", name: "Slab", group: "cubes", tags: "slab chip flat board", build: () => prisms([{ hw: 46, hh: 22, h: 22 }], 0, { vTop: 0.2, vBot: 0.92 }) },
  { key: "tower", name: "Tower", group: "cubes", tags: "tower tall server", build: () => prisms([{ hw: 34, hh: 16, h: 52 }], 0, { vTop: 0.26, vBot: 0.9 }) },
  { key: "block", name: "Block", group: "cubes", tags: "block wide brick", build: () => prisms([{ hw: 46, hh: 20, h: 30 }], 0, { vTop: 0.24, vBot: 0.92 }) },
  { key: "mini", name: "Mini", group: "cubes", tags: "mini small tiny chibi", build: () => prisms([{ hw: 33, hh: 15, h: 34 }], 0, { vTop: 0.28, vBot: 0.9 }) },
  { key: "pedestal", name: "Pedestal", group: "cubes", tags: "pedestal tapered stand", build: () => prisms([{ hw: 32, hh: 15, hw2: 43, hh2: 20, h: 42 }], 0, { vTop: 0.3, vBot: 0.9 }) },
  { key: "bucket", name: "Bucket", group: "cubes", tags: "bucket pot wide top", build: () => prisms([{ hw: 45, hh: 21, hw2: 35, hh2: 16, h: 40 }], 0, { vTop: 0.28, vBot: 0.88 }) },
  { key: "plinth", name: "Plinth", group: "cubes", tags: "plinth base stack", build: () => prisms([{ hw: 46, hh: 22, h: 12 }, { hw: 37, hh: 17, h: 32 }], 1, { vTop: 0.26, vBot: 0.9 }) },
  { key: "tiers", name: "Tiers", group: "cubes", tags: "tiers cake layers stack", build: () => prisms([{ hw: 46, hh: 22, h: 26 }, { hw: 32, hh: 15, h: 22 }], 0, { vTop: 0.2, vBot: 0.9, k: 0.8 }) },
  { key: "keycap", name: "Keycap", group: "cubes", tags: "keycap keyboard key", build: () => prisms([{ hw: 46, hh: 22, h: 10 }, { hw: 37, hh: 18, hw2: 44, hh2: 21, h: 30 }], 1, { vTop: 0.26, vBot: 0.9 }) },
  { key: "puffy", name: "Puffy", group: "cubes", tags: "puffy soft round chunky pillow", build: () => prisms([{ hw: 36, hh: 17, h: 32 }], 0, { sw: 15, vTop: 0.28, vBot: 0.88, k: 1.05 }) },
  { key: "pillar", name: "Pillar", group: "cubes", tags: "pillar slim column", build: () => prisms([{ hw: 29, hh: 14, h: 56 }], 0, { vTop: 0.26, vBot: 0.9 }) },

  { key: "gem", name: "Gem", group: "gems", tags: "gem crystal diamond jewel", build: () => gem(37, 22, 52, 90, 0.7) },
  { key: "gemwide", name: "Wide gem", group: "gems", tags: "gem wide crystal diamond", build: () => gem(44, 30, 56, 88, 0.85) },
  { key: "hex", name: "Hex", group: "gems", tags: "hex hexagon nut bolt", build: () => hexPrism(44, 20, 40) },
  { key: "hextall", name: "Tall hex", group: "gems", tags: "hex hexagon tall pen", build: () => hexPrism(35, 16, 54) },
  { key: "hexflat", name: "Flat hex", group: "gems", tags: "hex hexagon flat coin", build: () => hexPrism(46, 21, 30) },

  { key: "orb", name: "Orb", group: "rounds", tags: "orb ball sphere", build: () => orb(35, 0.8) },
  { key: "egg", name: "Egg", group: "rounds", tags: "egg oval", build: () => egg(31, 38, 0.75) },
  { key: "pill", name: "Pill", group: "rounds", tags: "pill capsule tablet", build: () => pill(52, 74, 0.75) },
  { key: "dome", name: "Dome", group: "rounds", tags: "dome half sphere hill", build: () => dome(45, 50, 0.95) },
  { key: "tile", name: "Tile", group: "rounds", tags: "tile app icon square rounded", build: () => tile(84, 64, 1) },
  { key: "jelly", name: "Jelly", group: "rounds", tags: "jelly blob squish", build: () => egg(41, 33, 0.9) },

  { key: "can", name: "Can", group: "cans", tags: "can cylinder tin", build: () => can(34, 15, 48) },
  { key: "drum", name: "Drum", group: "cans", tags: "drum wide cylinder", build: () => can(44, 20, 30, 0.2, 0.86, 1) },
  { key: "tube", name: "Tube", group: "cans", tags: "tube tall cylinder", build: () => can(27, 12, 58, 0.2, 0.8, 0.7) },
  { key: "puck", name: "Puck", group: "cans", tags: "puck disc flat cylinder", build: () => can(44, 21, 20, 0.1, 0.9, 1) },
];

// ---------------------------------------------------------------- colours, motions, faces for the generated buddies

function hsl(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const MOTIONS: BuddyMotion[] = ["bob", "hop", "float", "sway", "wiggle", "pulse", "bob", "hop"];
const FACES: BuddyFace[] = ["dot", "round", "wink", "joy", "sparkle", "love", "wow", "dot"];

export type CubeBuddy = BuddyDef & { group: BuddyGroup };

function make(): CubeBuddy[] {
  const out: CubeBuddy[] = [];
  let i = 0;
  for (const body of BODIES) {
    const built = body.build();
    for (const t of TOPPERS) {
      const id = t.key ? `cb-${body.key}-${t.key}` : `cb-${body.key}`;
      const name = t.name ? `${body.name} · ${t.name}` : body.name;
      const hue = (i * 47 + (i % 7) * 11) % 360;
      const hex = hsl(hue, 62 + ((i * 5) % 18), 52 + ((i * 3) % 9));
      const def = b(id, name, hex, built.eyes, built.svg + t.svg(built.anchor), {
        ink: "#ffffff",
        blush: false,
        motion: MOTIONS[i % MOTIONS.length],
        face: FACES[i % FACES.length],
        skew: built.skew,
        tags: `3d cube ${body.tags} ${t.tags}`,
      });
      out.push({ ...def, group: body.group });
      i++;
    }
  }
  return out;
}

export const CUBES: CubeBuddy[] = make();

// ---------------------------------------------------------------- the 14 classic coworkers (ids kept so old avatars never break)

const classic = (id: string, name: string, hex: string, tags: string, bodyKey: string, motion: BuddyMotion = "bob"): BuddyDef => {
  const body = BODIES.find((x) => x.key === bodyKey) as Body;
  const built = body.build();
  return b(id, name, hex, built.eyes, built.svg, { ink: "#ffffff", blush: false, motion, skew: built.skew, tags: `coworker 3d ${tags}` });
};

export const COWORKERS: BuddyDef[] = [
  classic("cw-orange", "Cube · orange", "#f5a524", "cube sales rep amber gold", "cube"),
  classic("cw-violet", "Cube · violet", "#7c4dff", "cube analyst marketing purple", "cube", "float"),
  classic("cw-blue", "Cube · blue", "#2f6df6", "cube content marketer", "cube"),
  classic("cw-pink", "Cube · pink", "#e6338f", "cube support customer magenta", "cube", "hop"),
  classic("cw-indigo", "Cube · indigo", "#4f46e5", "cube revenue analyst", "cube"),
  classic("cw-mint", "Cube · mint", "#1fb99a", "cube ops admin green teal", "cube", "sway"),
  classic("cw-red", "Cube · red", "#ef4444", "cube alert security", "cube"),
  classic("cw-sky", "Cube · sky", "#38bdf8", "cube research", "cube"),
  classic("cw-slab-violet", "Slab · violet", "#8b5cf6", "slab community manager", "slab"),
  classic("cw-slab-orange", "Slab · orange", "#fb923c", "slab builder", "slab"),
  classic("cw-slab-teal", "Slab · teal", "#14b8a6", "slab finance", "slab"),
  classic("cw-tower", "Classic tower", "#6366f1", "tower tall database", "tower"),
  classic("cw-orb", "Chief orb", "#7c6cff", "chief of staff orb ball boss", "orb", "float"),
  classic("cw-visor", "Visor tile", "#5b4cf5", "app icon tile logo visor", "tile"),
];
