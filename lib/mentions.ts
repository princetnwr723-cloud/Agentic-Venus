// @mentions of other agents in a message ("@UI_Agent"). Pure (no imports), tested in scripts/tests/mentions.test.mjs.

/** A name made comparable: lower case, letters and digits only (Hindi letters kept). Never throws: a chat without a name gives "". */
export const normName = (s?: string | null): string => String(s ?? "").toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, "");

/**
 * The names written with @ in a message, in order, without the @.
 * A scoped npm package ("@types/node", "@babel/core"), an e-mail address ("me@site.com") and a path are NOT mentions.
 */
export function mentionNames(text: string): string[] {
  const out: string[] = [];
  const re = /(^|\s)@([\w\u0900-\u097f-]+)(?![\w\u0900-\u097f/-])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text ?? ""))) !== null) out.push(m[2]);
  return out;
}
