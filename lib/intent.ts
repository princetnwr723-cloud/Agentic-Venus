import { repoFileIntent } from "@/lib/repo-intent";
import { socialToolIntent } from "@/lib/social-intent";
import { REA_REFUSAL, reaBlocked } from "@/lib/rea-policy";
import { localSearchIntent } from "@/lib/vmaps/leads";

export type Intent = "chat" | "set_role" | "assemble" | "pc" | "team" | "remember" | "forget" | "clarify";
export type Then = "pc" | "assemble" | "team";
export type Understanding = { intent: Intent; task: string; reply: string; role: string; why: string; facts: string[]; then: Then[] };

const INTENTS: Intent[] = ["chat", "set_role", "assemble", "pc", "team", "remember", "forget", "clarify"];

const SYSTEM = `You are the "understand first" brain of an AI agent. Read the user's latest message and decide what they REALLY want right now. Reply with ONE JSON object only (no prose, no fences):
{"intent":"...","task":"...","reply":"...","role":"...","facts":[],"then":[],"why":"..."}

HOW THE AGENT WORKS: real work that needs a live computer the user can watch is intent "pc": research on live websites, collecting leads or any list, scraping, reading a whole GitHub repository, forms, logins, downloads, terminal/system work, signing up for services, audits, comparisons that need live data. Building something to look at or run (a website, app, game, tool, script, presentation, video, diagram, document) is NOT computer work: the agent writes it itself right in its reply, so that is plain \"chat\".

INTENTS
- set_role: the user tells you WHO you are or gives your job ("you are my CEO", "from now on you are the lead developer of this project", "tum meri company ke head ho"). Put the role in one sentence in "role". If the same message ALSO asks for work (read the repo, assign a team...), put those steps in "then" and the remaining work as ONE self-contained instruction in "task".
- assemble: the user asks you to hire / assemble / assign / set up a team. Nothing is started.
- chat: questions, discussion, advice, writing, brainstorming, opinions, simple status, small lookups, AND making a website / app / game / script / video / reel / presentation / PPT / slides / pitch deck / diagram / document (the agent writes it itself: NEVER pc), AND every action a connected tool can do directly: sending, reading or searching email (gmail.*, email.*), messages (whatsapp/sms/telegram/slack), Google Sheets/Calendar/Drive (oauth_google), and posting, UPLOADING an already finished video (also "upload another one", "post it again"), or researching on a connected social platform (YouTube, X, LinkedIn, Facebook, Instagram, Threads, TikTok, Pinterest, Reddit) with the social.* tools, and adding / editing / deleting files in a GitHub repo (github.put_files, or repo.write_file + repo.push when the repo is cloned). This stays "chat" even for MANY recipients, files or platforms: the chat calls the tool. NEVER "pc", "video" or "code" for these ("video" means MAKING a new video, never uploading one). Leave "reply" empty.
- pc: ONE job that needs a live computer (see above), including analysing or reverse engineering software (REA runs on the computer). If no tool call can do it, it is pc.
- team: the request has 2 or more steps (listed 1,2,3 or sequenced with "then / phir / uske baad") or needs 2+ different areas of work (for example website + video + leads). The agent splits it into steps by itself, brings the right specialists in automatically, and runs independent steps in parallel and dependent steps one after the other. The user NEVER has to say "team" or "assemble".
- remember / forget: the user states a lasting fact or preference / asks to forget something.
- clarify: the user wants work done but an essential detail is missing. "reply" = ONE short question.

FIELDS
- facts: durable facts or preferences the user stated about themselves, their business, their projects or how they want things done ([] if none). Max 3, each one short sentence. Never passwords, keys, tokens, card data.
- then: ONLY with set_role. Ordered steps from "pc", "assemble", "team".

RULES
- Between chat and pc for a TASK (not a question): choose chat if a connected tool in the list can do it or if the agent can simply write the result (code, page, slides, video, document), otherwise pc.
- One single job = pc. Two or more steps or areas = team.
- Introductions, role statements and "what would you do" are never work orders by themselves.
- "task" must be self-contained (resolve "do it", "haan kar do" from the recent messages).
- "reply" is short (max 2 lines) for non-chat intents, in clear English. Never claim the work is done.`;

const NOUN = "(?:leads?|prospects?|contacts?|emails?|companies|startups?|businesses|clients?|customers?|agencies|founders?|ceos?|restaurants?|dentists?|doctors?|clinics?|shops?|stores?|profiles?|listings?|products?|jobs?|influencers?|youtubers?|websites?)";
const VERB = "(?:find|get|collect|gather|scrape|extract|research|generate|compile|list|audit|check|nikal\\w*|dhund\\w*|dhoond\\w*|lao|laao|chahiye|bhej\\w*|send)";
const QUOTA = new RegExp("\\b\\d{1,4}\\s+(?:[\\w&-]+\\s+){0,3}?" + NOUN + "\\b", "i");
const VERB_RE = new RegExp("\\b" + VERB + "\\b", "i");
const CODE_RE = /\b(build|create|make|develop|write|banao|bana do|bana de|bana|likho)\b[\s\S]{0,40}\b(website|web ?site|app|landing|page|script|api|bot|extension|game|dashboard|component)\b|\b(fix|debug)\b[\s\S]{0,25}\b(bug|error|code)\b/i;
const SET_ROLE = /\b(you are|you're|tum|aap)\b[\s\S]{0,60}\b(my|meri|mere|hamari|hamare|our|iske|iss|is)?\s*[\s\S]{0,25}\b(ceo|cto|coo|cfo|manager|assistant|head|chief|lead|leads|director|founder|owner|incharge|in-charge|developer|architect|agent)\b[\s\S]{0,15}\b(ho|hai|are|hona)\b/i;
const READ_REPO = /\b(read|padh\w*|analy[sz]e|review|study|understand|explore|samajh\w*)\b[\s\S]{0,50}\b(repo|repository|codebase|github)\b/i;
const TEAM_ASSIGN = /\bteam\b[\s\S]{0,30}\b(assign|assemble|bana\w*|set up|hire|lag\w*)\b|\b(assign|assemble|hire)\b[\s\S]{0,20}\bteam\b/i;

const MAILY = /\b(e-?mails?|mails?)\b/i;
const MAIL_ACT = /\b(send|bhej\w*|write|draft|reply|follow\s?-?up|forward)\b/i;
const FINDY = /\b(find|collect|gather|scrape|extract|research|generate|compile|list|dhund\w*|dhoond\w*|nikal\w*)\b/i;


// A presentation / PPT / slide deck is written by the agent as an artifact: never on the computer.
const DECK_NOUN = /\b(presentations?|ppts?|pptx|power\s?points?|slide\s?decks?|slides?|pitch\s?decks?|decks?)\b/i;
const DECK_VERB = /\b(make|create|build|prepare|design|generate|write|draft|need|want|redo|redesign|change|edit|update|bana\w*|bna\w*|banwa\w*|tayyar|chahiye|chaahiye|de\s?do|dedo|karo|kar\s?do|kardo|lik\w*)\b/i;
const SITE_WORD = /\b(website|web\s?site|web\s?app|webapp|landing\s?page|react|next\.?js|html\s?page)\b/i;

export function deckIntent(t: string): boolean {
  const text = String(t ?? "");
  if (!text || text.length > 4000 || !DECK_NOUN.test(text)) return false;
  // "website" next to "presentation" means the owner really wants a website, unless PPT / PowerPoint / a slide deck is named too
  if (SITE_WORD.test(text) && !/\b(ppts?|pptx|power\s?points?|slide\s?decks?|pitch\s?decks?)\b/i.test(text)) return false;
  return DECK_VERB.test(text);
}

// ---------- "mera restaurant hai, dashboard bana do" is a business app made in the chat as an artifact ----------
const APP_CMD = /^\s*\/(?:app|vapp)(?:\s+([\s\S]*))?$/i;
const APP_BIZ = /\b(restaurants?|restro|resto|caf[eé]s?|bakery|bakeries|dhaba|hotels?|salons?|parlou?rs?|spa|clinics?|gyms?|fitness|shops?|stores?|dukaan|dukan|kirana|pharmacy|boutique|canteen|cloud\s?kitchen|food\s?truck|tiffin|mess|coaching|business|vyapar|vyapaar)\b/i;
const APP_OBJ = /\b(dashboard|tracker|orders?|menu|bookings?|appointments?|inventory|stock|billing|customers?|crm|khata|udhaar|expenses?|sales|qr|tables?|reservations?|members?|attendance|staff|loyalty)\b/i;
const APP_ACT = /\b(bana\w*|bna\w*|build|create|make|set\s?up|setup|manage|handle|run|chala\w*|track|dikha\w*|show|need|want|chahiye|chaahiye|laga\w*|start|karo|kar\s?do|kardo|help)\b/i;
// anything that says "real software", leads, video or slides keeps its own route
const APP_SOFT = /\b(websites?|web\s?sites?|web\s?apps?|webapp|landing|react|next\.?js|vite|html|css|angular|vue|svelte|flask|django|fastapi|laravel|rails|source\s?code|github|repos?|repository|code|coding|api|backend|frontend|apk|android|ios|flutter|python|javascript|typescript|node|php|java|leads?|prospects?|scrape|scraping|crawl|research|competitors?|videos?|reels?|presentations?|ppts?|slides?)\b/i;

/** "/app ..." (or "/vapp ..."): the text after the command ("" when none), otherwise null. */
export function appCommand(t: string): string | null {
  const m = APP_CMD.exec(String(t ?? ""));
  return m ? (m[1] ?? "").trim() : null;
}
/** A request to make or run the owner's business app: dashboard, orders, menu, bookings, stock, customers, QR ordering ... in plain talk. */
export function appIntent(t: string): boolean {
  const text = String(t ?? "").trim();
  if (!text || text.length > 1500) return false;
  if (APP_CMD.test(text)) return true;
  if (text.startsWith("/")) return false;
  if (APP_SOFT.test(text)) return false;
  if (/^\s*(what|kya|how|why|explain|kaise|kyu|kyun|which|kaun)\b/i.test(text) && /\?\s*$/.test(text)) return false;
  return APP_BIZ.test(text) && APP_OBJ.test(text) && APP_ACT.test(text);
}

// ---------- Shopping: "find Sony headphones under $400 on walmart and bestbuy", "order this" is answered in the chat by shop.search + shop.show (cards), never by a team ----------
const SHOP_VERB = /\b(buy|purchase|order|shop(?:ping)?|compare|cheapest|best|kharid\w*|khareed\w*|le\s?do|lena|dikha\w*|dekh\w*|dhund\w*|find|suggest|recommend)\b/i;
const SHOP_STORE = /\b(walmart|best ?buy|amazon|flipkart|ebay|target|myntra|croma|reliance digital|meesho|aliexpress|newegg)\b/i;
const SHOP_BUDGET = /(?:under|below|within|max|budget|upto|up to|tak|se kam|ke andar|andar)\s*(?:of\s*)?(?:rs\.?|inr|usd|\$|₹|€|£)?\s*\d/i;
const SHOP_PURCHASE = /\b(buy|purchase|order|kharid\w*|khareed\w*|le\s?do|find|suggest|recommend|dhund\w*)\b/i;
const SHOP_THING = /\b(headphones?|earbuds?|earphones?|phones?|mobile|laptops?|mouse|keyboards?|watch|shoes?|sneakers?|tvs?|cameras?|speakers?|chargers?|bags?|backpacks?|jackets?|t-?shirts?|monitors?|tablets?|ssd|routers?|fridge|chairs?|desks?|gifts?|trimmers?|vacuum)\b/i;
/** A request to find, compare or buy a product. The owner's tap on "Order now" starts with "Order this now:". */
export function shopIntent(t: string): boolean {
  const text = String(t ?? "").trim();
  if (!text || text.length > 600 || text.startsWith("/")) return false;
  if (/^order this now:/i.test(text)) return true;
  if (CODE_RE.test(text) || SITE_WORD.test(text) || appIntent(text) || deckIntent(text)) return false;
  if (stepCount(text) >= 3) return false;
  const store = SHOP_STORE.test(text), thing = SHOP_THING.test(text), verb = SHOP_VERB.test(text), budget = SHOP_BUDGET.test(text);
  if (/^\s*(what|kya|how|why|explain|kaise|kyu|kyun)\b/i.test(text)) return false;
  return (store && (thing || verb)) || (thing && verb && (budget || store)) || (thing && budget) || (thing && SHOP_PURCHASE.test(text));
}

// ---------- Vmaps: "dentists in Hisar ke leads nikalo", "Hisar se Delhi tak" is ONE tool call on the server (vmaps.find), never the computer ----------
// Leads from a named website or social network (LinkedIn, Justdial, scraping ...) still need the computer.
const MAP_WEB = /\b(linkedin|instagram|facebook|justdial|indiamart|sulekha|twitter|youtube|reddit|crunchbase|apollo|scrape|scraping|crawl|crawler|login|log in|download)\b/i;
/** A local places / routes / business-leads request that the Vmaps tools answer directly: plain chat, no computer, no team. */
export function mapsIntent(t: string): boolean {
  const text = String(t ?? "").trim();
  if (!text || text.length > 600 || text.startsWith("/")) return false;
  if (CODE_RE.test(text) || SITE_WORD.test(text) || MAP_WEB.test(text) || appIntent(text) || deckIntent(text)) return false;
  if (shopIntent(text) && !/\b(near me|nearby|nearest|paas|aas ?paas)\b/i.test(text)) return false; // a product to buy, not a local business
  if (stepCount(text) >= 2) return false; // several steps: the team plans them (each step still uses vmaps.*)
  return localSearchIntent(text);
}

// ---------- multi-step detection: the agent decides by itself when a team is needed ----------
const D_CODE = /\b(website|web ?site|landing|app|script|api|bot|extension|game|dashboard|component|bug|code|frontend|backend)\b/i;
const D_VIDEO = /\b(video|reel|reels|shorts?|animation|motion graphics?)\b/i;
const D_PC = /\b(leads?|prospects?|scrape|scraping|crawl|research|download|login|log in|linkedin|google maps|competitors?|audit)\b/i;
const D_ACTION = /\b(build|create|make|find|collect|gather|scrape|research|write|banao|bana|dhund\w*|nikal\w*|karo|kar do|kardo|generate|design|download|fix|develop|prepare|compile|audit)\b/i;
const D_QUESTION = /^\s*(what|kya|how|why|explain|kaise|kyu|kyun|which|kaun)\b/i;
const SEQ = /\b(?:and then|after that|uske baad|uske bad|phir|fir|then)\b/gi;

export function stepCount(t: string): number {
  const listed = t.split("\n").filter((l) => /^\s*(?:\d{1,2}\s*[.)]|[-*•]|step\s*\d+)/i.test(l)).length;
  const seq = (t.match(SEQ) ?? []).length + 1;
  return Math.max(listed, seq);
}

/** True when the request has several steps / areas of work, so the agent plans them itself and brings in the right specialists. */
export function needsTeam(t: string, _tools: string[] = []): boolean {
  const text = String(t ?? "").trim();
  if (!text || text.startsWith("/") || text.length > 4000) return false;
  if (repoFileIntent(text)) return false;
  if (appIntent(text)) return false;
  if (mapsIntent(text) || shopIntent(text)) return false;
  if (deckIntent(text) && !D_VIDEO.test(text) && !D_PC.test(text)) return false;
  if (D_QUESTION.test(text) && /\?\s*$/.test(text)) return false;
  if (!D_ACTION.test(text)) return false;
  const heavy = [D_CODE, D_VIDEO, D_PC].filter((r) => r.test(text)).length;
  if (heavy >= 2) return true;
  return heavy >= 1 && stepCount(text) >= 2;
}

/**
 * Work that MUST go to the computer. Sending email / messages with a connected tool and adding files to a repo are NOT such work:
 * "send 5 emails" used to be caught here (it looks like "5 <noun>") and opened the computer.
 */
export function forcePc(t: string, tools: string[] = []): boolean {
  if (deckIntent(t)) return false;
  if (CODE_RE.test(t)) return false;
  if (repoFileIntent(t)) return false;
  if (mapsIntent(t)) return false; // local leads / places / routes: vmaps.* tools in the chat
  if (shopIntent(t)) return false; // products to buy: shop.* tools in the chat
  const messageTool = tools.some((n) => /^(mail|gmail|email|oauth_google|oauth_microsoft|whatsapp|sms|telegram|slackbot)\b/.test(n));
  if (messageTool && MAILY.test(t) && MAIL_ACT.test(t) && !FINDY.test(t)) return false;
  if (QUOTA.test(t) && VERB_RE.test(t)) return true;
  if (/\b(leads?|prospects?)\b/i.test(t) && VERB_RE.test(t) && !/^\s*(what|kya|how|why|explain)\b/i.test(t)) return true;
  if (/\b(scrape|scraping|crawl|crawler)\b/i.test(t)) return true;
  if (READ_REPO.test(t) && !/\b(fix|bug|change|edit|refactor)\b/i.test(t)) return true;
  return false;
}

// Used ONLY when the model call fails or answers nothing usable.
function heuristic(text: string, hasComputer: boolean): Understanding | null {
  const base = { task: text, reply: "", role: "", why: "keyword fallback (the model step failed)", facts: [] as string[], then: [] as Then[] };
  if (repoFileIntent(text)) return null; // plain chat with tools
  if (deckIntent(text)) return null; // plain chat: the agent writes the presentation
  if (appIntent(text)) return null; // plain chat: the agent writes the business app
  if (mapsIntent(text)) return null; // plain chat: the vmaps.* tools answer it
  if (shopIntent(text)) return null; // plain chat: the shop.* tools answer it
  if (SET_ROLE.test(text) && !CODE_RE.test(text)) {
    const then: Then[] = [];
    if (READ_REPO.test(text) || forcePc(text)) then.push("pc");
    if (TEAM_ASSIGN.test(text)) then.push("assemble");
    return { ...base, intent: "set_role", role: text.slice(0, 300), then };
  }
  if (hasComputer && needsTeam(text)) return { ...base, intent: "team" };
  if (CODE_RE.test(text)) return { ...base, intent: "chat" };
  if (forcePc(text)) return { ...base, intent: "pc" };
  return null;
}

export async function understand(
  llm: (system: string, prompt: string) => Promise<string>,
  a: { text: string; recent: Array<{ role: "user" | "assistant"; content: string }>; role: string; tools: string[]; hasComputer: boolean }
): Promise<Understanding> {
  // Cracks, licence / paywall / quota bypass and similar are never run: answer right away, no model call, no computer.
  if (reaBlocked(a.text)) return { intent: "clarify", task: "", reply: REA_REFUSAL, role: "", why: "bypass / crack request refused", facts: [], then: [] };
  const forced = forcePc(a.text, a.tools);
  // Anything the agent can write itself (page, app, game, script, slides, video, diagram, document) is an artifact in the chat, never computer work.
  if (!forced && (appIntent(a.text) || CODE_RE.test(a.text) || SITE_WORD.test(a.text) || deckIntent(a.text) || D_VIDEO.test(a.text)) && !(a.hasComputer && needsTeam(a.text, a.tools))) return { intent: "chat", task: "", reply: "", role: "", why: "made in the chat as an artifact", facts: [], then: [] };
  // Local places, routes and business leads: the vmaps.* tools answer in the chat. Never the computer (that is what made "dentists in Hisar" open the PC).
  if (!forced && mapsIntent(a.text)) return { intent: "chat", task: "", reply: "", role: "", why: "Vmaps: local leads / places / route answered by the vmaps.* tools", facts: [], then: [] };
  // Products to find, compare or order: the shop.* tools draw the cards in the chat (ordering uses the cloud browser from inside the chat).
  if (!forced && shopIntent(a.text)) return { intent: "chat", task: "", reply: "", role: "", why: "Shop: product search / order answered by the shop.* tools", facts: [], then: [] };
  const socialJob = !forced && socialToolIntent(a.text, a.tools, a.recent.map((m) => m.content).join("\n"));
  const fallback: Understanding = heuristic(a.text, a.hasComputer) ?? { intent: "chat", task: "", reply: "", role: "", why: "fallback", facts: [], then: [] };
  try {
    const ctx = a.recent.slice(-6).map((m) => `${m.role === "user" ? "USER" : "YOU"}: ${m.content.replace(/\s+/g, " ").slice(0, 300)}`).join("\n");
    const raw = await llm(
      SYSTEM,
      `YOUR ROLE (set by the user): ${a.role || "(none yet)"}
CONNECTED TOOLS: ${a.tools.slice(0, 40).join(", ") || "(none)"}
COMPUTER AVAILABLE: ${a.hasComputer ? "yes" : "no"}

RECENT MESSAGES:
${ctx || "(none)"}

LATEST USER MESSAGE:
${a.text.slice(0, 1500)}`
    );
    const i = raw.indexOf("{"), j = raw.lastIndexOf("}");
    if (i < 0 || j <= i) return fallback;
    const p = JSON.parse(raw.slice(i, j + 1)) as Partial<Understanding> & { then?: unknown; facts?: unknown };
    let intent: Intent = INTENTS.includes(p.intent as Intent) ? (p.intent as Intent) : "chat";
    const u: Understanding = {
      intent, task: String(p.task ?? "").trim(), reply: String(p.reply ?? "").trim(), role: String(p.role ?? "").trim(), why: String(p.why ?? "").slice(0, 200),
      facts: (Array.isArray(p.facts) ? p.facts : []).map((x) => String(x).trim()).filter((x) => x.length >= 6 && x.length <= 300).slice(0, 3),
      then: (Array.isArray(p.then) ? p.then : []).map(String).filter((x): x is Then => ["pc", "assemble", "team"].includes(x)).slice(0, 3),
    };

    // Several steps / several areas of work: the agent plans the steps and brings in the specialists by itself.
    if (a.hasComputer && ["chat", "pc", "code", "video"].includes(intent) && needsTeam(a.text, a.tools)) {
      u.intent = intent = "team";
      u.task = u.task || a.text;
      u.why = "multi-step task: split into steps, specialists join automatically, independent steps run in parallel";
    }

    // Posting / uploading / researching on a connected social platform is a social.* tool call: never the computer, never the video maker.
    if (socialJob && ["pc", "code", "video", "team", "clarify"].includes(intent)) { u.intent = intent = "chat"; u.task = ""; u.reply = ""; u.why = "social media job: handled by the social.* tools"; }

    if (!forced && appIntent(a.text) && ["pc", "code", "video", "team", "clarify"].includes(intent)) {
      u.intent = intent = "chat"; u.task = ""; u.reply = ""; u.why = "made in the chat as an artifact";
    }

    // A presentation is written by the agent as an artifact: never the computer, never a team of specialists.
    if (deckIntent(a.text) && ["pc", "code", "video", "team", "clarify"].includes(intent) && !(intent === "team" && (D_VIDEO.test(a.text) || D_PC.test(a.text)))) {
      u.intent = intent = "chat"; u.task = ""; u.reply = ""; u.why = "presentation: written in the chat as an artifact";
    }

    // Building something (page, app, slides, video...) never waits for a question: the agent makes it and states its assumptions.
    if (intent === "clarify" && (appIntent(a.text) || CODE_RE.test(a.text) || SITE_WORD.test(a.text) || deckIntent(a.text) || D_VIDEO.test(a.text))) { u.intent = intent = "chat"; u.reply = ""; u.why = "artifact: built right away, no question"; }

    // A work order must never be answered as plain chat (that is how fake "verified leads" appeared).
    if (forced && (intent === "chat" || intent === "clarify")) { u.intent = intent = "pc"; u.why = "work order: forced to the computer"; }
    // ...and a job a connected tool does in a call must never open the computer.
    if (!forced && repoFileIntent(a.text) && (intent === "pc")) { u.intent = intent = "chat"; u.why = "repo file task: handled by chat tools"; }
    if (["pc", "code", "video", "team"].includes(intent) && !u.task) u.task = a.text;
    if (intent === "set_role" && !u.role) u.role = a.text.slice(0, 300);
    if (intent === "set_role" && !u.then.length) {
      if (READ_REPO.test(a.text) || forced) u.then.push("pc");
      if (TEAM_ASSIGN.test(a.text)) u.then.push("assemble");
    }
    return u;
  } catch {
    return fallback;
  }
}
