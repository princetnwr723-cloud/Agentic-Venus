# Agent payments: shopping with a one-time card

The agent shops in the visible browser. When it reaches checkout it calls `fill_card`. **You approve every payment. The agent never sees a card.**

There are two ways to pay. Both go through `fill_card`, so the agent does not change.

| Source | Works in | How it pays | Who approves |
| --- | --- | --- | --- |
| **Saved card** (vPassword, Add, Card) | every country, every currency | your own card, filled into the page by the system | you, in the app (Allow / Deny), amount-bound and single-use |
| **Link wallet** (Stripe Link Agent Wallet) | where Stripe offers it: **US and Canada** today | a **new one-time card for each purchase** | you, inside Link (the order card has an "Approve in Link" button) |

Which one a user gets is decided by `lib/pay-providers.ts` from the country they pick in vPassword. A country Link does not serve still has saved cards, so nobody is left without a way to pay.

## Flow of a Link payment

1. The agent fills the cart, checks the total, and calls `fill_card` with the checkout field numbers.
2. `POST /api/vpassword` `link_begin`: the server checks the chat is allowed, the payments switch (`VENUS_PAYMENTS_MODE`), your per-payment limit, budget and daily limit. It returns the Link CLI arguments and a short-lived access token (never the refresh token or client secret).
3. The computer runs `link-cli spend-request create ...`. `link_attach` stores the Link request id and the approval address, so the chat shows **Approve in Link**.
4. You approve in Link. The computer polls `link-cli spend-request retrieve` and reports to `link_status`. A Cancel in the app reaches it too (it cancels the request at Link).
5. Before the card is read, `link_token` re-checks that the page total did not go up. The card is written by the CLI to a private `0600` file, typed straight into the masked fields, and the file is deleted. `link_done` counts the spend once.

Link also caps the card at the amount you approved, so a changed cart cannot cost more.

## Server setup (once)

Link needs an OAuth client for a hosted app. **Stripe issues it on request**: apply with the Link Agent Wallet application form (see Stripe's "Authorize your agent with Link Agent Wallet" page). Give Stripe the redirect address shown in vPassword, or `https://YOUR-APP/api/link-wallet/callback`. Stripe sends a `client_id` and `client_secret`.

| Variable | What |
| --- | --- |
| `STRIPE_PUBLISHABLE_KEY` | your Stripe publishable key (a Stripe account is required) |
| `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET` | from Stripe. Keep them server-side only |
| `NEXT_PUBLIC_APP_URL` | public address of the app (or set `LINK_REDIRECT_URI` exactly as registered) |
| `LINK_COUNTRIES` | optional. Default `US,CA`. When Stripe opens more countries set e.g. `US,CA,GB`, or `*`. No code change |
| `LINK_TEST_MODE=1` | optional. Test requests that never charge (Stripe's test card). Use it first |
| `LINK_CLI_PACKAGE` | optional. Pin a version, e.g. `@stripe/link-cli@x.y.z` |

Without these the vPassword card says the setup is not finished. Saved cards keep working.

## Add a country or a new provider

1. A country Stripe now serves: only `LINK_COUNTRIES`.
2. A different provider (for example a card issuer for your region): add its id to `ProviderId` and an entry in `providersFor()` in `lib/pay-providers.ts`, then write one adapter like `lib/link-wallet.ts` and one branch next to `if (e.provider === "link")` in `fillCard` of `lib/pc-runner-script.ts`. The approval card, limits, budget and the activity log are shared.

## Test before real money

1. Set `LINK_TEST_MODE=1`, connect the wallet in vPassword (US or CA customer), allow a chat.
2. Ask the agent to buy something on a test checkout. Approve in Link. The one-time card is a test card and charges nothing.
3. `npm test` runs `scripts/tests/pay-providers`, `link-oauth` and `pc-runner-link` (country rules, PKCE, request bodies, CLI arguments, statuses, card parsing).

## Not verified here

The Link CLI commands and flags, and the OAuth calls, follow Stripe's documentation. They were **not run against Stripe's live service** (that needs your OAuth client and a US or Canadian Link account). The HTTP paths of `api.link.com` are not public, so the sandbox uses Stripe's own `@stripe/link-cli`, which is the documented route for hosted agents.
