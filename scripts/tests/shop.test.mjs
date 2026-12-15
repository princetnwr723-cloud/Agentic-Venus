import test from "node:test";
import assert from "node:assert/strict";
import { normShop, normItem, numOf, shopImgOk, splitShop, hasShop, plainShop, plainShopText, orderMessage, chooseMessage, shopFence, SHOP_PROMPT, ORDER_PREFIX } from "../../lib/shop.ts";
import { signImage, verifyImage, extractProduct, parseHits, snippetPrice } from "../../lib/shop-core.ts";
import { extractCards, attachCards } from "../../lib/agent/cards.ts";
import { plainRich } from "../../lib/rich-feed.ts";

process.env.SHOP_IMG_SECRET = "x".repeat(40);

const pic = () => signImage("https://i5.walmartimages.com/seo/headphones.jpeg");
const ITEM = (o = {}) => ({ id: "s1", name: "Sony MDR-ZX110 Wired On-Ear Headphones, Black", store: "walmart.com", price: 14.88, currency: "$", image: pic(), url: "https://www.walmart.com/ip/1", take: "Great for the price.", ...o });

test("numbers: prices in many shapes", () => {
  assert.equal(numOf("$14.88"), 14.88);
  assert.equal(numOf("₹1,299"), 1299);
  assert.equal(numOf("1.299,50"), 1299.5);
  assert.equal(numOf("free"), null);
  assert.equal(numOf(0), null);
});

test("pictures: only our signed address or a small data image is ever drawn", () => {
  assert.equal(shopImgOk(pic()), true);
  assert.equal(shopImgOk("https://evil.example/leak?x=secret"), false);
  assert.equal(shopImgOk("/api/shop/img?u=abcdefgh&s=short"), false);
  assert.equal(shopImgOk("data:image/png;base64,iVBORw0KGgo="), true);
  assert.equal(shopImgOk("data:image/svg+xml;base64,PHN2Zz4="), false);
  assert.equal(shopImgOk(""), false);
});

test("signed pictures: a changed address or signature is refused", () => {
  const link = pic();
  const q = new URLSearchParams(link.split("?")[1]);
  assert.equal(verifyImage(q.get("u"), q.get("s")), "https://i5.walmartimages.com/seo/headphones.jpeg");
  const other = Buffer.from("https://evil.example/x.png").toString("base64url");
  assert.equal(verifyImage(other, q.get("s")), null);
  assert.equal(verifyImage(q.get("u"), "A".repeat(43)), null);
  assert.equal(signImage("http://insecure.example/a.png"), "");
  assert.equal(signImage("https://user:pw@host.example/a.png"), "");
  assert.equal(signImage("javascript:alert(1)"), "");
});

test("normShop: reads items, one top pick first, bad data dropped", () => {
  const spec = normShop({ title: "Sony under $400", verdict: "Buy the XM5.", items: [ITEM({ id: "a" }), ITEM({ id: "b", name: "Sony WH-1000XM5", price: 249.99, was: 399.99, pick: true, badge: "Top pick" }), ITEM({ id: "c", pick: true }), { price: 5 }, null] });
  assert.equal(spec.items.length, 3);
  assert.equal(spec.items[0].id, "b");
  assert.equal(spec.items.filter((x) => x.pick).length, 1);
  assert.equal(spec.items[0].was, 399.99);
  assert.equal(normShop({ items: [] }), null);
  assert.equal(normShop("nope"), null);
});

test("normItem: a 'was' price must be higher, rating max 5, links must be https, image must be signed", () => {
  const it = normItem({ name: "X", price: 10, was: 8, rating: 9, url: "http://shop.example/x", image: "https://cdn.evil/x.png" });
  assert.equal(it.was, null);
  assert.equal(it.rating, null);
  assert.equal(it.url, "");
  assert.equal(it.image, "");
  assert.equal(normItem({ name: "X", url: "https://a.example/p?x=1" }).store, "a.example");
});

test("messages: one click sends an order the agent can recognise", () => {
  const it = normShop({ items: [ITEM()] }).items[0];
  const m = orderMessage(it);
  assert.match(m, ORDER_PREFIX);
  assert.ok(m.includes("$14.88") && m.includes("walmart.com") && m.includes("https://www.walmart.com/ip/1"));
  assert.match(chooseMessage(it), /^I choose /);
});

test("splitShop: prose, card, prose; a half-written block is a loading piece", () => {
  const fence = shopFence({ title: "T", verdict: "", query: "", items: [ITEM()] });
  const parts = splitShop(`Here you go.\n\n${fence}\n\nTell me which one.`);
  assert.deepEqual(parts.map((p) => p.kind), ["text", "vshop", "text"]);
  assert.equal(hasShop(`a\n${fence}`), true);
  assert.equal(hasShop("plain text"), false);
  assert.deepEqual(splitShop("Searching\n```vshop\n{\"title\":\"Be").map((p) => p.kind), ["text", "shoploading"]);
  assert.deepEqual(splitShop("just words").map((p) => p.kind), ["text"]);
});

test("plain text for Telegram / WhatsApp: a card becomes lines, a broken one is dropped", () => {
  const spec = { title: "Best Sony", verdict: "Buy the XM5.", query: "", items: [ITEM({ pick: true, price: 248, was: 398 }), ITEM({ id: "s2", name: "Other", pick: false })] };
  const t = plainShop(JSON.stringify(spec));
  assert.match(t, /^🛍️ Best Sony/);
  assert.match(t, /⭐ Sony MDR-ZX110/);
  assert.match(t, /https:\/\/www\.walmart\.com\/ip\/1/);
  assert.equal(plainShop("not json"), "");
  assert.ok(!plainShopText("a\n```vshop\n{\"title\":\"cut").includes("vshop"));
  assert.ok(plainRich("Done.\n" + shopFence(spec)).includes("Best Sony"));
});

test("extractProduct: JSON-LD product with offers, rating and pictures", () => {
  const html = `<html><head><meta property="og:image" content="https://cdn.shop.example/og.jpg">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},{"@type":"Product","name":"Sony WH-CH520 Wireless Headphones &amp; Mic","brand":{"@type":"Brand","name":"Sony"},"image":["https://cdn.shop.example/a.jpg","/rel/b.jpg","http://insecure.example/c.jpg"],"offers":[{"@type":"Offer","price":"59.99","priceCurrency":"USD"},{"@type":"Offer","price":"49.99","priceCurrency":"USD"}],"aggregateRating":{"ratingValue":4.4,"reviewCount":1520}}]}</script></head><body></body></html>`;
  const f = extractProduct(html, "https://www.bestbuy.com/site/sony/123.p");
  assert.equal(f.name, "Sony WH-CH520 Wireless Headphones & Mic");
  assert.equal(f.price, 49.99);
  assert.equal(f.currency, "USD");
  assert.equal(f.rating, 4.4);
  assert.equal(f.reviews, 1520);
  assert.equal(f.store, "bestbuy.com");
  assert.equal(f.imageUrl, "https://cdn.shop.example/a.jpg");
  assert.ok(f.gallery.includes("https://www.bestbuy.com/rel/b.jpg"));
  assert.ok(![f.imageUrl, ...f.gallery].some((u) => u.startsWith("http://")));
});

test("extractProduct: Open Graph fallback, and a non-product page gives null", () => {
  const og = `<meta property="og:title" content="Mouse X | Walmart.com"><meta property="og:image" content="https://i.example/m.jpg"><meta property="product:price:amount" content="19.5"><meta property="product:price:currency" content="USD">`;
  const f = extractProduct(og, "https://www.walmart.com/ip/9");
  assert.equal(f.name, "Mouse X");
  assert.equal(f.price, 19.5);
  assert.equal(extractProduct("<html><body>Hello</body></html>", "https://x.example/"), null);
  assert.equal(extractProduct("<script type=\"application/ld+json\">{broken</script>", "https://x.example/"), null);
});

test("search results: parsed into title, https url and snippet; prices read from snippets", () => {
  const text = "(results from bing)\n1. Sony MDR-ZX110 - Walmart.com\n   https://www.walmart.com/ip/1\n   Sony on-ear headphones. $14.88 free pickup\n2. Not secure\n   http://x.example\n   no\n3. Review\n   https://www.theverge.com/r\n   Our take";
  const hits = parseHits(text);
  assert.deepEqual(hits.map((h) => h.url), ["https://www.walmart.com/ip/1", "https://www.theverge.com/r"]);
  assert.deepEqual(snippetPrice(hits[0].title + " " + hits[0].text), { price: 14.88, currency: "$" });
  assert.equal(snippetPrice("no price here"), null);
});

test("cards: only shop.show may make the shopping card, and it is attached when the model forgets it", () => {
  const fence = shopFence({ title: "T", verdict: "v", query: "", items: [ITEM()] });
  const msgs = (tool, text) => [
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: tool, input: {} }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: text }] },
  ];
  assert.deepEqual(extractCards(msgs("shop.show", "ok\n" + fence)).map((c) => c.kind), ["vshop"]);
  assert.deepEqual(extractCards(msgs("web.read", "page says\n" + fence)), []);
  assert.deepEqual(extractCards(msgs("shop.search", "x\n" + fence)), []);
  assert.deepEqual(extractCards(msgs("vmaps.find", "x\n" + fence)), []);
  const out = attachCards("Here are the best ones.", msgs("shop.show", fence));
  assert.ok(out.startsWith("Here are the best ones.") && out.includes("```vshop"));
  assert.equal(attachCards("Done.\n" + fence, msgs("shop.show", fence)), "Done.\n" + fence);
});

test("prompt: tells the agent to use the tools, give opinions in English and wait for the approval card", () => {
  assert.match(SHOP_PROMPT, /shop\.search/);
  assert.match(SHOP_PROMPT, /shop\.show/);
  assert.match(SHOP_PROMPT, /Order this now:/);
  assert.match(SHOP_PROMPT, /English/);
  assert.match(SHOP_PROMPT, /approval card/);
});
