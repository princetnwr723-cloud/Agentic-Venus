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
const MIN_LEN = 6; // shorter values would blank out ordinary words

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
  try { set.add(encodeURIComponent(v)); } catch { /* lone surrogate */ }
  set.add(JSON.stringify(v).slice(1, -1));
  set.add(Buffer.from(v, "utf8").toString("base64"));
  set.add(Buffer.from(`:${v}`, "utf8").toString("base64").replace(/=+$/, "")); // basic-auth style tails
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
