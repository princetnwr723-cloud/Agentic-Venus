# Video studio

The chat agent makes an MP4 the way a person at a computer does: it **writes its own code for every video**, runs it in the chat's
private cloud computer, checks the result with measurements and with a vision model, fixes what is wrong, and only then hands the
file over. There is no video template, no fixed JSON storyboard and no fixed prompt: the tools are plumbing and eyes.

## The loop (what the agent is told in `video.guide`)

1. `plan.set`: story in beats, format, length, what is on screen, what is said.
2. Build with its own code: `video.write` (files), `video.run` (any shell: python, node, npm, curl, ffmpeg).
3. Sound: `video.voice` (offline speech), `video.music` (ambient bed), `video.mix` (voices at exact seconds, music ducked, -16 LUFS).
4. Render: `video.capture` (own HTML page → MP4, frame-exact), or Python + `framepipe.py`, or plain ffmpeg for edits.
5. Check: `video.check` (ffprobe + black / frozen / silence / clipping / size / length) **and** `video.look` (contact sheet → vision model).
6. Fix, re-render only the broken part (`from` / `to`), then `video.deliver` (repairs the format, saves in the chat, returns the link).

## Files

| File | What it is |
|---|---|
| `lib/video-studio.ts` | Pure: command builders, quality judge, `capture.mjs` and `framepipe.py` helper sources, the guide text. No imports. |
| `lib/video-studio-server.ts` | Server: opens the chat's computer, background jobs, probe / analyse / contact sheet, upload + delivery. |
| `lib/tools/video.ts` | The 13 `video.*` tools (all `risk: "read"`: they only touch the owner's private computer). |
| `scripts/tests/video-studio.test.mjs` | 19 tests; the ffmpeg / Python ones run the commands for real when those exist. |

## Safety

- The studio terminal goes through `browserControlViolation` (lib/pc-guard.ts) plus a small list of never-needed commands.
  It cannot drive the owner's browser.
- HTML scenes are rendered by a vetted helper in a throw-away headless Chrome, **offline**: every http(s) request is blocked
  (libraries and fonts must be downloaded into the project first). It never uses port 9222 or the owner's profile.
- Paths are confined to the project folder (`resolveIn`); a killed conversion never leaves a half file that looks ready.

## Honest limits

- It makes motion graphics, explainers, data animation and edits of the owner's footage. It does **not** generate photoreal footage.
- The built-in voice is espeak-ng: clear but robotic. A natural voice needs a TTS API key from the owner (`request_secret`, then curl).
- Music is a synthesised pad, not a song.
