# App shell wiring — chat → cloud job (Kadam 2, wired)

The chat submit is wired to the cloud queue **only when
`NEXT_PUBLIC_BRIDGE_URL` is configured**. With no bridge URL the existing
server/browser path runs exactly as before (nothing breaks). Groups, photo
questions, explicit Computer mode and slash/memory/connect/meeting commands
keep their existing paths even with the bridge on (`shouldUseCloudJob` in
`lib/cloud-agent/job-core.ts`). Gate refusals (trial-only, limits) show as
calm English in chat and are never run around.

## The three call sites (as wired)

1. **Send message** (chat composer submit):
   - Today: starts the in-page/server agent run.
   - Wired: `enqueueJob({ chatId, prompt, agentId, idempotencyKey, modelProvider, model })` with
     `idempotencyKey = chatId + ":" + clientMessageId` (stable per tap).
   - Append the user message to the chat as today; show the dots pill from
     the job subscription, not from local state.
   - Gate refusals come back as calm English (`CloudAgentUnavailable.message`)
     — show them in chat exactly as the trial/limit messages show today.
2. **Live state** (dots pill, agent profile "Working on it", result):
   - `components/dashboard/CloudJobDock.tsx` subscribes to the chat's jobs
     (`subscribeChatJobs`): dots pill + one calm progress line while running,
     the approval card (Approve / Decline / type an answer) on
     `waiting_approval`, a calm dismissible line on `failed/cancelled`.
     `done` → the result is already appended to the chat by the agent.
   - On app reopen the dock re-subscribes by chat id, so progress and a
     waiting approval card come back without page memory.
3. **Stop / approve**:
   - Composer blue circle / white square → `stopJob(jobId)` (the dock
     registers it like the server-run dock); a bare typed "stop" also stops it.
   - Approval card button → `approveJob(jobId, answer)`.

Env: `NEXT_PUBLIC_BRIDGE_URL=https://bridge.agenticvnus.xyz` (public URL,
not a secret). Secret keys stay on the bridge only — the browser sends the
prompt, chat id, provider/model names and the idempotency key, never a key.
Backup model: the bridge resolves a second model (another saved provider
key, the platform key, or `MODEL_BACKUP_*` secrets) and injects
`VENUS_BACKUP_MODEL_*` into the sandbox; the brain falls over to it on
primary failure/limit/timeout, and approval actions still pause.

## Shells (existing code, preserved)

| Shell | Where | Kadam 2 note |
|---|---|---|
| Web / home-screen app (iPhone/iPad) | Next.js app, `app/`, PWA manifest | Static-export or Pages-hosted shell once API routes retire; login card first, one browser-only top button, keyboard rules all stay as Prince set them |
| Desktop (Electron) | `desktop/` (main.js, preload, renderer) | Same web shell in Electron; Venus Dive native capture stays desktop-only; point the shell at the bridge like web |
| Mobile (Capacitor) | `mobile/` (capacitor.config.js, www) | Same shell; FCM token registration already writes `users/{uid}/devices` — bridge push uses it as-is |

No shell gets a separate agent implementation: all three enqueue jobs and
subscribe. That is what keeps phone/iPad/PC behaviour identical.

## Retirement order for Next.js API routes (Kadam 2+, one at a time)

Only after the bridge equivalent is live-tested with a real account:
chat/agent run → routines cron → coworker-email webhook → Whop webhook →
billing state reads. Each retirement is its own Prince-approved commit with
a video proof first, per his standing rule. Vercel stays until the last
route is gone; the landing moves to Pages first
(`docs/LANDING_ONLY_CONVERSION_PLAN.md`).
