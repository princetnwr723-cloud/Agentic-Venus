// The computer's setup and web helper, used by the computer agent, the business team and the team runner.
//   web    -> a web search or page read (for the agents that have no browser open)
//   setup  -> start installing the computer's toolbelt (safe to run again)
//   status -> how far the setup is (a failed setup is repaired automatically)
import { NextResponse } from "next/server";
import { connect, exec } from "@/lib/e2b-server";
import { readBody, requestStatus } from "@/lib/request";
import { webRead, webSearch } from "@/lib/web-tools-server";
import { browserReady, codeState, setupPhase, startCodeSetup } from "@/lib/sandbox-core";
import { isLocalSandboxId } from "@/lib/local-relay-core";
import { PC_SETUP_VERSION } from "@/lib/pc-toolbelt";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (m: string, s = 500) => NextResponse.json({ error: m }, { status: s });

/** A failed setup is repaired automatically (the setup script is safe to re-run) before the user ever sees an error. */
const MAX_SETUP_REPAIRS = 2;

type SetupState = Awaited<ReturnType<typeof codeState>>;
type Box = Awaited<ReturnType<typeof connect>>;

/** A setup from an older script version can sit in "waiting for another package install" forever: restart it with the current script. */
async function restartStuckSetup(sb: Box, s: SetupState): Promise<SetupState | null> {
  const last = s.log.split("\n").filter(Boolean).slice(-1)[0] ?? "";
  if (!/waiting for another package install/i.test(last)) return null;
  const r = await exec(sb, "echo $(( $(date +%s) - $(stat -c %Y /tmp/jobs/codesetup.sh 2>/dev/null || date +%s) ))", 8_000);
  const age = parseInt(r.stdout.trim(), 10) || 0;
  if (age < 90) return null;
  await exec(sb, "pkill -f 'codesetup[.]sh'; sleep 1; rm -f /tmp/jobs/codesetup.exit", 12_000).catch(() => null);
  await startCodeSetup(sb);
  return { state: "installing", log: "Setup was stuck waiting for another install. Restarted it with the fixed script..." };
}

async function codeStateWithRepair(sb: Box): Promise<SetupState> {
  const s = await codeState(sb);
  if (s.state === "installing") return (await restartStuckSetup(sb, s)) ?? s;
  if (s.state !== "failed") return s;
  const r = await exec(sb, "cat /tmp/jobs/codesetup.tries 2>/dev/null || echo 0", 8_000);
  const tries = parseInt(r.stdout.trim(), 10) || 0;
  if (tries >= MAX_SETUP_REPAIRS) return s;
  await exec(sb, `mkdir -p /tmp/jobs && echo ${tries + 1} > /tmp/jobs/codesetup.tries`, 8_000);
  await startCodeSetup(sb);
  const why = s.log.split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 220);
  return { state: "installing", log: `Setup hit a problem (${why}). Repairing automatically, attempt ${tries + 2} of ${MAX_SETUP_REPAIRS + 1}...` };
}


/**
 * A computer on the user's PHONE or PC is a small Alpine/Debian machine (not the cloud's Ubuntu). The cloud setup script
 * (apt mirrors, Node 22, a long pip list that has to compile on a phone) never finishes there and left the chat on
 * "Preparing the computer...". This light check only makes sure Node (18+), npm and git exist, creates the folders, marks the
 * computer ready, and puts a calm idle window on the screen so the live view is not a black rectangle.
 */
const LOCAL_PREP = [
  'export PATH="$PATH:/usr/local/bin:$HOME/.npm-global/bin"',
  'export DISPLAY=:0',
  'have() { command -v "$1" >/dev/null 2>&1; }',
  "nodemajor() { node -p 'process.versions.node.split(\".\")[0]' 2>/dev/null || echo 0; }",
  'major=$(nodemajor)',
  'if [ "$major" -lt 18 ] || ! have npm || ! have git; then',
  '  if have apk; then apk add --no-cache nodejs npm git curl ca-certificates >&2 || true',
  '  elif have apt-get; then sudo -E apt-get install -y nodejs npm git curl ca-certificates >&2 || true; fi',
  '  hash -r; major=$(nodemajor)',
  'fi',
  '[ "$major" -ge 18 ] || { echo NODE_MISSING; exit 0; }',
  'mkdir -p /home/user/work /home/user/runner /home/user/Documents /home/user/Downloads /home/user/Desktop /tmp/jobs',
  'echo ' + PC_SETUP_VERSION + ' > /home/user/.code-version',
  'touch /home/user/.code-ready',
  "have xsetroot && xsetroot -solid '#14202e' 2>/dev/null",
  'if have xterm && ! pgrep -x xterm >/dev/null 2>&1 && ! pgrep -f chromium >/dev/null 2>&1; then',
  "  nohup xterm -geometry 120x34+0+0 -bg '#14202e' -fg '#9fb3c8' -fa 'DejaVu Sans Mono' -fs 11 -T 'AgenticVenus computer' -e sh -c \"printf '\\n  AgenticVenus computer is ready.\\n  Waiting for a task...\\n'; exec sleep 100000\" >/dev/null 2>&1 &",
  'fi',
  'echo LOCAL_READY',
].join("\n");

async function localPrepare(sb: Box): Promise<SetupState> {
  try {
    const r = await exec(sb, LOCAL_PREP, 50_000);
    if (/LOCAL_READY/.test(r.stdout)) return { state: "ready", log: "" };
    if (/NODE_MISSING/.test(r.stdout)) {
      return { state: "failed", log: "Node.js could not be installed on this computer. Please reset the computer and try again. " + (r.stderr || "").slice(-200) };
    }
    return { state: "installing", log: "Getting the computer ready..." };
  } catch {
    return { state: "installing", log: "Getting the computer ready (installing Node.js on the phone can take a minute)..." };
  }
}

export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const action = String(body.action || "");

    if (action === "web") {
      const text = body.query ? await webSearch(String(body.query)) : await webRead(String(body.url || ""));
      return NextResponse.json({ text: text.slice(0, 6000) });
    }

    const e2bKey = String(body.e2bKey || "");
    const sandboxId = String(body.sandboxId || "");
    if (!sandboxId) return fail("This chat has no computer yet — turn it on first.", 400);
    const sb = await connect(e2bKey, sandboxId); // resumes a paused computer

    if (action === "ping") return NextResponse.json({ ok: true }); // connecting above already woke it (or threw SANDBOX_GONE)

    // Phone / PC computers: light setup only (see LOCAL_PREP). Nothing to install in the background.
    if (isLocalSandboxId(sandboxId) && (action === "setup" || action === "status")) {
      return NextResponse.json(action === "setup" ? { ok: true } : await localPrepare(sb));
    }

    switch (action) {
      case "setup":
        await exec(sb, "rm -f /tmp/jobs/codesetup.tries", 8_000).catch(() => null);
        await startCodeSetup(sb);
        return NextResponse.json({ ok: true });
      case "status": {
        const st = await codeStateWithRepair(sb);
        // light: the caller (the browser agent) can start as soon as Node + Chrome exist
        // (the setup script's fast core); the toolbelt keeps installing in the background.
        if (body.light && st.state !== "ready" && st.state !== "failed") {
          if (st.state === "none") await startCodeSetup(sb);
          if (await browserReady(sb)) return NextResponse.json({ state: "ready", log: "", background: true, phase: "Browser ready" });
          return NextResponse.json({ ...st, state: "installing", phase: setupPhase(st.log) });
        }
        return NextResponse.json(st);
      }
      default:
        return fail("Unknown action.", 400);
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Computer request failed.", requestStatus(e));
  }
}
