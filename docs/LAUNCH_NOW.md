# Launch now — exact final checklist (19 Dec 2026)

> **Sach:** code taiyaar hai, live 10/10 **nahi** hai. Neeche ✅ = code me ho gaya (verified in repo),
> 👑 = sirf Prince kar sakta hai. 👑 wale steps bina kiye paid users / visitors ginna / plan-engine
> ka dawa — kuch bhi sach nahi hoga. Order wahi rakho jo neeche hai.

## ✅ Code-ready (is pass me verified/fixed)

- ✅ Onboarding (AI route → tools → computer), proactive Yes/No cards, plan-engine connect UI —
  loading/error/empty states audit + fixes (failed card-decide ab card nahi hatata, PlanConnect
  double-submit guard + checking state, alert roles).
- ✅ Analytics code: `$pageview` har route change par (pathname only), autocapture-lite
  `data-track` clicks, `venus_dive_view` / `venus_dive_download_click` events, PostHog US/EU host
  handling. Guide: docs/ANALYTICS.md. **Key lagana 👑 step 4 hai — bina key kuch count nahi hoga.**
- ✅ Contact email: privacy/terms par placeholder hata, fallback `agenticvnus@gmail.com`.
- ✅ Gumroad code: checkout, ping webhook, license activation. Env missing ho to checkout exact
  missing env **naam** batata hai (values kabhi nahi). Guide: docs/GUMROAD_SETUP.md.
- ✅ SEO/meta/OG/Twitter + canonical `https://www.agenticvnus.xyz`; robots + sitemap
  (`/venus-dive`, `/status` included).
- ✅ Broken internal links scan: static hrefs/router pushes sab real routes par hain (koi clear 404 nahi mila).
- ✅ `.env.example` complete: code me referenced har env var comment ke saath documented
  (VAULT_KEY pehle missing tha — ab hai).
- ✅ `/status` honest: Gumroad + Analytics rows added; green "All systems operational" tabhi
  jab **har** row OK ho.
- ✅ Venus Dive analysis/architecture/roadmap: docs/VENUS_DIVE.md (desktop + `/venus-dive` page
  parallel ban raha hai — is checklist se alag).

## 👑 Prince-only steps — exact order, exact kahan click karna hai

### 1. Deploy ZIP
Vercel → apna project → Deployments → is code se redeploy (ya ZIP upload jo nick de).
Phir `https://www.agenticvnus.xyz` kholo: site load + login check karo.
Env badalne ke baad **har baar redeploy** — NEXT_PUBLIC_ vars build time par bake hote hain.

### 2. Core env (Vercel → Settings → Environment Variables → Add, All Environments → Save → redeploy)
- `NEXT_PUBLIC_FIREBASE_*` (6 vars — pehle se set hone chahiye, confirm karo)
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `VAULT_KEY` (32+ random chars; **ek baar set karke kabhi mat badlo** — user secrets isse khulte hain)
- `ROUTINE_RUNNER_SECRET` (32+ random chars)
- `OWNER_EMAILS=` tumhara login email (owner ko koi limit nahi lagti)
- `NEXT_PUBLIC_CONTACT_EMAIL=agenticvnus@gmail.com`
- Optional paid cloud computer: `E2B_API_KEY`

### 3. Gumroad — 3 products + Ping (docs/GUMROAD_SETUP.md)
1. gumroad.com → Products → New product → **Membership**, monthly:
   AgenticVenus Pro **$29**, Plus **$59**, Max **$100**.
2. Har product par **"Generate a unique license key per sale" ON** → Publish → permalink note karo
   (gumroad.com/l/ ke baad wala hissa).
3. Gumroad → Settings → Advanced → **Ping** me exact ye daalo:
   `https://www.agenticvnus.xyz/api/billing/gumroad`
4. Gumroad → Settings → Advanced → Applications → access token banao.
5. Vercel env: `GUMROAD_ACCESS_TOKEN`, `GUMROAD_PRODUCT_PRO`, `GUMROAD_PRODUCT_PLUS`,
   `GUMROAD_PRODUCT_MAX` (permalinks) → redeploy.
6. `/status` kholo — "Paid plans (Gumroad checkout)" OK dikhna chahiye.
7. **Test purchase:** khud Pro kharido (real payment; $0/100%-off sale plan ON nahi karta, ye jaan-bujh kar hai),
   plan ON hua confirm karo, phir refund karke plan band hua confirm karo.

### 4. PostHog — key + EU/US host confirm (docs/ANALYTICS.md)
1. posthog.com → project → Project API Key (`phc_...`) copy karo. **Region note karo: US ya EU.**
2. Vercel env: `NEXT_PUBLIC_POSTHOG_KEY=phc_...` aur
   `NEXT_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com` (US) **ya** `https://eu.i.posthog.com` (EU).
   Galat host = events chup-chaap gayab. Yahi sabse common galti hai.
3. Redeploy → site kholo, 2-3 page ghumo → PostHog → Activity me `$pageview` dikhna chahiye.
   Na dikhe to pehle region/host match check karo, code ko dosh baad me.

### 5. Fresh-account test (jaise naya user)
Naya account banao → onboarding aaya? → AI connect → Gmail connect → Yes/No card aaya? →
Yes dabao → drafts-only kaam shuru hua? Kahin atke to wahi asli bug list hai.

### 6. Real Claude Pro plan test (plan-engine)
Apne asli Claude Pro/Max account se: computer par `claude setup-token` → token onboarding/
Settings me paste → ek coworker command chalao → Anthropic usage page par usage dikha confirm karo.
Bina is test ke "coworkers tumhare Claude plan par" marketing me mat bolo. (docs/PLAN_ENGINE.md)

### 7. ChatGPT device-code setting
ChatGPT plan connect ke liye: ChatGPT → Settings → Security (ya Codex device sign-in setting)
me **device code sign-in allow** karo, phir AgenticVenus me "Connect ChatGPT plan" → code approve →
ek coworker command test karo. Go plan coworkers nahi chala sakta (desktop-only) — ye UI me likha hai.

### 8. Desktop signing / notarisation (Venus Dive installers)
- **Windows:** code-signing certificate lo (OV/EV) → installer sign karo, warna
  "Windows protected your PC / unknown publisher" warning aayega aur download rukega.
- **Mac:** Apple Developer account ($99/yr) → Developer ID certificate → app sign + **notarise**
  (Apple ko bhejo, ticket staple karo), warna Gatekeeper app kholne nahi dega.
Bina signing ke download page par "beta, warning aayegi" saaf likho — chhupao mat.

### 9. Play Console (Android)
play.google.com/console → developer account → app banao → docs/ANDROID_LAUNCH.md follow karo
(upload key, GitHub secrets, internal test pehle). **Yaad rakho:** Gumroad checkout se in-app
subscription bechne par Play Billing policy ka rejection risk hai — pehle internal test me confirm karo.

## Launch ke baad roz ka sach-check
`/status` (sab OK?) → PostHog funnel ($pageview → login → ai_connected → checkout_started) →
Gumroad sales. Number na badhe to posting badhana jawab nahi — funnel me jahan ruk raha hai wahi fix karo.
