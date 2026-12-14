// A quick security check of a website before it goes live (the "No security findings" row of the Publish window).
// Pure: no React, no server. It looks for secrets that must never sit inside a public page, and for a Supabase service_role key.
import type { Artifact } from "./artifacts.ts";

export type SecurityLevel = "high" | "medium" | "low";
export type SecurityFinding = { level: SecurityLevel; title: string; detail: string; file: string; line: number };

const RULES: Array<{ re: RegExp; level: SecurityLevel; title: string; detail: string }> = [
  { re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, level: "high", title: "Private key in the page", detail: "A private key is readable by every visitor. Remove it and create a new key." },
  { re: /\bsk_live_[0-9A-Za-z]{16,}/, level: "high", title: "Stripe secret key", detail: "Secret keys (sk_live_) must stay on a server. Use the publishable key (pk_live_) in a page." },
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}/, level: "high", title: "Anthropic API key", detail: "Anyone could use your key. Keep it on a server, never in the page." },
  { re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/, level: "high", title: "OpenAI-style secret key", detail: "Anyone could spend your credit. Keep it on a server, never in the page." },
  { re: /\bgh[pousr]_[A-Za-z0-9]{36,}/, level: "high", title: "GitHub token", detail: "A GitHub token in a public page gives access to your code. Revoke it and remove it." },
  { re: /\bAKIA[0-9A-Z]{16}\b/, level: "high", title: "AWS access key", detail: "Revoke this key in AWS and keep keys out of the page." },
  { re: /\bxox[abprs]-[A-Za-z0-9-]{20,}/, level: "high", title: "Slack token", detail: "Revoke the token in Slack and remove it from the page." },
  { re: /\bservice_role\b/i, level: "high", title: "Supabase service_role key", detail: "The service_role key bypasses all row-level security. Use only the anon / publishable key in a page." },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, level: "low", title: "Google API key", detail: "Fine in a page only if you restrict it to your website address in Google Cloud." },
];

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}\b/g;
function jwtRole(payload: string): string {
  try {
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = typeof atob === "function" ? atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)) : Buffer.from(b64, "base64").toString("utf8");
    return String(JSON.parse(json)?.role ?? "");
  } catch { return ""; }
}

export function scanFiles(files: Array<{ path: string; content: string }>): SecurityFinding[] {
  const out: SecurityFinding[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const lines = f.content.split("\n");
    for (let i = 0; i < lines.length && i < 6000; i++) {
      const line = lines[i];
      if (line.length > 4000) continue;
      for (const r of RULES) {
        if (!r.re.test(line)) continue;
        const k = `${r.title}|${f.path}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ level: r.level, title: r.title, detail: r.detail, file: f.path, line: i + 1 });
      }
      for (const m of line.matchAll(JWT)) {
        if (jwtRole(m[1]) !== "service_role") continue;
        const k = `jwt|${f.path}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ level: "high", title: "Supabase service_role key", detail: "This token bypasses all row-level security. Use only the anon / publishable key in a page.", file: f.path, line: i + 1 });
      }
    }
  }
  const rank: Record<SecurityLevel, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]).slice(0, 30);
}

export function scanArtifact(a: Pick<Artifact, "kind" | "content" | "files">): SecurityFinding[] {
  const files = a.files && a.files.length ? a.files : [{ path: a.kind === "markdown" ? "document.md" : "index.html", content: a.content }];
  return scanFiles(files);
}
