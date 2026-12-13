# Universal agent: a missing tool is never a reason to refuse

The computer agent (the background runner inside the E2B desktop) no longer answers "I cannot, the tool is not installed".
It puts the tool on the computer, then does the work.

## How it works

| Piece | File | What it does |
|---|---|---|
| `ensure` action | `lib/pc-runner-script.ts` | The model calls `{"type":"ensure","tools":["ffmpeg"]}`; optional hints for one tool: `apt`, `pip`, `npm`, `cargo`, `go`, `github`, `url`, `source`, `script`, `check`. |
| Installer | `lib/pc-ensure-script.ts` (deployed as `~/runner/ensure.mjs`) | Registry of ~100 common tools, then a ladder: apt, pip (user, then private venv), npm, cargo, go, GitHub release, direct download, source build. Each method is verified before it counts. Installs run one at a time. |
| No time limit | same | An install runs until the tool is ready. Progress lines appear in the task steps every 30-60 s. Only a real hang (no output, no CPU, no network for 30 min, `VENUS_STALL_MS`) or a failure moves on to the next method. The job deadline is extended by the time spent installing. |
| Prewarm | runner `main()` | Tools the task probably needs (video -> ffmpeg, LaTeX, OCR, ...) are installed in the background while the model starts thinking. |
| Auto hint | runner shell branch | `command not found`, `No module named 'cv2'`, `Cannot find module` in a shell result add a hint with the right package. |
| Refusal gate | `refusalGate()` | A final answer that says it cannot / a tool is not installed is sent back (up to 3 times) to install and try. Honest stops start the summary with `SAFETY:` or `NEEDS-USER:`. |
| Memory of tools | `app/api/pc-tools/route.ts` | Installed tool names are saved in the account (`users/{uid}/pcTools/manifest`); a fresh computer gets them back in the background. |
| Shell command | `venus-ensure NAME` | Same installer from any shell on the computer. |

## Safety

- Names and hints are validated before they reach a shell (no `;`, `$`, quotes).
- Packages that are not in the registry are checked on PyPI / npm / crates.io first: new (< 60 days), tiny or almost-unused packages are skipped (typosquat guard). apt packages come from the distro.
- Payments, logins, approvals and harmful/illegal requests keep their old rules.

## What it cannot do

GPU work, physical hardware, and paid services without an API key. In those cases the agent says exactly what is needed (ask_user) and does the rest.

## Tests

`node --test scripts/tests/pc-ensure.test.mjs` runs the real installer code in a throw-away home: long install without a limit, hang cut, stop button, archive and binary downloads, every generated script is valid bash.
