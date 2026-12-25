# Bridge Worker

Thin Cloudflare Worker: **verify → write the job → start the E2B sandbox**.
No agent work runs here (Workers Free = 10 ms CPU/request). Full design:
`docs/CLOUD_AGENT_ARCHITECTURE.md`. Prince's setup steps:
`docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md`.

## Layout

- `src/index.mjs` — router + handlers (jobs, stop/approve, Whop, Resend,
  agent token/notify, cron routines)
- `src/verify.mjs` — Firebase ID token (JWKS RS256), Whop HMAC, Resend/Svix HMAC
- `src/firestore.mjs` — Firestore REST + service-account OAuth + agent custom tokens
- `src/queue.mjs` — plan-gate mirror of `lib/cloud-agent/job-core.ts`
  (drift-checked by tests against `lib/plan-limits.ts`)
- `src/e2b.mjs` — E2B REST create/connect(resume)/pause

## Run / deploy

```bash
npm install
cp .dev.vars.example .dev.vars   # local only, never commit
npm run dev                      # wrangler dev
npm run deploy                   # wrangler deploy
```

## Secrets (env only, never code, never chat)

`wrangler secret put NAME` for each: `FIREBASE_PROJECT_ID`,
`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_API_KEY`,
`E2B_API_KEY`, `WHOP_WEBHOOK_SECRET`, `WHOP_PLAN_PRO`, `WHOP_PLAN_PLUS`,
`WHOP_PLAN_MAX`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
`ROUTINE_RUNNER_SECRET`, `CRON_SECRET`, `BRIDGE_PUBLIC_URL`,
`E2B_TEMPLATE`, `E2B_TEMPLATE_PRO`, `E2B_TEMPLATE_PLUS`, `E2B_TEMPLATE_MAX`.

## What is wired

Whop webhook (verify + plan/trial apply), Resend inbound (owner rules,
outsider mail framed as data, reply only after owner approval), routine
cron dispatch, lease recovery, queued-job wake sweep, FCM notify, E2B
start/resume, trial/plan gate on every enqueue. The chat uses this bridge
only when `NEXT_PUBLIC_BRIDGE_URL` is set; otherwise the existing app path
runs untouched. Optional backup-model secrets: `MODEL_PROVIDER`,
`MODEL_API_KEY`, `MODEL`, `MODEL_BASE_URL`, `MODEL_BACKUP_PROVIDER`,
`MODEL_BACKUP_API_KEY`, `MODEL_BACKUP`, `MODEL_BACKUP_BASE_URL`, plus
`VAULT_KEY`/`VAULT_KEY_OLD` to open users' saved provider keys.
Still needs Prince's live setup (secrets, template, DNS) and a real-account
test before real webhook/cron traffic points here — see
`docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md`.

> **DEPRECATED 25 Dec 2026 — Prince ka faisla: bridge ka role hi nahi hoga.**
> Ye code deploy mat karo. Naya bandobast: services/agent-machine + docs/NO_BRIDGE_VENUS_VAULT.md
