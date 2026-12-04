// STEP 1 of the flow: READ THE COMMAND. What did the owner ask, and what does it connect to in the earlier messages?
// "haan kar do", "50 aur chahiye", "Pune ke liye bhi", "same for Delhi" mean nothing alone: they continue an earlier request.
// Pure code, no model, Hinglish aware. Every later step (understand, strategy, memory) works on `resolved`, never on the bare short message.
export type Msg = { role: "user" | "assistant"; content: string };
export type Brief = {
  text: string;        // exactly what the owner typed
  resolved: string;    // a self-contained request (a follow-up is merged with the request it continues)
  followUp: boolean;   // the message only makes sense together with an earlier one
  anchor: string;      // the earlier request this one continues ("" when none)
  answer: boolean;     // the owner is answering a question the agent just asked
  notes: string[];     // short, human readable: what was understood (shown in the work trace)
};

const CONT = /^\s*(?:haan+|han+|ha|yes|yeah|yep|yup|ok(?:ay)?|okk+|theek(?: hai)?|thik(?: hai)?|sahi|kar\s?do|kardo|karo|kr\s?do|chalo|go ahead|do it|continue|jari rakho|aage badho|aage|retry|try again|again|phir se|fir se|dobara|dubara|same|wahi|wohi|isi|aur|or|more|also|and|ab|now|next|phir|fir|uske baad|then)\b/i;
const REF = /\b(isko|usko|inko|unko|iska|uska|inka|unka|isme|usme|ye wala|yeh wala|wo wala|woh wala|ye sab|wahi|same|that|those|these|them|it)\b/i;
const MORE_N = /(?:\b(\d{1,4})\s*(?:aur|more|extra|additional|or)\b|\b(?:aur|more|extra|another|additional)\s+(\d{1,4})\b)/i;
const NOUN = /\b(leads?|prospects?|contacts?|emails?|companies|startups?|businesses|clients?|customers?|agencies|founders?|restaurants?|dentists?|doctors?|clinics?|shops?|stores?|profiles?|listings?|products?|jobs?|influencers?|youtubers?|websites?|results?|articles?)\b/i;
const LIST_NOUN = /\b(leads?|prospects?|contacts?|emails?|companies|startups?|businesses|clients?|customers?|listings?|profiles?|products?|jobs?|results?|articles?|founders?|influencers?|youtubers?|agencies)\b/i;
const SLASH = /^\s*\//;
const STRONG_NEW = /\b(build|create|make|banao|bana do|find|collect|scrape|research|write|likho|nikal\w*|dhund\w*|generate|send|bhej\w*)\b[\s\S]{0,60}\b(leads?|website|app|video|deck|ppt|report|email|script|bot|dashboard|prospects?|list)\b/i;

const clean = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();
const words = (s: string) => clean(s).split(" ").filter(Boolean).length;

/** A short message that leans on what was said before. */
export function looksLikeFollowUp(text: string): boolean {
  const t = clean(text);
  if (!t || SLASH.test(t) || t.length > 160) return false;
  if (STRONG_NEW.test(t) && words(t) > 7) return false; // a fresh, complete order of its own
  if (CONT.test(t)) return true;
  if (REF.test(t) && words(t) <= 14) return true;
  if (MORE_N.test(t) && words(t) <= 8) return true;
  return words(t) <= 3 && !/[?]$/.test(t); // "Pune", "50", "CSV me": an answer or a tweak
}

export function readCommand(textIn: string, recent: Msg[] = []): Brief {
  const text = clean(textIn);
  const notes: string[] = [];
  const base: Brief = { text, resolved: text, followUp: false, anchor: "", answer: false, notes };
  if (!text) return base;
  const history = recent.filter((m) => m && typeof m.content === "string");
  const lastAssistant = [...history].reverse().find((m) => m.role === "assistant");
  const asked = Boolean(lastAssistant && /\?\s*(?:\(.*\))?\s*$/.test(clean(lastAssistant.content).slice(-200)));
  const shortAnswer = asked && words(text) <= 10 && !STRONG_NEW.test(text);
  const follow = looksLikeFollowUp(text) || shortAnswer;
  if (!follow) { notes.push("new request, understood on its own"); return base; }

  // the earlier request this one continues: the latest owner message that is a real request (not itself a tiny follow-up)
  const users = history.filter((m) => m.role === "user").map((m) => clean(m.content));
  let anchor = "";
  for (let i = users.length - 1; i >= 0 && i >= users.length - 10; i--) {
    const u = users[i].replace(/\(The owner is replying to THIS exact message[\s\S]*$/, "").trim();
    if (u.length >= 12 && !looksLikeFollowUp(u)) { anchor = u; break; }
  }
  if (!anchor) { notes.push("short message, but there is no earlier request to attach it to"); return base; }

  let tail = text;
  const m = MORE_N.exec(text);
  if (m && !NOUN.test(text)) {
    const noun = LIST_NOUN.exec(anchor)?.[1] ?? NOUN.exec(anchor)?.[1];
    if (noun) tail = `${m[1] ?? m[2]} more ${noun} (same job as before)`;
  }
  const last = lastAssistant ? clean(lastAssistant.content).slice(0, 220) : "";
  const resolved = (`${anchor.slice(0, 900)}\n— the owner now says: ${tail}` + (shortAnswer && last ? `\n— answering your question: "${last}"` : "")).slice(0, 1600);
  notes.push(`continues the earlier request: "${anchor.slice(0, 80)}${anchor.length > 80 ? "…" : ""}"`);
  return { text, resolved, followUp: true, anchor, answer: shortAnswer, notes };
}

/** The block that tells the agent what the command REALLY is (rides on the prompt of every route). */
export function briefPrompt(b: Brief): string {
  if (!b.followUp) return "";
  return `\n\nCOMMAND UNDERSTOOD (code read the message together with the chat, do not ask again):\n- The owner's message "${b.text.slice(0, 200)}" continues this earlier request: "${b.anchor.slice(0, 500)}".\n- Treat the whole as ONE job: ${b.resolved.replace(/\n/g, " ").slice(0, 700)}\n- Keep every detail already given (topic, city, number, format). Only the new part changes.`;
}
