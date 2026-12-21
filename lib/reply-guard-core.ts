// Reply guard: EVERY user message ends with a visible reply. A model that answers empty,
// dots-only or tool-calls-only, a run that errors, a budget stop, a crash before the loop —
// none of these may end in silence (Prince, 21 Dec: "reply bhi nahi aata kai message ka").
// Pure + tested; the loop, slice, worker and browser fallback all funnel through here.

/** Nothing the owner can read: empty, dots/ellipsis only, or only tool-call markup. */
export function isBlankReply(text: string | null | undefined): boolean {
  const t = String(text ?? "")
    .replace(/```composio\s*\n?[\s\S]*?```/gi, "") // a connect card IS a visible reply
    .replace(/\[\[?\s*TOOL\s*[:：][\s\S]*?\]\]?/gi, "")
    .trim();
  if (/```composio/i.test(String(text ?? ""))) return false;
  return /^[.…\s\-–—*_]*$/.test(t);
}

const HINGLISH = /\b(kya|kyu|kyun|kaise|kaisa|kr|kar|karo|krna|karna|hai|hain|ho|bhai|mujhe|mera|meri|tum|aap|batao|btao|chahiye|nahi|nhi|bhi|aur|ye|yeh|wo|unko|inko|sakta|sakte|skta|de|do|le|lo|raha|rahi|gaya|gayi|abhi|abb|phir|fir|mat|bss|bas)\b/i;

/** The owner's language, roughly: Devanagari or Roman Hinglish words -> Hinglish, else English. */
export function replyLanguage(userText: string): "hinglish" | "english" {
  const t = String(userText ?? "");
  if (/[ऀ-ॿ]/.test(t)) return "hinglish";
  const hits = t.match(new RegExp(HINGLISH.source, "gi"))?.length ?? 0;
  return hits >= 2 ? "hinglish" : "english";
}

/**
 * Short, honest, in the owner's language, with the way forward. Never a raw technical error,
 * never silence. `reason` is an already-friendly line (provider/budget wording), optional.
 */
export function fallbackReply(userText: string, reason?: string): string {
  const clean = String(reason ?? "").replace(/\s+/g, " ").trim().slice(0, 220);
  if (replyLanguage(userText) === "hinglish") {
    return `Bhai, iss message ka reply nahi ban paya${clean ? ` (${clean})` : ""}. Message ek baar dobara bhej do, ya iss reply ko hold karke "Ask again" dabao — mai turant phir try karunga.`;
  }
  return `I could not finish a reply to that message${clean ? ` (${clean})` : ""}. Please send it once more, or hold this reply and tap "Ask again" — I will retry right away.`;
}

/** The one funnel: a real reply passes through untouched; a blank one becomes the honest fallback. */
export function ensureReply(text: string | null | undefined, userText: string, reason?: string): string {
  const t = String(text ?? "").trim();
  return isBlankReply(t) ? fallbackReply(userText, reason) : t;
}
