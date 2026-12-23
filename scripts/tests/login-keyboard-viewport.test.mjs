import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

import {
  nextLoginAction, isLoggedInUrl, plainLoginError, loginCardPlacement,
  browserFillGeometry, isRealBoxChange, shouldPublishViewportHeight,
} from "../../lib/login-flow-core.ts";
import { FIELD_META, modelSafeLoginNote } from "../../lib/login-card-core.ts";
import { PC_RUNNER_SOURCE, PC_RUNNER_VERSION } from "../../lib/pc-runner-script.ts";

// Prince's 23 Dec 2026 iPhone video: X card in the browser panel, keyboard
// vanished on the password box, agent sat on onboarding, empty card came back,
// browser tiny + letterboxed with grey bars, Files/Type visible, screen shaking.

test("keyboard: login boxes never trigger iOS Password AutoFill (blank sheet killed the keyboard)", () => {
  assert.equal(FIELD_META.password.autoComplete, "off");
  assert.equal(FIELD_META.username.autoComplete, "off");
  assert.equal(FIELD_META.email.autoComplete, "off");
  assert.equal(FIELD_META.otp.autoComplete, "one-time-code"); // SMS code still offered
  const panel = read("../../components/dashboard/PcPanel.tsx");
  assert.match(panel, /text-base/); // 16px inputs, no iOS auto-zoom
  assert.match(panel, /av-login-card/);
  assert.doesNotMatch(panel, /autoFocus/); // programmatic focus = Done bar only on iOS
  assert.match(panel, /onMouseDown=\{\(e\) => e\.preventDefault\(\)\}/); // eye button keeps focus/keyboard
  assert.match(panel, /LoginCountdown/); // countdown ticks alone, card inputs do not re-render each second
  const css = read("../../app/app-feel.css");
  assert.match(css, /\.av-login-card input[^{]*\{[^}]*font-size: 16px !important/);
});

test("keyboard + shake: shell top never shifts, small viewport wobbles never relayout", () => {
  const kv = read("../../components/KeyboardViewport.tsx");
  assert.doesNotMatch(kv, /setProperty\("--av-vvtop"/);
  assert.doesNotMatch(kv, /vv\.offsetTop/);
  assert.match(kv, /shouldPublishViewportHeight/);
  assert.match(kv, /focusin/); // focused box scrolled into view above keyboard
  assert.doesNotMatch(read("../../app/mobile.css"), /top: var\(--av-vvtop/);
  // resize-loop guard: rubber-band / URL-bar wobbles ignored, keyboard flip applies
  assert.equal(shouldPublishViewportHeight(800, 806, false, false), false);
  assert.equal(shouldPublishViewportHeight(800, 790, false, false), false);
  assert.equal(shouldPublishViewportHeight(800, 500, false, true), true);
  assert.equal(shouldPublishViewportHeight(500, 800, true, false), true);
  assert.equal(shouldPublishViewportHeight(500, 470, true, true), true); // real change while open
  assert.equal(shouldPublishViewportHeight(-1, 800, false, false), true);
});

test("login card is in the chat first, panel only points to it (no second card)", () => {
  assert.deepEqual(loginCardPlacement(), { inChat: true, inPanel: "notice" });
  const dash = read("../../app/dashboard/page.tsx");
  assert.doesNotMatch(dash, /!pcOpen && !activeGroup && session\.request/); // was hidden when panel open
  assert.match(dash, /secure login card IN THE CHAT FIRST/);
  assert.match(dash, /data-av-login-card/); // scrolled into view when it arrives
  assert.match(dash, /window\.innerWidth < 1280/); // phone/tablet: chat comes to front
  const panel = read("../../components/dashboard/PcPanel.tsx");
  assert.match(panel, /The secure login card is in your chat/);
  assert.match(panel, /request\.kind !== "login"/); // panel never renders a duplicate login card
});

test("X multi-step login: username, then password, then done — never an empty card again", () => {
  // Screen 1 filled username, site now shows password box we do not hold yet
  let a = nextLoginAction({ url: "https://x.com/i/flow/login", pageFields: ["password"], formError: "", filledFields: ["username"], availableFields: ["username"], refusals: 0 });
  assert.deepEqual(a, { kind: "ask", fields: ["password"], error: "" });
  // Password filled, X moved to onboarding: DONE, continue the task, no card
  a = nextLoginAction({ url: "https://x.com/i/jf/onboarding", pageFields: [], formError: "", filledFields: ["username", "password"], availableFields: ["username", "password"], refusals: 0 });
  assert.equal(a.kind, "done");
  assert.equal(isLoggedInUrl("https://x.com/home"), true);
  assert.equal(isLoggedInUrl("https://x.com/i/flow/login"), false);
  // Saved login held for the whole screen: fill in code, no card at all
  a = nextLoginAction({ url: "https://x.com/i/flow/login", pageFields: ["username"], formError: "", filledFields: [], availableFields: ["username", "password"], refusals: 0 });
  assert.deepEqual(a, { kind: "fill", fields: ["username"] });
  // Refusal: retry card carries the site's exact plain reason, not empty
  a = nextLoginAction({ url: "https://x.com/i/flow/login", pageFields: ["password"], formError: "Incorrect password", filledFields: ["username", "password"], availableFields: ["username"], refusals: 1 });
  assert.equal(a.kind, "ask");
  assert.match(a.error, /password does not match/);
  // Three refusals: stop plainly instead of looping
  a = nextLoginAction({ url: "https://x.com/i/flow/login", pageFields: ["password"], formError: "Incorrect password", filledFields: ["password"], availableFields: [], refusals: 3 });
  assert.equal(a.kind, "stop");
  assert.match(plainLoginError("Couldn't find your account"), /could not find that account/);
  assert.equal(plainLoginError(""), "");
});

test("runner finishes the login itself in code (fill + submit + verify), model never fills boxes", () => {
  assert.ok(Number(PC_RUNNER_VERSION) >= 27);
  assert.match(PC_RUNNER_SOURCE, /runAutoLogin/);
  assert.match(PC_RUNNER_SOURCE, /LOGIN DONE/);
  assert.match(PC_RUNNER_SOURCE, /LOGIN STOPPED/);
  assert.match(PC_RUNNER_SOURCE, /isLoggedInUrl/);
  assert.doesNotMatch(PC_RUNNER_SOURCE, /Fill each input on THIS screen with browse op secret/);
  const note = modelSafeLoginNote("X", ["username", "password"]);
  assert.match(note, /system fills and submits/);
  assert.doesNotMatch(note, /AgenticVenus|hunter2/);
});

test("browser fills the screen on phone, tablet and PC — no letterbox, no grey bars, no shake", () => {
  for (const [w, h] of [[390, 520], [390, 844], [820, 900], [1024, 700], [1440, 800], [1920, 1080]]) {
    const g = browserFillGeometry(w, h, 1920, 1080 - 86);
    assert.ok(g.width >= w && g.height >= h, `fill ${w}x${h}: got ${g.width}x${g.height}`);
  }
  // quantised scale: a 2px wobble gives the identical frame size (no jitter)
  const a = browserFillGeometry(390, 520, 1920, 994);
  const b = browserFillGeometry(392, 518, 1920, 994);
  assert.equal(a.width, b.width);
  assert.equal(isRealBoxChange({ w: 390, h: 520 }, { w: 392, h: 519 }), false);
  assert.equal(isRealBoxChange({ w: 390, h: 520 }, { w: 844, h: 390 }), true); // rotation
  const panel = read("../../components/dashboard/PcPanel.tsx");
  assert.match(panel, /browserFillGeometry/);
  assert.match(panel, /isRealBoxChange/);
  assert.doesNotMatch(panel, /BrowserTools/); // Files/Type buttons gone everywhere
  assert.doesNotMatch(panel, /showTools/);
});
