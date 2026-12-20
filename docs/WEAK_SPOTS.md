# Weak spots, fixed honestly (shopping, images, meeting voice, social, phone booking)

Everything below follows one rule: **when a key, permission or provider is missing, the owner
gets a clear English setup card. Nothing is faked** — no fake payment, image, call, DM or booking.

## 1. Shopping: compare, checkout, UPI, tracking

- `shop.compare` reads several stores (India: Amazon.in, Flipkart, Croma, Reliance Digital;
  otherwise Amazon, Walmart, Best Buy, Target), groups offers of the **same product**
  (different model numbers never group), and names the cheapest store and the real saving.
  Prices in different currencies are never mixed into a fake saving. Delivery is only counted
  when a page actually said it.
- `shop.checkout` shows the owner the exact card **before** any payment: product, final total,
  and for UPI the **merchant UPI id + amount + a tap-to-pay `upi://pay` link** (the same string
  a QR code carries; the store checkout QR can also be scanned). The UPI id must be read from
  the store checkout page — it is never guessed, and a guessed-looking id (e-mail shape) is refused.
- Payment is never made by the agent and never without approval: the owner pays in their own
  UPI app (checking name + amount, entering their own PIN) or taps Allow on the card approval.
- `shop.order_update` / `shop.orders` track orders in `users/{uid}/shopOrders`. Approval alone
  is "waiting for you to pay", never "paid". An order becomes "placed" only with a real order id
  or UPI UTR, and shipped/delivered only from tracking-page words. Unknown stays unknown.

Limit: no QR **image** is generated locally (that would need a QR library; sending the UPI id to
a third-party QR website would leak it). The tap-to-pay link and the store's own QR cover phones.

## 2. AI image generation

- `image.generate` really generates in chat with the owner's own key from Settings → API keys:
  OpenAI (`gpt-image-1`), Google Gemini (`gemini-2.5-flash-image`) or xAI (`grok-2-image`),
  whichever is saved. The owner approves first (each image bills their provider balance).
  The image is stored privately (Supabase, same as `image.search`) and shown as a `vimg:` picture
  labelled "AI-generated".
- No key → English setup card (1-minute setup). A stock photo is never passed off as generated.
- If image storage is not configured, nothing is generated and the owner is not billed.

## 3. Meeting speaking without separate setup, as far as honestly possible

- Speaking needs an always-on bridge (live audio WebSocket); a serverless web host cannot hold it.
  That is a real limit, stated in the `meeting.setup` card with the exact missing pieces.
- Hosted path: set `MEETING_BRIDGE_HOSTED=1` when the bridge runs behind the app's own domain
  at `/meeting-bridge` — no separate bridge URL to manage. Or `MEETING_BRIDGE_URL=wss://…`.
- One-click deploys are included: `services/meeting-bridge/render.yaml` (Render Blueprint) and
  `services/meeting-bridge/fly.toml` (`fly launch --copy-config`). Set `APP_URL` +
  `MEETING_BOT_SECRET` on the bridge, `MEETINGBAAS_API_KEY` + bridge URL + a Settings → Voice
  voice in the app, redeploy once. After that, speaking needs no setup.
- `meeting.setup` checks key, bridge, secret, app URL and voice and only then says "ready".
  Until then the bot joins notes-only and says so; it never claims it spoke.

## 4. Social DM / comment

- The `social.*` tools are wired into the registry again with the owner's real OAuth tokens
  (they were orphaned when connectors moved to Composio). Every send is approval-gated with the
  exact text and recipient shown.
- `social.comment`: X reply, YouTube comment, Facebook Page comment, Instagram comment,
  Threads reply, Reddit comment.
- `social.dm`: X DM, Facebook Messenger / Instagram DM **reply within 24 hours** of their last
  message (numeric PSID/IGSID required — cold DMs by username are not possible through Meta's API),
  Reddit private message.
- LinkedIn, TikTok, Pinterest (comment + DM), YouTube and Threads (DM): the platform APIs do not
  allow it. The tool says so plainly, sends nothing, and the agent drafts text for the owner.
- New OAuth scopes were added (`dm.write`, `youtube.force-ssl`, `instagram_manage_comments`,
  `instagram_manage_messages`, `pages_manage_engagement`, `pages_messaging`,
  `threads_manage_replies`, Reddit `privatemessages`): existing logins need **one Reconnect**
  in Connectors to grant them.

## 5. Phone-call booking

- `voice.book` phones a business and books (table, appointment, room, service): owner approves
  the exact booking first, the caller asks for a confirmation number, never pays, never shares
  card details, and the summary lands in chat. "Booked" is only claimed from that summary.
- With a provider key (Twilio / SignalWire / Telnyx / TwiML-compatible, connected via
  `voice.connect`) it is a real call. Without one, `voice.book`, `voice.call` and `voice.status`
  return the English setup card and make **no call** — never a fake booking.

## Tests

`node --test scripts/tests/weak-spots.test.mjs scripts/tests/shop.test.mjs` plus the meeting /
voice / connect suites. `npx tsc --noEmit` clean.
