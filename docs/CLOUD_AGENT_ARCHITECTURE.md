# Cloud Agent Architecture — Kadam 1 foundation

**Goal (Prince, 24 Dec 2026):** chat message → agent works on a cloud PC (E2B)
in the background → app closed / phone off, work still happens → old web host out of
the loop → landing page separate and static → every existing feature and
setting preserved.

Kadam 1 is the **foundation only**: job queue, bridge, in-sandbox agent loop,
Firestore rules + data model, static landing, client lib, tests, setup docs.
It is additive — no existing route, screen or setting was changed, and nothing
here is wired into the live chat yet. Wiring points are listed at the end.

## The flow

```
Phone / iPad / PC app (chat UI, dots pill)
   │  POST /jobs   (Firebase ID token)
   ▼
Bridge — Cloudflare Worker (services/bridge)          ← thin: verify+write+start
   │  1. verify ID token (Google JWKS, RS256)
   │  2. plan gate (trial-only, parallel 3/6/10, tokens, cloud hours)
   │  3. write users/{uid}/jobs/{jobId}  state=queued   (idempotent)
   │  4. start/resume the user's E2B sandbox (ctx.waitUntil)
   ▼
Firestore  ←──── job document is the source of truth ────►  app subscribes live
   ▲
   │  claim (lease) · heartbeat · progress · checkpoint · result
Agent loop inside the E2B sandbox (services/e2b-agent)
   │  scoped custom token (agent_uid claim) → Firestore REST
   │  model/tools/browser work happens HERE, never in the Worker, never on the old web host
   ▼
Done → result appended to chat + FCM push to the user's devices
Idle 5 min → agent exits → E2B autoPause (state kept, $0 while paused)
```

Why this shape:

- **Phone off still works:** once the job document exists, nothing depends on
  the phone, the app, or a browser tab. The sandbox claims and runs it.
- **Old web host out:** the only always-on server piece is the Worker, which does
  milliseconds of CPU per request (Workers Free = 10 ms CPU/request, 100k
  requests/day). Heavy work is in E2B, which is already paid for by the plan's
  cloud hours. The landing is static files on Cloudflare Pages.
- **No new database:** Firestore already holds chats, routines, plan and
  usage. Jobs sit next to them; the app already knows how to subscribe.
- **Existing features preserved:** chats/teams/routines/recipes/agents/
  settings documents and rules are untouched. Routines and coworker email
  enqueue the *same* job shape as chat, so one engine serves all three.

## Job state machine (`lib/cloud-agent/job-core.ts`)

```
queued ──claim──► claimed ──► running ──► done
  │                  │           │  ▲
  │                  │           ▼  │ answer
  │                  │     waiting_approval
  ▼                  ▼           │
cancelled      lease expired ────┴──► queued again (checkpoint kept, max 3 attempts)
                                      or failed (calm message, never raw errors)
```

- **Lease/lock:** claiming writes `leaseOwner` + `leaseUntil` (90 s) with an
  optimistic precondition on the document's `updateTime`, so two sandboxes
  racing cannot both run one job. Heartbeat every 30 s renews; a worker that
  loses its lease must stop. Expired lease → requeue with checkpoint, or fail
  calmly after 3 attempts. `waiting_approval` never expires — the user may
  answer hours later while the sandbox sits paused at $0.
- **Checkpoint:** `{step, summary, at}` written as work advances, so a resumed
  job continues instead of restarting.
- **Stop:** queued cancels instantly; running sets `stopRequested`, which the
  agent polls between steps (the composer blue-circle/white-square stop).
- **Idempotency:** job id is a hash of `uid + idempotencyKey`; a double-tap or
  retried request creates the same document (409 = already there), never a
  duplicate run.
- **Progress:** one short English line for the dots pill / profile
  ("Working on it", "Waiting for you"). Writes are batched (≤1 per 30 s).

## Plan gates (Prince's exact numbers, reused — never re-typed)

Single source: `lib/plan-limits.ts`. The bridge mirrors the caps in
`services/bridge/src/queue.mjs` (plain JS for Workers); a test asserts the
mirror still equals `plan-limits.ts`.

| | Pro | Plus | Max |
|---|---|---|---|
| Price | $29/mo | $59/mo | $100/mo |
| Trial | $1 / 3 days | $1 / 3 days | $5 / 3 days |
| Tokens/week | 20M | 50M | 100M |
| Cloud hours/month | 30 | 60 | 100 |
| Trial cloud hours | 3 | 3 | 5 |
| Trial tokens | 5M | 5M | 10M |
| Parallel agents | 3 | 6 | 10 |

Trial-only: no plan → no job (calm trial message; chats/files/settings stay
readable). 80% tokens → warn. 100% → new jobs refused, **running work always
finishes**. Coworker creation stays unlimited and is never shown as a limit.

## Data model (Firestore)

Existing collections are unchanged. Kadam 1 adds:

| Path | Written by | Read by | Contents |
|---|---|---|---|
| `users/{uid}/jobs/{jobId}` | bridge (create), agent (update), owner (`stopRequested` only) | owner, agent | prompt, state, lease, checkpoint, progress, result/error, metering |
| `users/{uid}/cloudPc/main` | bridge only | owner | sandboxId, template, state, refresh-secret **hash** |
| `users/{uid}/billing/plan` | bridge/server only (verified Whop) | owner (new: read-only) | plan, status, trialing, trialEndsAt, subscriptionId |
| `users/{uid}/billing/usage` | server/agent metering (existing) | server only | tokensWeek, trialTokens, pcSeconds (cloud seconds) |
| `users/{uid}/devices/{id}` | server only (existing) | owner | FCM token, platform, lastSeen |
| `users/{uid}/chats/{id}` | owner; agent may update (append result) | owner, agent | existing chat documents, unchanged shape |
| `users/{uid}/routines/{id}` | owner (existing); bridge advances `lastRunAt/nextRunAt` | owner | existing routine documents |
| `users/{uid}/coworkerMail/{id}` | bridge/server webhook (existing) | owner | inbound coworker email |
| `emailRoutes/{address}` | server (existing) | server only | address → uid/chatId |
| `billingIndex/{membershipId}` | bridge/server (existing) | server only | membership → uid/plan (renewals) |

Rules: see `firestore.rules` (root is the deploy source;
`firebase/firestore.rules` is an identical copy, kept honest by a test).
The in-sandbox agent signs in with a custom token carrying claim
`agent_uid = uid`; rules let it touch only that user's jobs and chats —
never billing, plan, vault, devices, or another user.

## Bridge endpoints (`services/bridge`)

| Endpoint | Auth | Does |
|---|---|---|
| `GET /health` | — | liveness |
| `POST /jobs` | Firebase ID token | gate → write queued job → start/resume sandbox |
| `POST /jobs/:id/stop` | Firebase ID token | cancel queued / set stopRequested |
| `POST /jobs/:id/approve` | Firebase ID token | answer `waiting_approval`, resume |
| `POST /webhooks/whop` | Whop HMAC + signed metadata | write `billing/plan` |
| `POST /webhooks/resend` | Resend/Svix HMAC | store mail → enqueue email job |
| `POST /agent/token` | per-sandbox secret | mint fresh scoped agent token |
| `POST /agent/notify` | per-sandbox secret | FCM push to user's devices |
| cron `* * * * *` | Cloudflare | due routines → jobs |

**Honest limits of the foundation (read before pointing real traffic at it):**

1. **Whop handler is a subset** of `lib/whop-core.ts`: signed-metadata
   activation + membership end + `billingIndex` renewal lookup. Trial-vs-
   conversion evidence rules, past-due grace, refund/dispute detail and
   unclaimed payments are not ported. Until they are, the existing Next.js
   webhook stays the billing authority; do not make the bridge the only
   receiver.
2. **Resend handler is a subset** of `lib/resend-server.ts`: verify → route →
   store → enqueue. Owner-forwarded-mail-is-a-command, outsiders-can-never-
   command, reply-only-after-approval and the injection shield are not all
   ported; the email job body must be treated as untrusted data.
3. **Routine recurrence** (`lib/schedule.ts` maths: timezones, quiet hours,
   chains, retries) is not ported; cron dispatches occurrences whose
   `nextRunAt` is already computed and advances by `intervalMs` when present.
4. **Agent brain is a labelled stub** (`runAgentTurn` in
   `services/e2b-agent/agent.mjs`): loop/claim/heartbeat/checkpoint/stop/
   result plumbing is real; model + tools + browser + vault keys inside the
   sandbox are Kadam 2. Without a model configured, jobs fail calmly and say
   so — nothing fakes a result.
5. **Sandbox template** must run the agent loop as its start command
   (`e2b-template/` currently starts the browser session). Kadam 2 template
   work; the bridge already injects the env the loop needs.
6. **Metering write-back** (tokens/cloud seconds into `billing/usage`) is
   recorded on the job; folding it into the usage doc with the existing
   window rules is Kadam 2. Gates read the existing usage fields today.
7. **Workers Free CPU:** handlers are written for 10 ms CPU (cached JWKS,
   cached Google token, capped queries, `waitUntil` for sandbox start), but
   RSA signing on a cold isolate may occasionally exceed it. If the dashboard
   shows CPU-limit errors, Workers Paid is $5/mo — still far below a server.
   This must be measured live; it is not proven by unit tests.

## What Kadam 2 wires (not done here)

1. Chat send → `lib/cloud-agent/client.ts` `enqueueJob` + `subscribeJob`
   (dots pill / profile / Stop / approve) — see `docs/APP_SHELL_WIRING.md`.
2. Agent brain inside the sandbox (existing `lib/agent/*` behaviour, provider
   keys, Composio tools, browser, Open & pay handoff card).
3. E2B template with agent loop as start command; per-plan templates already
   named in `e2b-template/README.md`.
4. Full Whop/Resend/routine ports + metering fold-in, then retire the
   corresponding Next.js routes.
5. App shell served without the old web host (static export / Capacitor / Electron —
   see wiring doc) and landing on Cloudflare Pages
   (`docs/LANDING_ONLY_CONVERSION_PLAN.md`).
