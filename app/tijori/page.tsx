// One-time setup page gate (Prince, 25 Dec 2026): once the owner keys are
// saved, this page disappears — a real 404 for everyone, Prince included.
// Re-enable only from Firestore: ops/tijoriSetup -> enabled = true.
import { notFound } from "next/navigation";
import { tijoriPageGone } from "@/lib/tijori-setup";
import TijoriClient from "./TijoriClient";

export const dynamic = "force-dynamic";

export default async function TijoriPage() {
  if (await tijoriPageGone()) notFound();
  return <TijoriClient />;
}
