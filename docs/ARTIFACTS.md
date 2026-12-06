# Artifacts

Artifacts replace Venus Pro (video), Venus Deck (presentations), Venus Code / Venus Apps (code, apps, sites) and the hosted-sites feature.
Everything the agent builds for the owner is written **inside its reply** as one fenced block, exactly like Claude's artifacts. There is no tool for it, so the agent never "starts" anything: it just writes.

````
```artifact type="html" id="snake-game" title="Snake game"
<!doctype html> ...
```
````

Types: `html`, `react`, `deck`, `video`, `code`, `svg`, `mermaid`, `markdown`. Same `id` again = a new version of the same artifact.

## Where things are

| What | File |
|---|---|
| Parser, sandbox page builder, deck / video / code runtimes | `lib/artifacts.ts` (pure, tested in `scripts/tests/artifacts.test.mjs`) |
| What the agent is told | `lib/artifact-prompt.ts` (added to the web chat's system prompt in `app/dashboard/page.tsx`) |
| Card in the chat (live "creating" state, preview, open) | `components/artifacts/ArtifactCard.tsx` (hooked into `components/Markdown.tsx`) |
| Full window: Preview / Code, versions, copy, download, zip, PDF, publish, fix it | `components/artifacts/ArtifactViewer.tsx` |
| The sandbox iframe and its message bridge | `components/artifacts/ArtifactFrame.tsx` |
| "Artifacts" list in the chat header | `components/artifacts/ArtifactsPanel.tsx` |
| Versions, zip writer, `window.storage` | `lib/artifacts-client.ts` |
| Publish / unpublish / list | `app/api/artifacts/route.ts`, `lib/artifacts-server.ts` (collection `publishedArtifacts`, server-only) |
| Public page | `app/x/[id]/page.tsx`, `app/api/artifacts-public/route.ts`, `components/artifacts/PublicFrame.tsx` |

## Sandbox

* `iframe sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"`, **no `allow-same-origin`**: the artifact cannot read the app's cookies, storage or Firebase session.
* A strict CSP inside the page: scripts only from cdnjs, jsDelivr, the Tailwind CDN and jQuery; no other network, no frames, no form posts.
* The only way out is `postMessage`: `storage` (per chat + artifact, kept in the owner's browser), `ai` (`window.claude.complete`, answered with the owner's own model and key), `error`, `log`, `open` (asks first), `download`, `fullscreen`, `slide`.
* `localStorage` is replaced by an in-memory shim when the sandbox blocks it; `window.storage` is the persistent one.
* Published pages run in the same sandbox; visitors have no keys, so there is no AI bridge there.

## Video

The agent writes a JSON storyboard (scenes, text, shapes, counters, bars, data-URL images, music style, narration). The player draws it on a canvas, plays generated music with WebAudio, speaks narration (preview only), and **Export .webm** records the canvas plus the music into a real video file in the browser. No server, no render computer.

## What was removed

`app/venus`, `app/code`, `app/api/{venus,code,decks,vapp,vapp-public,sites,deploy}`, `app/a`, `app/s`, the Decks / Apps / Venus Pro windows and header buttons, the `/deck /app /code /video /deploy /clone` commands and chips, the `vapp.*`, `site.*`, `deck.*` and `venus.*` agent tools, the code agent and its runner script, hosted sites, and the Claude-connect code / video tools.
The computer (E2B) agent, the GitHub repo tools, the team and the business hub are unchanged. Their shared sandbox helpers now live in `lib/sandbox-core.ts`; the computer setup route moved to `/api/computer-setup`, the repo route to `/api/repo` and the private file-link route to `/api/media`.
