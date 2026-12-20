import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("marketplace card: name and category never overlap on the art", () => {
  const s = read("components/marketplace/MarketplaceHub.tsx");
  assert.ok(!s.includes("absolute bottom-3 right-3"), "category tag must not sit on the art");
  assert.ok(s.includes("line-clamp-2 break-words text-base font-semibold"), "full name below the art");
  assert.ok(s.includes("grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"), "phone 1, tablet 2-3, PC 4");
  assert.ok(!s.includes("official and"), "no listing-count clutter in the header");
});

test("library buttons are normal pills that never wrap into eggs", () => {
  const s = read("components/surfaces/views/LibraryView.tsx");
  assert.ok(s.includes("h-10 whitespace-nowrap rounded-full"), "fixed-height nowrap buttons");
  assert.ok(s.includes("grid gap-4 md:grid-cols-2 xl:grid-cols-3"));
});

test("every surface says its job in one short line", () => {
  assert.ok(read("components/surfaces/views/LibraryView.tsx").includes('sub="Files your coworkers made."'));
  assert.ok(read("components/surfaces/views/PlanningView.tsx").includes('sub="Work that runs on a schedule."'));
  assert.ok(read("components/surfaces/views/HomeView.tsx").includes('sub="Your team, today."'));
  assert.ok(read("components/surfaces/views/WorkflowsView.tsx").includes('sub="Saved work you can run again."'));
});
