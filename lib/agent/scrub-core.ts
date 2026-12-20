// Keeps secrets away from the model. PURE (tested with node --test).
//
// The model only ever writes "vault:name". The server swaps in the real value just before a tool runs (vault.ts resolveDeep). That is safe
// for what goes IN. This file covers what comes back OUT: a tool result, an error message, an approval summary, a page that echoes the
// form it was sent. Every real value that was swapped in is found again and replaced by "[hidden: name]" before anything reaches the model,
// the saved run state or the approval card.

const PLACEHOLDER = /^vault:([a-z0-9._:_-]{1,90})(?:#([A-Za-z0-9]{0,8}))?$/;
export type Secret = { name: string; value: string };

/** A fixed list of field names whose resolved value is public by nature (the account's e-mail is not a secret; hiding it would only confuse the agent). */
const OPEN_KEYS = new Set(["email"]);
// 4: a 4-digit one-time code and a 5-character password are real secrets and were
// echoed back unscrubbed at 6. Shorter than 4 would blank out ordinary words.
const MIN_LEN = 4;

/** Compares the arguments the model wrote with the ones after the swap and returns every value that was swapped in. */
export function collectSecrets(before: unknown, after: unknown, key = "", depth = 0): Secret[] {
  if (typeof before === "string") {
    const m = PLACEHOLDER.exec(before);
    if (m && typeof after === "string" && after !== before && after.length >= MIN_LEN && !OPEN_KEYS.has(key)) return [{ name: m[1], value: after }];
    return [];
  }
  if (depth > 6 || before === null || typeof before !== "object" || after === null || typeof after !== "object") return [];
  const out: Secret[] = [];
  if (Array.isArray(before)) { before.forEach((b, i) => out.push(...collectSecrets(b, (after as unknown[])[i], key, depth + 1))); return out; }
  for (const [k, v] of Object.entries(before as Record<string, unknown>)) out.push(...collectSecrets(v, (after as Record<string, unknown>)[k], k, depth + 1));
  return out;
}

const forms = (v: string): string[] => {
  const set = new Set<string>([v]);
  try {
    set.add(encodeURIComponent(v));
    set.add(encodeURIComponent(v).replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase())); // %2f echo
  } catch { /* lone surrogate */ }
  set.add(JSON.stringify(v).slice(1, -1));
  const b64 = Buffer.from(v, "utf8").toString("base64");
  set.add(b64);
  set.add(b64.replace(/=+$/, "")); // padding dropped
  set.add(b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")); // base64url
  set.add(Buffer.from(`:${v}`, "utf8").toString("base64").replace(/=+$/, "")); // basic-auth style tails
  set.add(Buffer.from(v, "utf8").toString("hex"));
  // HTML-escaped echo (a page that prints the form back)
  set.add(v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"));
  return [...set].filter((x) => x.length >= MIN_LEN);
};

/** Replaces every appearance of a secret (plain, URL-encoded, JSON-escaped, base64) with [hidden: name]. Longest first, so a secret inside another is not left half visible. */
export function scrubText(text: string, secrets: Secret[]): string {
  if (!text || !secrets.length) return text;
  const pairs: Array<[string, string]> = [];
  for (const s of secrets) for (const f of forms(s.value)) pairs.push([f, `[hidden: ${s.name}]`]);
  pairs.sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [needle, repl] of pairs) if (out.includes(needle)) out = out.split(needle).join(repl);
  return out;
}
