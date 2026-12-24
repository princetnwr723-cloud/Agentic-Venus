# job-queue-core

The canonical implementation lives in [`lib/cloud-agent/job-core.ts`](../../lib/cloud-agent/job-core.ts)
so the Next.js app, the client lib and the node tests share one definition of
the job state machine, lease rules and plan gates (numbers reused from
`lib/plan-limits.ts` — Pro 20M / Plus 50M / Max 100M tokens per week, cloud
30 / 60 / 100 h per month, trial cloud 3 / 3 / 5 h, parallel agents 3 / 6 / 10).

This folder is only a pointer: the repo is not a workspace/monorepo today, and
adding workspace plumbing would touch `package.json` for no gain. The bridge
Worker (`services/bridge`) ships plain JS and mirrors the small pure parts in
`services/bridge/src/queue.mjs`; `scripts/tests/cloud-agent-queue.test.mjs`
asserts the mirror's caps still equal `lib/plan-limits.ts`, so the two cannot
drift silently.

If the repo ever becomes a real monorepo, move `job-core.ts` here unchanged.
