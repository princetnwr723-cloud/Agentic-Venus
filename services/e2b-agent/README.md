# E2B agent loop

Runs **inside** the user's E2B cloud computer. Claims queued jobs from
Firestore, heartbeats, checkpoints, honours Stop, writes the result into the
chat, asks the bridge to push-notify, and exits when idle so E2B autoPause
keeps the computer's state at $0.

## Auth (scoped, no platform secrets in the sandbox)

- Bridge injects at sandbox create: `VENUS_UID`, `VENUS_PROJECT_ID`,
  `VENUS_FIREBASE_API_KEY` (public web key), `VENUS_AGENT_CUSTOM_TOKEN`
  (custom token, claim `agent_uid = uid`, 1 h), `VENUS_AGENT_REFRESH_SECRET`
  (per-sandbox, hash stored in `users/{uid}/cloudPc/main`), `VENUS_BRIDGE_URL`.
- The loop exchanges the custom token for an ID token and uses Firestore
  REST. Rules confine it to that user's jobs + chats — never billing, plan,
  vault, devices, or another user.
- The platform `E2B_API_KEY` and the Firebase service account are **never**
  in the sandbox. A compromised sandbox can only act as that user's agent.

## Brain

`brain.mjs` is the model + tools loop (OpenAI-compatible / Anthropic /
Gemini; shell, files, web fetch/search inside this computer). Destructive /
send / pay actions pause as `waiting_approval` — never auto-approved.
Backup model: `VENUS_BACKUP_MODEL_*` (injected by the bridge when a second
model resolves) takes over the same turn when the primary fails, hits its
limit or times out; tools already run are never re-run. Without any model
key configured, jobs fail calmly in chat instead of faking a result.
Connected-app (Composio) tools and the visible browser are not in this
brain yet — that gate is documented, not hidden.

## Template requirement (Kadam 2)

The E2B template's start command must launch `node agent.mjs` (Node 22 is
already in `e2b-template/`). Until the template is rebuilt that way, a
resumed sandbox will not pick up queued jobs by itself.
