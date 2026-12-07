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

## Code projects: how every language gets a preview

`lib/artifacts.ts` `previewMode()` decides, for a `code` artifact, where it runs (`lib/artifact-run.ts` `planRun()` is the pure decision):

| Project | Runs | Preview shows |
|---|---|---|
| index.html + css + js, ES modules, several pages | browser (sandboxed frame) | the page, a page picker for multi-page sites |
| Vite / React sources (`src/main.jsx`, `.tsx`, css, `package.json`, `public/`) | browser: `lib/artifact-bundle.ts` compiles JSX / TS with Babel in the page, imports become blob modules through an import map, `react`, `recharts`, `lucide-react` ... load from jsDelivr at the version in `package.json`, Tailwind CDN is switched on when used | the app |
| plain Python (all `.py` files, Pyodide), JS / TS | browser console | printed output |
| Next.js, Nuxt, Astro, Angular, SvelteKit, Vue, Express, Flask, FastAPI, Streamlit, Django, Go / Rust servers, PHP | cloud computer (E2B): `POST /api/artifacts-run` `start`, `lib/artifact-run-server.ts` | the real website at the computer's public address, device switcher (desktop / tablet / phone) |
| Go, Rust, C, C++, Java, Ruby, PHP, Bash, Lua, R, Kotlin ... programs | cloud computer | the program's output |

The **run bar** under every preview (`components/artifacts/RunBar.tsx`) shows what is running: `BrowserBar` (live / errors / console / reload / page picker / **Run in sandbox**) for browser previews and `CloudBar` (Starting the cloud computer, Getting the tools ready, Installing packages, Starting the server, Waiting for the app, Running; elapsed time, log, Stop / Restart) for the cloud computer. The preview computer belongs to the owner (an owner tag file is checked on every call) and is remembered in the browser (`venus:preview-box`).
Safety: only relative, bounded file paths reach the computer (`safeProjectFiles`), the commands are built from the plan and never from request text.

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

### MP4 and HD render

- **Export MP4** (in the player): with WebCodecs every frame is drawn and encoded one by one (H.264 + AAC through mp4-muxer), so it is exact and faster than the video's length; the music is rendered offline. Browsers without WebCodecs fall back to the real-time recording.
- **HD MP4 in the cloud computer** (`lib/artifact-render.ts`, `renderScript`): the storyboard is rendered **frame by frame with Pillow**, piped into ffmpeg (H.264 + AAC), with generated music and the **narration voice** (espeak-ng, Hindi too). The player's progress is shown in the run bar ("frame 37 of 120"); the finished file plays in the panel and can be saved.
