# Meeting bridge

The small server that gives the MeetingBaaS bot **ears and a voice**. It is the only part of the meeting system that cannot run on a plain web-page host
(it keeps WebSockets open for the whole call), so it runs as its own service.

```
MeetingBaaS bot --wss /out/<meeting>/<key>--> bridge --POST /api/meetings/bot--> the app (notes, agent brain, voice)
MeetingBaaS bot <--wss /in/<meeting>/<key>--- bridge <---- speak command (mp3/wav, from your Settings > Voice) ----
```

- `/out`: the live transcript. Only finished sentences are forwarded.
- `/in`: raw 16-bit PCM, mono, 24 kHz, in pieces of 100 ms, in real time. The bridge turns the app's mp3/wav into that with `ffmpeg`.
- The key in the address is an HMAC of the meeting id with `MEETING_BOT_SECRET` (the same secret as in the app). One meeting, one key. Nothing else is accepted.
- The bridge holds no API keys and no data of the owner.

## Run

Needs Node 20+ and `ffmpeg`.

```bash
cd services/meeting-bridge
npm install
APP_URL=https://your-app.example.com MEETING_BOT_SECRET=<same as the app> PORT=8080 node server.mjs
```

or with Docker (`ffmpeg` included): `docker build -t meeting-bridge . && docker run -p 8080:8080 -e APP_URL=... -e MEETING_BOT_SECRET=... meeting-bridge`.

Put it behind HTTPS (Fly.io, Railway, Render, or a VPS with Caddy/nginx: any of them gives you a `wss://` address) and set in the app:

```
MEETING_BRIDGE_URL=wss://meeting-bridge.your-domain.com
MEETINGBAAS_API_KEY=...
```

`GET /health` answers `ok`. Use one instance (the sessions live in memory); it handles a few hundred calls at once.
