# Plan engine — coworkers on your Claude / ChatGPT plan (Rerun-style)

Prince's decision (18 Dec 2026, informed of the risk): build the Rerun route.
Coworkers run on the user's Claude Pro/Max plan and ChatGPT Plus/Pro plan.
Commands run from AgenticVenus, answers and tool calling happen in AgenticVenus.

## Research summary
- Rerun: engine image ships official Claude Code + Codex CLIs; user approves
  sign-in, pastes a one-time code, coworkers run through the CLI on their plan.
- Claude Code headless: `claude -p --output-format stream-json --verbose`;
  subscription auth on a server via `claude setup-token` (1-year token, Pro/Max/
  Team/Enterprise) set as `CLAUDE_CODE_OAUTH_TOKEN`; `ANTHROPIC_API_KEY` wins if
  set, so we unset it. Model via `--model`, resume via `--resume <session>`.
- Codex headless: `codex exec --json --sandbox workspace-write`, prompt on stdin;
  sign-in on headless machines via `codex login --device-auth` (URL + one-time
  code, beta, enable in ChatGPT security settings). Credentials in ~/.codex.
- ChatGPT Go ($8): only light Codex in the desktop app, smallest model, rolling
  out. CLI/coworker engine needs Plus ($20) or Pro. UI says this honestly.

## Architecture (fits Vercel + Firebase + E2B)
- Each user gets ONE isolated cloud computer (their E2B sandbox, their HOME),
  stored as `planEngine.sandboxId`. The official CLI is installed there on
  first use (`npm install -g @anthropic-ai/claude-code` / `@openai/codex`).
- Claude: user runs `claude setup-token` on their own machine, pastes token in
  AgenticVenus → encrypted vault (`provider.claudeplan`). At run time it is
  written to a 0600 file inside THEIR computer, read into env, deleted after.
- ChatGPT: `codex login --device-auth` runs inside their computer; user
  approves URL+code in browser; credentials stay in their ~/.codex.
- Execution: worker (`lib/agent/worker.ts`) — provider `claudeplan` /
  `chatgptplan` delegates the model turn to `runPlanCommand`
  (`lib/plan-engine-server.ts`), streaming text/tool events into the run UI.
  Tools still execute through OUR loop (JSON protocol), so approvals for
  send/post/pay/delete remain enforced by AgenticVenus.
- Fallback: plan limit/auth error → existing candidate fallback chain tries a
  saved API-key provider and tells the user; never silent failure.
- Security: credentials never pooled, never logged, output scrubbed
  (`scrubPlanOutput`), prompt via file (never argv), per-user sandbox only,
  10-minute timeout, stop via run stop.

## Risk note (accepted by Prince)
Anthropic's terms do not permit third-party apps to offer Claude.ai login or
route Pro/Max plan requests on behalf of users; enforcement happened in
Apr 2026 (OpenClaw) and OpenCode removed Claude plan login. Rerun runs this
route today with no reported account issues, but Anthropic can change
enforcement at any time. Mitigations: official unmodified CLI, user's own
isolated computer and login, API-key backup fallback, PC local-agents route
unchanged. OpenAI's Codex ChatGPT sign-in is an official route (Plus+).

## Deploy / test (Prince)
1. Deploy ZIP. Ensure E2B works (own key on Free, included on paid).
2. Fresh account → onboarding → Claude plan card → run `claude setup-token`
   on your PC → paste token → connect tools → give a coworker a command.
3. Check Claude usage page shows the usage; check answer + tool events in app.
4. ChatGPT: enable device-code sign-in in ChatGPT security settings first,
   then Connect ChatGPT plan (Plus/Pro; Go will not power coworkers).
