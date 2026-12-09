# Coding agents on this PC (Claude Code, Codex)

PC app only. Tray menu -> "Coding agents (Claude Code, Codex)…", or Settings -> "Open coding agents".

Files: `desktop/lib/cli-agents.js`, `desktop/renderer/agents.html`, `desktop/renderer/agents-preload.js`, the `agents:*` handlers in
`desktop/main.js`, `components/dashboard/LocalAgentsLink.tsx`. Tests: `scripts/tests/cli-agents.test.mjs`.

## What it does

It runs the person's OWN installed `claude` (Claude Code) and `codex` (Codex CLI) on their PC, in a folder they pick, with the plan they
signed in with inside those tools (Claude Pro/Max, ChatGPT Plus/Pro and above, or an API key if that is how they signed in).
It can check status, start the tool's own sign-in (`claude auth login`, `codex login`), sign out, and run one task at a time.
The tool decides what the plan allows. The app does not check plan names.

## Why this is allowed (and a "Sign in with Claude" button is not)

* Anthropic: Claude plan logins may not be offered inside other apps, and developers may not collect, store or pass on Claude.ai
  credentials. But "an end user signing in to the unmodified Claude Code binary with their own Claude subscription" is explicitly fine
  (https://code.claude.com/docs/en/legal-and-compliance). Here the tool signs in by itself and the app never touches the login.
* OpenAI: Codex CLI officially supports "Sign in with ChatGPT" on the user's own machine (https://developers.openai.com/codex/auth).

Rules that keep it that way. Do not change these without re-reading the two pages above:

1. Never read, copy, log or send `~/.claude`, `~/.codex/auth.json`, keychain entries or any token. Never modify the tools.
2. Never run the tools on a server for users, and never route one person's login for another.
3. Do not use the Claude Code name or logo as a product or feature name (plain-text mentions like "runs your Claude Code" are fine).
4. This is a separate, user-started tool. Do NOT wire it in as the model behind the normal chat or the agent loop; that is a
   "third-party harness" on a plan, which Anthropic forbids. For chat use an API key (`ClaudeConnect.tsx`) or Sign in with ChatGPT.

## Safety design

* Only the app's own local window can call it. The website only gets `openAgents()` (no arguments), so no web page, prompt injection
  or model output can start a tool. Every `agents:*` call checks that it came from that window.
* The folder must come from the native "Choose folder" dialog (remembered list of 5), checked again in the main process.
* Two modes only: look-only (`claude --permission-mode plan`, `codex --sandbox read-only`) and edit (`acceptEdits`, `workspace-write`).
  No "skip permissions" or "full access" option exists, and a test fails if one appears.
* The prompt travels over stdin and the folder as the working directory, so typed text can never become a command-line option or a shell
  command. On Windows `.cmd` launchers are started only with fixed words and are refused if anything contains shell characters.
* `VENUS_*` and `ELECTRON_*` variables are not passed on. Anything shown is scrubbed of keys/tokens. Output is shown with `textContent`.
* Limits: 20,000-character task, 20 minutes, 400,000 characters of output, one task at a time. "Stop" kills the whole process tree.
* Codex's own sign-in uses port 1455, the same as Sign in with ChatGPT. The app refuses to start both at once and says why.

## Known limits

* The app does not install the tools. It shows where to get them.
* It relies on the tools' documented flags (`claude auth status`, `claude -p --output-format stream-json`, `codex login status`,
  `codex exec --json`). If a tool changes its output, `parseClaude` / `parseCodex` skip lines they do not know rather than break.
* Not tested against the real tools or inside a real Electron window in this build (fake tools + a mocked Electron were used).
