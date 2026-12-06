// The video director: plan -> ten designs per scene -> the critic picks -> one video artifact. A fake model stands in for the real one.
import test from "node:test";
import assert from "node:assert/strict";
import { directVideo, designScene, scoreScene, parsePlan, parseVariants, fallbackPlan, wantsNewVideo, findSeconds, DESIGN_VARIANTS } from "../../lib/video-director.ts";
import { parseVideoSpec, buildSrcDoc, makeArtifact } from "../../lib/artifacts.ts";

const good = { duration: 5, bg: { type: "gradient", colors: ["#0f172a", "#1d4ed8"], angle: 135 }, elements: [
  { type: "text", text: "Big idea", x: 0.5, y: 0.4, size: 88, weight: 800, color: "#ffffff", anim: "fadeUp", delay: 0.2 },
  { type: "text", text: "Simple and fast", x: 0.5, y: 0.58, size: 44, color: "#e5e7eb", anim: "fade", delay: 0.9 },
  { type: "shape", shape: "rect", x: 0.5, y: 0.7, w: 0.15, h: 0.01, color: "#3FC9AE", anim: "slideLeft", delay: 1.4 }] };
const bad = { duration: 5, bg: "#ffffff", elements: [
  { type: "text", text: "This is a very very long headline that will never fit inside the frame at all", x: 0.5, y: 0.5, size: 110, color: "#fafafa" },
  { type: "text", text: "Another long overlapping line of text on top", x: 0.5, y: 0.52, size: 110, color: "#fafafa" }] };

test("the critic prefers a readable, animated, well-fitted scene over a crowded, low-contrast one", () => {
  assert.ok(scoreScene(good, 1280, 720) > scoreScene(bad, 1280, 720) + 6);
  const late = { ...good, elements: good.elements.map((e) => ({ ...e, delay: 4.9 })) };
  assert.ok(scoreScene(good, 1280, 720) > scoreScene(late, 1280, 720));
});

function fakeModel({ failDesign = false, truncate = false } = {}) {
  const calls = { plan: 0, design: 0 };
  const ask = async (system, prompt) => {
    if (/plan short videos/.test(system)) {
      calls.plan++;
      return "```json\n" + JSON.stringify({ title: "Study Tips", aspect: "9:16", music: "upbeat", palette: { bg: "#0b0b10", bg2: "#1e1b4b", accent: "#3FC9AE", accent2: "#E7B24D", text: "#ffffff" },
        scenes: [1, 2, 3, 4].map((n) => ({ n, seconds: 5, goal: `Goal ${n}`, narration: `Narration ${n}`, caption: `Caption ${n}`, idea: `Idea ${n}` })) }) + "\n```";
    }
    calls.design++;
    if (failDesign) throw new Error("model down");
    const variants = Array.from({ length: DESIGN_VARIANTS }, (_, i) => ({ name: `Approach ${i + 1}`, scene: i === 6 ? good : bad }));
    const text = JSON.stringify({ variants, pick: 2, why: "reads best" });
    return truncate ? text.slice(0, Math.floor(text.length * 0.72)) : text;
  };
  return { ask, calls };
}

test("directing a video: a plan, ten designs for every scene, the best one kept, one valid video artifact", async () => {
  const { ask, calls } = fakeModel();
  const status = [];
  let plan = "";
  const out = await directVideo("30 second reel about study tips", ask, { onStatus: (s) => status.push(s), onPlan: (p) => (plan = p) });
  assert.equal(calls.plan, 1);
  assert.equal(calls.design, 4);                       // one design call per scene, each asking for ten versions
  assert.match(plan, /Plan: Study Tips/); assert.match(plan, /9:16/);
  assert.ok(status.some((s) => /Scene 3 of 4: designing 10 versions/.test(s)));
  assert.deepEqual(out.scenes.map((s) => s.chosen), Array(4).fill("Approach 7")); // the critic chose the good version, not the model's pick (2)
  assert.equal(out.scenes[0].tried.length, 10);
  const m = /^```artifact type="video" id="([^"]+)" title="([^"]+)"\n([\s\S]*)\n```$/.exec(out.artifact);
  assert.ok(m, "artifact block");
  const spec = parseVideoSpec(m[3]);
  assert.equal(spec.height, 1280); assert.equal(spec.scenes.length, 4); assert.equal(spec.music, "upbeat");
  assert.equal(spec.scenes[1].notes.tried.length, 10); assert.equal(spec.scenes[1].notes.chosen, "Approach 7");
  assert.equal(spec.scenes[2].narration, "Narration 3"); assert.equal(spec.scenes[2].caption, "Caption 3");
  assert.ok(buildSrcDoc(makeArtifact({ type: "video" }, m[3])));
});

test("a cut-off answer is rescued, and a dead model still gives a playable video", async () => {
  const cut = await directVideo("make a video about tea", fakeModel({ truncate: true }).ask);
  assert.ok(cut.scenes.every((s) => s.tried.length >= 3 && s.tried.length < 10));
  const dead = await directVideo("make a video about tea", fakeModel({ failDesign: true }).ask);
  assert.ok(dead.scenes.every((s) => s.chosen === "Safe layout"));
  const body = /\n([\s\S]*)\n```$/.exec(dead.artifact)[1];
  assert.equal(parseVideoSpec(body).scenes.length, 4);
  const noModel = await directVideo("make a video about tea", async () => { throw new Error("offline"); });
  assert.ok(parseVideoSpec(/\n([\s\S]*)\n```$/.exec(noModel.artifact)[1]).scenes.length >= 4);
});

test("parsing: plans and variants in sloppy shapes", () => {
  assert.equal(parsePlan("nonsense", "x"), null);
  assert.equal(parsePlan('{"scenes":[{"goal":"a"}]}', "x"), null);        // one scene is not a video
  const p = parsePlan("{ title: 'T', scenes: [ {goal:'a', seconds: 99}, {goal:'b', narration:'hi'}, ] }", "reel");
  assert.equal(p.aspect, "9:16"); assert.equal(p.scenes[0].seconds, 9); assert.equal(p.scenes[1].caption, "hi");
  assert.equal(parseVariants('{"variants":[{"name":"A","scene":{"elements":[]}},{"name":"B","scene":{"elements":[]}}],"pick":2}').pick, 2);
  assert.equal(fallbackPlan("tea ad", 30).scenes.length, 5);
});

test("only a request for a NEW video starts the director", () => {
  assert.equal(wantsNewVideo("30 second ka reel banao study tips par", false), true);
  assert.equal(wantsNewVideo("AgenticVenus ki launch video banao", false), true);
  assert.equal(wantsNewVideo("video kaise banate hain?", false), false);
  assert.equal(wantsNewVideo("scene 3 ko change karo video mein", true), false);
  assert.equal(wantsNewVideo("make a promo video for my cafe", true), true);
  assert.equal(wantsNewVideo("ek website banao", false), false);
  assert.equal(wantsNewVideo("mera video dekh do", false), false);
  assert.equal(wantsNewVideo("write a script for my video", false), false);
  assert.equal(findSeconds("30 second ka reel"), 30); assert.equal(findSeconds("1 minute video"), 60); assert.equal(findSeconds("video banao"), null);
});

test("designScene gives notes with every version tried", async () => {
  const plan = parsePlan(JSON.stringify({ title: "T", scenes: [{ goal: "a", seconds: 4 }, { goal: "b", seconds: 4 }] }), "x");
  const r = await designScene(plan, 0, async () => JSON.stringify({ variants: [{ name: "One", scene: good }, { name: "Two", scene: bad }, { name: "Three", scene: good }], pick: 2, why: "x" }));
  assert.equal(r.scene.notes.tried.length, 3); assert.ok(["One", "Three"].includes(r.chosen)); assert.equal(r.scene.duration, 4);
});
