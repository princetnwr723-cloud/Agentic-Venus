import { parseToolArgs } from "@/lib/tools/prompt";

/** The JSON of a vrun / vfeed block. Slightly broken JSON (single quotes, a trailing comma) is repaired; nothing usable gives null. */
export function parseBlock(code: string): any | null {
  try {
    const v = JSON.parse(code);
    return v && typeof v === "object" ? v : null;
  } catch {
    try {
      const v = parseToolArgs(code);
      return Object.keys(v).length ? v : null;
    } catch { return null; }
  }
}
