# Persistent cloud browser

## Why the first start took about 1 minute 50 seconds

Audit of the startup path (`lib/e2b-server.ts`, `lib/pc-start-server.ts`):

1. **No prebuilt template configured** (`E2B_TEMPLATE` unset): the stock desktop image has no
   Chrome, so `startProvisioningInBackground` runs `apt-get update` + downloads and installs
   Chrome at runtime. The template README already said this takes about 1–3 minutes. This is a
   **first-start-only** cost per new browser, not per task — but every new chat created a new
   browser, so it felt like every time.
2. **Sequential setup round-trips** in `ensureBrowserOnly` (new-tab setup, then watchdog) and a
   fixed `sleep 3` after launching Chrome.
3. **Fixed waits in actions**: `open_url`/`search` slept a flat 4 seconds, typing used a 15ms
   per-character delay, and the runner waited up to 1.2s for `networkidle` after
   `domcontentloaded` was already reached.
4. **Idle window was 60 minutes**: after a task the browser stayed awake (and billable) for up
   to an hour, so credits drained between tasks.

## The system now

- **One saved browser per chat, kept forever.** Created with E2B lifecycle
  `onTimeout: "pause", autoResume: true`: pausing keeps memory, files, tabs and logins, and a
  paused browser costs nothing. It is never killed on idle.
- **Idle auto-pause after 5 minutes** by default (`E2B_IDLE_MINUTES`, 2–240). Every `connect()`
  during a task pushes the window forward, so a running job is never paused mid-work.
- **Dashboard-open warm resume**: `/api/e2b/warm` wakes the saved browser (about a second) and
  health-checks Chrome's control port, returning the real resume time in milliseconds. The
  first task then starts at once.
- **Parallel browser setup** on create/resume, Chrome launch wait cut to 1s, page actions wait
  1.2s instead of 4s (the next step re-checks the screen), typing delay 6ms/character, runner
  `networkidle` cap 600ms.
- **Smaller template**: build with `--cpu-count 2 --memory-mb 2048` (was 4096). Less RAM =
  cheaper awake seconds and a faster pause (pause time scales with RAM).
- **Credit meter in the panel** (English): "Paused · saved · no credits used" /
  "Awake · credits in use".
- **Recovery**: if a sandbox is truly gone, the existing encrypted browser-profile backup and
  workspace recovery restore logins/files into a fresh browser (`lib/browser-profile.ts`,
  `backupComputerState`). Pause/resume is the normal path; recreate is the last resort.

## Expected start times

| Situation | Start |
| --- | --- |
| Browser already awake | under 1s |
| Waking the saved (paused) browser | about 1–4s, tabs/logins intact |
| First ever, prebuilt template set | about 2–8s |
| First ever, no template | fast core only: Node + Chrome download in parallel, task starts when they land (target under ~30s); the full toolbelt finishes in the background |

## Fast first start (the 1m30s "Getting the browser ready" fix)

The wait was not Chrome alone: the browser task waited for the **whole toolbelt** (apt refresh,
system packages, Python libraries) because readiness was only marked at the end of setup.
Now `lib/pc-toolbelt.ts` starts with a **fast core**: Node and Chrome download **in parallel**
(no apt update in the way), the browser driver installs, `.browser-ready` is touched, and the
task starts — the toolbelt keeps installing in the background. Setup also starts **at browser
creation** and on **dashboard warm**, so it usually finishes while the user is still typing.
The step UI shows the honest English phase ("Preparing your browser (first time only)…") and
the client polls every 600ms instead of 1.5s.

**Optional, one command:** `bash scripts/build-browser-templates.sh` builds all four plan
templates (Chrome + Node baked in) and prints the `E2B_TEMPLATE*` env lines to set in the server / bridge environment.
With templates set, even the first-ever start is about 2–8s. Without them, the fast core above
still applies; no manual template work is required for the browser to be fast.

## Machine size by plan

Paid plans get a bigger cloud machine. E2B fixes CPU/RAM in the template a sandbox is built
from, so each plan has its own template (same image, bigger machine), chosen at creation by
`templateForPlan()` in `lib/e2b-server.ts` from `E2B_TEMPLATE_FREE/_PRO/_PLUS/_MAX`, falling
back to the shared `E2B_TEMPLATE`.

| Plan | Price | Machine | Awake cost/hour | Included hours | Max platform cost/month |
| --- | --- | --- | --- | --- | --- |
| Free | $0 (own E2B key) | 2 vCPU · 2 GB RAM | ≈ $0.13 | — (own account) | — |
| Pro | $29 | 4 vCPU · 4 GB RAM | ≈ $0.27 | 30 | ≈ $8.00 |
| Plus | $59 | 4 vCPU · 8 GB RAM | ≈ $0.33 | 60 | ≈ $19.87 |
| Max | $100 | 8 vCPU · 8 GB RAM | ≈ $0.53 | 100 | ≈ $53.28 |

**Upgrade behaviour (honest):** a paused/saved browser keeps the size it was created with.
It is never silently recreated, because that would lose logins and tabs. After an upgrade the
user is told once (English) that the bigger machine applies to the next new browser; the
encrypted profile/workspace recovery path restores logins/files if a browser is ever recreated.

## Credit maths

E2B list rates: $0.000014 per vCPU-second + $0.0000045 per GiB-second.
Free browser (2 vCPU + 2 GiB) = $0.000037/second awake ≈ $0.13/hour awake, $0 paused.
Bigger paid machines cost more per awake hour (table above) but finish heavy work faster;
paused time is $0 on every plan.

- 30-second task ≈ $0.0011 (about a tenth of a cent).
- Old behaviour: 110s start + 30s task + up to 60 idle minutes ≈ $0.13+ per task.
- New behaviour: ~2s wake + 30s task + at most 5 idle minutes ≈ $0.012 worst case, and about
  $0.001 when the next task comes quickly or the panel pauses it.

## Venus Dive speed

Fast profile: capture 5 → 8 fps, frame 1280 → 1152px, JPEG quality 55 → 50, step interval
120 → 60ms, stale-frame limit 2500 → 1800ms. Balanced: 2 → 4 fps, 1600 → 1440px, interval
300 → 180ms. Capture still runs continuously, only the latest changed frame is sent, a voice
redirect aborts the in-flight model call, and the overlay shows measured fps and response ms.
All Venus Dive and browser UI copy is English.
