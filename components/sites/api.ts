// Client helper for /api/sites (hosted websites, and the numbers of an app's public page).
import { auth } from "@/lib/firebase";

export type SiteView = {
  slug: string; chatId?: string; title: string; url: string; version: number; files: number; bytes: number; rows: number; createdAt: number; updatedAt: number; suspended: boolean;
  backend: { mode: "managed" } | { mode: "supabase"; url: string; hasService: boolean };
};
export type TierInfo = { id: string; name: string; sites: number; historyDays: number };

export async function sitesApi<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const t = await auth.currentUser?.getIdToken();
  if (!t) throw new Error("Please sign in again.");
  const res = await fetch("/api/sites", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + t }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "Request failed.");
  return d as T;
}
export const fmt = (n: number) => n.toLocaleString("en-IN");
export const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60000); if (!ms) return "—"; if (m < 1) return "just now"; if (m < 60) return `${m} min ago`; const h = Math.round(m / 60); return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`; };
