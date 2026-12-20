import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

// Reference (Prince's image): buddy circle in front, lightly overlapping a
// large rounded blue-grey pill; bold white name in the middle; smaller light
// grey status ("is working") just under the name. One place only: the header.
test("runbar pill matches reference proportions and typography", () => {
  const css = read("app/globals.css");
  // buddy in front of the pill top
  assert.match(css, /\.vw-buddy > :first-child \{ position: relative; z-index: 2; \}/);
  // working pill: overlap, wide, soft 24px corners, blue-grey gradient, soft shadow
  assert.match(css, /\.vw-name\[data-working="true"\] \{[^}]*margin-top: calc\(var\(--buddy, 68px\) \* -0\.22\);[^}]*min-width: calc\(var\(--buddy, 68px\) \* 1\.68\);[^}]*border-radius: 24px;/);
  assert.match(css, /\.vw-name \{[^}]*background: linear-gradient\(180deg, rgb\(74 86 106 \/ \.94\), rgb\(52 63 82 \/ \.96\)\);[^}]*box-shadow: 0 10px 28px/);
  // name bold 17, status smaller light grey just under it
  assert.match(css, /\.vw-name-text \{[^}]*font-size: 17px; font-weight: 650;/);
  assert.match(css, /\.vw-status \{[^}]*font-size: 14\.5px;[^}]*color: rgb\(203 213 226 \/ \.80\);/);
  // light theme has its own professional surface
  assert.match(css, /html\[data-theme="light"\] \.vw-name \{[^}]*linear-gradient\(180deg, rgb\(255 255 255/);
  assert.match(css, /html\[data-theme="light"\] \.vw-status \{ color: rgb\(71 85 105/);
});

test("pill grows smoothly, idle is name only, status shows in one place", () => {
  const css = read("app/globals.css");
  const header = read("components/dashboard/ChatHeader.tsx");
  const runbar = read("components/dashboard/RunBar.tsx");
  // smooth expansion, no snap; reduced motion respected
  assert.match(css, /\.vw-name \{[^}]*transition: margin-top \.38s/);
  assert.match(css, /\.vw-status-wrap \{ display: grid; grid-template-rows: 0fr;/);
  assert.match(css, /\.vw-name\[data-working="true"\] \.vw-status-wrap \{ grid-template-rows: 1fr; opacity: 1;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.vw-name, \.vw-status-wrap/);
  // chat scroll clearance animates with the pill so messages never hide behind it
  assert.match(css, /\.vw-scroll \{ transition: padding-top \.38s/);
  assert.match(css, /html\.run-status-on \.vw-scroll \{ padding-top: calc\(var\(--sat\) \+ 164px\)/);
  // header drives it from the buddy size; last status kept while closing
  assert.match(header, /data-working=\{statusLine \? "true" : "false"\}/);
  assert.match(header, /"--buddy": `\$\{buddyPx\}px`/);
  assert.match(header, /shownStatus \|\| "is working"/);
  // RunBar renders nothing in chat: header pill is the only place
  assert.match(runbar, /return null;/);
});
