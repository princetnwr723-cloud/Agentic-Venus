import { NextResponse } from "next/server";
import { connect, createSandbox, exec, loadSdk, recoveryDownloadUrl, restoreComputerState } from "@/lib/e2b-server";
import { chatOfRecoveryPath, restoreBrowserProfile } from "@/lib/browser-profile";
import { readBody, requestStatus, publicError } from "@/lib/request";
import { assertCloudBrowserSlot, assertPcAllowed, planIdFor } from "@/lib/billing-server";
import { machineLabel } from "@/lib/plans";
import { startCodeSetup } from "@/lib/sandbox-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Open /api/e2b/create in a browser tab to check that the E2B SDK loads.
export async function GET() {
  try {
    await loadSdk();
    return NextResponse.json({ ok: true, sdk: "loaded", node: process.version });
  } catch (err) {
    const message = publicError(err);
    return NextResponse.json({ ok: false, error: message, node: process.version }, { status: requestStatus(err) });
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const apiKey = String(body.apiKey || "");
    await assertPcAllowed(String(body.uid)); // paid plan: the month's cloud hours must not be used up (a Free account runs on its own E2B key: no limit from us)
    await assertCloudBrowserSlot(String(body.uid)); // parallel cloud browsers: 1/2/3/5 by plan
    const timezone = typeof body.timezone === "string" ? body.timezone : undefined;
    const lang = typeof body.lang === "string" ? body.lang : undefined;
    const agent = body.agent && typeof body.agent === "object" ? { name: String((body.agent as { name?: unknown }).name ?? ""), hex: String((body.agent as { hex?: unknown }).hex ?? ""), svg: typeof (body.agent as { svg?: unknown }).svg === "string" ? String((body.agent as { svg?: string }).svg) : "" } : undefined;
    const planId = await planIdFor(String(body.uid || ""));
    if (body.uid && (timezone || lang)) {
      const { localeFor } = await import("@/lib/handoff-core");
      const { getAdminDb } = await import("@/lib/firebase-admin");
      const li = localeFor({ locale: lang, timeZone: timezone });
      await getAdminDb().collection("users").doc(String(body.uid)).set({ locale: li.locale, timezone: li.timeZone, currency: li.currency, country: li.gl }, { merge: true }).catch(() => {});
    }
    // Validate BEFORE creating anything: this used to run after createSandbox, so a bad
    // recovery path returned 400 with a fresh sandbox already created and orphaned
    // (the client never learned its id, and a retry created a second one).
    const recoveryPath = typeof body.recoveryPath === "string" ? body.recoveryPath : "";
    const owner = typeof body.uid === "string" ? body.uid : "";
    if (recoveryPath && (!owner || !recoveryPath.startsWith(owner.replace(/[^A-Za-z0-9_-]/g, "") + "/pc-recovery/"))) {
      return NextResponse.json({ error: "Invalid recovery path." }, { status: 400 });
    }
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;
    const { sandboxId, persistence, machine, machineConfigured, templateFallback } = await createSandbox(apiKey, { timezone, lang, agent, planId, idempotencyKey });
    // Start the fast-core setup now (detached): by the time the first task is sent, Node + Chrome
    // are already there instead of installing while the user watches "Getting the browser ready".
    await connect(apiKey, sandboxId).then((sb) => startCodeSetup(sb)).catch(() => {});
    // The browser reports the person's own location (from the request, no permission prompt): pages that ask for it get the same place.
    const latH = req.headers.get("cf-iplatitude") || req.headers.get("x-geo-latitude");
    const lat = Number(latH), lon = Number(req.headers.get("cf-iplongitude") || req.headers.get("x-geo-longitude"));
    if (Number.isFinite(lat) && Number.isFinite(lon) && latH) {
      const gsb = await connect(apiKey, sandboxId).catch(() => null);
      if (gsb) await exec(gsb, `echo '{"latitude":${lat},"longitude":${lon}}' > /home/user/.venus-geo`, 8_000).catch(() => null);
    }
    let restored = false;
    if (recoveryPath) {
      const signed = await recoveryDownloadUrl(recoveryPath, 600);
      const sb = await connect(apiKey, sandboxId);
      restored = await restoreComputerState(sb, signed).catch(() => false);
      // saved logins, cookies and extensions of this chat's browser (encrypted backup)
      const owner2 = owner.replace(/[^A-Za-z0-9_-]/g, "");
      const chat = chatOfRecoveryPath(recoveryPath);
      if (chat) await restoreBrowserProfile(sb, owner2, chat).catch(() => false);
    }
    return NextResponse.json({ sandboxId, persistence, restored, planId, machine, machineConfigured, templateFallback, machineNote: templateFallback
      ? "Your browser is open at the standard size for now. The bigger machine is not ready on the server yet, so we opened the standard one instead of stopping your work."
      : machineConfigured
      ? `Your cloud browser runs on a ${machineLabel(planId)} machine (${planId} plan). A paused browser keeps the size it was created with; a bigger plan applies to the next new browser.`
      : `Your ${planId} plan includes a ${machineLabel(planId)} machine, but that bigger browser template is not set up on the server yet, so this browser runs at the standard size for now.` });
  } catch (err) {
    const message = publicError(err, "Could not create a computer.");
    return NextResponse.json({ error: message }, { status: requestStatus(err) });
  }
}
