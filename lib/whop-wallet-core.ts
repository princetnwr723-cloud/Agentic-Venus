// Pure logic for turning on Apple Pay & Google Pay on our own domain (Whop
// Domains API, docs.whop.com/payments/apple-pay, checked 22 Dec 2026).
// No app imports, so scripts/tests/whop-wallet.test.mjs can test it alone.
//
// How wallets work here: the full Whop checkout element already contains the
// express wallet row (Apple Pay / Google Pay buttons above the card form).
// Those buttons stay hidden until Apple Pay is "ready" on the page's domain.
// One ready domain clears BOTH wallets. Registering = POST /domains with the
// apple_pay capability; Whop then fetches
// /.well-known/apple-developer-merchantid-domain-association from the domain
// (shipped in public/.well-known/) and registers it with Apple.
// States: pending (registering) -> ready (verified) | action_required
// (Apple could not fetch the file; serve it and check again).

export type WalletState = "not_set_up" | "pending" | "ready" | "action_required" | "unknown";

export type WalletDomain = { domain: string; state: WalletState; message: string };

type Env = Record<string, string | undefined>;

/** Domains to register: checkout runs on www; apex is a different domain to Apple, so both. */
export function walletDomains(env: Env = process.env): string[] {
  const raw = String(env.WHOP_WALLET_DOMAINS ?? "").trim();
  if (raw) return [...new Set(raw.split(/[\s,;]+/).map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean))];
  return ["www.agenticvnus.xyz", "agenticvnus.xyz"];
}

export const walletFileUrl = (domain: string) =>
  `https://${domain}/.well-known/apple-developer-merchantid-domain-association`;

/** Body for POST /domains: apple_pay capability only — never registration/website/DNS. */
export function walletCreateBody(domain: string, env: Env = process.env): Record<string, unknown> {
  const body: Record<string, unknown> = { domain, apple_pay: {} };
  const companyId = String(env.WHOP_COMPANY_ID ?? "").trim();
  if (companyId) body.account_id = companyId;
  return body;
}

/** Body for PATCH /domains/{id} when the domain exists but Apple Pay is not enrolled. */
export const walletEnrollBody = (): Record<string, unknown> => ({ apple_pay: {} });

const STATE_MESSAGE: Record<WalletState, string> = {
  ready: "Ready — Apple Pay and Google Pay can show at checkout on this domain.",
  pending: "Checking with Apple — registration retries automatically.",
  action_required: "Apple could not read the verification file yet. It retries automatically once the site is deployed.",
  not_set_up: "Not set up yet — registration runs automatically on the server.",
  unknown: "Whop returned a state we do not recognise — it retries automatically.",
};

/** Map one Whop domain object (Domains API or legacy payment-method domain) to our shape. */
export function walletDomainOf(domain: string, row: unknown): WalletDomain {
  const r = (row && typeof row === "object" ? row : {}) as Record<string, any>;
  const raw = String(r.apple_pay?.state ?? r.status ?? "").toLowerCase();
  const state: WalletState =
    raw === "ready" || raw === "verified" ? "ready"
    : raw === "pending" || raw === "releasing" ? "pending"
    : raw === "action_required" ? "action_required"
    : raw === "" ? "not_set_up"
    : "unknown";
  const issue = Array.isArray(r.issues)
    ? r.issues.map((i: any) => String(i?.message ?? "")).filter(Boolean)[0]
    : "";
  return { domain, state, message: state === "action_required" && issue ? issue : STATE_MESSAGE[state] };
}

/** Overall wallet state. www is the checkout domain, so it decides. */
export function walletSummary(domains: WalletDomain[]): { state: WalletState; message: string } {
  const main = domains[0];
  if (!main) return { state: "not_set_up", message: STATE_MESSAGE.not_set_up };
  if (main.state === "ready")
    return { state: "ready", message: "Apple Pay & Google Pay are on. Buyers with a wallet card will see the buttons at checkout." };
  return { state: main.state, message: main.message };
}

/** Find our domain in a Whop list response ({data:[...]} or a bare array). */
export function findWalletDomain(list: unknown, domain: string): Record<string, any> | null {
  const rows = Array.isArray(list) ? list : Array.isArray((list as any)?.data) ? (list as any).data : [];
  return rows.find((r: any) => String(r?.domain ?? r?.hostname ?? "").toLowerCase() === domain) ?? null;
}

// --- Automatic registration (no button, no owner account, nothing to turn off) ---
// The server registers the domains by itself when a checkout is created or the
// status page is checked. Ready = never call Whop again. Anything else retries
// at most once an hour, so a pending/action_required domain heals on its own
// after a deploy and Whop is never hammered.

export const WALLET_RECHECK_MS = 60 * 60 * 1000;

export type WalletAutoRecord = {
  state: WalletState;
  domains?: WalletDomain[];
  lastAttemptAt?: number;
  checkedAt?: number;
};

/** Should the server (re)register now? Once ready, never again. */
export function walletAutoDue(record: WalletAutoRecord | null | undefined, now: number = Date.now()): boolean {
  if (!record) return true;
  if (record.state === "ready") return false;
  const last = Number(record.lastAttemptAt ?? 0);
  return !last || now - last >= WALLET_RECHECK_MS;
}

/** Plain state for /api/status: ready | pending | not set up. */
export function walletStatusWord(state: string | undefined): "ready" | "pending" | "not set up" {
  if (state === "ready") return "ready";
  if (state === "pending" || state === "action_required" || state === "unknown") return "pending";
  return "not set up";
}
