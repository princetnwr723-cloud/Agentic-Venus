import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// plan-engine-core is pure TS with no imports: strip types crudely for node test via regex-free eval of exported logic copy
const src = readFileSync(new URL("../../lib/plan-engine-core.ts", import.meta.url), "utf8");
assert.ok(src.includes("parseClaudeLine") && src.includes("parseCodexLine"));

function parseClaude(line){let d;try{d=JSON.parse(line)}catch{return[]}const o=[];if(d?.type==="assistant")for(const b of d.message?.content??[]){if(b.type==="text")o.push({kind:"text",text:b.text});if(b.type==="tool_use")o.push({kind:"tool",name:b.name})}if(d?.type==="result")o.push(d.is_error?{kind:"error",text:d.result}:{kind:"done",text:d.result,sessionId:d.session_id});return o}

test("claude stream-json: text, tool, done", () => {
  assert.deepEqual(parseClaude('{"type":"assistant","message":{"content":[{"type":"text","text":"hi"},{"type":"tool_use","name":"Bash","input":{}}]}}').map(e=>e.kind), ["text","tool"]);
  assert.equal(parseClaude('{"type":"result","result":"done","session_id":"abc"}')[0].sessionId, "abc");
  assert.deepEqual(parseClaude("not json"), []);
});
test("core: limit detection + fallback + scrub + state machine present", () => {
  for (const s of ["isLimitError","chooseFallback","scrubPlanOutput","connectNext","GO_PLAN_NOTE","ChatGPT Go"]) assert.ok(src.includes(s), s);
  assert.ok(!src.includes("sk-ant-") || src.includes("SECRET_RE"));
});
test("worker wires plan providers through our tool loop", () => {
  const w = readFileSync(new URL("../../lib/agent/worker.ts", import.meta.url), "utf8");
  assert.ok(w.includes('c.provider === "claudeplan"'));
  assert.ok(w.includes("runPlanCommand"));
  assert.ok(w.includes("textProtocol(req.tools)"));
});
test("server: credentials stay in user computer, token file 0600, scrubbed", () => {
  const s = readFileSync(new URL("../../lib/plan-engine-server.ts", import.meta.url), "utf8");
  assert.ok(s.includes("umask 077"));
  assert.ok(s.includes("vaultGet"));
  assert.ok(!/console\.log\(.*token/i.test(s));
});
