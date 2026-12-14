// Pure helper for custom domains: which DNS record the owner must add for a host name.
export type DnsRecord = { type: "A" | "CNAME"; name: string; value: string; note: string };
const SLD = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);

/** shop.co.uk -> the registrable domain has 3 labels; mybrand.com -> 2. */
export function registrableLabels(host: string): number {
  const p = host.split(".");
  return p.length >= 3 && SLD.has(p[p.length - 2]) && p[p.length - 1].length === 2 ? 3 : 2;
}

export function dnsRecordFor(host: string, cname = "cname.vercel-dns.com", a = "76.76.21.21"): DnsRecord {
  const parts = host.split(".");
  const sub = parts.slice(0, Math.max(0, parts.length - registrableLabels(host))).join(".");
  return sub
    ? { type: "CNAME", name: sub, value: cname, note: "Add this CNAME record at your domain provider." }
    : { type: "A", name: "@", value: a, note: "Add this A record at your domain provider (the root domain)." };
}
