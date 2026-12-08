// STEP 2+3: list every route that could do the job, compare them, pick the one that gives the BEST and most CHECKABLE result.
// The computer is a route like any other: it wins only when the job really needs a live screen.
import { hybrid } from "../bm25.ts";
import type { Profile } from "./profile.ts";

export type RouteId = "pack" | "connected" | "mail" | "social" | "vmaps" | "deck" | "vapp" | "repo" | "web" | "code" | "video" | "pc" | "team" | "chat";
export type Route = { id: RouteId; label: string; determinism: number; verifiability: number; cost: number; risk: number };
export type Avail = { tools: string[]; hasComputer: boolean };
export type Stats = Partial<Record<RouteId, { ok: number; fail: number }>>;
export type Candidate = { id: RouteId; label: string; score: number; fit: number; reasons: string[]; tools: string[] };

// determinism: same input -> same output. verifiability: can code check the result. cost/risk: 0 cheap/safe .. 1 expensive/risky.
export const ROUTES: Route[] = [
  { id: "pack", label: "Built-in deterministic tools (math, units, dates, validation, CSV, finance)", determinism: 1, verifiability: 1, cost: 0.02, risk: 0 },
  { id: "connected", label: "Connected service tools (MCP / OAuth / API)", determinism: 0.85, verifiability: 0.8, cost: 0.1, risk: 0.3 },
  { id: "mail", label: "mail.* / gmail.* tools", determinism: 0.9, verifiability: 0.85, cost: 0.05, risk: 0.5 },
  { id: "social", label: "social.* tools", determinism: 0.85, verifiability: 0.85, cost: 0.1, risk: 0.5 },
  { id: "vmaps", label: "vmaps.* (local places, routes, leads)", determinism: 0.8, verifiability: 0.75, cost: 0.1, risk: 0 },
  { id: "deck", label: "Write a presentation yourself (artifact)", determinism: 0.7, verifiability: 0.6, cost: 0.15, risk: 0 },
  { id: "vapp", label: "Write a business app yourself (artifact)", determinism: 0.7, verifiability: 0.6, cost: 0.15, risk: 0.1 },
  { id: "repo", label: "repo.* / github.* tools", determinism: 0.9, verifiability: 0.9, cost: 0.05, risk: 0.4 },
  { id: "web", label: "web.search / web.read + verify.*", determinism: 0.6, verifiability: 0.7, cost: 0.1, risk: 0 },
  { id: "code", label: "Write the software yourself (artifact)", determinism: 0.5, verifiability: 0.6, cost: 0.6, risk: 0.2 },
  { id: "video", label: "Write a video yourself (artifact)", determinism: 0.4, verifiability: 0.4, cost: 0.7, risk: 0.1 },
  { id: "pc", label: "Live browser (web tasks, files)", determinism: 0.35, verifiability: 0.5, cost: 0.9, risk: 0.5 },
  { id: "team", label: "Team of specialists (multi-step plan)", determinism: 0.4, verifiability: 0.6, cost: 0.95, risk: 0.4 },
  { id: "chat", label: "Plain answer from the model", determinism: 0.3, verifiability: 0.2, cost: 0.02, risk: 0 },
];

const hasTool = (a: Avail, re: RegExp) => a.tools.some((n) => re.test(n));
const PACK_HIT = /(calc|convert|validate|date|finance|data\.|text\.|encode|leads\.|math|units)/i;

/** How well does a route fit THIS profile (0..1)? 0 = cannot do it. Pure rules; no model. */
function fit(id: RouteId, p: Profile, a: Avail): { fit: number; why: string } {
  const n = p.needs;
  const z = (fit: number, why: string) => ({ fit, why });
  switch (id) {
    case "pack": return n.compute || n.validate || (n.file && !n.live && !n.ui) ? z(n.compute || n.validate ? 0.95 : 0.7, "exact computation / validation / file output: code beats guessing") : z(0, "");
    case "connected": return n.connected || hasTool(a, /^(mcp_|api_|oauth_)/) && n.live && !n.ui ? z(n.connected ? 0.9 : 0.55, "the owner's connected service can do this directly") : z(0, "");
    case "mail": return n.message && !n.list && hasTool(a, /^(mail|gmail)\./) ? z(0.9, "sending/reading mail has a dedicated tool") : z(0, "");
    case "social": return n.social && hasTool(a, /^social\./) ? z(0.9, "connected social account + social.* tools") : z(0, "");
    case "vmaps": return n.local && !n.ui ? z(0.85, "local places/leads are one tool call") : z(0, "");
    case "deck": return n.deck && !n.code ? z(0.9, "presentations are written as an artifact") : z(0, "");
    case "vapp": return n.app && !n.code ? z(0.85, "a business app is written as an artifact in the chat") : z(0, "");
    case "repo": return n.repo && !n.code && !n.list ? z(0.8, "repo files are changed by repo/github tools") : z(0, "");
    case "web": return n.live && !n.ui && !n.list ? z(0.7, "needs fresh facts: search, read the page, verify the claim") : z(0, "");
    case "code": return n.code ? z(0.9, "software must be written (as an artifact)") : z(0, "");
    case "video": return z(0, ""); // videos are not made as artifacts any more (Venus Pro makes them)
    case "pc": return a.hasComputer && (n.ui || (n.list && p.quota >= 3) || (n.live && n.list)) ? z(n.ui ? 0.9 : 0.6, n.ui ? "needs a real screen (login/forms/download/terminal)" : "bulk collection from live pages") : z(0, "");
    case "team": return p.steps >= 2 && [n.code, n.video, n.list || n.ui].filter(Boolean).length >= 2 ? z(0.9, "several areas of work: plan and parallelise") : z(0, "");
    case "chat": return z(0.15, "no tool is needed: answer directly");
  }
}

const smooth = (s?: { ok: number; fail: number }) => { const ok = s?.ok ?? 0, f = s?.fail ?? 0; return (ok + 3) / (ok + f + 4); }; // 0.75 prior, learns from outcomes

export function rankRoutes(p: Profile, a: Avail, stats: Stats = {}): Candidate[] {
  const w = p.accuracy === "standard" ? { d: 0.15, v: 0.1 } : p.accuracy === "high" ? { d: 0.25, v: 0.2 } : { d: 0.3, v: 0.3 };
  const out: Candidate[] = [];
  for (const r of ROUTES) {
    const f = fit(r.id, p, a);
    if (f.fit <= 0) continue;
    const reliability = smooth(stats[r.id]);
    let score = (f.fit * 0.5 + r.determinism * w.d + r.verifiability * w.v + (1 - r.cost) * 0.1 + (1 - r.risk) * 0.05) * (0.6 + 0.4 * reliability);
    const reasons = [f.why];
    if (p.accuracy !== "standard" && r.verifiability >= 0.8) reasons.push("result can be checked by code");
    if (r.id === "pc" && p.accuracy === "standard") { score *= 0.9; }
    if (r.id === "chat") score *= p.accuracy === "standard" ? 1 : 0.3; // a guess is not enough when accuracy matters
    out.push({ id: r.id, label: r.label, score: Math.round(score * 1000) / 1000, fit: f.fit, reasons: reasons.filter(Boolean), tools: [] });
  }
  return out.sort((x, y) => y.score - x.score);
}

export type ToolLite = { name: string; description: string; source?: string; risk?: string };
/** Concrete tools for the job: hybrid BM25 over the live catalog; the owner's connected services get a boost, pack tools a nudge for exact work. */
export function pickTools(p: Profile, specs: ToolLite[], limit = 8): ToolLite[] {
  const hits = hybrid(specs, (s) => `${s.name} ${s.description}`, p.text, { limit: limit * 3, minScore: 0.08 });
  return hits.map((h) => {
    let s = h.score;
    if (/^(mcp|oauth|api):/.test(h.doc.source ?? "")) s *= 1.25;
    if ((p.needs.compute || p.needs.validate) && PACK_HIT.test(h.doc.name)) s *= 1.3;
    if (/^verify\./.test(h.doc.name) && p.accuracy !== "standard") s *= 1.2;
    return { d: h.doc, s };
  }).sort((x, y) => y.s - x.s).slice(0, limit).map((x) => x.d);
}
