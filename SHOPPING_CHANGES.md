# Shopping agent: product cards, opinions, one-click order

Ask the agent to shop ("Sony headphones under $400 on walmart and bestbuy") and it now answers like a personal shopper:
real products as cards in the chat (photo, price, store, rating), its own honest opinion on each one, one top pick,
an "Explore more" sheet with search, a photo preview, and a one-click **Order now** button. All shopping text is English.

## How it works
1. `shop.search` (server, no computer) reads store pages (JSON-LD / Open Graph) and returns real products with ref ids.
2. The agent picks 3 to 6, writes a `take` (opinion) for each, marks ONE `pick`, and calls `shop.show`.
3. `shop.show` builds the ```` ```vshop ```` block on the server. The chat draws it (`components/rich/VShopCard.tsx`).
   The model never writes the block, and `lib/agent/cards.ts` attaches it to the reply even if the model forgets.
4. **Order now** sends `Order this now: <product> for <price> at <store>. Product page: <url>` into the chat.
   The agent opens the page with the cloud browser, adds it to the cart, goes to checkout and asks for payment through the
   existing payment approval card. The owner still taps **Allow**: nothing is bought without it.

## Safety
- Pictures never come straight from a store: `signImage()` signs each address (HMAC), `/api/shop/img` serves only signed ones
  (public hosts only, real image types only, no SVG, 2.5 MB max). `lib/shop.ts` refuses any other picture address.
- Only `shop.show` can make a shopping card (a web page that contains a vshop block can never become one).
- Links must be https. A "was" price must be higher than the price. Ratings are capped at 5.
- No protected file was changed (`.github/protected-paths.txt`); `pay-product.ts` is only imported.

## Files
- New: `lib/shop.ts` (card model, messages, prompt), `lib/shop-core.ts` (signing, page reading), `lib/tools/shop.ts` (tools),
  `app/api/shop/img/route.ts`, `components/rich/VShopCard.tsx`, `components/rich/vshop.css`, `scripts/tests/shop.test.mjs`.
- Changed: `lib/tools/registry.ts` (tools), `lib/tools/prompt.ts` (routing line), `lib/agent/worker.ts` (SHOP_PROMPT),
  `lib/agent/cards.ts` (auto-attach), `lib/intent.ts` (`shopIntent`: shopping stays in the chat), `lib/rich-feed.ts`
  (plain text for Telegram / WhatsApp), `components/Markdown.tsx`, `components/dashboard/ChatThread.tsx`.

## Setup
Nothing required. Optional: `SHOP_IMG_SECRET` (falls back to `ROUTINE_RUNNER_SECRET`). A search key (`TAVILY_API_KEY`,
`BRAVE_API_KEY` or `SERPER_API_KEY`) makes store search much more reliable than the free fallbacks.
Some stores block server requests; then the agent reads the page with the cloud browser and passes name, price, store, url
to `shop.show`.

## Tests
`node --test scripts/tests/shop.test.mjs` (13 tests). The 8 failures in the full suite were already there before this change.
