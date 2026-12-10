# Paddle setup (payments)

> Paid plans stay **Coming soon** (buttons off, checkout refused by the server) until you set `NEXT_PUBLIC_PAID_PLANS_OPEN=true` and redeploy.

No products or prices are needed in Paddle. The app builds each payment from `lib/plans.ts` (Pro $29, Plus $59, Max $100,
billed monthly, no trial; the Free plan needs no payment) and shows the payment form inside its own `/checkout` page.
If you change a price in `lib/plans.ts`, new payments use it at once.

1. Sandbox first: https://sandbox-vendors.paddle.com (live later: https://vendors.paddle.com).
2. Developer Tools -> Authentication: create an API key (Transactions read+write, Subscriptions read+write, Customers read)
   and a client-side token.
3. Checkout -> Checkout settings: set **Default payment link** to `https://YOUR-DOMAIN/checkout` (Paddle needs it to create
   transactions from the API). In live, Paddle also has to approve the domain.
4. Developer Tools -> Notifications: new destination `https://YOUR-DOMAIN/api/billing/paddle` with the events listed in
   `.env.example`. Copy its secret key.
5. Vercel -> Settings -> Environment Variables: set the variables from `.env.example` (section "Billing"), then redeploy.
6. Test in Sandbox with card 4242 4242 4242 4242: pay, check the plan turns active, cancel from Settings -> Plans -> Manage subscription.
7. For live: repeat steps 2-4 in the live dashboard, set `NEXT_PUBLIC_PADDLE_ENV=production`, and use the live keys.

Notes: the payments use Paddle's "standard" tax category. If Paddle rejects it for your account, ask Paddle support which
category is approved and change `tax_category` in `createPaddleCheckout` (lib/billing-server.ts).
