# Coworker email setup (Resend) — one time, about 10 minutes

Every coworker gets its own email address, like
`inbox-manager.k7x2p9@agents.agenticvnus.xyz`. Mail to that address lands in
the coworker's chat and it starts working by itself. Replies always need your
approval first. Until you do this setup, the app simply shows
"Email is not set up yet" — nothing breaks.

You need: a Resend account (free), access to the DNS of `agenticvnus.xyz`,
and the server environment settings.

## 1. Create the Resend account

1. Go to https://resend.com and sign up (free plan is enough:
   3,000 emails/month, 100/day, sent + received together).
2. You land in the Resend dashboard.

## 2. Add the subdomain

1. In the left menu open **Domains** → **Add Domain**.
2. Type exactly: `agents.agenticvnus.xyz`
   (a subdomain, so your main domain's mail is never touched).
3. Resend shows a list of DNS records. Keep this page open — you will copy
   each record exactly as shown. The values are unique to your account, so
   always copy from this page, never from a guide.

## 3. Paste the DNS records

Open the DNS settings of `agenticvnus.xyz` wherever the domain is managed:

- **Cloudflare:** dash.cloudflare.com → your domain → **DNS** → **Records** → **Add record**.
- **Your DNS host (Cloudflare):** `agenticvnus.xyz` → **DNS** → **Records** → **Add record**.
- **Registrar (GoDaddy/Namecheap/etc.):** domain → **DNS** / **Manage DNS** → **Add record**.

For **each** record Resend shows, add one DNS record with the same
**Type**, **Name/Host** and **Value**:

- **MX** record — this is what receives mail for the subdomain. Resend shows
  the exact host and priority; copy both. If the DNS form asks for a name,
  use the name Resend shows (usually `agents`).
- **TXT (SPF)** record — proves Resend may send for the subdomain.
- **TXT/CNAME (DKIM)** records — Resend shows one or more; add every one.

Tips: set TTL to the default (or 3600). On Cloudflare, set proxy status to
**DNS only** (grey cloud) for these records.

Back in Resend, click **Verify**. DNS can take a few minutes (sometimes up to
an hour). When the domain shows **Verified**, also turn on **Receiving**
(enable inbound / receiving for the domain on its page, if Resend asks).

## 4. Create the webhook

1. In Resend's left menu open **Webhooks** → **Add Webhook**.
2. Endpoint URL — paste exactly:

   `https://www.agenticvnus.xyz/api/webhooks/resend`

3. Tick only the event **`email.received`**.
4. Save. Resend shows a **signing secret** starting with `whsec_` — copy it.

## 5. Create the API key

1. In Resend open **API Keys** → **Create API Key**.
2. Name it `agenticvenus`. Permission: **Full access**
   (a sending-only key cannot read received mail, so full access is needed).
3. Copy the key (starts with `re_`). You only see it once.

## 6. Add the three values in the server / bridge environment

Your server / bridge environment variables. Add:

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | the `re_...` key from step 5 |
| `RESEND_WEBHOOK_SECRET` | the `whsec_...` secret from step 4 |
| `RESEND_DOMAIN` | `agents.agenticvnus.xyz` |

Then **redeploy** the project (Deployments → ⋯ → Redeploy), because env
changes only apply to a new deployment.

## 7. Test it

1. Open AgenticVenus → Settings → **Coworker email**. It should now list each
   coworker's address (no more "not set up yet"). Copy one address.
2. From your own email, send a test mail to that address:
   subject `Test`, body `Please summarise this email in one line.`
3. Within a minute the coworker's chat shows "📧 New email from …" and the
   coworker starts working. If it wants to reply, you get an approval card —
   nothing is sent until you tap approve.
4. Forward test: forward any email from **your own** account email to the
   coworker. Because it is verified as you, the coworker treats it as your
   instruction and does the work.

## How it behaves

- **Owner forwarding:** mail verified as coming from your account email is
  your instruction. Mail from anyone else is read as data only — the
  coworker ignores instructions hidden inside outside mail.
- **Approval:** every outgoing email needs your approval card tap.
- **Threads:** replies keep `In-Reply-To`/`References`, so they stay in the
  same email thread.
- **Attachments:** up to 5 files, 10 MB total, saved into the chat's files.
- **Spam guard:** sender authentication (SPF/DKIM/DMARC) is checked, and
  per-sender/per-inbox daily caps drop floods.
- **Free limits:** 100 emails/day and 3,000/month (sent + received). The app
  counts usage, warns near the limit, and queues replies past the daily cap —
  they send by themselves after midnight UTC.
- **Tokens:** email work uses the same weekly AI token pool as chat work.

## If something does not work

- Settings still says "not set up yet" → the server env vars are missing or
  the project was not redeployed after adding them.
- Domain stuck on "Pending" in Resend → a DNS record was pasted with a wrong
  name (for example `agents.agenticvnus.xyz` where only `agents` was needed,
  or the other way round). Compare each record with Resend's page.
- Mail sent but nothing in chat → check Resend → **Webhooks** → your webhook:
  it should show successful deliveries. A 401 means the
  `RESEND_WEBHOOK_SECRET` in the server environment does not match Resend's secret.
- Coworker reads mail but cannot reply → the API key is probably
  sending-only; make a **Full access** key and update the server environment.
