// Semantic memory (pure part): compact vectors, provider requests, cache limits, keyword + meaning ranking.
import test from "node:test";
import assert from "node:assert/strict";
import { CACHE_MAX, DIMS, cacheKey, embedTexts, mergeCache, missing, packVec, rankSemantic, requestFor, semScore, touch, unpackVec } from "../../lib/semantic-core.ts";
import { cosine } from "../../lib/embed.ts";

const rnd = (seed) => { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5; };
const vec = (seed, n = DIMS) => { const r = rnd(seed); return Array.from({ length: n }, r); };
// a vector close to another one (same "meaning"): the other vector plus a little noise
const near = (v, seed, noise = 0.08) => { const r = rnd(seed); return v.map((x) => x + r() * noise); };

test("packVec / unpackVec: 256 numbers become ~344 characters and keep their direction", () => {
  const v = vec(1);
  const s = packVec(v);
  assert.ok(s.length <= 348, "small enough for hundreds per document");
  const back = unpackVec(s);
  assert.equal(back.length, DIMS);
  assert.ok(cosine(v, back) > 0.995);
  assert.equal(unpackVec("zz"), null);
  assert.equal(unpackVec(""), null);
});

test("requestFor: both providers ask for 256 dimensions and use the right key header", () => {
  const o = requestFor("openai", "sk-x", ["a", "b"]);
  assert.equal(o.url, "https://api.openai.com/v1/embeddings");
  assert.equal(o.init.headers.Authorization, "Bearer sk-x");
  const ob = JSON.parse(o.init.body);
  assert.equal(ob.dimensions, 256);
  assert.deepEqual(ob.input, ["a", "b"]);
  const g = requestFor("gemini", "AIza", ["q"], "query");
  assert.match(g.url, /gemini-embedding-001:batchEmbedContents$/);
  assert.equal(g.init.headers["x-goog-api-key"], "AIza");
  const gb = JSON.parse(g.init.body);
  assert.equal(gb.requests[0].taskType, "RETRIEVAL_QUERY");
  assert.equal(gb.requests[0].outputDimensionality, 256);
  assert.equal(JSON.parse(requestFor("gemini", "k", ["d"]).init.body).requests[0].taskType, "RETRIEVAL_DOCUMENT");
});

test("embedTexts: parses a good answer, returns null on every kind of problem (never throws)", async () => {
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }) });
  assert.deepEqual(await embedTexts(ok, "openai", "k", ["a", "b"]), [[1, 0], [0, 1]]);
  assert.equal(await embedTexts(async () => ({ ok: false, status: 429, json: async () => ({}) }), "openai", "k", ["a"]), null);
  assert.equal(await embedTexts(async () => { throw new Error("net"); }, "openai", "k", ["a"]), null);
  assert.equal(await embedTexts(ok, "openai", "", ["a"]), null);
  assert.equal(await embedTexts(ok, "openai", "k", []), null);
  assert.equal(await embedTexts(ok, "openai", "k", Array(65).fill("x")), null);
  const gem = async () => ({ ok: true, status: 200, json: async () => ({ embeddings: [{ values: [0.5, 0.5] }] }) });
  assert.deepEqual(await embedTexts(gem, "gemini", "k", ["a"]), [[0.5, 0.5]]);
});

test("cache: keys depend on the provider, missing() skips known and duplicate texts, size cap keeps the newest", () => {
  assert.notEqual(cacheKey("openai", "hello"), cacheKey("gemini", "hello"));
  assert.equal(cacheKey("openai", "hello  world"), cacheKey("openai", " hello world "));
  let c = mergeCache({}, "openai", ["one", "two"], [vec(1), vec(2)], 100);
  assert.deepEqual(missing(c, "openai", ["one", "three", "three", "two"]), ["three"]);
  const many = Array.from({ length: CACHE_MAX + 40 }, (_, i) => "text " + i);
  c = mergeCache({}, "openai", many, many.map((_, i) => vec(i + 5)), 200);
  assert.equal(Object.keys(c).length, CACHE_MAX);
  c = mergeCache(c, "openai", ["brand new"], [vec(999)], 300);
  assert.ok(c[cacheKey("openai", "brand new")], "the newest entry always survives");
  const t = touch({ a: { v: "x", at: 1 } }, ["a", "nope"], 50);
  assert.equal(t.a.at, 50);
  assert.equal(t.nope, undefined);
});

test("semScore: noise floor is cut, strong matches reach 1", () => {
  assert.equal(semScore(0.1), 0);
  assert.equal(semScore(0.22), 0);
  assert.ok(semScore(0.5) > 0.3 && semScore(0.5) < 0.5);
  assert.equal(semScore(1), 1);
});

test("rankSemantic: finds the memory that shares NO word with the question (this is why embeddings exist)", () => {
  const spend = vec(10);
  const docs = [
    { id: "spend", text: "monthly spend limit 30000" },
    { id: "tea", text: "likes masala tea in the evening" },
    { id: "cat", text: "has a cat named Moti" },
    { id: "gym", text: "goes to the gym on weekdays" },
    { id: "mail", text: "prefers short emails" },
    { id: "city", text: "lives in Jaipur" },
  ];
  const vectors = { spend, tea: vec(11), cat: vec(12), gym: vec(13), mail: vec(14), city: vec(15) };
  const q = "mera budget kam hai";
  const qVec = near(spend, 77);
  const keywordOnly = rankSemantic(docs, (d) => d.text, q, null, () => null, { limit: 3 });
  assert.ok(!keywordOnly.some((h) => h.doc.id === "spend"), "keywords alone miss it");
  const mixed = rankSemantic(docs, (d) => d.text, q, qVec, (d) => vectors[d.id], { limit: 3 });
  assert.equal(mixed[0].doc.id, "spend", "meaning finds it");
});

test("rankSemantic: a keyword hit without a vector is not lost, and keyword + meaning together beat either alone", () => {
  const topic = vec(20);
  const docs = [
    { id: "a", text: "invoice for the Jaipur client is due Friday" },
    { id: "b", text: "weekly team sync notes" },
    { id: "c", text: "birthday gift ideas" },
    { id: "d", text: "invoice template with GST fields" },
    { id: "e", text: "travel plan for December" },
    { id: "f", text: "gym schedule" },
  ];
  const vectors = { b: vec(21), c: vec(22), d: near(topic, 23, 0.3), e: vec(24), f: vec(25) }; // "a" has no vector yet
  const hits = rankSemantic(docs, (d) => d.text, "invoice due", near(topic, 26), (d) => vectors[d.id] ?? null, { limit: 3 });
  const ids = hits.map((h) => h.doc.id);
  assert.ok(ids.includes("a"), "keyword-only document stays");
  assert.ok(ids.includes("d"));
  assert.ok(!ids.includes("c"));
});

test("rankSemantic: without a query vector it is exactly the old keyword ranking", () => {
  const docs = [{ t: "send the report to Rahul" }, { t: "buy milk" }, { t: "call the bank" }];
  const r = rankSemantic(docs, (d) => d.t, "report Rahul", null, () => null);
  assert.equal(r[0].doc.t, "send the report to Rahul");
  assert.deepEqual(rankSemantic([], (d) => d.t, "x", [1, 2], () => null), []);
});
