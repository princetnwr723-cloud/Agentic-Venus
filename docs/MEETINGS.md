# Meetings: the agent in your video calls

The agent joins Google Meet, Zoom and Microsoft Teams links with the **name of the agent of the chat you asked from**, as an AI assistant
("Venus (AI assistant of Rahul)"). Everybody in the call can see that it is an AI, and the agent says so in the meeting chat when it arrives.
Nothing here depends on an outside meeting-bot service: the bot runs on the agent's own cloud computer (E2B).

## What it does

| Situation | What the agent does |
|---|---|
| You are away (not seen in the app or in a chat channel for 10 minutes) | **Talks for you** (voice, or the meeting chat when the computer has no audio) and writes the notes |
| You are online | Asks you **in the chat**: "talk for you or only notes?" and writes notes until you answer (3 minutes, then notes only) |
| You are in the meeting yourself (your name shows up in the captions) | **Only notes**, it stays quiet |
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

- `E2B_API_KEY`: the cloud computer (already used for the agent's computer).
- `NEXT_PUBLIC_APP_URL`: your https domain. The bot reports to `POST /api/meetings/bot` while the meeting runs.
- `ROUTINE_RUNNER_SECRET` (at least 16 characters, already used by the routines) or `MEETING_BOT_SECRET`: the secret that makes the key of each bot. A key works for one meeting only.
- A voice for speaking: Settings > Voice (ElevenLabs, OpenAI, local ...). Without a working voice the agent writes in the meeting chat instead.
- To listen to calls that have **no captions** (Zoom without live transcript, for example) an OpenAI key is used for speech to text.

The first meeting on a new cloud computer installs Chrome, audio and the browser driver (a few minutes). The e2b template (`e2b-template/`) already has the audio part (pulseaudio), so rebuild the template once to make this fast.

## How it works

1. `joinMeeting` creates the meeting, decides the mode (`chooseJoinMode`), tells you in the chat, and starts the bot on the chat's meeting computer (`lib/meeting-runner.ts`: one Node program + Chrome with a virtual screen and virtual microphone).
2. The bot joins as a guest, turns on the captions, and reports every second or two to `/api/meetings/bot`: status, caption snapshots (merged into finished lines by `mergeCaptions`), optional audio pieces.
3. When somebody addresses the agent (`shouldRespond`) and the mode is "speak", the agent's own model thinks (`meetingBrainPrompt`), may use read tools, and the answer goes back to the bot as a command (speak or chat).
4. When the call ends, `processNotes` writes the notes with your model and posts them.

## Honest limits

- Google Meet is the main path. Zoom and Teams join through their web pages and may need a fix when those pages change. If a link cannot be joined the agent tells you why in the chat.
- Rooms that only let in people from the host's organisation cannot be joined by a guest. The host has to admit the bot from the waiting room.
- Captions follow the language set in the call. Without captions, the audio is transcribed with OpenAI.
- Speaking by voice needs audio on the cloud computer. If it is not available the agent answers in the meeting chat.
- Recording or transcribing a meeting may need the consent of the people in it where you live: the agent announces itself, but the host decides.

Tests: `node --test scripts/tests/meeting-bot.test.mjs scripts/tests/meetings.test.mjs` (the bot program is also run against a pretend meeting).

## Proof that the agent is really in the call

The chat model may only say it is in a meeting when `meeting.status` starts with **IN THE CALL**. That text comes from `describeMeeting()` in `lib/meetings-core.ts`, which reads only what the bot on the cloud computer reported (status, last heartbeat, people, captions, lines heard).

- `meeting.join` starts our own bot, waits a few seconds and returns the real state ("starting", "lobby", ...), never "joined" from hope.
- `meeting.status` answers "status", "participants", "is it transcribing" from the bot's own data. Use it instead of the Composio Google Meet / Zoom / Teams app, which only reads that service's records and cannot put the agent in a call (its results now carry a note saying so).
- `meeting.leave` also cancels a bot that is still starting or never reported.
- The status bar at the top of the app shows "Bot last reported N s ago · people · captions · lines heard". It polls every 3 s while a meeting is open, every 12 s otherwise, and at once when a meeting tool runs.
- A bot that never reports within 6 minutes is shown as "did not start" (not stuck on "joining").

## When the bot never comes (setup reporting + watchdog)

- The cloud computer's setup script now reports each step (`setup` events) to `/api/meetings/bot`; a failure posts the real reason plus the log tail, which appears in chat and the status bar.
- A watchdog (status bar poll + scheduler tick) fails a meeting that is still "joining" with no sign after 2.5 min, a setup silent for 3 min, or anything past 10 min, and attaches the logs of the cloud computer.
- "Talk or notes?" is asked only once the bot is really in the call.
- Without `E2B_TEMPLATE` Chrome is installed on first run (2-4 min). Build `e2b-template/` once and set `E2B_TEMPLATE=agenticvenus-browser` for fast joins.
- Needed env: `E2B_API_KEY`, public https `NEXT_PUBLIC_APP_URL` (the cloud computer must reach `/api/meetings/bot`), `ROUTINE_RUNNER_SECRET` (>=16 chars).
