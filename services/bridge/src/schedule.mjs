// Routine schedule maths — port of the pure parts of lib/schedule.ts
// (Kadam 2): 5-field cron with timezone + DST, "every N minutes" anchored,
// one-shot "at", quiet hours. The bridge cron uses nextRun() to advance a
// routine after dispatching it, exactly like lib/routines-server.ts does.
// Human-text parsing stays in the app (routines are created there).

const MIN = 60_000;
const DAY = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOWS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MACROS = {
  "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *",
};

function parseField(src, lo, hi, names, isDow = false) {
  const out = new Set();
  const num = (t) => {
    const idx = names ? names.indexOf(t.toLowerCase().slice(0, 3)) : -1;
    const n = idx >= 0 && /^[a-z]+$/i.test(t) ? idx + (names === MONTHS ? 1 : 0) : Number(t);
    if (!Number.isInteger(n) || !/^[a-z0-9]+$/i.test(t)) throw new Error(`Bad value "${t}" in cron field "${src}".`);
    return n;
  };
  for (const part of src.split(",")) {
    if (!part) throw new Error(`Empty item in cron field "${src}".`);
    const [range, stepTxt] = part.split("/");
    const step = stepTxt === undefined ? 1 : Number(stepTxt);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step in cron field "${src}".`);
    let a, b;
    if (range === "*") { a = lo; b = hi; }
    else if (range.includes("-")) { const [x, y] = range.split("-"); a = num(x); b = num(y); }
    else { a = num(range); b = stepTxt === undefined ? a : hi; }
    if (isDow && a === 7 && b === 7) { a = 0; b = 0; }
    const top = isDow ? 7 : hi;
    if (a < lo || b > top || a > b) throw new Error(`Value out of range in cron field "${src}" (${lo}-${top}).`);
    for (let v = a; v <= b; v += step) out.add(isDow && v === 7 ? 0 : v);
  }
  return { values: [...out].sort((x, y) => x - y), star: src.startsWith("*") };
}

export function parseCron(expr) {
  const e = MACROS[String(expr).trim().toLowerCase()] ?? String(expr).trim();
  const f = e.split(/\s+/);
  if (f.length !== 5) throw new Error("A cron expression has 5 fields.");
  const min = parseField(f[0], 0, 59), hour = parseField(f[1], 0, 23),
    dom = parseField(f[2], 1, 31), mon = parseField(f[3], 1, 12, MONTHS),
    dow = parseField(f[4], 0, 6, DOWS, true);
  return { min: min.values, hour: hour.values, dom: new Set(dom.values),
    mon: new Set(mon.values), dow: new Set(dow.values), domStar: dom.star, dowStar: dow.star };
}

const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    dtfCache.set(tz, f);
  }
  return f;
}
export function isValidTz(tz) { try { dtf(tz); return true; } catch { return false; } }
export const safeTz = (tz) => (tz && isValidTz(tz) ? tz : "UTC");

export function localParts(ms, tz) {
  const p = {};
  for (const x of dtf(tz).formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const h = (p.hour ?? 0) % 24;
  return { y: p.year, mo: p.month, d: p.day, h, mi: p.minute, s: p.second,
    dow: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}
function offsetMs(ms, tz) {
  const p = localParts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
export function zonedToUtc(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const valid = [], all = [];
  for (const off of new Set([offsetMs(guess - DAY, tz), offsetMs(guess + DAY, tz)])) {
    const t = guess - off;
    all.push(t);
    const p = localParts(t, tz);
    if (p.y === y && p.mo === mo && p.d === d && p.h === h && p.mi === mi) valid.push(t);
  }
  return valid.length ? Math.min(...valid) : Math.max(...all);
}

const dayOk = (c, mo, d, wd) => {
  if (!c.mon.has(mo)) return false;
  const a = c.dom.has(d), b = c.dow.has(wd);
  return c.domStar || c.dowStar ? a && b : a || b;
};

export function nextCron(expr, tz, after) {
  const c = parseCron(expr);
  const z = safeTz(tz);
  const s = localParts(after, z);
  const base = Date.UTC(s.y, s.mo - 1, s.d);
  for (let i = 0; i <= 366 * 8; i++) {
    const day = new Date(base + i * DAY);
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate();
    if (!dayOk(c, mo, d, day.getUTCDay())) continue;
    for (const h of c.hour) for (const mi of c.min) {
      const t = zonedToUtc(y, mo, d, h, mi, z);
      if (t > after) return t;
    }
  }
  return null;
}

/** First run strictly after `after` (null = finished one-shot). Same as lib/schedule.ts. */
export function nextRun(schedule, after) {
  if (!schedule || typeof schedule !== "object") return null;
  if (schedule.kind === "every") {
    const step = Math.max(1, Number(schedule.minutes) || 0) * MIN;
    const anchor = Number(schedule.anchor) || 0;
    if (!step) return null;
    return anchor + (Math.floor((after - anchor) / step) + 1) * step;
  }
  if (schedule.kind === "at") return Number(schedule.at) > after ? Number(schedule.at) : null;
  if (schedule.kind === "cron") {
    try { return nextCron(schedule.expr, schedule.tz, after); } catch { return null; }
  }
  return null;
}

/** Old routines only have everyMinutes (lib/routines-core.ts effectiveSchedule). */
export const effectiveSchedule = (r, now = Date.now()) =>
  r.schedule ?? { kind: "every", minutes: Math.max(5, Math.round(r.everyMinutes) || 1440), anchor: r.nextRunAt || now };

export function inQuietHours(ms, tz, start, end) {
  const toMin = (t) => {
    const m = String(t ?? "").match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return -1;
    const h = Number(m[1]), mi = Number(m[2]);
    return h <= 23 && mi <= 59 ? h * 60 + mi : -1;
  };
  const a = toMin(start), b = toMin(end);
  if (a < 0 || b < 0 || a === b) return false;
  const p = localParts(ms, safeTz(tz));
  const t = p.h * 60 + p.mi;
  return a < b ? t >= a && t < b : t >= a || t < b;
}
