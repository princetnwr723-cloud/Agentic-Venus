// P1 agent upgrades: parallel_browse (read-only, max 4 tabs), checkpoint/resume,
// end-of-task self-check, human-check handoff card, teach-a-task recipe recording.
// The runner is a template string: its pure helpers are extracted from the shipped
// source between the P1-PURE markers and run for real; the rest is asserted on source.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PC_RUNNER_SOURCE, PC_RUNNER_VERSION } from "../../lib/pc-runner-script.ts";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

const pureStart = PC_RUNNER_SOURCE.indexOf("// P1-PURE-BEGIN");
const pureEnd = PC_RUNNER_SOURCE.indexOf("// P1-PURE-END");
assert.ok(pureStart >= 0 && pureEnd > pureStart, "pure helper markers present in shipped runner");
const pure = new Function(
  PC_RUNNER_SOURCE.slice(pureStart, pureEnd) +
    "\nreturn { validateParallel, hardClaims, claimCheck, makeCheckpoint, validCheckpoint, resumeSeed, checkpointFromContext, stripCheckpointContext, humanCheckRequest, isHumanCheckAsk };"
)();

test("parallel_browse validation: 1-4 tasks, http(s) only, no logins in the URL", () => {
  const ok = pure.validateParallel({ tasks: [{ url: "example.com/a", ask: "price" }, { url: "https://shop.example/b" }] });
  assert.equal(ok.tasks.length, 2);
  assert.equal(ok.tasks[0].url, "https://example.com/a");
  assert.equal(ok.tasks[0].ask, "price");

  const five = pure.validateParallel({ tasks: Array.from({ length: 5 }, (_, i) => ({ url: "https://e" + i + ".example" })) });
  assert.match(five.error, /max is 4/);
  assert.match(pure.validateParallel({ tasks: [] }).error, /1 to 4/);
  assert.match(pure.validateParallel({}).error, /tasks array/);
  assert.match(pure.validateParallel({ tasks: [{ ask: "x" }] }).error, /no url/);
  assert.match(pure.validateParallel({ tasks: [{ url: "file:///etc/passwd" }] }).error, /http or https/);
  assert.match(pure.validateParallel({ tasks: [{ url: "javascript:alert(1)" }] }).error, /http or https/);
  assert.match(pure.validateParallel({ tasks: [{ url: "https://user:pw@example.com/" }] }).error, /must not contain a login/);
});

test("self-check: hard claims (numbers/URLs) are checked against the observation corpus", () => {
  const corpus = "URL: https://shop.example/item\nTITLE: Widget\nPrice 1,299.00, rating 4.8, 250 reviews";
  const good = pure.claimCheck("The Widget costs 1299.00 with rating 4.8 from 250 reviews: https://shop.example/item", corpus);
  assert.deepEqual(good.unsupported, []);
  assert.ok(good.checked >= 4);

  const bad = pure.claimCheck("It costs 999.50 and ships in 365 days. See https://invented.example/deal", corpus);
  assert.ok(bad.unsupported.includes("999.50"));
  assert.ok(bad.unsupported.includes("365"));
  assert.ok(bad.unsupported.includes("https://invented.example/deal"));

  // small plain counts are not hard claims; numbers inside URLs are not double-counted
  assert.deepEqual(pure.hardClaims("found 3 options at https://x.example/p12345").nums, []);
  assert.deepEqual(pure.claimCheck("Done, no figures here.", "").unsupported, []);

  // scaled counts: page said 531M / 31.5M, summary says 531 million - same fact, no self-check loop
  const yt = "MrBeast 531M subscribers. Sourav Joshi 31.5M subscribers.";
  assert.deepEqual(pure.claimCheck("MrBeast has 531 million subscribers and Sourav Joshi 31.5 million.", yt).unsupported, []);
  assert.deepEqual(pure.claimCheck("MrBeast: 531,000,000 subscribers.", yt).unsupported, []);
  assert.ok(pure.claimCheck("MrBeast has 999 million subscribers.", yt).unsupported.length > 0);
});

test("checkpoint shape + resume seed: continue, do not redo", () => {
  const cp = pure.makeCheckpoint({
    notes: Array.from({ length: 30 }, (_, i) => "note " + i),
    history: Array.from({ length: 30 }, (_, i) => i + ". step"),
    actions: 17, url: "https://example.com/list", lastOutput: "x".repeat(2000),
  });
  assert.equal(cp.v, 1);
  assert.equal(cp.actions, 17);
  assert.equal(cp.url, "https://example.com/list");
  assert.equal(cp.notes.length, 20);
  assert.equal(cp.completed.length, 14);
  assert.equal(cp.lastObservation.length, 600);
  assert.ok(cp.at > 0);

  const seed = pure.resumeSeed(cp);
  assert.match(seed, /^RESUMED:/);
  assert.match(seed, /already did 17 action/);
  assert.match(seed, /do NOT redo/);
  assert.equal(pure.resumeSeed(null), "");
  assert.equal(pure.validCheckpoint({ notes: "nope" }), null);
});

test("checkpoint rides the context marker and is stripped from what the model sees", () => {
  const cp = pure.makeCheckpoint({ notes: ["price is 499"], history: ["1. open shop"], actions: 3, url: "https://shop.example" });
  const ctx = "chat memory here\n\n[VENUS-CHECKPOINT]" + JSON.stringify(cp) + "[/VENUS-CHECKPOINT]";
  const back = pure.checkpointFromContext(ctx);
  assert.equal(back.actions, 3);
  assert.deepEqual(back.notes, ["price is 499"]);
  assert.equal(pure.stripCheckpointContext(ctx), "chat memory here");
  assert.equal(pure.checkpointFromContext("no marker"), null);
  assert.equal(pure.checkpointFromContext("[VENUS-CHECKPOINT]{bad json[/VENUS-CHECKPOINT]"), null);
});

test("human-check card: structured kind, clear English instructions", () => {
  const req = pure.humanCheckRequest("shop.example");
  assert.equal(req.kind, "human_check");
  assert.equal(req.title, "Human check needed");
  assert.match(req.message, /This site is showing a human check on shop\.example\./);
  assert.match(req.message, /Open Take control, solve it, then press "I'm done, continue" - I'll continue from here\./);
  assert.equal(req.instructions, req.message);

  assert.equal(pure.isHumanCheckAsk("HUMAN CHECK: this site shows a captcha"), true);
  assert.equal(pure.isHumanCheckAsk("Please verify you are human"), true);
  assert.equal(pure.isHumanCheckAsk("Which colour do you want?"), false);
});

test("runner wiring: action allowed, prompt guidance, checkpoint cadence, evidence in final state", () => {
  assert.ok(Number(PC_RUNNER_VERSION) >= 23);
  assert.match(PC_RUNNER_SOURCE, /"parallel_browse"/);
  assert.match(PC_RUNNER_SOURCE, /parallel_browse.*up to 4 pages AT ONCE/);
  assert.match(PC_RUNNER_SOURCE, /NEVER use it for login, payment, forms or any outward action/);
  assert.match(PC_RUNNER_SOURCE, /async function parallelBrowse/);
  assert.match(PC_RUNNER_SOURCE, /Promise\.all\(tasks\.map/);
  assert.match(PC_RUNNER_SOURCE, /orig\.bringToFront/);
  // checkpoint every 5 actions, on note, and before done; resume seeds history/notes
  assert.match(PC_RUNNER_SOURCE, /actions % 5 === 0\) saveCheckpoint\(\)/);
  assert.match(PC_RUNNER_SOURCE, /resumeSeed\(resumeCp\)/);
  assert.match(PC_RUNNER_SOURCE, /job\.checkpoint.*job\.resumeFrom.*checkpointFromContext/);
  // self-check gate: once, then evidence recorded in the final save()
  assert.match(PC_RUNNER_SOURCE, /SELF-CHECK BEFORE DONE/);
  assert.match(PC_RUNNER_SOURCE, /evidence: P1\.evidence\.slice\(-12\)/);
  assert.match(PC_RUNNER_SOURCE, /checkpoint: P1\.checkpoint/);
  // teach-a-task prompt + recording for open_url / page_text / parallel_browse
  assert.match(PC_RUNNER_SOURCE, /TEACH-A-TASK: a successful run is saved as a recipe the user can replay free/);
  assert.match(PC_RUNNER_SOURCE, /recPush\(\{kind: "browse", url: u, ops: \[\]\}\)/);
  assert.match(PC_RUNNER_SOURCE, /for \(const u of combined\.okUrls\) recPush/);
  // human-check pending + login wording
  assert.match(PC_RUNNER_SOURCE, /ask\(humanCheckRequest\(site\)\)/);
  assert.match(PC_RUNNER_SOURCE, /kind: "login", site: site, title: "Log in to "/);
  assert.match(PC_RUNNER_SOURCE, /subkind: "login"/);
});

test("the generated runner script is valid JavaScript with no template-string breakers", () => {
  assert.ok(!PC_RUNNER_SOURCE.includes("`"));
  assert.ok(!PC_RUNNER_SOURCE.includes("${"));
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "runner-p1-")), "pc-runner.mjs");
  fs.writeFileSync(f, PC_RUNNER_SOURCE);
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("app plumbing: checkpoint pass-through, human_check rides the handoff card, recipe metadata", () => {
  const agent = read("lib/pc-agent.ts");
  assert.match(agent, /checkpoint\?: PcCheckpoint \| null/);
  assert.match(agent, /checkpoint: checkpoint \?\? undefined/);
  assert.match(agent, /p\.kind === "human_check"/);
  assert.match(agent, /kind: "handoff", message: p\.message/);
  assert.match(agent, /checkpoint: deleteField\(\)/);

  const route = read("app/api/runner/route.ts");
  assert.match(route, /checkpointMarker\(body\.checkpoint\)/);
  assert.match(route, /\[VENUS-CHECKPOINT\]/);

  const recipes = read("lib/recipes.ts");
  assert.match(recipes, /createdFrom\?: string/);
  assert.match(recipes, /export function recipeSite/);
  assert.match(recipes, /failedStep\?: string; failedReason\?: string/);
  assert.match(recipes, /recipe step \$\{i \+ 1\}\/\$\{n\} broke/);
});
