import test from "node:test";
import assert from "node:assert/strict";
import { rankModels } from "../../lib/agent/model-fallback.ts";

test("backup models: same family and light models first, never the current one, never non-chat models", () => {
  const listed = ["models/gemini-3.5-flash-lite", "models/text-embedding-004", "models/gemini-2.5-pro", "models/gemini-2.5-flash", "models/imagen-3", "models/gemini-2.0-flash-exp"];
  const r = rankModels("gemini-3.5-flash-lite", listed, ["gemini-2.0-flash"]);
  assert.ok(!r.includes("gemini-3.5-flash-lite"));
  assert.ok(r.every((m) => !/embed|imagen/.test(m)));
  assert.equal(r[0], "gemini-2.5-flash");
  assert.ok(r.length <= 3);
});

test("backup models work for every provider: OpenAI, Anthropic, Groq style ids", () => {
  assert.equal(rankModels("gpt-4o", ["gpt-4o", "gpt-4o-mini", "text-embedding-3-large", "whisper-1", "o3-mini"], [])[0], "gpt-4o-mini");
  assert.ok(rankModels("claude-sonnet-5", ["claude-opus-5-5", "claude-haiku-4-5-20251001"], []).includes("claude-haiku-4-5-20251001"));
  assert.deepEqual(rankModels("grok-4", [], ["grok-4", "grok-4-fast"]), ["grok-4-fast"]);
});

test("no listing and no curated models gives an empty list, not a crash", () => {
  assert.deepEqual(rankModels("x", [], []), []);
});
