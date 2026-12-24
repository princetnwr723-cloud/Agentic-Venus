# Prince setup — Cloudflare + Firebase + E2B (Kadam 1)

Screenshot-by-screenshot. Do one step, send the screenshot, then the next.
**Keys rule: never paste any key/secret value in chat.** You type values only
into Cloudflare/Firebase dashboards or `wrangler secret put` on your computer.
This doc lists secret **names** only.

Time: about 30–45 minutes total. Cost: Cloudflare free to start (Workers
Paid $5/mo only if the dashboard later shows CPU-limit errors), Pages free.

---

## Part 1 — Cloudflare account (5 min)

1. Open https://dash.cloudflare.com/sign-up — sign up with your email,
   verify the email link.
2. Dashboard home → screenshot. (You should see "Workers & Pages" in the
   left menu.)
3. Left menu → **Workers & Pages** → screenshot. Note your `*.workers.dev`
   subdomain if it asks you to choose one — pick something like
   `agenticvenus`.

## Part 2 — Deploy the bridge Worker (10 min)

On a computer with the repo (or ask nick to run these with you watching):

```bash
cd services/bridge
npm install
npx wrangler login        # opens browser, click Allow
npx wrangler deploy
```

4. Screenshot the deploy output — it prints the Worker URL like
   `https://agenticvenus-bridge.<your-subdomain>.workers.dev`.
5. Open `<that URL>/health` in the browser — screenshot. It must show
   `{"ok":true,...}`. If not, stop and send the screenshot.

## Part 3 — Bridge secrets (10 min) — names only

For each name below run `npx wrangler secret put NAME`, paste the value when
asked (it is hidden), press Enter. Where each value comes from:

| Secret name | Where the value lives today |
|---|---|
| `FIREBASE_PROJECT_ID` | Firebase console → Project settings → Project ID (same as `NEXT_PUBLIC_FIREBASE_PROJECT_ID` in the server environment) |
| `FIREBASE_CLIENT_EMAIL` | your server environment (same value) |
| `FIREBASE_PRIVATE_KEY` | server env, same value. Paste the whole `-----BEGIN PRIVATE KEY-----…` text |
| `FIREBASE_API_KEY` | Firebase console → Project settings → Web API Key (public web key, same as `NEXT_PUBLIC_FIREBASE_API_KEY`) |
| `E2B_API_KEY` | server env, same value (platform key — goes ONLY on the bridge, never in the app/sandbox) |
| `WHOP_WEBHOOK_SECRET` | server env / Whop dashboard → Webhooks (same value) |
| `WHOP_PLAN_PRO` / `WHOP_PLAN_PLUS` / `WHOP_PLAN_MAX` | server env, same values |
| `RESEND_API_KEY` | server env / Resend dashboard (same value) |
| `RESEND_WEBHOOK_SECRET` | Resend dashboard → Webhooks → signing secret |
| `ROUTINE_RUNNER_SECRET` | server env, same value (verifies signed checkout metadata) |
| `CRON_SECRET` | New: invent a long random password, save it in your notes |
| `BRIDGE_PUBLIC_URL` | The Worker URL from step 4 (later: `https://bridge.agenticvnus.xyz`) |
| `E2B_TEMPLATE_PRO` / `_PLUS` / `_MAX` | Template names from `e2b-template/README.md` (build them first if not built) |

6. After all secrets: `npx wrangler deploy` again → screenshot.
7. **Do not** point Whop or Resend webhooks at the bridge yet. The bridge
   handlers are foundation subsets (see architecture doc); the current
   webhooks keep working until Kadam 2 finishes the ports and tests.

## Part 4 — Firebase rules (5 min)

The new rules only **add** jobs/cloudPc/devices/plan-read/agent access.
Existing chats, routines, settings access is unchanged.

Option A (Firebase console, easiest):
1. https://console.firebase.google.com → your project → **Firestore
   Database** → **Rules** tab → screenshot (so we see current rules first).
2. Replace with the contents of `firestore.rules` from the repo → **Publish**.
3. Screenshot the "published" confirmation.

Option B (CLI): `firebase deploy --only firestore:rules`

4. Also in Firestore → **Indexes**: if the bridge cron later logs an index
   error for routines, the error contains a one-click link — send that
   screenshot before clicking anything.

## Part 5 — Landing on Cloudflare Pages (10 min)

1. Copy assets: `public/logo.png` → `apps/landing/logo.png`,
   `public/demo/` → `apps/landing/demo/`.
2. Cloudflare → Workers & Pages → **Create** → **Pages** → Upload assets →
   project name `agenticvenus-landing` → drag the `apps/landing` folder.
   (Or: `npx wrangler pages deploy apps/landing --project-name agenticvenus-landing`)
3. Screenshot the Pages URL, open it, screenshot the landing on phone + PC.
   Check: trial prices, three videos (nothing plays/downloads until tapped),
   "Start for $1" buttons.

## Part 6 — Domain DNS (only when you say go)

Nothing changes until you approve this part — the live site stays as it is.

1. Cloudflare → **Websites** → Add site `agenticvnus.xyz` → Free plan →
   screenshot the two nameservers Cloudflare gives you.
2. At your domain registrar, replace nameservers with those two (screenshot
   before saving). DNS can take a few hours to move; the site keeps working
   during the move if records are copied correctly — nick checks the record
   list with you first.
3. Then: Pages project → Custom domains → add `agenticvnus.xyz` + `www`.
   Worker → Settings → Domains & Routes → add `bridge.agenticvnus.xyz`.
   Apex + www + /free teeno landing hain (Pages custom domains: apex + www).
   App sirf PC/Android app ke andar hai — koi app subdomain nahi banana,
   Firebase me app domain nahi daalna. Backend = bridge + Firebase.
4. Update `BRIDGE_PUBLIC_URL` secret to `https://bridge.agenticvnus.xyz`,
   redeploy the Worker, open `https://bridge.agenticvnus.xyz/health`.

## Part 7 — First live test (with nick, after Kadam 2 wiring)

Not yet: chat is not wired to the bridge in Kadam 1. The test will be:
sign in → send a message → close the app → job completes on the cloud
computer → push notification → reopen, result is in chat. Until then the
current app keeps working exactly as today.

## If something looks wrong

Stop, screenshot, send it. Do not delete the Worker, rules, or DNS records
to "fix" it — every step above is reversible and nick will walk it back
with you.
