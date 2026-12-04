# Sign in with ChatGPT (use the user's ChatGPT plan)

Files: `lib/chatgpt-auth.ts`, `app/api/chatgpt/route.ts`, `components/dashboard/ChatGptSignIn.tsx`,
plus a `chatgpt` provider in `lib/providers.ts` / `lib/ai-providers-server.ts` / `lib/model-catalog-server.ts` / `lib/vault.ts`.

Turn on: set `CHATGPT_SIGNIN_ENABLED=1` (off by default).

Policy: OpenAI offers plan usage for open-source / locally hosted apps. A paid or hosted app needs OpenAI's approval first
(https://openai.com/form/sign-in-with-chatgpt-interest/). Reference: https://developers.openai.com/siwc/token-sharing-open-source

Flow: Settings -> "Sign in with ChatGPT" -> approve in the new tab -> the tab ends on http://127.0.0.1:1455/... (cannot open, expected)
-> paste that address back -> done. OpenAI only allows a loopback redirect, so the desktop app should later catch it itself and call
`completeSignIn()` (action "complete").

Storage: tokens live only in the encrypted vault (`provider.chatgpt`); the browser holds `vault:provider.chatgpt`. Access tokens are refreshed on the
server when opened (`resolveValue`). Requests go to `POST https://api.openai.com/v1/responses` (stream, store:false).

Limits of this first version: the agent loop uses the text tool protocol for this provider (no native tool calls yet); Venus Code / PC runner
scripts (`lib/runner-script.ts`, `lib/pc-runner-script.ts`) do not know this provider yet, so use an API-key model there.
