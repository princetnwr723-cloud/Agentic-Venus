// Buddy states (idle / thinking / working / waiting / blocked / done) and the little badges + brows shown for them.
//  - stateOverlays()  badges / brows shown for Waiting, Blocked, Done

// ---------------------------------------------------------------- states

export type BuddyState = "idle" | "thinking" | "working" | "waiting" | "blocked" | "done";

export const BUDDY_STATES: BuddyState[] = [
  "idle",
  "thinking",
  "working",
  "waiting",
  "blocked",
  "done",
];

export const BUDDY_STATE_LABELS: Record<BuddyState, string> = {
  idle: "Idle",
  thinking: "Thinking",
  working: "Working",
  waiting: "Waiting",
  blocked: "Blocked",
  done: "Done",
};

/** css classes that put the svg into one state (see components/buddy.css) */
export function stateClasses(state: BuddyState | undefined): string {
  switch (state) {
    case "thinking":
      return "bd-working bd-s-thinking";
    case "working":
      return "bd-working bd-s-working";
    case "waiting":
      return "bd-s-waiting";
    case "blocked":
      return "bd-s-blocked";
    case "done":
      return "bd-happy bd-s-done";
    default:
      return "";
  }
}

const n2 = (n: number) => String(+n.toFixed(2));

// ---------------------------------------------------------------- state overlays

const SPARK = "M0 -5 Q1 -1 5 0 Q1 1 0 5 Q-1 1 -5 0 Q-1 -1 0 -5Z";

/** badges + brows. Always in the markup, css shows the right one per state. */
export function stateOverlays(eyes: [number, number, number, number?]): string {
  const [ex, ey, gap, sc] = eyes;
  const s = sc ?? 1;
  const single = gap === 0;
  const x1 = single ? ex : ex - gap / 2;
  const x2 = ex + gap / 2;

  // angry brows (only Blocked)
  const browL =
    `<path d="M${n2(x1 - 5.5 * s)} ${n2(ey - 10.5 * s)} L${n2(x1 + 4.5 * s)} ${n2(ey - 6.8 * s)}"/>`;
  const browR =
    `<path d="M${n2(x2 - 4.5 * s)} ${n2(ey - 6.8 * s)} L${n2(x2 + 5.5 * s)} ${n2(ey - 10.5 * s)}"/>`;
  const brows =
    `<g class="bd-ov bd-ov-brows" fill="none" stroke="#1d1b29" stroke-width="${n2(2.4 * s)}" stroke-linecap="round">` +
    browL +
    (single ? "" : browR) +
    `</g>`;

  const wait =
    `<g class="bd-ov bd-ov-wait"><circle cx="84" cy="14" r="11" fill="#ffffff" stroke="#8d93a1" stroke-width="2.4"/>` +
    `<g transform="translate(84 14)"><g class="a-tick"><path d="M0 -6.5 V0" stroke="#4b5563" stroke-width="2.2" stroke-linecap="round"/><path d="M0 0 V6.5" stroke="#000" stroke-opacity="0"/></g>` +
    `<g class="a-tock"><path d="M0 -4 V0" stroke="#4b5563" stroke-width="2.6" stroke-linecap="round"/><path d="M0 0 V4" stroke="#000" stroke-opacity="0"/></g></g></g>`;

  const block =
    `<g class="bd-ov bd-ov-block"><circle cx="84" cy="14" r="11.5" fill="#ef4444" stroke="#ffffff" stroke-width="2"/>` +
    `<rect x="82" y="6.5" width="4" height="9" rx="2" fill="#ffffff"/><circle cx="84" cy="19.4" r="2.3" fill="#ffffff"/></g>`;

  const done =
    `<g class="bd-ov bd-ov-done"><circle cx="84" cy="14" r="11.5" fill="#22c55e" stroke="#ffffff" stroke-width="2"/>` +
    `<path d="M78.5 14.4 L82.8 18.7 L90 9.6" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path class="a-twinkle" d="${SPARK}" transform="translate(12 14)" fill="#ffd23f"/>` +
    `<path class="a-twinkle" d="${SPARK}" transform="translate(93 46) scale(.8)" fill="#ffd23f" style="animation-delay:.5s"/>` +
    `<path class="a-twinkle" d="${SPARK}" transform="translate(8 52) scale(.7)" fill="#ffffff" style="animation-delay:.9s"/></g>`;

  return brows + wait + block + done;
}
