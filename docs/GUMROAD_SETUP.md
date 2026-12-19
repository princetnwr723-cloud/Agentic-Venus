# Gumroad payments setup (AgenticVenus paid plans)

Paid plans (Pro $29, Plus $59, Max $100 per month) are sold through Gumroad.
The app already contains all the code. This is the one-time setup on Gumroad
and on the server. Nothing here is verified live until you do the test purchase at the end.
If a step is missing, checkout itself tells you exactly which env names are missing
(e.g. "Owner: set GUMROAD_ACCESS_TOKEN and GUMROAD_PRODUCT_PRO in Vercel…") — names only, never values.
The /status page also shows "Paid plans (Gumroad checkout)" OK / not set up.

## 1. Create the 3 products on Gumroad
For each plan create a **Membership** product, monthly:
- AgenticVenus Pro — $29/month
- AgenticVenus Plus — $59/month
- AgenticVenus Max — $100/month

On each product turn ON: **"Generate a unique license key per sale"**
(the buyer can then activate instantly by pasting the key in the app).
Publish each product and note its permalink (the part after gumroad.com/l/).

## 2. Ping URL (so payment switches the plan on by itself)
Gumroad → Settings → Advanced → **Ping**: `https://www.agenticvnus.xyz/api/billing/gumroad` (exact, copy-paste)

## 3. Server environment
Vercel → Settings → Environment Variables (all environments), then redeploy:
```
GUMROAD_ACCESS_TOKEN=...        # Gumroad Settings -> Advanced -> Applications (already saved)
GUMROAD_PRODUCT_PRO=agenticvenus-pro
GUMROAD_PRODUCT_PLUS=agenticvenus-plus
GUMROAD_PRODUCT_MAX=agenticvenus-max
```
Use the real permalinks from step 1. Do NOT set NEXT_PUBLIC_PAID_PLANS_OPEN=false
(that pauses sales). Redeploy after changing env.

## How a purchase flows
1. User picks a plan in the app → Gumroad checkout opens (personal signed link).
2. User pays on Gumroad → Gumroad pings our server → plan switches on by itself.
3. If the ping is ever missed, the user pastes the license key from the receipt
   email on the checkout page (or Settings → Plans) and the plan switches on.
4. Renewal ping extends the plan. Cancellation keeps access till period end.
   Refund/chargeback ends the plan.

## Test it
Buy Pro with a 100% discount code? No — a $0 sale never activates a plan
(that is deliberate). Test with a real small purchase or Gumroad's test
purchase, then refund yourself and watch the plan end.
