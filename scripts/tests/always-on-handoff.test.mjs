// Always-on agent, click/scroll stability and the handoff link system.
// Born from Prince's iPad test, 22 Dec 2026: a flight task looped 38 steps /
// 8m28s, the suggestion dropdown was never selected, the year 2023 was typed,
// Stop did not stop the steps bar, and [12] element numbers + yt-dlp logs
// were shown to the owner with US-locale prices.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  localeFor, formatMoney, resolveFutureDate, flightHandoff, hotelHandoff,
  shoppingHandoff, trainHandoff, foodHandoff, genericHandoff, fastSearchUrl,
  normHandoff, plainHandoffText, handoffFence, urlCarries,
} from "../../lib/handoff-core.ts";
import {
  mapRunState, progressLine, serializePendingTurn, parsePendingTurn,
  resumeDecision, notifyDecision, newStopGate, pressStop, acceptStepLine,
  heartbeatStale, progressRecord,
} from "../../lib/always-on-core.ts";
import {
  stepBudgetForTask, clampMaxSteps, LoopDetector, actionSignature,
  pickSuggestion, verifyFieldValue, looksLikeAutocomplete, looksLikeDateField,
  isInternalLog, cleanStepLine, cleanStepLines,
} from "../../lib/browser-stability-core.ts";

const src = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const INDIA = localeFor({ timeZone: "Asia/Kolkata" });

/* ---------------------------------------------------------- always-on state */

test("always-on: honest states working / waiting-for-you / done / stopped / problem", () => {
  assert.equal(mapRunState({ status: "running" }), "working");
  assert.equal(mapRunState({ status: "queued" }), "working");
  assert.equal(mapRunState({ status: "paused" }), "waiting_for_you");
  assert.equal(mapRunState({ status: "running", pending: { id: "q1" } }), "waiting_for_you");
  assert.equal(mapRunState({ status: "done" }), "done");
  assert.equal(mapRunState({ status: "stopped" }), "stopped");
  assert.equal(mapRunState({ status: "error" }), "problem");
  assert.equal(mapRunState({ status: "running", stopRequested: true }), "stopped");
  assert.match(progressLine({ state: "working", step: 6, maxSteps: 16, startedAt: 0, now: 72_000 }),
    /close the app.*step 6 of 16.*1m 12s/);
});

test("always-on: a turn interrupted by closing the app resumes, never lost or doubled", () => {
  const now = 1_800_000_000_000;
  const raw = serializePendingTurn({ chatId: "c1", text: "flights Delhi to Mumbai", at: now, requestId: "req-12345678" });
  const p = parsePendingTurn(raw, now + 60_000);
  assert.equal(p.chatId, "c1");
  assert.equal(p.requestId, "req-12345678");
  // overnight close still resumes; after 24h the marker expires
  assert.ok(parsePendingTurn(raw, now + 20 * 3600_000));
  assert.equal(parsePendingTurn(raw, now + 25 * 3600_000), null);
  assert.equal(parsePendingTurn("not json", now), null);
  assert.equal(parsePendingTurn(null, now), null);

  assert.equal(resumeDecision({ pending: p, lastMessageRole: "user", lastMessageAt: now }).action, "resume_server");
  assert.equal(resumeDecision({ pending: p, lastMessageRole: "user", lastMessageAt: now, serverRunActive: true }).action, "already_running");
  assert.equal(resumeDecision({ pending: p, lastMessageRole: "user", lastMessageAt: now, browserJobRunning: true }).action, "already_running");
  assert.equal(resumeDecision({ pending: p, lastMessageRole: "assistant", lastMessageAt: now + 5000 }).action, "already_answered");
  assert.equal(resumeDecision({ pending: null }).action, "drop");
});

test("always-on: push once on done / needs-you, never for every step", () => {
  assert.equal(notifyDecision("working", "done"), "done");
  assert.equal(notifyDecision("working", "waiting_for_you"), "needs_you");
  assert.equal(notifyDecision("working", "problem"), "problem");
  assert.equal(notifyDecision("working", "working"), null);
  assert.equal(notifyDecision("done", "done"), null);
  assert.equal(notifyDecision("idle", "done"), null);
});

test("stop: the steps bar halts immediately and late step lines are rejected", () => {
  const gate = pressStop(newStopGate(), 1000);
  assert.equal(acceptStepLine(gate, 999), true);
  assert.equal(acceptStepLine(gate, 1001), false);
  assert.equal(acceptStepLine(newStopGate(), 5000), true);
  // pressing stop twice keeps the first time
  assert.equal(pressStop(gate, 2000).stoppedAt, 1000);
});

test("always-on: heartbeat staleness and the persisted progress record", () => {
  assert.equal(heartbeatStale(Date.now()), false);
  assert.equal(heartbeatStale(Date.now() - 120_000), true);
  assert.equal(heartbeatStale(0), true);
  const rec = progressRecord({ status: "running", step: 3, maxSteps: 16, startedAt: 1000, now: 61_000 });
  assert.equal(rec.state, "working");
  assert.equal(rec.step, 3);
  assert.equal(rec.maxSteps, 16);
  assert.match(rec.label, /step 3 of 16/);
  assert.equal(progressRecord({ status: "running", pending: { id: "q" } }).state, "waiting_for_you");
});

/* --------------------------------------------------------- click stability */

test("step budgets: a flight search gets 16 steps, never practical-unlimited", () => {
  assert.equal(stepBudgetForTask("Find flights Delhi to Mumbai"), 16);
  assert.equal(stepBudgetForTask("book a hotel in Goa"), 16);
  assert.equal(stepBudgetForTask("compare prices of this phone"), 20);
  assert.equal(stepBudgetForTask("log in and fill the form"), 24);
  assert.equal(stepBudgetForTask("research 50 leads"), 60);
  assert.equal(stepBudgetForTask("do the thing"), 40);
  assert.equal(stepBudgetForTask("collect items", 100), 140);
  // the old 10000 is clamped down everywhere
  assert.equal(clampMaxSteps(10000, "flights to Mumbai"), 60);
  assert.equal(clampMaxSteps(undefined, "flights to Mumbai"), 16);
  assert.equal(clampMaxSteps(12, "flights to Mumbai"), 12);
});

test("loop detector: same field 3x changes strategy, 5x stops; progress resets", () => {
  const d = new LoopDetector();
  const act = { type: "browse", ops: [{ op: "type_label", label: "From", text: "Delhi" }] };
  assert.equal(d.check(act, "url1").action, "continue");
  assert.equal(d.check(act, "url1").action, "continue");
  const third = d.check(act, "url1");
  assert.equal(third.action, "change_strategy");
  assert.match(third.strategy, /direct search-results URL/);
  assert.equal(d.check(act, "url1").action, "change_strategy");
  assert.equal(d.check(act, "url1").action, "ask_or_finish");
  // real progress resets the count
  const d2 = new LoopDetector();
  d2.check(act, "a"); d2.check(act, "a");
  assert.equal(d2.check(act, "b").count, 1);
  // signature is keyed by label/value, not by element number
  assert.equal(
    actionSignature({ type: "browse", ops: [{ op: "click", id: 12, label: "Search" }] }),
    actionSignature({ type: "browse", ops: [{ op: "click", id: 47, label: "Search" }] }),
  );
});

test("suggestion dropdown: the right city is picked, a wrong one is refused", () => {
  const opts = ["New Delhi (DEL)", "Delhi Cantt", "Mumbai (BOM)"];
  assert.equal(pickSuggestion(opts, "Delhi").index, 0);
  assert.equal(pickSuggestion(opts, "DEL").index, 0);
  assert.equal(pickSuggestion(opts, "Mumbai").index, 2);
  assert.equal(pickSuggestion(opts, "Chennai").index, -1);
  assert.equal(pickSuggestion([], "Delhi").index, -1);
});

test("field verification: selected value passes, reset/wrong value fails loudly", () => {
  assert.equal(verifyFieldValue("Delhi", "New Delhi (DEL)").ok, true);
  assert.equal(verifyFieldValue("Delhi", "").ok, false);
  assert.match(verifyFieldValue("Delhi", "").reason, /empty/);
  assert.equal(verifyFieldValue("Delhi", "Mumbai (BOM)").ok, false);
  assert.equal(verifyFieldValue("2026-12-28", "28/12/2026").ok, true);
  assert.equal(looksLikeAutocomplete({ label: "From" }), true);
  assert.equal(looksLikeAutocomplete({ label: "Password" }), false);
  assert.equal(looksLikeDateField({ label: "Departure date" }), true);
  assert.equal(looksLikeDateField({ type: "date" }), true);
});

test("dates: a past year is never typed (the 2023 bug)", () => {
  assert.equal(resolveFutureDate("2023-12-28", "2026-12-22"), "2026-12-28");
  assert.equal(resolveFutureDate("2023-01-05", "2026-12-22"), "2027-01-05");
  assert.equal(resolveFutureDate("28/12/2023", "2026-12-22"), "2026-12-28");
  assert.equal(resolveFutureDate("28 Dec 2023", "2026-12-22"), "2026-12-28");
  assert.equal(resolveFutureDate("2026-12-28", "2026-12-22"), "2026-12-28");
  assert.equal(resolveFutureDate("not a date", "2026-12-22"), null);
});

/* -------------------------------------------------------------- handoff links */

test("locale: India is en-IN / INR / rupee, never US by accident", () => {
  assert.equal(INDIA.locale, "en-IN");
  assert.equal(INDIA.currency, "INR");
  assert.equal(INDIA.gl, "IN");
  assert.match(formatMoney(4599, "INR"), /₹4,599/);
  assert.equal(localeFor({ timeZone: "America/New_York" }).currency, "USD");
});

test("handoff flight: route/dates/passengers/cabin/currency verified inside the URL", () => {
  const h = flightHandoff({
    from: "DEL", to: "BOM", depart: "2023-12-28", passengers: 2, cabin: "economy",
    airline: "IndiGo", flightNo: "6E-2041", price: 4599, locale: INDIA, today: "2026-12-22",
  });
  assert.match(h.url, /^https:\/\/www\.google\.com\/travel\/flights\?/);
  assert.ok(urlCarries(h.url, ["DEL", "BOM", "2026-12-28", "2 passenger", "economy", "curr=INR", "hl=en-IN", "gl=IN"]));
  assert.ok(!h.url.includes("2023"), "past year must be corrected in the link too");
  assert.ok(h.carried.some((c) => c.includes("DEL")));
  assert.ok(h.carried.some((c) => c.includes("INR")));
  // the specific flight cannot be pre-selected by URL: it stays an honest tap
  assert.match(h.tap.join(" "), /Tap the IndiGo 6E-2041 flight/);
  assert.match(h.price, /₹4,599/);
});

test("handoff hotel: dates/guests/rooms/currency carried by Booking.com params", () => {
  const h = hotelHandoff({
    city: "Goa", hotel: "Taj Fort Aguada", checkin: "2026-12-28", checkout: "2026-12-30",
    guests: 2, rooms: 1, price: 18500, locale: INDIA, today: "2026-12-22",
  });
  assert.ok(urlCarries(h.url, ["checkin=2026-12-28", "checkout=2026-12-30", "group_adults=2", "no_rooms=1", "selected_currency=INR"]));
  assert.ok(h.carried.length >= 4);
  assert.match(h.tap.join(" "), /choose your room/);
  // checkout before checkin is corrected, never sent broken
  const bad = hotelHandoff({ city: "Goa", checkin: "2026-12-30", checkout: "2026-12-28", locale: INDIA, today: "2026-12-22" });
  assert.ok(urlCarries(bad.url, ["checkout=2026-12-31"]));
});

test("handoff shopping: Amazon cart and Shopify permalink carry item + quantity", () => {
  const amz = shoppingHandoff({ name: "boAt Airdopes", asin: "B0CXYZ1234", quantity: 2, price: 1299, locale: INDIA });
  assert.match(amz.url, /amazon\.in\/gp\/aws\/cart\/add\.html\?ASIN\.1=B0CXYZ1234&Quantity\.1=2/);
  assert.ok(amz.carried.some((c) => /Quantity 2/.test(c)));

  const shopify = shoppingHandoff({
    name: "Shoes", url: "https://store.example.com/products/shoes",
    variantId: "44123456789", variant: "UK 9 / Black", quantity: 1, locale: INDIA,
  });
  assert.equal(shopify.url, "https://store.example.com/cart/44123456789:1");
  assert.ok(shopify.carried.some((c) => c.includes("UK 9")));

  // a store whose URL cannot carry the variant: honest taps, no false claim
  const generic = shoppingHandoff({
    name: "Phone case", url: "https://www.flipkart.com/item/p/itm123",
    variant: "Blue", quantity: 3, locale: INDIA,
  });
  assert.ok(!generic.carried.some((c) => c.includes("Blue")));
  assert.match(generic.tap.join(" "), /Choose: Blue/);
  assert.match(generic.tap.join(" "), /Set quantity to 3/);
});

test("handoff train/food/generic: never claim selected what the URL cannot carry", () => {
  const train = trainHandoff({
    from: "New Delhi", to: "Mumbai Central", date: "2026-12-28",
    train: "12952 Mumbai Rajdhani", className: "3A", locale: INDIA, today: "2026-12-22",
  });
  assert.equal(train.url, "https://www.irctc.co.in/nget/train-search");
  assert.deepEqual(train.carried, []);
  assert.match(train.tap.join(" "), /From: New Delhi/);
  assert.match(train.tap.join(" "), /Class: 3A/);

  const food = foodHandoff({ query: "paneer butter masala", restaurant: "Brij Chaupati", locale: INDIA });
  assert.match(food.url, /swiggy\.com\/search\?query=/);
  assert.ok(food.carried.length === 1);

  const gen = genericHandoff({
    title: "Movie tickets", url: "https://example.com/book",
    selections: { seats: "2", show: "7pm" }, locale: INDIA,
  });
  assert.ok(urlCarries(gen.url, ["seats=2", "show=7pm"]));
  assert.equal(gen.carried.length, 2);
  assert.throws(() => genericHandoff({ title: "x", url: "http://insecure.example.com" }), /https/);
});

test("handoff card data: invalid cards are refused, plain text carries the link", () => {
  assert.equal(normHandoff({ title: "x", url: "http://example.com" }), null);
  assert.equal(normHandoff({ url: "https://example.com" }), null);
  const h = flightHandoff({ from: "DEL", to: "BOM", depart: "2026-12-28", price: 4599, locale: INDIA, today: "2026-12-22" });
  const plain = plainHandoffText("Here is your flight.\n\n" + handoffFence(h));
  assert.match(plain, /Open & pay: https:\/\/www\.google\.com\/travel\/flights/);
  assert.match(plain, /Already selected in the link:/);
  assert.ok(!plain.includes("vhandoff"));
  assert.match(fastSearchUrl("flight", "DEL to BOM", INDIA), /curr=INR.*hl=en-IN.*gl=IN/);
  assert.match(fastSearchUrl("amazon", "headphones", INDIA), /amazon\.in/);
});

/* --------------------------------------------------------- internal logs hidden */

test("no internal logs: [12], yt-dlp, installs and terminal lines never reach the owner", () => {
  for (const line of [
    "clicked [12] input",
    "[youtube] yt-dlp downloading video",
    "pip install playwright",
    "npm install -g something",
    "$ ls -la /home/user/runner/jobs",
    "Getting the tools this task will probably need: ffmpeg",
    "Gate: 3/10 verified - keep sourcing",
    '{"type":"browse","ops":[]}',
  ]) {
    assert.equal(isInternalLog(line), true, line);
    assert.equal(cleanStepLine(line), null, line);
  }
  assert.equal(cleanStepLine("3. Checking flight prices from Delhi to Mumbai"), "Checking flight prices from Delhi to Mumbai");
  assert.equal(cleanStepLine('clicked "Search"'), 'clicked "Search"');
  assert.deepEqual(
    cleanStepLines(["Opening Google Flights", "Opening Google Flights", "yt-dlp stuff", "Reading prices"]),
    ["Opening Google Flights", "Reading prices"],
  );
});

/* ------------------------------------------------------------ source wiring */

test("runner: re-tags per op, clicks suggestions, no ghost overlay, loop strategy", () => {
  const runner = src("lib/pc-runner-script.ts");
  assert.match(runner, /PC_RUNNER_VERSION = "27"/);
  assert.match(runner, /Re-tag before every op AFTER the first/); // first list is fresh; re-reading it was pure delay
  assert.match(runner, /selectSuggestion\(page, l, text\)/);
  assert.match(runner, /resolveFutureDate\(text\)/);
  assert.match(runner, /LOOP DETECTOR/);
  assert.match(runner, /settleStable/);
  assert.ok(!runner.includes("av-cursor"), "in-page cursor overlay (ghost frame) must be gone");
  assert.ok(!runner.includes("3px solid #E7B24D"), "gold outline mark must be gone");
  assert.ok(!/scrollIntoViewIfNeeded/.test(runner.split("async function humanMove")[1].split("async function humanType")[0]),
    "humanMove must not scroll-jump on every action");
});

test("budgets wired: no practical-unlimited 10000 anywhere in the browser path", () => {
  for (const f of ["lib/pc-agent.ts", "lib/pc-runner-server.ts", "lib/mission.ts"]) {
    assert.ok(!/10000/.test(src(f)), f + " still carries the unlimited budget");
  }
  assert.match(src("lib/pc-agent.ts"), /stepBudgetForTask/);
  assert.match(src("lib/pc-runner-server.ts"), /clampMaxSteps/);
});

test("dashboard: pending turn survives app close, no before-unload warning, stop gate", () => {
  const dash = src("app/dashboard/page.tsx");
  assert.match(dash, /localStorage\.setItem\(PENDING_TURN_KEY/);
  assert.match(dash, /resumeDecision\(/);
  assert.ok(!/addEventListener\("beforeunload"/.test(dash), "closing the app must not warn: work continues server-side");
  assert.match(dash, /pressStop\(stopGateRef/);
  assert.match(dash, /cleanStepLine\(line\)/);
  assert.match(dash, /locale: navigator\.language/);
});

test("PcPanel: exactly one Take control, advanced tabs hidden, loading/retry frame", () => {
  const panel = src("components/dashboard/PcPanel.tsx");
  const takeControls = panel.match(/"Take control"/g) ?? [];
  assert.equal(takeControls.length, 1, "duplicate Take control must be gone");
  assert.match(panel, /DEFAULT_OPEN: TabKind\[\] = \["browser", "chat"\]/);
  assert.match(panel, /Advanced/);
  assert.match(panel, /Loading the live browser/);
  assert.match(panel, /Retry the view/);
  assert.match(panel, /cleanStepLines\(steps/);
});

test("handoff tool + card are registered and only tool-built cards render", () => {
  assert.match(src("lib/tools/registry.ts"), /HANDOFF_TOOLS/);
  assert.match(src("lib/agent/cards.ts"), /vhandoff/);
  assert.match(src("lib/agent/worker.ts"), /HANDOFF_PROMPT/);
  assert.match(src("components/dashboard/ChatThread.tsx"), /VHandoffCard/);
  assert.match(src("lib/channels.ts"), /kind\?: NotificationKind/);
});
