import test from "node:test";
import assert from "node:assert/strict";
import { PRESETS, presetById, css } from "../../lib/theme-presets.ts";

const rgb = (t) => t.split(" ").map(Number);
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test("every preset is well formed", () => {
  const ids = new Set();
  for (const p of PRESETS) {
    assert.ok(!ids.has(p.id), `duplicate id ${p.id}`); ids.add(p.id);
    assert.ok(p.mode === "dark" || p.mode === "light");
    for (const k of ["bg", "panel", "panel2", "line", "ink", "muted", "faint"]) {
      assert.match(p.vars[k], /^\d{1,3} \d{1,3} \d{1,3}$/, `${p.id}.${k}`);
      assert.ok(rgb(p.vars[k]).every((n) => n >= 0 && n <= 255));
    }
  }
  assert.equal(presetById("tide").label, "Tide");
  assert.equal(presetById("nope"), undefined);
  assert.equal(css("1 2 3"), "rgb(1, 2, 3)");
});

test("text is readable on every preset (WCAG: body text 4.5, secondary text 3)", () => {
  for (const p of PRESETS) {
    for (const surface of ["bg", "panel", "panel2"]) {
      assert.ok(ratio(p.vars.ink, p.vars[surface]) >= 4.5, `${p.id}: ink on ${surface} = ${ratio(p.vars.ink, p.vars[surface]).toFixed(2)}`);
      assert.ok(ratio(p.vars.muted, p.vars[surface]) >= 3, `${p.id}: muted on ${surface} = ${ratio(p.vars.muted, p.vars[surface]).toFixed(2)}`);
    }
  }
});

test("dark presets are dark and light presets are light", () => {
  for (const p of PRESETS) {
    const l = lum(rgb(p.vars.bg));
    assert.ok(p.mode === "dark" ? l < 0.1 : l > 0.5, `${p.id} bg luminance ${l.toFixed(2)}`);
  }
});
