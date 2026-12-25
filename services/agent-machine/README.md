# Agent Machine — NO BRIDGE

App -> Firebase job -> this machine picks it up directly.
Owner keys: Venus Vault (vault.mjs), Prince-only. User keys: user-vault.mjs, user-only.
Full design: docs/NO_BRIDGE_VENUS_VAULT.md

Run: VAULT_FILE=./vault.json MACHINE_KEY_FILE=./machine.key node server.mjs
Admin: node vault-admin.mjs init|set NAME|list|rotate-machine

## Executors (executors.mjs, loaded by default; EXECUTORS_MODULE=none disables)

- chat ("hi") -> user's own model key only (OpenAI / Anthropic / Gemini /
  OpenRouter / other OpenAI-compatible), cloud PC stays asleep. No user
  key = calm failure; there is no owner model key fallback, trial included.
- tool (email/calendar/…) -> Composio REST with owner COMPOSIO_API_KEY from
  the tijori, user's connected accounts, cloud PC asleep. Read tools run;
  write tools need job.approvedTool (user OK in app) or nothing changes.
- browser/file -> wake E2B cloud PC (owner E2B_API_KEY, plan template).
  Until the in-PC agent loop is wired (createExecutors({ browserLoop })),
  the PC starts, pauses again, seconds are metered, and the job fails
  honestly — never a fake "done".
- User key handoff: app seals it per job into
  users/{uid}/jobKeys/{jobId} { provider, model, iv, ct } (AES-256-GCM,
  AAD "uid:jobId", JOB_KEY_SECRET or HKDF over ROUTINE_RUNNER_SECRET).
  Machine pulls once, deletes the doc, memory only. The user tijori itself
  is never opened on the machine.
- Plan gate + metering on-machine (Prince's numbers, lib/plan-limits.ts):
  tokens/week, trial caps, cloud hours (browser lane only), 80% warn.
  Usage folds into users/{uid}/billing/usage, idempotent via job.meteredAt.
- Tests: node --test scripts/tests/agent-machine-executors.test.mjs
