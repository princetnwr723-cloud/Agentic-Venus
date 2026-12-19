# Cloud-computer speed (runner v22)

Why the cloud computer felt slow, and what changed. Pure logic lives in
`lib/cloud-speed-core.ts` (tested by `scripts/tests/cloud-speed.test.mjs`); the runner inside
the E2B desktop (`lib/pc-runner-script.ts`, `PC_RUNNER_VERSION = "22"`) carries small inline
copies of the hash / batch / redirect rules because it runs as a standalone script. Live view
(noVNC) is unchanged — this is about the agent loop, not the video stream.

## Audit: where the time went (before)

Every step was strictly sequential, with fixed waits that did not depend on the work:

1. **Screenshot**: `scrot` PNG, plus a `convert` resize spawn when wider than 1600px. A full
   PNG was uploaded to the vision model on *every* step, even when nothing on screen changed.
2. **Model call**: the full prompt (system + task + history + output) plus the PNG, with
   `MAXTOK = 16000` output tokens allowed for what is normally one small JSON action.
3. **One action per round-trip**: click a field, wait for the model, type, wait for the
   model, press Return — three model calls for a sequence anyone could predict.
4. **Fixed sleeps**: 1200ms settle after every screen action, 25ms per typed character,
   1200ms shell-output polling.
5. **No steering**: once a model call started, a new user instruction had to wait for the
   reply (and the action it chose) before it could change course.

## What changed (after)

| Lever | Before | After |
| --- | --- | --- |
| Screenshot | PNG (resize only >1600px) | JPEG, 1280px wide, quality 72; PNG path kept as fallback |
| Unchanged screen | PNG re-uploaded every step | Frame hash compared; identical frame → text-only model call noting "screen unchanged" (picture re-sent after 3 unchanged frames so the model can re-ground) |
| Screen-action settle | 1200ms | 300ms |
| Typing delay | 25ms/char | 8ms/char |
| Output tokens | 16000 start | 4096 start (tiers 4096 → 2048 → 1024 on a 400) |
| Predictable steps | 1 model call each | `{"type":"batch","actions":[…]}` — up to 6 screen actions back to back, 120ms apart, no model round-trip between them |
| Mid-task redirect | Wait for the reply | App writes `redirect.txt` in the job folder; runner polls it at loop top and every 250ms during the model call, aborts the in-flight fetch (`AbortController` threaded through `post`/`callOnce`/`llm`), discards the stale reply, and appends the new instruction to the task context (latest wins) |
| Shell polling | 1200ms | 300ms |
| Observability | none | `state.json` gets `speed: {captureMs, modelMs, stepMs, unchanged}` every step; capture time is measured around the screenshot |

The prompt now instructs the model to batch predictable screen steps (click field → type →
Return) and to keep outward/approval steps out of batches.

### Batch safety

Only `click / double_click / right_click / type / key / scroll / wait` may batch, max 6.
Approvals (`ask_user`), tools, shell, `fill_card`, logins (`login_with`, `need_login`),
`browse`, `done`, etc. are rejected — one bad step rejects the whole batch and nothing
executes, so a batch can never smuggle an outward action past its per-action gate
(`ask_user` approval, tool approval, fill_card budget/approval). Execution stops on the
first error (or when a redirect arrives mid-batch); the remaining steps are not run, and the
model sees a fresh screenshot next step.

### Pure core (`lib/cloud-speed-core.ts`)

- `LatestFrameBuffer` — one-slot, latest frame wins; frames replaced before being taken are
  counted as dropped/stale, never queued.
- `frameHash` / `isUnchanged` / `UnchangedTracker` — FNV-1a over the encoded frame bytes.
- `speedProfile` / `adaptiveSpeed` — Fast 5fps / 300ms settle, Balanced 2fps / 600ms;
  frame rate backs off (5 → 2 → 1) as the unchanged streak grows.
- `planBatch` — the batch planner/validator above (aliases `double`/`right` normalised,
  scroll/wait clamped, all-or-nothing).
- `RedirectQueue` — latest instruction wins; superseded redirects counted.
- `LatencyStats` / `latencyAverages` — avg capture/model/step ms + unchanged rate.

## Honest limits

- **The model call is still the bottleneck.** Capture, settle and typing are now small;
  a step is mostly vision-model latency. Batching and unchanged-frame skipping cut the
  *number* of calls, they do not make a single call faster.
- **Unchanged detection is exact-hash.** A blinking cursor, a ticking clock, an animation or
  a video makes every frame "changed" and the vision upload happens as before. It helps on
  genuinely static screens (waiting, reading, a form that did not react), not everywhere.
- **JPEG at quality 72 / 1280px** is slightly softer than the old PNG for tiny text.
  Coordinates are unaffected (same scale maths), but reading very small print may need the
  model to zoom via `page_text`/`browse` as before.
- **4096 output tokens** is plenty for an action JSON, but a very long `save_file` content
  or shell command in one action can hit it where 16000 would not. The model then has to
  split the work across steps.
- **300ms settle** can screenshot a page mid-transition more often than 1200ms did; the
  unchanged-frame and stuck guards catch most no-progress loops, and `wait` still exists.
- **Redirect is file-based**: it takes effect at the next loop top or within ~250ms during a
  model call, but it does not interrupt a shell command, an install, or a human-approval
  wait already in progress. The aborted model call may still be billed by the provider.
- **Speed stats are per-step last values** in `state.json` (`speed.*`), not a history;
  averages exist in the pure core (`LatencyStats`) for whoever aggregates them.
- Nothing here speeds up the noVNC live view itself; it was already streaming independently
  of the agent loop.
