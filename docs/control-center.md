# Control Center and the ten safety / autonomy upgrades

Open **Control Center** in the sidebar (`/control`). Everything below is built into the agent loop on the server, so it works the same from the
dashboard, WhatsApp, Telegram, routines and team steps.

## 1. Independent auto-review gate
`lib/agent/review-core.ts` (decisions, tested), `review-server.ts` (rules, reviewer call, log), wired into `lib/agent/loop.ts`.
Every tool whose risk is `write` is reviewed **before it runs**. The gate lives in the loop, not in a tool, so the agent cannot skip it.
Order: owner rules → hard findings (secret leaving, bulk send, text from the web giving orders) → independent reviewer model → fail-closed
(`ask`) when the reviewer errors or answers nonsense. `block` never reaches the tool. `ask` creates a **locked** card that Automatic mode cannot
approve. A gate that crashes means "the owner decides", never "no gate". The reviewer is a different provider when you have a second key.

## 2. Custom rules
Control Center → Rules & safety. A rule is *what* (a kind of action, a tool name or `slack.*`, or everything), *what to do* (allow / ask / block)
and optionally *only when it contains* a word (`@rival.com`). Strictest rule wins. An allow rule never beats a hard finding. Rules are stored in
`users/{uid}/gate/rules` and only the signed-in owner can write them (`/api/rules` refuses background-job tokens).

## 3. Activity view
Control Center → Activity. Live list of every run (chat, routine, team step, research), its steps, the reviewer's decisions (🛡), waiting
approval cards, **Stop** and **Redirect**. A redirect is stored on the run (`steer`) and read by the loop at the start of its next step; a run
waiting on an approval is redirected by refusing that card with the new instruction.

## 4. Proactive read-only research
`lib/research-core.ts`, `research-server.ts`, `/api/research`, ticked from `/api/agent/tick`. Each morning (your hour, your time zone) a run
starts with `readOnly = true`: it is only offered read tools, cannot ask questions, and the gate blocks every write. Result = up to 7
suggestions (`SUGGESTION / WHY / DO / SOURCE`). "Yes, do it" starts a normal run whose writes still ask first.

## 5. Show-once routines that learn
`teach-core.ts` + `teach-server.ts` + tools `teach.feedback / report / review / decide / routine`. After a replay the agent reports; what the page
needed differently becomes a **proposal** (never applied without your yes, because page text could have steered the agent). Your own corrections
are applied at once and travel with every later replay. After 3 successful replays (≥ 80 %) the task is offered as a scheduled routine.

## 6. Chief of Staff
`chief-core.ts`, `team-server.ts`, tools `chief.delegate / status / stop`. Any run can hand a big goal to the team. When a teammate fails, the
step is handed once to a *different* suitable teammate with an honest note of what went wrong, instead of being lost.

## 7. WhatsApp (Meta Cloud API) and Telegram
`whatsapp-cloud-core.ts`, `whatsapp-cloud-server.ts`, `/api/channels/whatsapp`, `/api/channels/whatsapp-cloud`. Direct, no Twilio. Every webhook is
verified with Meta's HMAC signature before anything is read; only your own number is answered; approvals arrive as Yes / No buttons. Token and
app secret live in the encrypted vault. Telegram already existed and is unchanged.

## 8. Secrets never reach the model
`lib/agent/scrub-core.ts`, applied in `worker.ts`. The model writes `vault:name`; the server swaps in the real value for the tool. Everything that
comes back (result, error, approval summary) is scrubbed of that value in plain, URL-encoded, JSON-escaped and base64 form.
Browser logins with saved vPassword logins already stayed inside the sandbox; this closes the other tool paths.

## 9. Pull request with proof
Tools `repo.test_start` (tests in the background, no GitHub token in their environment) and `repo.pr_proof` (collects the result, records a short
screen recording of the test run with ffmpeg, uploads it, pushes a **new** branch, opens the PR with the verdict and the video link). Only plain
test runners are allowed. It never merges and never pushes to main.

## 10. Model routing
`route-core.ts`, wired in `worker.ts`. Balanced mode: the fast model plans and reads; a turn that would change something, a malformed call, a cut-off
answer or two failing steps in a row is thrown away and asked again from your strong model. Used only when you picked the provider's strong model.
Cost is priced by the model that really answered.

## Tests
`node --test scripts/tests/*.test.mjs` (new: review-gate, route-core, research-core, teach-learn, chief-core, whatsapp-cloud, scrub-core, pr-proof).
