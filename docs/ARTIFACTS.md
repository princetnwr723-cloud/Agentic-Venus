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

A new video is **directed**, not written in one go (`lib/video-director.ts`, started from `runVideoDirector` in the dashboard):

1. **Plan**: title, aspect, music, palette and a list of scenes (goal, narration, caption, idea). The plan is posted in the chat first.
2. **Design**: for every scene the model designs **10 clearly different versions** (layout, motion, type scale, colour, metaphor), three scenes at a time.
3. **Critic**: code scores every version (text fits the frame, no overlapping text, readable contrast, motion variety, not too crowded, nothing appears too late). The best score wins; the model's own pick is only a tie-breaker.
4. **Assemble**: the winners become one video artifact. Every scene keeps notes: what was tried, what won, why.

If a model answer is cut off the finished versions are rescued; if a scene cannot be designed a clean standard layout is used, so a video is always produced.
The player draws the JSON on a canvas, plays generated music with WebAudio, speaks narration (preview only), shows a **scene strip** with a thumbnail per scene and the scene's voice-over, subtitle and design notes, and **Export** records an **MP4** in the browser (WebM only where the browser cannot make MP4). No server, no render computer.
A change to an existing video ("scene 3 shorter") goes through the normal chat and returns the whole updated JSON as a new version.

## What was removed

`app/venus`, `app/code`, `app/api/{venus,code,decks,vapp,vapp-public,sites,deploy}`, `app/a`, `app/s`, the Decks / Apps / Venus Pro windows and header buttons, the `/deck /app /code /video /deploy /clone` commands and chips, the `vapp.*`, `site.*`, `deck.*` and `venus.*` agent tools, the code agent and its runner script, hosted sites, and the Claude-connect code / video tools.
The computer (E2B) agent, the GitHub repo tools, the team and the business hub are unchanged. Their shared sandbox helpers now live in `lib/sandbox-core.ts`; the computer setup route moved to `/api/computer-setup`, the repo route to `/api/repo` and the private file-link route to `/api/media`.
