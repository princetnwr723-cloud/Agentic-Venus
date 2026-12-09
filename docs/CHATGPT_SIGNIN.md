# Sign in with ChatGPT (use the user's ChatGPT plan)

Files: `lib/chatgpt-auth.ts`, `app/api/chatgpt/route.ts`, `components/dashboard/ChatGptSignIn.tsx`,
plus a `chatgpt` provider in `lib/providers.ts` / `lib/ai-providers-server.ts` / `lib/model-catalog-server.ts` / `lib/vault.ts`.

Turn on: set `CHATGPT_SIGNIN_ENABLED=1` (off by default).

Policy: OpenAI offers plan usage for open-source / locally hosted apps. A paid or hosted app needs OpenAI's approval first
(https://openai.com/form/sign-in-with-chatgpt-interest/). Reference: https://developers.openai.com/siwc/token-sharing-open-source

Flow (PC app, one click): Settings -> "Sign in with ChatGPT" -> approve in the browser tab -> the app catches the redirect on
127.0.0.1:1455 itself (`desktop/lib/loopback.js`, IPC `venus:chatgptSignIn`) and calls `completeSignIn()` (action "complete"). Nothing to copy.
The listener binds to 127.0.0.1 only, accepts only GET /auth/callback with a local Host header and the exact `state` of this attempt,
shows a fixed page (never echoes the request), and closes after one result, a cancel or 10 minutes. Only OpenAI's real authorize address with our
loopback redirect may be opened from the website (`checkAuthUrl`). No token ever passes through the desktop app: it only returns the redirect address.

Flow (website, or PC app when port 1455 is busy): the tab ends on http://127.0.0.1:1455/... (cannot open, expected) -> paste that address
back -> done. OpenAI only allows a loopback redirect, which a website cannot receive.

Storage: tokens live only in the encrypted vault (`provider.chatgpt`); the browser holds `vault:provider.chatgpt`. Access tokens are refreshed on the
server when opened (`resolveValue`). Requests go to `POST https://api.openai.com/v1/responses` (stream, store:false).

Limits of this first version: the agent loop uses the text tool protocol for this provider (no native tool calls yet); Venus Code / PC runner
scripts (`lib/runner-script.ts`, `lib/pc-runner-script.ts`) do not know this provider yet, so use an API-key model there.


## Claude

There is intentionally no "Sign in with Claude plan". Anthropic's Consumer Terms (clarified Feb 2026, enforced from April 2026) do not allow
Claude Free/Pro/Max OAuth tokens in third-party apps, and requests that misrepresent themselves can be blocked or the account actioned.
Claude therefore uses an Anthropic API key (`components/dashboard/ClaudeConnect.tsx`, stored in the vault as `provider.anthropic`).
To use a Claude plan, the PC app runs the person's own Claude Code instead: see `docs/LOCAL_CODING_AGENTS.md`.
Revisit only if Anthropic publishes an official "sign in with Claude" for third-party apps.

Tests: `scripts/tests/desktop.test.mjs` (loopback listener + sign-in address checks).
