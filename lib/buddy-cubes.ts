import { b, type BuddyDef, type BuddyFace, type BuddyGroup, type BuddyMotion } from "@/lib/buddy-kit";

// 3D toy buddies, no add-ons: every buddy is its own body shape.
//
// Shapes are generated from a few real 3D recipes, each drawn with true shaded faces (light from the top-left),
// a lighter top and a dark visor laid flat on one side:
//   - polygon lathes: 3, 4, 5, 6 and 8 sided columns, rotated and stretched, with 15 profiles
//     (straight, tapered, pyramid, tiers, mushroom, gem, barrel, hourglass, spool, goblet...)
//   - round lathes: the same 15 profiles turned on a lathe (cans, cones, pots, barrels...)
//   - round bodies: orbs, eggs, pears, pills, domes, tiles, snowmen, gumdrops
// Colour tokens (@c main, @d darker, @l lighter, @k ink, @a @e @f @h @i in-between shades) are swapped for real
// colours at render time (see lib/buddies.ts), so ANY colour works.

const CX = 50;
const GROUND = 92;
const f1 = (n: number) => String(+n.toFixed(1));
const pt = (x: number, y: number) => `${f1(x)} ${f1(y)}`;
const rad = (d: number) => (d * Math.PI) / 180;

type Built = { svg: string; eyes: [number, number, number, number?]; skew?: number };
type Sec = { rt: number; rb: number; h: number };

const SHADES: [number, string][] = [
  [0, "c"],
  [0.06, "a"],
  [0.12, "e"],
  [0.17, "f"],
  [0.22, "d"],
  [0.3, "h"],
  [0.38, "i"],
];
const shade = (q: number) => "@" + SHADES.reduce((best, cur) => (Math.abs(cur[0] - q) < Math.abs(best[0] - q) ? cur : best))[1];

const eyeScale = (H: number, W: number, cap = 0.95) => Math.max(0.4, Math.min((H * 0.9) / 24.6, W * 0.031, cap));

const GLOSS = (d: string, w = 2.6, o = 0.5) => `<path d="${d}" stroke="#fff" stroke-width="${w}" stroke-linecap="round" fill="none" opacity="${o}"/>`;

type P2 = [number, number];

/** a dark visor drawn on a (possibly sloped / tapered) quad, with the eyes centred on it */
function visorOn(P: (u: number, v: number) => P2, v0: number, v1: number): { svg: string; eyes: Built["eyes"] } {
  const u0 = 0.13;
  const u1 = 0.87;
  const a = P(u0, v0);
  const bb = P(u1, v0);
  const c = P(u1, v1);
  const d = P(u0, v1);
  let svg = `<path d="M${pt(...a)}L${pt(...bb)}L${pt(...c)}L${pt(...d)}Z" fill="@k" stroke="@k" stroke-width="4" stroke-linejoin="round"/>`;
  svg += GLOSS(`M${pt(a[0] + 5, a[1] + 3.5 + (bb[1] - a[1]) * 0.06)}L${pt(a[0] + 12, a[1] + 3.5 + (bb[1] - a[1]) * 0.16)}`, 1.8, 0.28);
  const vc = v0 + (v1 - v0) * 0.4;
  const ctr = P(0.5, vc);
  const H = Math.abs(P(0.5, v1)[1] - P(0.5, v0)[1]);
  const W = Math.abs(P(u1, vc)[0] - P(u0, vc)[0]);
  const s = eyeScale(H, W);
  return { svg, eyes: [ctr[0], ctr[1], 18 * s, s] };
}

// ---------------------------------------------------------------- polygon lathe (3D columns with 3, 4, 5, 6, 8 sides)

function lathePoly(n: number, rot: number, ax: number, secsIn: Sec[], faceIdx: number, vr: [number, number], plate?: { v: number; H: number; sec: number }, s = 0.5): Built {
  const angs = Array.from({ length: n }, (_, j) => rad(rot) + (2 * Math.PI * j) / n);
  const maxSin = Math.max(...angs.map(Math.sin));
  const minSin = Math.min(...angs.map(Math.sin));
  const maxCos = Math.max(...angs.map((a) => Math.abs(Math.cos(a))));
  const E = Math.atan(s);

  // stack the sections and, if the whole thing is too big for the 100 box, shrink it
  const stack = (secs: Sec[]) => {
    const rows: { yTop: number; yBot: number }[] = [];
    let yBot = GROUND - secs[0].rb * s * maxSin;
    for (const sc of secs) {
      const yTop = yBot - sc.h;
      rows.push({ yTop, yBot });
      yBot = yTop;
    }
    return rows;
  };
  let secs = secsIn;
  let rows = stack(secs);
  const minY = Math.min(...secs.map((sc, i) => rows[i].yTop + sc.rt * s * minSin));
  const halfW = Math.max(...secs.map((sc) => Math.max(sc.rt, sc.rb))) * ax * maxCos;
  const f = Math.min(1, (GROUND - 9) / (GROUND - minY), 46 / halfW);
  if (f < 0.999) {
    secs = secs.map((sc) => ({ rt: sc.rt * f, rb: sc.rb * f, h: sc.h * f }));
    rows = stack(secs);
  }

  const ring = (r: number, yc: number): P2[] => angs.map((a) => [CX + r * ax * Math.cos(a), yc + r * s * Math.sin(a)]);
  let svg = "";
  let eyes: Built["eyes"] = [50, 60, 14, 0.7];
  let skew = 0;
  let lastTop: P2[] = [];

  secs.forEach((sc, i) => {
    const { yTop, yBot } = rows[i];
    const T = ring(sc.rt, yTop);
    const B = ring(sc.rb, yBot);
    const alpha = Math.atan2(sc.rb - sc.rt, sc.h);
    const faces: { j: number; m: number }[] = [];
    for (let j = 0; j < n; j++) {
      const m = rad(0) + angs[j] + Math.PI / n;
      if (Math.sin(m) * Math.cos(alpha) * Math.cos(E) + Math.sin(alpha) * Math.sin(E) > 0.02) faces.push({ j, m });
    }
    for (const { j, m } of faces) {
      const j1 = (j + 1) % n;
      const q = 0.44 * ((1 - Math.cos(m - rad(135))) / 2);
      const col = shade(q);
      svg += `<path d="M${pt(...T[j])}L${pt(...T[j1])}L${pt(...B[j1])}L${pt(...B[j])}Z" fill="${col}" stroke="${col}" stroke-width="6" stroke-linejoin="round"/>`;
    }
    const covered = i < secs.length - 1 && secs[i + 1].rb >= sc.rt - 0.01;
    if (sc.rt > 0.6 && !covered) {
      svg += `<path d="M${T.map((p) => pt(...p)).join("L")}Z" fill="@l" stroke="@l" stroke-width="6" stroke-linejoin="round"/>`;
      lastTop = T;
    }

    if (plate && i === plate.sec) {
      // gems and pyramids: a flat dark plate across the front instead of a visor on a sloped facet
      const r = sc.rt + (sc.rb - sc.rt) * plate.v;
      let cy = yTop + sc.h * plate.v + r * s * maxSin * 0.8;
      let H = plate.H;
      if (sc.rb < 0.5) {
        // bipyramid: sit the plate on the girth, never lower than the bottom tip
        const yg = yTop + r * s * maxSin;
        H = Math.max(13, Math.min(plate.H, (yBot - yg + 2) / 0.45));
        cy = yg - H * 0.05;
      }
      const W = Math.max(26, Math.min(0.95 * r * ax * maxCos * 1.6, 56));
      const vis = visorPill(CX, cy, W, H);
      svg += vis.svg;
      eyes = vis.eyes;
    } else if (!plate && i === faceIdx && faces.length) {
      // the widest visible side wins; ties go to the left (lit) one
      let best = faces[0];
      let bw = -1;
      for (const fc of faces) {
        const w = Math.abs(T[(fc.j + 1) % n][0] - T[fc.j][0]) + Math.abs(B[(fc.j + 1) % n][0] - B[fc.j][0]);
        if (w > bw + 1 || (Math.abs(w - bw) <= 1 && Math.cos(fc.m) < Math.cos(best.m))) {
          best = fc;
          bw = w;
        }
      }
      let ja = best.j;
      let jb = (best.j + 1) % n;
      if (T[ja][0] > T[jb][0]) [ja, jb] = [jb, ja];
      const [t0, t1, b0, b1] = [T[ja], T[jb], B[ja], B[jb]];
      const P = (u: number, v: number): P2 => {
        const tx = t0[0] + (t1[0] - t0[0]) * u;
        const ty = t0[1] + (t1[1] - t0[1]) * u;
        const bx = b0[0] + (b1[0] - b0[0]) * u;
        const by = b0[1] + (b1[1] - b0[1]) * u;
        return [tx + (bx - tx) * v, ty + (by - ty) * v];
      };
      const vis = visorOn(P, vr[0], vr[1]);
      svg += vis.svg;
      eyes = vis.eyes;
      const dx = t1[0] - t0[0];
      skew = Math.abs(dx) < 0.5 ? 0 : (t1[1] - t0[1]) / dx;
    }
  });

  // shine along the top-left edge of the highest top face
  if (lastTop.length) {
    let li = 0;
    lastTop.forEach((p, k) => {
      if (p[0] < lastTop[li][0]) li = k;
    });
    const a = lastTop[li];
    const c = [lastTop[(li + 1) % n], lastTop[(li + n - 1) % n]].sort((p, q) => p[1] - q[1])[0];
    const cy = lastTop.reduce((sum, p) => sum + p[1], 0) / n;
    const at = (t: number): P2 => [a[0] + (c[0] - a[0]) * t + (CX - a[0]) * 0.08, a[1] + (c[1] - a[1]) * t + (cy - a[1]) * 0.1];
    svg += GLOSS(`M${pt(...at(0.22))}L${pt(...at(0.68))}`);
  }
  return { svg, eyes, skew };
}

// ---------------------------------------------------------------- round lathe (cans, cones, pots, barrels...)

function latheRound(secsIn: Sec[], faceIdx: number, vr: [number, number], s = 0.46): Built {
  const stack = (secs: Sec[]) => {
    const rows: { yTop: number; yBot: number }[] = [];
    let yBot = GROUND - secs[0].rb * s;
    for (const sc of secs) {
      rows.push({ yTop: yBot - sc.h, yBot });
      yBot -= sc.h;
    }
    return rows;
  };
  let secs = secsIn;
  let rows = stack(secs);
  const minY = Math.min(...secs.map((sc, i) => rows[i].yTop - sc.rt * s));
  const halfW = Math.max(...secs.map((sc) => Math.max(sc.rt, sc.rb)));
  const f = Math.min(1, (GROUND - 9) / (GROUND - minY), 46 / halfW);
  if (f < 0.999) {
    secs = secs.map((sc) => ({ rt: sc.rt * f, rb: sc.rb * f, h: sc.h * f }));
    rows = stack(secs);
  }
  let svg = "";
  let eyes: Built["eyes"] = [50, 60, 14, 0.7];
  secs.forEach((sc, i) => {
    const { yTop, yBot } = rows[i];
    const rbs = sc.rb * s;
    const bottom = sc.rb < 0.5 ? `L${pt(CX + sc.rb, yBot)}` : `A${f1(sc.rb)} ${f1(rbs)} 0 0 0 ${pt(CX + sc.rb, yBot)}`;
    svg += `<path d="M${pt(CX - sc.rt, yTop)}L${pt(CX - sc.rb, yBot)}${bottom}L${pt(CX + sc.rt, yTop)}Z" fill="@c" stroke="@c" stroke-width="5" stroke-linejoin="round"/>`;
    [
      [0.14, "a"],
      [0.42, "e"],
      [0.66, "d"],
      [0.84, "h"],
    ].forEach(([t, tok]) => {
      const tt = t as number;
      const xa = CX + sc.rt * tt;
      const xb = CX + sc.rb * tt;
      const yb = yBot + rbs * Math.sqrt(1 - tt * tt);
      const arc = sc.rb < 0.5 ? `L${pt(xb, yb)}` : `A${f1(sc.rb)} ${f1(rbs)} 0 0 1 ${pt(xb, yb)}`;
      svg += `<path d="M${pt(xa, yTop)}L${pt(CX + sc.rt, yTop)}L${pt(CX + sc.rb, yBot)}${arc}Z" fill="@${tok}"/>`;
    });
    const covered = i < secs.length - 1 && secs[i + 1].rb >= sc.rt - 0.01;
    if (sc.rt > 0.6 && !covered) {
      svg += `<ellipse cx="${CX}" cy="${f1(yTop)}" rx="${f1(sc.rt)}" ry="${f1(sc.rt * s)}" fill="@l" stroke="@l" stroke-width="4"/>`;
      if (sc.rt > 14) svg += `<ellipse cx="${CX}" cy="${f1(yTop)}" rx="${f1(sc.rt * 0.78)}" ry="${f1(sc.rt * s * 0.74)}" fill="none" stroke="@c" stroke-width="1.8" opacity=".5"/>`;
    }
    if (sc.h > 14) svg += GLOSS(`M${pt(CX - sc.rt * 0.62, yTop + 5)}L${pt(CX - sc.rb * 0.62, yBot - 3)}`, 3, 0.26);
    if (i === faceIdx) {
      const rAt = (v: number) => sc.rt + (sc.rb - sc.rt) * v;
      const yAt = (v: number) => yTop + sc.h * v;
      const w = (v: number) => 0.76 * rAt(v);
      const q = Math.sqrt(1 - 0.76 ** 2);
      const edge = (v: number) => yAt(v) + rAt(v) * s * q;
      const ctrl = (v: number) => yAt(v) + 2 * rAt(v) * s - rAt(v) * s * q;
      const [v0, v1] = vr;
      svg += `<path d="M${pt(CX - w(v0), edge(v0))}Q${pt(CX, ctrl(v0))} ${pt(CX + w(v0), edge(v0))}L${pt(CX + w(v1), edge(v1))}Q${pt(CX, ctrl(v1))} ${pt(CX - w(v1), edge(v1))}Z" fill="@k" stroke="@k" stroke-width="3" stroke-linejoin="round"/>`;
      const vc = v0 + (v1 - v0) * 0.4;
      const H = sc.h * (v1 - v0);
      const sc2 = eyeScale(H, 2 * w(vc));
      eyes = [CX, yAt(vc) + rAt(vc) * s, 18 * sc2, sc2];
    }
  });
  return { svg, eyes };
}

// ---------------------------------------------------------------- round bodies

const shine = (cx: number, cy: number, rx: number, ry: number) =>
  `<ellipse cx="${f1(cx - rx * 0.42)}" cy="${f1(cy - ry * 0.6)}" rx="${f1(rx * 0.2)}" ry="${f1(ry * 0.1)}" transform="rotate(-35 ${f1(cx - rx * 0.42)} ${f1(cy - ry * 0.6)})" fill="#fff" opacity=".55"/>`;

const pill = (cx: number, cy: number, W: number, H: number) => `<rect x="${f1(cx - W / 2)}" y="${f1(cy - H / 2)}" width="${f1(W)}" height="${f1(H)}" rx="${f1(H / 2)}" fill="@k"/>`;

function visorPill(cx: number, cy: number, W: number, H: number): Built {
  const s = eyeScale(H, W);
  return { svg: pill(cx, cy, W, H), eyes: [cx, cy - H / 2 + H * 0.4, 18 * s, s] };
}

function ellipsoid(rx: number, ry: number): Built {
  const cy = GROUND - ry;
  const v = visorPill(CX, cy - ry * 0.02 + 2, Math.min(rx * 1.6, rx * 2 - 10), Math.min(30, ry * 0.8));
  return {
    svg: `<ellipse cx="${CX + 2}" cy="${cy + 2}" rx="${rx}" ry="${ry}" fill="@d"/><ellipse cx="${CX}" cy="${cy}" rx="${rx}" ry="${ry}" fill="@c"/>${shine(CX, cy, rx, ry)}` + v.svg,
    eyes: v.eyes,
  };
}

/** egg / pear: flip = fat end at the bottom (egg) or at the top (balloon) */
function egg(rx: number, ry: number, flip: boolean): Built {
  const cy = GROUND - ry;
  const k = flip ? -1 : 1;
  const top = cy - k * ry * 1;
  const path = (dx: number) =>
    `M${pt(CX + dx, cy - ry)}C${pt(CX + dx + rx * 0.62, cy - ry)} ${pt(CX + dx + rx * (flip ? 0.9 : 1), cy - ry * (flip ? 0.2 : 0.4))} ${pt(CX + dx + rx * (flip ? 0.9 : 1), cy + ry * (flip ? 0.1 : 0.2))}C${pt(CX + dx + rx * (flip ? 0.9 : 1), cy + ry * 0.74)} ${pt(CX + dx + rx * 0.56, cy + ry)} ${pt(CX + dx, cy + ry)}C${pt(CX + dx - rx * 0.56, cy + ry)} ${pt(CX + dx - rx * (flip ? 0.9 : 1), cy + ry * 0.74)} ${pt(CX + dx - rx * (flip ? 0.9 : 1), cy + ry * (flip ? 0.1 : 0.2))}C${pt(CX + dx - rx * (flip ? 0.9 : 1), cy - ry * (flip ? 0.2 : 0.4))} ${pt(CX + dx - rx * 0.62, cy - ry)} ${pt(CX + dx, cy - ry)}Z`;
  void top;
  const v = visorPill(CX, cy + ry * (flip ? 0.12 : 0.05), rx * 1.5, Math.min(28, ry * 0.7));
  return { svg: `<path d="${path(2)}" fill="@d"/><path d="${path(0)}" fill="@c"/>${shine(CX, cy, rx, ry)}` + v.svg, eyes: v.eyes };
}

function pillBody(w: number, h: number): Built {
  const x = CX - w / 2;
  const y = GROUND - h;
  const r = Math.min(w, h) / 2;
  const v = visorPill(CX, y + h * 0.5, Math.min(w * 0.82, w - 8), Math.min(28, h * 0.42));
  return {
    svg: `<rect x="${f1(x + 3)}" y="${f1(y + 2)}" width="${w}" height="${h}" rx="${f1(r)}" fill="@d"/><rect x="${f1(x)}" y="${f1(y)}" width="${w}" height="${h}" rx="${f1(r)}" fill="@c"/>${
      w <= h ? GLOSS(`M${pt(x + 8, y + r + 2)}L${pt(x + 8, y + h * 0.55)}`, 4, 0.32) : GLOSS(`M${pt(x + r, y + 7)}L${pt(x + w * 0.5, y + 7)}`, 4, 0.32)
    }` + v.svg,
    eyes: v.eyes,
  };
}

function dome(r: number, rh: number): Built {
  const ry = 12;
  const yb = GROUND - ry;
  let svg = `<ellipse cx="${CX}" cy="${yb}" rx="${r}" ry="${ry}" fill="@d" stroke="@d" stroke-width="4"/>`;
  svg += `<path d="M${pt(CX - r, yb)}A${r} ${rh} 0 0 1 ${pt(CX + r, yb)}A${r} ${ry} 0 0 1 ${pt(CX - r, yb)}Z" fill="@c" stroke="@c" stroke-width="4" stroke-linejoin="round"/>`;
  const xs = CX + r * 0.62;
  svg += `<path d="M${pt(xs, yb - rh * 0.785)}A${r} ${rh} 0 0 1 ${pt(CX + r, yb)}A${r} ${ry} 0 0 1 ${pt(xs, yb + ry * 0.785)}Z" fill="@e" opacity=".9"/>`;
  svg += `<path d="M${pt(CX - r * 0.66, yb - rh * 0.52)}A${f1(r * 0.8)} ${f1(rh * 0.8)} 0 0 1 ${pt(CX - r * 0.08, yb - rh * 0.88)}" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".4"/>`;
  const v = visorPill(CX, yb - rh * 0.34, Math.min(r * 1.45, r * 2 - 14), Math.min(27, rh * 0.5));
  return { svg: svg + v.svg, eyes: v.eyes };
}

function tile(w: number, h: number, rr: number): Built {
  const x = CX - w / 2;
  const y = GROUND - h - 6;
  const v = visorPill(CX, y + h * 0.5, w * 0.74, Math.min(h * 0.5, 34));
  return {
    svg: `<rect x="${f1(x)}" y="${f1(y + 6)}" width="${w}" height="${h}" rx="${f1(rr)}" fill="@d"/><rect x="${f1(x)}" y="${f1(y)}" width="${w}" height="${h}" rx="${f1(rr)}" fill="@c"/>${GLOSS(`M${pt(x + rr * 0.8, y + 7)}L${pt(x + w - rr, y + 7)}`, 4, 0.35)}` + v.svg,
    eyes: v.eyes,
  };
}

function snowman(rxb: number, ryb: number, rxt: number, ryt: number): Built {
  const cyb = GROUND - ryb;
  const cyt = cyb - ryb - ryt + (ryb + ryt) * 0.22;
  const ball = (cx: number, cy: number, rx: number, ry: number) =>
    `<ellipse cx="${cx + 2}" cy="${cy + 2}" rx="${rx}" ry="${ry}" fill="@d"/><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="@c"/>${shine(cx, cy, rx, ry)}`;
  const v = visorPill(CX, cyt + ryt * 0.08, Math.min(rxt * 1.6, rxt * 2 - 8), Math.min(26, ryt * 0.85));
  return { svg: ball(CX, cyb, rxb, ryb) + ball(CX, cyt, rxt, ryt) + v.svg, eyes: v.eyes };
}

function gumdrop(w: number, h: number): Built {
  const r = w / 2;
  const x0 = CX - r;
  const x1 = CX + r;
  const yt = GROUND - h;
  const rb = 9;
  const path = (dx: number, dy: number) =>
    `M${pt(x0 + dx, yt + r + dy)}A${r} ${r} 0 0 1 ${pt(x1 + dx, yt + r + dy)}L${pt(x1 + dx, GROUND - rb + dy)}A${rb} ${rb} 0 0 1 ${pt(x1 + dx - rb, GROUND + dy)}L${pt(x0 + dx + rb, GROUND + dy)}A${rb} ${rb} 0 0 1 ${pt(x0 + dx, GROUND - rb + dy)}Z`;
  const v = visorPill(CX, yt + r + (h - r) * 0.3, w * 0.8, Math.min(28, h * 0.4));
  return { svg: `<path d="${path(3, 2)}" fill="@d"/><path d="${path(0, 0)}" fill="@c"/>${GLOSS(`M${pt(x0 + 9, yt + r * 0.9)}L${pt(x0 + 9, yt + h * 0.62)}`, 4, 0.32)}` + v.svg, eyes: v.eyes };
}

// ---------------------------------------------------------------- the catalogue

type Prof = { key: string; name: string; secs: Sec[]; face: number; v: [number, number]; gem?: boolean; plate?: { v: number; H: number; sec: number } };

const PROFS: Prof[] = [
  { key: "prism", name: "Block", secs: [{ rt: 1, rb: 1, h: 1 }], face: 0, v: [0.3, 0.9] },
  { key: "taperup", name: "Tapered", secs: [{ rt: 0.7, rb: 1, h: 1 }], face: 0, v: [0.28, 0.9] },
  { key: "taperdown", name: "Wide top", secs: [{ rt: 1, rb: 0.72, h: 1 }], face: 0, v: [0.28, 0.88] },
  { key: "mesa", name: "Mesa", secs: [{ rt: 0.42, rb: 1, h: 1 }], face: 0, v: [0.3, 0.9] },
  { key: "pyramid", name: "Pyramid", secs: [{ rt: 0, rb: 1, h: 1 }], face: 0, v: [0.42, 0.92], gem: true, plate: { sec: 0, v: 0.66, H: 22 } },
  { key: "plinth", name: "Plinth", secs: [{ rt: 1, rb: 1, h: 0.3 }, { rt: 0.72, rb: 0.72, h: 0.7 }], face: 1, v: [0.22, 0.9] },
  { key: "tiers", name: "Tiers", secs: [{ rt: 1, rb: 1, h: 0.52 }, { rt: 0.64, rb: 0.64, h: 0.48 }], face: 0, v: [0.2, 0.9] },
  { key: "ziggurat", name: "Ziggurat", secs: [{ rt: 1, rb: 1, h: 0.36 }, { rt: 0.78, rb: 0.78, h: 0.34 }, { rt: 0.56, rb: 0.56, h: 0.3 }], face: 0, v: [0.15, 0.88] },
  { key: "mushroom", name: "Mushroom", secs: [{ rt: 0.52, rb: 0.52, h: 0.5 }, { rt: 1, rb: 1, h: 0.5 }], face: 1, v: [0.2, 0.86] },
  { key: "gem", name: "Gem", secs: [{ rt: 1, rb: 0, h: 0.55 }, { rt: 0, rb: 1, h: 0.45 }], face: 0, v: [0.08, 0.6], gem: true, plate: { sec: 0, v: 0.04, H: 24 } },
  { key: "diamond", name: "Diamond", secs: [{ rt: 1, rb: 0, h: 0.5 }, { rt: 0.62, rb: 1, h: 0.32 }], face: 0, v: [0.08, 0.6], gem: true, plate: { sec: 0, v: 0.04, H: 24 } },
  { key: "barrel", name: "Barrel", secs: [{ rt: 1, rb: 0.74, h: 0.5 }, { rt: 0.74, rb: 1, h: 0.5 }], face: 0, v: [0.3, 0.95] },
  { key: "hourglass", name: "Hourglass", secs: [{ rt: 0.62, rb: 1, h: 0.5 }, { rt: 1, rb: 0.62, h: 0.5 }], face: 0, v: [0.3, 0.9] },
  { key: "spool", name: "Spool", secs: [{ rt: 1, rb: 1, h: 0.2 }, { rt: 0.7, rb: 0.7, h: 0.55 }, { rt: 1, rb: 1, h: 0.25 }], face: 1, v: [0.2, 0.85] },
  { key: "goblet", name: "Goblet", secs: [{ rt: 0.78, rb: 0.78, h: 0.6 }, { rt: 1, rb: 0.78, h: 0.4 }], face: 0, v: [0.28, 0.9] },
];

const ROUND_NAMES: Record<string, string> = {
  prism: "Can",
  taperup: "Pot",
  taperdown: "Cup",
  mesa: "Hat",
  pyramid: "Cone",
  plinth: "Stand",
  tiers: "Cake",
  ziggurat: "Pagoda",
  mushroom: "Mushroom",
  gem: "Spinning top",
  diamond: "Spindle",
  barrel: "Barrel",
  hourglass: "Hourglass",
  spool: "Spool",
  goblet: "Goblet",
};

type PolyKind = { key: string; name: string; n: number; rot: number };
const POLYS: PolyKind[] = [
  { key: "cube", name: "Cube", n: 4, rot: 0 },
  { key: "box", name: "Box", n: 4, rot: 45 },
  { key: "tri", name: "Triangle", n: 3, rot: 30 },
  { key: "hept", name: "Heptagon", n: 7, rot: 64.29 },
  { key: "pent", name: "Pentagon", n: 5, rot: 54 },
  { key: "hex", name: "Hex", n: 6, rot: 0 },
  { key: "hexpt", name: "Point hex", n: 6, rot: 30 },
  { key: "oct", name: "Octagon", n: 8, rot: 22.5 },
  { key: "octpt", name: "Point octagon", n: 8, rot: 0 },
];

type Prop = { key: string; name: string; R: number; H: number };
const PROPS: Record<string, Prop> = {
  reg: { key: "reg", name: "", R: 40, H: 40 },
  slim: { key: "slim", name: "Slim ", R: 32, H: 56 },
  wide: { key: "wide", name: "Wide ", R: 45, H: 28 },
};

export type CubeBuddy = BuddyDef & { group: BuddyGroup };
type Cand = { key: string; name: string; group: BuddyGroup; tags: string; built: Built };

function candidates(): Cand[] {
  const out: Cand[] = [];
  const scale = (p: Prof, R: number, H: number): Sec[] => p.secs.map((sc) => ({ rt: sc.rt * R, rb: sc.rb * R, h: sc.h * H }));

  // polygon lathes
  POLYS.forEach((po, pi) => {
    PROFS.forEach((pr, qi) => {
      const alt = (pi + qi) % 2 === 0 ? PROPS.slim : PROPS.wide;
      for (const prop of pr.key === "prism" ? [PROPS.reg, PROPS.slim, PROPS.wide] : [PROPS.reg, alt]) {
        const R = po.n === 8 ? prop.R * 1.1 : prop.R;
        const built = lathePoly(po.n, po.rot, 1, scale(pr, R, prop.H), pr.face, pr.v, pr.plate);
        const group: BuddyGroup = pr.gem ? "gems" : po.n === 4 ? "boxes" : "prisms";
        out.push({ key: `${po.key}.${pr.key}.${prop.key}`, name: `${prop.name}${po.name} ${pr.name.toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()), group, tags: `3d ${po.name} ${pr.name} ${pr.key} ${po.n}-sided`.toLowerCase(), built });
      }
    });
  });
  // long and narrow boxes
  for (const [pk, po] of [["cube", POLYS[0]], ["box", POLYS[1]]] as const) {
    for (const [ak, an, ax] of [["long", "Long ", 1.45], ["narrow", "Narrow ", 0.72]] as const) {
      PROFS.filter((pr) => !(pr.gem && pr.key !== "pyramid" && ak === "narrow")).forEach((pr) => {
        const built = lathePoly(po.n, po.rot, ax, scale(pr, 36, 40), pr.face, pr.v, pr.plate);
        out.push({ key: `${pk}.${pr.key}.${ak}`, name: `${an}${po.name.toLowerCase()} ${pr.name.toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()), group: pr.gem ? "gems" : "boxes", tags: `3d ${po.name} ${pr.name} ${an}`.toLowerCase(), built });
      });
    }
  }
  // round lathes
  PROFS.filter((pr) => pr.key !== "gem" && pr.key !== "diamond").forEach((pr) => {
    for (const prop of [PROPS.reg, PROPS.slim, PROPS.wide]) {
      const built = latheRound(scale(pr, prop.R * 0.95, prop.H), pr.face, pr.v);
      out.push({ key: `round.${pr.key}.${prop.key}`, name: `${prop.name}${ROUND_NAMES[pr.key].toLowerCase()}`.replace(/^./, (c) => c.toUpperCase()), group: pr.gem ? "gems" : "cans", tags: `3d round ${ROUND_NAMES[pr.key]} ${pr.key}`.toLowerCase(), built });
    }
  });
  // round bodies
  for (const rx of [28, 32, 36, 40, 44]) for (const ry of [26, 32, 38]) out.push({ key: `ell.${rx}.${ry}`, name: rx === ry ? `Orb ${rx}` : `${rx > ry ? "Squashed" : "Tall"} orb ${rx}x${ry}`, group: "rounds", tags: "3d orb ball sphere", built: ellipsoid(rx, ry) });
  for (const [rx, ry] of [[26, 36], [29, 38], [32, 40], [34, 36], [30, 34]]) {
    out.push({ key: `egg.${rx}.${ry}`, name: `Egg ${rx}x${ry}`, group: "rounds", tags: "3d egg oval", built: egg(rx, ry, false) });
    out.push({ key: `pear.${rx}.${ry}`, name: `Pear ${rx}x${ry}`, group: "rounds", tags: "3d pear drop bulb", built: egg(rx, ry, true) });
  }
  for (const w of [36, 44, 52]) for (const h of [58, 68, 78]) out.push({ key: `pillv.${w}.${h}`, name: `Pill ${w}x${h}`, group: "rounds", tags: "3d pill capsule", built: pillBody(w, h) });
  for (const [w, h] of [[78, 40], [84, 46], [70, 36], [86, 54]]) out.push({ key: `pillh.${w}.${h}`, name: `Long pill ${w}x${h}`, group: "rounds", tags: "3d pill capsule long", built: pillBody(w, h) });
  for (const r of [36, 42, 46]) for (const rh of [36, 46, 56]) out.push({ key: `dome.${r}.${rh}`, name: `Dome ${r}x${rh}`, group: "rounds", tags: "3d dome half sphere", built: dome(r, rh) });
  for (const [w, h, rr] of [[84, 64, 22], [74, 66, 24], [66, 60, 30], [88, 56, 18], [78, 70, 35], [60, 70, 30], [70, 50, 25], [82, 62, 31]]) out.push({ key: `tile.${w}.${h}.${rr}`, name: `Tile ${w}x${h}`, group: "rounds", tags: "3d tile app icon square rounded", built: tile(w, h, rr) });
  for (const [a, b2, c, d] of [[34, 28, 24, 20], [38, 30, 22, 19], [30, 26, 26, 22], [36, 32, 20, 17], [32, 24, 22, 20], [40, 26, 26, 18]]) out.push({ key: `snow.${a}.${b2}.${c}.${d}`, name: `Snowman ${a}-${c}`, group: "rounds", tags: "3d snowman stack double", built: snowman(a, b2, c, d) });
  for (const [w, h] of [[56, 70], [64, 62], [50, 76], [70, 56], [60, 52], [46, 64]]) out.push({ key: `drop.${w}.${h}`, name: `Gumdrop ${w}x${h}`, group: "rounds", tags: "3d gumdrop arch candy", built: gumdrop(w, h) });
  return out;
}

// ---------------------------------------------------------------- colours, motions, faces

function hsl(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * c).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const MOTIONS: BuddyMotion[] = ["bob", "hop", "float", "sway", "wiggle", "pulse", "bob", "hop"];
const FACES: BuddyFace[] = ["dot", "round", "wink", "joy", "sparkle", "love", "wow", "dot"];

/** the original 14 ids stay valid (bots.ts uses them): each now points at one of the new bodies */
const CLASSIC: [string, string, string][] = [
  ["cw-orange", "cube.prism.reg", "#f5a524"],
  ["cw-violet", "box.prism.reg", "#7c4dff"],
  ["cw-blue", "hex.prism.reg", "#2f6df6"],
  ["cw-pink", "oct.prism.reg", "#e6338f"],
  ["cw-indigo", "cube.plinth.reg", "#4f46e5"],
  ["cw-mint", "pent.prism.reg", "#1fb99a"],
  ["cw-red", "tri.prism.reg", "#ef4444"],
  ["cw-sky", "hexpt.prism.reg", "#38bdf8"],
  ["cw-slab-violet", "cube.prism.wide", "#8b5cf6"],
  ["cw-slab-orange", "box.prism.wide", "#fb923c"],
  ["cw-slab-teal", "hex.prism.wide", "#14b8a6"],
  ["cw-tower", "cube.prism.slim", "#6366f1"],
  ["cw-orb", "ell.36.38", "#7c6cff"],
  ["cw-visor", "tile.84.64.22", "#5b4cf5"],
];

const TARGET = 338;

function make(): CubeBuddy[] {
  const all = candidates();
  const classicKeys = new Set(CLASSIC.map((c) => c[1]));
  const keep = all.filter((c) => !classicKeys.has(c.key));
  const chosen: Cand[] = [];
  // spread the picks over every family so no kind is cut off
  const need = TARGET - CLASSIC.length;
  const step = keep.length / need;
  for (let i = 0; i < need; i++) chosen.push(keep[Math.min(keep.length - 1, Math.floor(i * step))]);
  const seen = new Set<string>();
  const uniq = chosen.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
  for (const c of keep) if (uniq.length < need && !seen.has(c.key)) (seen.add(c.key), uniq.push(c));

  const out: CubeBuddy[] = [];
  const mk = (id: string, c: Cand, hex: string, i: number): CubeBuddy => {
    const def = b(id, c.name, hex, c.built.eyes, c.built.svg, {
      ink: "#ffffff",
      blush: false,
      motion: MOTIONS[i % MOTIONS.length],
      face: FACES[i % FACES.length],
      skew: c.built.skew || undefined,
      tags: c.tags,
    });
    return { ...def, group: c.group };
  };
  let i = 0;
  for (const [id, key, hex] of CLASSIC) {
    const c = all.find((x) => x.key === key);
    if (!c) throw new Error("missing classic shape " + key);
    out.push(mk(id, c, hex, i++));
  }
  for (const c of uniq) {
    const hue = (i * 47 + (i % 7) * 11) % 360;
    out.push(mk("cb-" + c.key.replace(/\./g, "-"), c, hsl(hue, 62 + ((i * 5) % 18), 52 + ((i * 3) % 9)), i));
    i++;
  }
  return out;
}

export const CUBES: CubeBuddy[] = make();
