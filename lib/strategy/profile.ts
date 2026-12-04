// STEP 1 of the Tool Strategist: understand the command. Pure code, no model, works offline (Hinglish aware).
// A model may refine the profile (see refineProfile) but can only ADD needs, never remove a hard rule.
export type Accuracy = "standard" | "high" | "critical";
export type Profile = {
  text: string;
  needs: {
    compute: boolean; validate: boolean; live: boolean; file: boolean; message: boolean; social: boolean; local: boolean;
    deck: boolean; app: boolean; code: boolean; video: boolean; repo: boolean; ui: boolean; list: boolean; connected: boolean;
  };
  quota: number;          // "100 leads" -> 100 (0 = none)
  steps: number;          // how many sequenced steps
  writes: boolean;        // changes something outside (send, post, delete, pay, push)
  accuracy: Accuracy;     // how wrong an answer is allowed to be
  fileKinds: string[];
};
const R = (s: string) => new RegExp(s, "i");
const RX = {
  compute: R("\\b(calculate|calc|compute|total|sum|average|mean|median|percent(age)?|gst|emi|sip|interest|convert|conversion|km|miles|kg|lbs|celsius|fahrenheit|days between|kitne din|hisab|hisaab|jod|ginti|profit|margin|roi|tax)\\b|\\d\\s*[-+*/x×÷^]\\s*\\d"),
  validate: R("\\b(validate|verify|valid|check)\\b[\\s\\S]{0,30}\\b(email|phone|number|pan|gstin|aadhaar|url|link|domain|ifsc)\\b|\\b(email|phone|pan|gstin|aadhaar)\\b[\\s\\S]{0,20}\\b(valid|sahi|check)\\b"),
  live: R("\\b(latest|today|now|current|currently|live|news|price|rate|score|weather|trending|aaj|abhi|taaza|recent|202\\d|stock|release)\\b"),
  file: R("\\b(pdf|docx?|word|xlsx?|excel|csv|pptx?|zip|spreadsheet|sheet|report file|file)\\b"),
  message: R("\\b(send|bhej\\w*|reply|forward|email|mail|whatsapp|sms|telegram|slack)\\b"),
  social: R("\\b(youtube|instagram|facebook|linkedin|twitter|tiktok|pinterest|reddit|threads|post|upload)\\b"),
  local: R("\\b(near me|nearby|in [a-z]+ (ke )?leads|route|directions|map|restaurants? in|dentists? in|[a-z]+ se [a-z]+ tak)\\b"),
  deck: R("\\b(presentations?|ppts?|pptx|power\\s?points?|slides?|slide\\s?decks?|pitch\\s?decks?)\\b"),
  app: R("\\b(dashboard|tracker|billing|inventory|bookings?|khata|crm|menu)\\b[\\s\\S]{0,40}\\b(restaurant|shop|salon|clinic|gym|business|dukaan|cafe)\\b|\\b(restaurant|shop|salon|clinic|gym|business|dukaan|cafe)\\b[\\s\\S]{0,40}\\b(dashboard|tracker|billing|inventory|bookings?|khata|crm|menu)\\b"),
  code: R("\\b(build|create|make|develop|write|banao|bana|likho|fix|debug|refactor)\\b[\\s\\S]{0,40}\\b(website|web ?site|app|landing|script|api|bot|extension|game|component|bug|code|function)\\b"),
  video: R("\\b(make|create|banao|bana|generate)\\b[\\s\\S]{0,30}\\b(video|reel|animation|motion graphics?)\\b"),
  repo: R("\\b(repo|repository|github|commit|pull request|pr)\\b"),
  ui: R("\\b(login|log in|sign ?up|fill (the )?form|click|download|install|terminal|browser|screenshot|scrape|scraping|crawl|captcha|desktop|screen)\\b"),
  list: R("\\b(leads?|prospects?|list of|collect|gather|compile|contacts?|companies|startups?)\\b"),
  writes: R("\\b(send|bhej\\w*|post|publish|upload|delete|remove|hatao|pay|transfer|push|merge|commit|deploy|book|cancel)\\b"),
  high: R("\\b(accurate|exact|verified?|sahi|confirm|double[- ]check|precise|proof|source|official|legal|invoice|tax|medical|salary|payment|contract)\\b"),
};
const FILE_KIND = [["pdf", /\bpdf\b/i], ["docx", /\b(docx?|word)\b/i], ["xlsx", /\b(xlsx?|excel|spreadsheet)\b/i], ["pptx", /\b(pptx?|power\s?point)\b/i], ["csv", /\bcsv\b/i], ["zip", /\bzip\b/i]] as const;
const SEQ = /\b(?:and then|after that|uske baad|uske bad|phir|fir|then)\b/gi;

export function analyze(text: string, connected: string[] = []): Profile {
  const t = String(text ?? "").slice(0, 4000);
  const has = (k: keyof typeof RX) => RX[k].test(t);
  const q = /\b(\d{1,4})\s+(?:[\w&-]+\s+){0,3}?(leads?|prospects?|companies|contacts?|emails?|startups?|businesses|clients?|customers?|listings?|products?|results?|articles?|jobs?|profiles?|founders?|ceos?|owners?|agencies|restaurants?|dentists?|doctors?|clinics?|shops?|stores?|influencers?|youtubers?|people|professionals|candidates|vendors|suppliers|stores|hotels?|schools?|colleges?)\b/i.exec(t);
  const listed = t.split("\n").filter((l) => /^\s*(?:\d{1,2}\s*[.)]|[-*•]|step\s*\d+)/i.test(l)).length;
  const steps = Math.max(listed, (t.match(SEQ) ?? []).length + 1);
  const quota = q ? Math.min(300, Number(q[1])) : 0;
  const fileKinds = FILE_KIND.filter(([, re]) => re.test(t)).map(([k]) => k);
  const writes = has("writes") && !/^\s*(what|kya|how|why|explain|kaise)\b/i.test(t);
  const needs = {
    compute: has("compute"), validate: has("validate"), live: has("live"), file: has("file") && fileKinds.length > 0,
    message: has("message") && /\b(send|bhej\w*|reply|forward|draft)\b/i.test(t), social: has("social"), local: has("local"),
    deck: has("deck"), app: has("app"), code: has("code"), video: has("video"), repo: has("repo"), ui: has("ui"),
    list: has("list") || quota >= 3,
    connected: connected.some((c) => t.toLowerCase().includes(c.replace(/^(mcp|oauth|api)[:_]/, "").toLowerCase()) && c.length > 3),
  };
  let accuracy: Accuracy = "standard";
  if (has("high") || quota >= 3 || needs.validate || needs.live) accuracy = "high";
  if ((writes && has("high")) || /\b(payment|invoice|tax|legal|medical|salary|contract)\b/i.test(t) && (needs.compute || writes)) accuracy = "critical";
  return { text: t, needs, quota, steps, writes, accuracy, fileKinds };
}

/** A model may only ADD needs it found (never clear a flag the rules set). */
export function refineProfile(p: Profile, extra: Partial<Profile["needs"]> & { accuracy?: Accuracy }): Profile {
  const needs = { ...p.needs };
  for (const k of Object.keys(needs) as Array<keyof Profile["needs"]>) if (extra[k] === true) needs[k] = true;
  const order: Accuracy[] = ["standard", "high", "critical"];
  const accuracy = extra.accuracy && order.indexOf(extra.accuracy) > order.indexOf(p.accuracy) ? extra.accuracy : p.accuracy;
  return { ...p, needs, accuracy };
}
