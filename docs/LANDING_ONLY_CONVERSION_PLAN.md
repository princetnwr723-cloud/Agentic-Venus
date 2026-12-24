# Old-repo landing-only conversion — PLAN ONLY (do not execute in Kadam 1)

Prince's direction: Vercel out, landing only separate. This is the plan for
converting the current Next.js repo/deployment into landing-only, to execute
step by step with his approval at each step. **Nothing here was executed in
Kadam 1** — the live site and app are untouched.

## End state

- `agenticvnus.xyz` (+ `www`) → static landing (`apps/landing/`) on
  Cloudflare Pages. Free, no CPU allowance, videos `preload="none"`.
- `bridge.agenticvnus.xyz` → bridge Worker (jobs, webhooks, cron).
- `app.agenticvnus.xyz` → app shell (static export / Pages, or Capacitor/
  Electron shells) talking to Firebase + bridge only.
- Agent work → E2B sandboxes. Vercel project deleted last, only after a
  full live test passes without it.

## Steps (each = one approved change, video proof before commit)

1. **Landing live on Pages** at a preview URL; Prince checks phone/iPad/PC.
   Copy `public/logo.png` + `public/demo/` into the Pages deploy.
2. **DNS to Cloudflare** (nameservers at registrar) with records copied
   1:1 first so nothing breaks during propagation. Apex/`www` → Pages,
   `bridge.` → Worker. Keep the Vercel records until step 6.
3. **Bridge live** with secrets; `/health` green; no webhooks pointed at it
   yet; chat still on the current path.
4. **Kadam 2 wiring**: chat → bridge → E2B agent brain; real-account test
   (signup → $1 trial → message → app closed → push → result in chat).
5. **Webhook cutover** one at a time (Whop, then Resend), each after its
   full port + tests; old endpoints kept as fallback for one week.
6. **App shell off Vercel** (static export to Pages or shell-only), then
   watch one full day: signups, trial checkout, jobs, routines, email.
7. **Delete the Vercel project** only after step 6 is proven and Prince
   says go. Export env var **names** first (values already live in Worker
   secrets / Firebase); keep the GitHub repo as the code home.

## What must not break (checklist per step)

- Trial checkout ($1/$1/$5) + Whop activation + wallet buttons.
- Existing users' chats, files, settings, coworkers, routines.
- Coworker email addresses (`@agents.agenticvnus.xyz` DNS stays).
- Desktop/mobile downloads and installed home-screen apps.
- Marketing links: every X post points at `https://www.agenticvnus.xyz/` —
  it must keep resolving to the landing throughout.

## Rollback

Steps 1–5 roll back by DNS/record changes alone (Vercel still serving).
Step 7 is the only irreversible one and happens last, on Prince's word.
