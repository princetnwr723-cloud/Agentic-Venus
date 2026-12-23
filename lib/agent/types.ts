// Shared types of the server-side agent. No runtime code and no imports: safe in the browser, on the server and in tests.

export type Prop = { type?: "string" | "number" | "integer" | "boolean" | "array" | "object"; description?: string; items?: Prop; enum?: string[] };
export type JsonSchema = { type: "object"; properties: Record<string, Prop>; required?: string[] };
export type ToolDef = { name: string; description: string; schema: JsonSchema; risk?: "read" | "write" };

export type TextBlock = { type: "text"; text: string };
/** meta = provider specific data that must travel back with the call (Gemini thought signatures). */
export type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: Record<string, unknown>; meta?: Record<string, unknown> };
export type ToolResultBlock = { type: "tool_result"; toolUseId: string; content: string; isError?: boolean };
export type Block = TextBlock | ToolUseBlock | ToolResultBlock;
export type AgentMsg = { role: "user" | "assistant"; content: Block[] };

export type Usage = { inTok: number; outTok: number; cacheRead: number; cacheWrite: number };
export type ModelCall = { id: string; name: string; input: Record<string, unknown>; raw?: string; meta?: Record<string, unknown> };
export type ModelTurn = { text: string; calls: ModelCall[]; stop: "end" | "tool_use" | "max_tokens" | "other"; usage: Usage;
  /** the model that really answered (routing may use a cheaper one than the run's own); the cost is priced by it */ model?: string };

export type PendingKind = "approve_tool" | "ask_user" | "request_approval" | "request_secret" | "request_login" | "request_takeover";
/** A card the owner has to answer. The run sleeps until then. */
export type Pending = {
  id: string;
  kind: PendingKind;
  toolUseId: string;
  name: string;
  summary: string;
  question?: string;
  options?: string[];
  secretName?: string;
  /** secure login card: site + exactly the boxes it asks for (values never ride on the pending card) */
  loginSite?: string;
  loginFields?: string[];
  loginError?: string;
  /** set by the auto-review gate: Automatic mode may NOT approve this card, only the owner can */
  locked?: boolean;
  args?: Record<string, unknown>;
  tainted?: boolean;
  createdAt: number;
  expiresAt: number;
};

export type Reply =
  | { action: "answer"; text: string }
  | { action: "approve" }
  | { action: "deny"; note?: string }
  | { action: "secret"; name: string }
  | { action: "login"; site: string; fields: string[] }
  | { action: "takeover_done"; seconds: number; note?: string; reason?: string }
  | { action: "timeout" };

export type RunStatus = "queued" | "running" | "paused" | "done" | "error" | "stopped" | "budget";

export type AgentEvent = { kind: "start" | "text" | "tool" | "result" | "pause" | "resume" | "compact" | "retry" | "error" | "done" | "latch" | "info" | "review"; text: string; data?: Record<string, unknown> };

export type RunState = {
  /** consecutive provider hiccups the run waited out (reset by every good model answer) */
  softFails?: number;
  task: string;
  summary: string;
  messages: AgentMsg[];
  round: number;
  tainted: boolean;
  queue: ModelCall[];
  turnResults: ToolResultBlock[];
  pending: Pending | null;
  /** id of a write tool that started but never reported back (the function died): it is NOT run again blindly */
  inflight: string | null;
  usage: Usage;
  costMicros: number;
  nudges: number;
  emptyRetries?: number;
  calls: number;
  compactions: number;
  lastText: string;
  /** exact-call ledger (hashes only, see resilience-core.ts): stops repeat loops and double writes across slices */
  attempts?: Record<string, { name: string; fails: number; oks: number }>;
  /** last finished steps, saved with the state so a resumed slice knows what is already done */
  checkpoint?: { round: number; done: string[]; failed: string[]; at: number };
  /** how often the final answer was sent back for evidence (capped, then an honest note is appended) */
  evidenceNudges?: number;
  /** card blocks (map/shop/Open & pay) collected as tools made them, so compaction can never clip a card away */
  cards?: string[];
  /** hashes of ask_user / request_approval cards already shown: the owner is never asked the same thing twice */
  asked?: string[];
};

export type Latch = { until: number; reason: string; kind: "provider" | "plan" | "cost"; armedAt: number };
