# Whop payments setup (AgenticVenus paid plans)

Paid plans (Pro $29, Plus $59, Max $100 per month) are sold through **Whop**.
The buyer pays inside AgenticVenus (embedded Whop checkout); the plan switches
on by itself from Whop's signed webhook. Gumroad code stays in the app as a
dormant fallback and is only used if Whop is not configured.

Nothing here is verified live until you do the test purchase at the end.
If a step is missing, checkout itself tells you exactly which env names are
missing (names only, never values). The /status page also shows
"Paid plans (Whop checkout)" OK / not set up.

## 1. Create your Whop account (email only)

1. Go to whop.com and sign up with your email.
2. Create your business/whop (name: **AgenticVenus**).
3. You can start selling without KYC. **KYC is needed when you withdraw
   money** (identity + bank details in the payout settings), so do that
   before your first payout, and withdraw the first payout early to test
   that it lands.
4. In the dashboard, check the **fee stack** for your account (platform fee,
   payment processing, any tax-collection fee, payout fee) so there are no
   surprises on the first sale.
5. Turn ON **tax collection** in your Whop settings if it is offered for your
   account, so Whop collects and remits sales tax/VAT on your sales.

## 2. Create the 3 subscription products

Create one product per plan, each with a **monthly recurring** price.
Copy these names and descriptions exactly:

| Product name | Price | Description to copy |
|---|---|---|
| AgenticVenus Pro | $29 / month | Cloud computer included: 30 hours every month, 4 vCPU · 4 GB RAM machine. Bring your own AI. Unlimited teammates. |
| AgenticVenus Plus | $59 / month | Cloud computer included: 60 hours every month, 4 vCPU · 8 GB RAM machine. Bring your own AI. Unlimited teammates. |
| AgenticVenus Max | $100 / month | Cloud computer included: 100 hours every month, 8 vCPU · 8 GB RAM machine. Bring your own AI. Unlimited teammates. |

For each product:

1. Dashboard → **Checkout links** → **Create checkout link**, pick the
   product, set the monthly price above, create it.
2. Back on the Checkout links page, open the link's **⋯ menu → Details** and
   copy the **plan ID** (starts with `plan_`). You need all three:
   Pro, Plus, Max. Do not mix them up — the app checks that the plan paid
   for matches the plan bought.
3. No trial on these normal plans (the $1/$5 trial variants are created
   automatically by the server — see the trial section below). Quantity 1
   if the option appears.

## 3. API key

Dashboard → **Developer** → **Account API Keys** → **Create**.
Name it `AgenticVenus server`. Copy the key when it is shown (starts with
`apik_`). This key is a secret: it goes only in Vercel env, never in chat,
never in the app code.

## 4. Webhook (so payment switches the plan on by itself)

Dashboard → **Developer** → **Webhooks** → **Create webhook**:

- URL (exact, copy-paste): `https://www.agenticvnus.xyz/api/billing/whop`
- API version: `v1`
- Events to subscribe:
  - `membership.activated`
  - `membership.updated`
  - `payment.succeeded`
  - `payment.failed`
  - `payment.requires_action`
  - `refund.created`
  - `refund.updated`
  - `dispute.created`
  - `dispute.updated`
  - `membership.trial_ending_soon` (optional; reminder only)

After creating it, copy the signing secret from the **Secret** column
(starts with `ws_`). Keep the whole value, prefix included.

## 5. Server environment (Vercel)

Vercel → your project → Settings → Environment Variables (all environments),
then **redeploy**:

```
WHOP_API_KEY=apik_...
WHOP_WEBHOOK_SECRET=ws_...
WHOP_PLAN_PRO=plan_...
WHOP_PLAN_PLUS=plan_...
WHOP_PLAN_MAX=plan_...
WHOP_COMPANY_ID=biz_...        (optional; your account id from the dashboard URL)
```

Do NOT set `NEXT_PUBLIC_PAID_PLANS_OPEN=false` (that pauses sales).
Do not remove the Gumroad env vars if they exist; Gumroad simply stays
dormant while Whop is configured.

## 6. Test purchase (do this before announcing)

**Sandbox first (no real money):** Whop has a separate sandbox at
sandbox.whop.com with its own account, keys, products and webhook. To test
there, repeat steps 2–5 with sandbox values and add:

```
WHOP_ENVIRONMENT=sandbox
```

Pay with test card `4242 4242 4242 4242`, any future expiry, any CVC.
The plan should switch on in the app within a minute. Note: sandbox and
production share nothing — never mix their keys, plan ids or secrets, and
remove `WHOP_ENVIRONMENT` (or set it to `production`) with production
values before launch.

**Then one real purchase:** buy Pro yourself on the live site, confirm:
checkout opens inside the app, the plan turns on by itself, Settings →
Plans shows Pro with a renewal date, and Manage subscription opens the
Whop page. Then cancel there and confirm the plan stays active until the
period end. Withdraw the first payout early (KYC at withdrawal) to prove
money reaches your bank.

## How a purchase flows

1. User picks a plan in the app → embedded Whop checkout opens inside
   AgenticVenus (hosted Whop page is the fallback if the embed cannot load).
2. The checkout carries signed metadata tying it to that AgenticVenus
   account, so the plan activates on the right account even if the buyer
   pays with a different email.
3. Whop sends a signed webhook → the server verifies the signature →
   plan switches on with the right cloud hours (Pro 30h, Plus 60h, Max 100h).
4. Renewal extends the plan. Cancelling keeps access until the paid period
   ends, then the account returns to Free. A failed renewal shows a clear
   "payment failed" state with a grace window instead of cutting access
   at once. Refund or dispute ends the plan.
5. Upgrading to a bigger plan sets the older Whop subscription to stop
   renewing, so nobody is billed twice.

## Honest limits

- This integration was built from Whop's developer docs and tested with
  simulated signed webhooks; it has **not** been run against a live Whop
  account yet. The test purchase above is the real proof.
- Whop is not a full merchant of record by default like some rivals: enable
  tax collection (step 1) and keep your own records for income tax.
- Payouts can be held for review. Withdraw early and often at first; do
  not let a large balance sit in Whop.

## Apple Pay & Google Pay (automatic)

No button and no dashboard step. The verification file ships at
`public/.well-known/apple-developer-merchantid-domain-association`, and the
server registers `www.agenticvnus.xyz` + `agenticvnus.xyz` with Whop by
itself (when a checkout is created or `/api/status` is checked), retrying at
most once an hour until Whop reports ready, then never again. Check the
state any time, no login needed: `https://www.agenticvnus.xyz/api/status`
-> `wallets.state` is `ready`, `pending`, or `not set up`.

## $1/$5 trial + autopay (automatic — nothing for you to set up)

First-time buyers only:

| Plan | Today | Trial | Then (autopay) | Trial cloud hours | Full hours |
|---|---|---|---|---|---|
| Pro | $1 | 3 days | $29/month | 3 | 30/month |
| Plus | $1 | 3 days | $59/month | 3 | 60/month |
| Max | $5 | 3 days | $100/month | 5 | 100/month |

How it works, with **no dashboard step and no new env vars**:

1. The server creates one hidden trial variant per plan by itself, on the
   same product as the normal plan, using your existing `WHOP_API_KEY`
   (`POST /variants`: `initial_price` $1/$1/$5, `trial_period_days` 3,
   `renewal_price` $29/$59/$100, `billing_period` 30). The product is
   derived from your existing plan id (`GET /variants/{id}`). Created ids
   are saved in Firestore `ops/whopTrialVariants`, so it happens once.
   It triggers lazily from checkout, the billing-state/pricing path and
   `/api/status`, retries at most hourly on failure, and never blocks a
   checkout — if creation has not succeeded yet, buyers simply see normal
   pricing. Check state any time: `https://www.agenticvnus.xyz/api/status`
   -> `trials.state` is `ready` or `pending`.
2. Eligibility is checked on the server before checkout: an account that
   ever had a paid plan or any trial (or whose email did, under another
   account) gets normal pricing with no trial copy. The checkout also sets
   Whop's `trial_eligibility: once_per_variant`, so Whop itself skips a
   repeat trial for the same variant.
3. Pricing and checkout show the exact terms before payment: "$1 for
   3 days, then $29/month", the exact first full-charge date (today + 3
   days), and "Cancel anytime before [date] and pay nothing more."
   Apple Pay / Google Pay express buttons work on trial checkout exactly
   as on normal checkout.
4. The trial webhook grants the plan with capped cloud hours (3/3/5).
   Conversion (`payment.succeeded` for the full price) grants the full
   plan and full hours fresh; unused trial hours do not carry over.
   Cancelling during the trial keeps access until the trial ends, then
   Free, with no charge. A failed conversion charge gets the normal
   past-due grace window, then Free. Refunding the $1/$5 ends the trial.
   Duplicate webhooks never grant hours twice.
5. In the app, a banner + Settings → Plans show days left, the charge
   date and amount, a day-2 reminder, and the cancel route (Manage
   subscription). After conversion it shows the normal plan status.

### Only if automatic creation cannot work (manual fallback)

If `trials.state` stays `pending` after a deploy + one checkout attempt
(for example your API key lacks the `plan:create` scope), create the three
trial variants by hand and set three env vars. Direct links:

- Whop dashboard: https://whop.com/dashboard
- Developer / API keys: https://whop.com/dashboard/developer

For each plan product (AgenticVenus Pro / Plus / Max), add a second
recurring price / checkout link on the **same product** with exactly:

| Product | Initial price (today) | Free trial days | Renewal price | Billing period |
|---|---|---|---|---|
| AgenticVenus Pro | $1 | 3 | $29 | 30 days (monthly) |
| AgenticVenus Plus | $1 | 3 | $59 | 30 days (monthly) |
| AgenticVenus Max | $5 | 3 | $100 | 30 days (monthly) |

Copy each new plan ID (`plan_...`, ⋯ menu → Details, same as step 2) into
Vercel → Settings → Environment Variables, then redeploy:

```
WHOP_PLAN_PRO_TRIAL=plan_...
WHOP_PLAN_PLUS_TRIAL=plan_...
WHOP_PLAN_MAX_TRIAL=plan_...
```

These env ids override the automatic ones. Do not mix them up: Pro trial
renews at $29, Plus at $59, Max at $100.

### Trial test purchase (after deploy)

Use a **brand-new account with a new email** (your own account has already
paid / tested, so it correctly gets no trial offer; a second trial on the
same account is refused by design). Buy Pro: checkout must say "$1 for
3 days, then $29/month" with the charge date 3 days out, charge $1 today,
show the trial banner + 3 trial hours in Settings → Plans, and Manage
subscription must open the Whop page where cancelling keeps access until
the trial end date with no further charge. To prove conversion, let one
trial run past day 3 (or test in the Whop sandbox) and confirm the $29
charge, full 30 hours, and normal plan status.

Honest limits: one-card-one-trial cannot be enforced from the data Whop
sends us (no card fingerprint in webhooks) — the locks are per-account,
per-email, and Whop's once-per-variant. UPI autopay depends on Whop's
payment methods for the buyer; card/Apple Pay/Google Pay are the reliable
autopay routes.
