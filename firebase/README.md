# Firebase

- `firestore.rules` here is an **identical copy** of the repo-root
  `firestore.rules` (the deploy source: `firebase deploy --only firestore:rules`).
  A test (`scripts/tests/cloud-agent-queue.test.mjs`) fails if they drift.
- Data model + who writes/reads what: `docs/CLOUD_AGENT_ARCHITECTURE.md`.
- Prince's deploy steps: `docs/PRINCE_SETUP_CLOUDFLARE_FIREBASE.md` Part 4.

Kadam 1 rules diff (additive only — no existing grant removed or narrowed,
except chats gaining agent update alongside owner access):

- `isAgentFor(uid)` — custom-token claim `agent_uid` for the in-sandbox agent.
- `users/{uid}/jobs/{jobId}` — owner read + Stop-only update; agent update;
  create/delete denied (bridge creates via service account).
- `users/{uid}/cloudPc/**`, `users/{uid}/devices/**` — owner read, bridge/server write.
- `users/{uid}/billing/plan` — owner read-only, bridge/server write.
  `billing/usage` and all other billing docs stay server-only.
