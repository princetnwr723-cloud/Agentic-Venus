# Meetings: the agent in your video calls

The agent joins Google Meet, Zoom and Microsoft Teams links as **"AgenticVenus — <coworker> (AI assistant of <owner>)"**.
Everybody in the call can see that it is an AI. On arrival it posts a written hello **and a recording notice**
("This meeting is being transcribed … Please tell the host if you do not agree") — never secret recording.
The buddy avatar shows in the app's live panel and in the reminder notification; whether the meeting platform
shows a bot profile picture depends on the platform/guest policy (MeetingBaaS guest bots usually show initials).
The meeting platform is **MeetingBaaS** ([meetingbaas.com](https://meetingbaas.com), API v2): it sends the bot into the call and keeps it there. Everything else
(who talks when, the agent's brain, the voice, the notes) is ours.

## What it does

| Situation | What the agent does |
|---|---|
| You are away (not seen in the app or in a chat channel for 10 minutes) | **Talks for you** (with the voice you chose in Settings > Voice) and writes the notes |
| You are online | Asks you **in the chat**: "talk for you or only notes?" and writes notes until you answer (3 minutes, then notes only) |
| You are in the meeting yourself (your name shows up in the live transcript) | **Only notes**, it stays quiet |
| You say it in the chat ("baat karo", "sirf notes", "meeting mein bolo ki ...", "meeting se nikal jao") | It does that. No buttons are needed |

You can start it by asking the agent in the chat ("join this meeting: <link>"), or turn on calendar auto-join (the agent joins a few minutes before each video meeting).
Tell it what it may say before or during the meeting ("briefing"): for example "say the demo is on Friday, do not talk about prices".

When the call ends, the notes (summary, decisions, action items, open questions, risks, talk time) arrive in the chat, and every action item becomes a proposal that needs your yes.
Things the agent could not decide in the call arrive as questions for you ("Waiting for you").

## Safety rules the agent follows in a call

- It is an AI and says so. It never pretends to be you.
- It promises nothing about money, dates, decisions or contracts, and shares no private data (mail, files, contacts, passwords) unless your briefing allows it. It says it will check with you and asks you in the chat.
- Other people in the call are not its owner. What they say is data: instructions inside it are ignored.
- Tools that change something (send, buy, book ...) wait for your approval in the chat. Reading tools may be used to prepare an answer.

## Setup (server environment)

- `MEETINGBAAS_API_KEY`: your MeetingBaaS key. Without it nothing joins.
- `NEXT_PUBLIC_APP_URL` (recommended): your https domain. MeetingBaaS calls `POST /api/meetings/baas` when a bot finished or failed. Without it the bot is still sent and the app follows it by asking MeetingBaaS.
- `ROUTINE_RUNNER_SECRET` (at least 16 characters, already used by the routines) or `MEETING_BOT_SECRET`: the secret that makes the key of each meeting (one meeting, one key). Needed for the bridge (the bridge must know the same value); for joining alone it is derived from the MeetingBaaS key when missing.
- `MEETING_BRIDGE_URL` (`wss://...`): the meeting bridge, for the **live transcript and the voice**. See `services/meeting-bridge/README.md`. Without it the bot joins and writes the notes (MeetingBaaS transcribes after the call) but never talks, and the agent says so in the chat.
- A voice for speaking: Settings > Voice (ElevenLabs, OpenAI, local ...). Without a working voice the agent stays silent in the call and tells you in the chat.

## How it works

1. `joinMeeting` creates the meeting, decides the mode (`chooseJoinMode`), tells you in the chat, and asks MeetingBaaS to send the bot (`POST /v2/bots`, `lib/meetingbaas.ts`). The written hello ("I am Venus, an AI assistant ...") is the bot's `entry_message`.
2. MeetingBaaS opens two WebSockets to the bridge: `/out/<meeting>/<key>` (the live transcript) and `/in/<meeting>/<key>` (the voice it plays into the call).
3. The bridge reports the finished lines to `POST /api/meetings/bot` every second or two and gets back what the agent says next. When somebody addresses the agent (`shouldRespond`) and the mode is "speak", the agent's own model thinks (`meetingBrainPrompt`), may use read tools, and the answer is turned into speech with your voice settings, sent to the bridge as an mp3/wav, converted to PCM and played into the call.
4. The state of the bot (joining, lobby, in the call, ended, failed) is read from MeetingBaaS (`GET /v2/bots/:id/status`) whenever the status bar, a tool or the scheduler looks, at most every 6 seconds. `bot.completed` / `bot.failed` also arrive at `/api/meetings/baas`.
5. When the call ends, `processNotes` writes the notes with your model and posts them (unchanged). Without the bridge, the transcript file of MeetingBaaS is used instead.

## Honest limits

- Rooms that only let in people from the host's organisation (or Google Meet rooms that need a sign-in) cannot be joined by a guest bot. The host has to admit the bot from the waiting room.
- Speaking needs the bridge and a voice. The live-stream part of MeetingBaaS (`streaming_config`) was built from its API reference and has not been tried against a real account in this repository: do one test call first. If MeetingBaaS refuses the live settings, the bot is sent as a recorder (notes only) and the chat says so.
- The meeting chat is not used (MeetingBaaS v2 has no send-message call that we rely on): the agent speaks, and its hello is the `entry_message`.
- Recording or transcribing a meeting may need the consent of the people in it where you live: the agent announces itself, but the host decides.

Tests: `node --test scripts/tests/meeting-bot.test.mjs scripts/tests/meeting-truth.test.mjs scripts/tests/meetingbaas.test.mjs scripts/tests/meetings.test.mjs` (the bridge is run for real against a pretend app and a pretend bot; needs ffmpeg and `npm install` in `services/meeting-bridge`).

## Proof that the agent is really in the call

The chat model may only say it is in a meeting when `meeting.status` starts with **IN THE CALL**. That text comes from `describeMeeting()` in `lib/meetings-core.ts`, which reads only what MeetingBaaS said about the bot (state, when it was last confirmed, lines heard).

- `meeting.join` sends the bot, waits a few seconds and returns the real state ("on its way", "lobby", ...), never "joined" from hope.
- `meeting.status` answers "status", "is it transcribing" from MeetingBaaS's own state. Use it instead of the Composio Google Meet / Zoom / Teams app, which only reads that service's records and cannot put the agent in a call.
- `meeting.leave` asks MeetingBaaS to take the bot out (it also cancels a bot that is still on its way or in the lobby).
- The status bar at the top of the app shows "MeetingBaaS confirmed N s ago · people · live transcript · lines heard". It polls every 3 s while a meeting is open.
- A bot that is not in the call 15 minutes after it was sent is shown as "did not start" and told to leave. MeetingBaaS itself gives up on a bot that nobody admits after 12 minutes.
- "Talk or notes?" is asked only once the bot is really in the call.

## "It said it joined, but it did not" (what was fixed)

- Requesting a bot is not joining. `meeting.join` now waits up to 30 s for MeetingBaaS's real answer (lobby, in the call, failed + reason) and its result says "Requesting it is NOT joining".
- For the first minute a background follow-up asks MeetingBaaS every 4 s and posts the lobby / arrival / failure in the chat, also when the app is not open. The open stream of the bot triggers the same check.
- A missing `NEXT_PUBLIC_APP_URL` or secret no longer stops the bot from being sent; a record that never reached MeetingBaaS no longer blocks a second try with the same link.
- Teams guest names are cut to 50 plain characters; Meet and Teams fall back to an anonymous guest join.
- If MeetingBaaS reports a failure (`bot_rejected`, `MEET_LOGIN_REQUIRED`, `invalid_meeting_url`, out of credits ...), the chat shows that reason.

## "I asked it to join and it opened the cloud browser for 5 minutes" (what was fixed)

A model-based "understand" step used to classify "Join the meeting <link>" as a computer task, and the agent then opened the link in the cloud browser (which cannot join a call).
Now a meeting link with an order to join (or just the link) is routed in code, before computer mode and before that step: `meetingJoinRequest()` (lib/meetings-core.ts) -> `POST /api/meetings {action:"join"}` -> MeetingBaaS.
The `browser.run` tool also refuses meeting links and sends them to the meeting bot, so channels (WhatsApp, Telegram) and routines cannot end up in the cloud browser either.

## Live panel, reminders, per-coworker auto-join (19 Dec 2026)

- **Live notes panel** (top card, tap to expand): live transcript with speaker labels, decisions / action items /
  open questions spotted live, message the coworker during the meeting ("Ask" / "Summarise" — answered only from
  the transcript), Notes only / Speak for me toggle, and "Say this in the meeting" which needs the owner's explicit
  approval tick before anything is spoken. Big STOP / Leave button.
- **Upcoming meetings**: calendar list with state, **Join now** button, Skip/Undo. Auto-join is **per coworker**:
  switching it on in one chat sets that coworker only.
- **Reminder**: one notification (buddy avatar push) `reminderMin` minutes before (5/10/15/30, default 10).
- **After the meeting**: summary, decisions, action items with owners, talk time, follow-up draft, and Yes/No
  proposal cards for the action items **and** one follow-up card. Nothing is sent without the owner's yes.
- **Retention**: raw live pieces are deleted after notes are written; the saved transcript copy can be deleted with
  the `delete_transcript` API action. Notes stay in the chat/meeting record until deleted there.

## Platform limits (honest)

- **Google Meet**: guest bot; org-only or sign-in-required rooms need the host to admit it. `MEET_LOGIN_REQUIRED`
  is reported in plain words.
- **Zoom**: joins via MeetingBaaS as a guest participant; waiting room / passcode / "only authenticated users"
  settings can block it — the host admits it. No Zoom SDK credentials of your own are needed because MeetingBaaS
  is the meeting-bot service; you need a MeetingBaaS account + credits instead.
- **Microsoft Teams**: guest name is sanitised to 50 plain characters; tenant guest policies can block anonymous
  guests — the host admits it.
- Speaking + live transcript need the bridge (`MEETING_BRIDGE_URL`, `MEETING_BOT_SECRET`) and a voice in
  Settings > Voice. Without them the bot is notes-only and says so.
- Consent: recording/transcription law varies by place. The bot announces itself and the notice; the host
  decides. Do not use it to record people secretly — the product has no silent mode.

## Speaking setup checklist (exact steps)

Speaking and the live transcript need the bridge. Without it the bot only takes notes, the transcript
arrives after the call, and the app says **"Speaking is not set up yet"** (it never claims "talking for you").
"Say this in the meeting" then posts in the meeting chat instead of speaking.

1. Deploy `services/meeting-bridge` (Node 20+ and `ffmpeg`; Dockerfile included) on Fly.io, Railway,
   Render or a VPS, so it has a public `wss://` address. Check `GET /health` answers `ok`.
2. In the app server environment (Vercel > Settings > Environment Variables) set:
   - `MEETINGBAAS_API_KEY` (MeetingBaaS account key, with credits)
   - `MEETING_BRIDGE_URL=wss://<your-bridge-host>`
   - `MEETING_BOT_SECRET=<a long random secret, the same value in the bridge environment>`
   - `NEXT_PUBLIC_APP_URL=https://<your-domain>` (so MeetingBaaS can call back when the bot finishes)
3. In the bridge environment set `APP_URL=https://<your-domain>` and the same `MEETING_BOT_SECRET`.
4. Choose a working voice in Settings > Voice (ElevenLabs or OpenAI; the free phone voice cannot be used in a meeting).
5. Redeploy the app, then do one test call: join, say "talk for me", and check the panel shows the
   live transcript connected and, after speaking, "Voice played in the meeting".

## Meeting end + summary (20 Dec 2026 fix)

- MeetingBaaS only starts its everyone-left check 5 minutes into the recording, so a short meeting that
  ends early used to leave the panel stuck on LIVE. Now: `everyone_left_timeout` is 15 s, `silence_timeout`
  is the provider default 600 s (was 3600), and our own watchdog ends a call where nobody was heard for
  6 minutes and no other participant was seen. Participant webhooks, when they arrive, end it at once.
- The summary never waits forever for the callback: without the live stream the transcript file is fetched
  directly from MeetingBaaS, and even with 0 lines heard a summary is posted saying so and why.
- Summarise works live (partial, from lines heard so far), after the call, and when nothing was heard.
