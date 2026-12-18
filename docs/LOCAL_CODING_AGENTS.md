# Coding agents on this PC (Claude Code, Codex, OpenCode)

PC app only. Tray menu -> "Coding agents (Claude Code, Codex, OpenCode)…", Settings -> "Open coding agents", or the onboarding "Run on your PC" card.

Files: `desktop/lib/cli-agents.js`, `desktop/renderer/agents.html`, `desktop/renderer/agents-preload.js`, the `agents:*` handlers in
`desktop/main.js`, `components/dashboard/LocalAgentsLink.tsx`. Tests: `scripts/tests/cli-agents.test.mjs`.

## What it does

It runs the person's OWN installed `claude` (Claude Code), `codex` (Codex CLI) and `opencode` (OpenCode) on their PC, in a folder
they pick, with the plan they signed in with inside those tools (Claude Pro/Max, ChatGPT Plus/Pro and above, or an API key if that
is how they signed in). It can check status, start the tool's own sign-in (`claude auth login`, `codex login`,
`opencode auth login`), sign out (Claude/Codex; OpenCode signs out per provider in its own flow), and run one task at a time.
The tool decides what the plan allows. The app does not check plan names. If a tool is missing, the card shows the official
install command; the app never installs anything itself.

## OpenCode (researched 18 Dec 2026, opencode.ai/docs)

OpenCode is the open-source (MIT) coding agent by Anomaly: one agent, 75+ providers via models.dev. Install:
`curl -fsSL https://opencode.ai/install | bash` or `npm install -g opencode-ai`. Connect a provider with
`opencode auth login` (interactive picker, so the app opens it in the person's own terminal) or `/connect` in its TUI;
`opencode auth list` shows connected providers. Officially supported plan routes: ChatGPT Plus/Pro sign-in, GitHub
Copilot, OpenCode Go/Zen, and any provider API key. Claude Pro/Max plan sign-in is NOT offered: Anthropic prohibits
plan logins in third-party tools and OpenCode removed those plugins in 1.3.0; Claude models in OpenCode run on an
Anthropic API key. (Newer OpenCode 2 can drive the person's own installed Claude Code as a provider; that stays
inside OpenCode and needs no code here.) Non-interactive runs: `opencode run --format json --agent plan|build`, prompt
appended from piped stdin. Plan agent denies file edits; build agent is the full-access default. There is no OS
sandbox in OpenCode, so look-only also sets `OPENCODE_PERMISSION={"edit":"deny","bash":"deny","external_directory":"deny","task":"deny"}`
for that run, and stray `OPENCODE_CONFIG*`/`OPENCODE_PERMISSION` variables from the environment are never passed on.
Never pass `--auto` or `--dangerously-skip-permissions`.

How others do it (same research): Rerun ships the official Claude Code and Codex CLIs inside its engine image and
lets coworkers run on the user's Claude/ChatGPT subscription, plus OpenCode Go/Console and API keys. We keep the
stricter line below: tools run only on the person's own PC, started by the person, never on our server and never as
the chat model.

## Why this is allowed (and a "Sign in with Claude" button is not)

* Anthropic: Claude plan logins may not be offered inside other apps, and developers may not collect, store or pass on Claude.ai
  credentials. But "an end user signing in to the unmodified Claude Code binary with their own Claude subscription" is explicitly fine
  (https://code.claude.com/docs/en/legal-and-compliance). Here the tool signs in by itself and the app never touches the login.
* OpenAI: Codex CLI officially supports "Sign in with ChatGPT" on the user's own machine (https://developers.openai.com/codex/auth).

Rules that keep it that way. Do not change these without re-reading the two pages above:

1. Never read, copy, log or send `~/.claude`, `~/.codex/auth.json`, `~/.local/share/opencode/auth.json`, keychain entries or any token. Never modify the tools.
2. Never run the tools on a server for users, and never route one person's login for another.
3. Do not use the Claude Code name or logo as a product or feature name (plain-text mentions like "runs your Claude Code" are fine).
4. This is a separate, user-started tool. Do NOT wire it in as the model behind the normal chat or the agent loop; that is a
   "third-party harness" on a plan, which Anthropic forbids. For chat use an API key (`ClaudeConnect.tsx`) or Sign in with ChatGPT.

## Safety design

* Only the app's own local window can call it. The website only gets `openAgents()` (no arguments), so no web page, prompt injection
  or model output can start a tool. Every `agents:*` call checks that it came from that window.
* The folder must come from the native "Choose folder" dialog (remembered list of 5), checked again in the main process.
* Two modes only: look-only (`claude --permission-mode plan`, `codex --sandbox read-only`, `opencode --agent plan` + deny permissions) and edit (`acceptEdits`, `workspace-write`, `opencode --agent build`).
  No "skip permissions" or "full access" option exists, and a test fails if one appears.
* The prompt travels over stdin and the folder as the working directory, so typed text can never become a command-line option or a shell
  command. On Windows `.cmd` launchers are started only with fixed words and are refused if anything contains shell characters.
* `VENUS_*` and `ELECTRON_*` variables are not passed on. Anything shown is scrubbed of keys/tokens. Output is shown with `textContent`.
* Limits: 20,000-character task, 20 minutes, 400,000 characters of output, one task at a time. "Stop" kills the whole process tree.
* Codex's own sign-in uses port 1455, the same as Sign in with ChatGPT. The app refuses to start both at once and says why.

## Known limits

* The app does not install the tools. It shows where to get them.
* It relies on the tools' documented flags (`claude auth status`, `claude -p --output-format stream-json`, `codex login status`,
  `codex exec --json`, `opencode auth list`, `opencode run --format json`). If a tool changes its output, the parsers skip lines they do not know rather than break.
* OpenCode has no OS sandbox: in edit mode its build agent follows the person's own OpenCode permission config. Look-only denies edit/bash, but a person who loosened their own config should still only use Edit on backed-up folders.
* Not tested against the real tools or inside a real Electron window in this build (fake tools + a mocked Electron were used).

> Note (18 Dec 2026): the PC local-agents route above is unchanged. A separate Rerun-style plan engine for coworkers lives in docs/PLAN_ENGINE.md.
