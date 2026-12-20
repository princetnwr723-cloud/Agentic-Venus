// Server-only. Small helpers for the agent's computer (an E2B sandbox): write files and jobs into it, work out safe paths,
// and check / start the one-time toolbelt installation. Used by the computer agent, the GitHub repo tools and the teach recorder.
import { connect, exec } from "@/lib/e2b-server";
import { PC_SETUP_VERSION, pcSetupScript } from "@/lib/pc-toolbelt";

export type Sb = Awaited<ReturnType<typeof connect>>;
export const ROOT = "/home/user/work";
export const ASSETS = "/home/user/venus-assets";
export const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

export async function writeFiles(sb: Sb, files: Record<string, string>) {
  const batches: string[] = [];
  let cur = "";
  for (const [path, content] of Object.entries(files)) {
    const b64 = Buffer.from(content, "utf8").toString("base64");
    // Linux refuses a single command above 128 KB, so a big file is sent in parts
    if (b64.length > 60_000) { await writeBinary(sb, path, Buffer.from(content, "utf8")); continue; }
    const piece = `mkdir -p "$(dirname '${path}')" && echo ${b64} | base64 -d > '${path}'\n`;
    if (cur && cur.length + piece.length > 70_000) { batches.push(cur); cur = ""; }
    cur += piece;
  }
  if (cur) batches.push(cur);
  for (const b of batches) {
    const r = await exec(sb, b, 30_000);
    if (r.exitCode !== 0) throw new Error("Could not write files: " + (r.stderr || r.stdout).slice(0, 300));
  }
}

export async function writeBinary(sb: Sb, path: string, bytes: Buffer) {
  const b64 = bytes.toString("base64");
  await exec(sb, `mkdir -p "$(dirname '${path}')" && : > '${path}.b64'`, 10_000);
  for (let i = 0; i < b64.length; i += 60_000) {
    const part = await exec(sb, `echo ${b64.slice(i, i + 60_000)} >> '${path}.b64'`, 15_000);
    if (part.exitCode !== 0) throw new Error("Could not save the file in the computer.");
  }
  const r = await exec(sb, `base64 -d '${path}.b64' > '${path}' && rm -f '${path}.b64'`, 15_000);
  if (r.exitCode !== 0) throw new Error("Could not save the file in the computer.");
}

export async function startJob(sb: Sb, jobId: string, script: string) {
  if (!/^[a-z0-9]+$/.test(jobId)) throw new Error("Bad job id.");
  const b64 = Buffer.from(script, "utf8").toString("base64");
  await exec(
    sb,
    `mkdir -p /tmp/jobs && rm -f /tmp/jobs/${jobId}.exit /tmp/jobs/${jobId}.log && echo ${b64} | base64 -d > /tmp/jobs/${jobId}.sh && (nohup bash -lc 'bash /tmp/jobs/${jobId}.sh > /tmp/jobs/${jobId}.log 2>&1; echo $? > /tmp/jobs/${jobId}.exit' >/dev/null 2>&1 &); echo ok`,
    15_000
  );
}

export function wsRoot(ws: string): string {
  const id = ws.replace(/[^A-Za-z0-9_-]/g, "");
  if (!id) throw new Error("Bad workspace id.");
  return `${ROOT}/${id}`;
}

export function resolvePath(ws: string, p: string): string {
  const root = wsRoot(ws);
  let rel = String(p ?? "").trim();
  if (rel.startsWith(root + "/")) rel = rel.slice(root.length + 1);
  else if (rel === root) rel = ".";
  rel = rel.replace(/^\/+/, "");
  const parts = rel.split("/").filter((x) => x && x !== ".");
  if (parts.some((x) => x === "..")) throw new Error("Paths may not contain '..'.");
  if (parts[0] === ".git") throw new Error("The .git directory is off limits.");
  return parts.length ? `${root}/${parts.join("/")}` : root;
}

export async function listTree(sb: Sb, ws: string, max = 1000): Promise<string[]> {
  const r = await exec(sb, `cd ${q(wsRoot(ws))} 2>/dev/null && git ls-files -co --exclude-standard | head -${max}`, 15_000);
  return r.stdout.split("\n").filter(Boolean);
}

// One shared setup for every computer: the full toolbelt (Office, Python libs, ffmpeg, ...). Bumping the version re-runs it on old computers.
const CODE_VERSION = PC_SETUP_VERSION;
const CODE_SETUP_SCRIPT = pcSetupScript(ASSETS);

export async function codeState(sb: Sb): Promise<{ state: "none" | "installing" | "ready" | "failed"; log: string }> {
  const r = await exec(
    sb,
    `echo "v=$(cat /home/user/.code-version 2>/dev/null)"; echo "e=$(cat /tmp/jobs/codesetup.exit 2>/dev/null)"; [ -f /home/user/.code-ready ] && echo ok=1 || echo ok=0; [ -f /tmp/jobs/codesetup.log ] && echo started=1 || echo started=0; echo ---; tail -c 1200 /tmp/jobs/codesetup.log 2>/dev/null`,
    12_000
  );
  const idx = r.stdout.indexOf("---\n");
  const head = idx >= 0 ? r.stdout.slice(0, idx) : r.stdout;
  const log = (idx >= 0 ? r.stdout.slice(idx + 4) : "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim();
  const v = /v=(.*)/.exec(head)?.[1]?.trim() ?? "";
  const e = /e=(.*)/.exec(head)?.[1]?.trim() ?? "";
  const ok = /ok=(\d)/.exec(head)?.[1] === "1";
  const started = /started=(\d)/.exec(head)?.[1] === "1";
  if (ok && v === CODE_VERSION) return { state: "ready", log };
  if (started && e === "") return { state: "installing", log };
  if (started && e !== "" && e !== "0") return { state: "failed", log };
  return { state: "none", log };
}

/** The browser agent only needs Node 18+. The full toolbelt (Office, Python libraries, ...) can finish installing in the background. */
export async function nodeReady(sb: Sb): Promise<boolean> {
  const r = await exec(sb, "node -p 'process.versions.node.split(\".\")[0]' 2>/dev/null || echo 0", 8_000).catch(() => null);
  return (parseInt(r?.stdout.trim() ?? "0", 10) || 0) >= 18;
}

/**
 * Browser-ready = Node 18+ AND Chrome present (one round-trip). The setup script touches
 * .browser-ready as soon as its fast core (parallel Node + Chrome downloads) lands, long
 * before the full toolbelt finishes, so a first task waits seconds, not minutes.
 */
export async function browserReady(sb: Sb): Promise<boolean> {
  const r = await exec(
    sb,
    "n=$(node -p 'process.versions.node.split(\".\")[0]' 2>/dev/null || echo 0); if [ \"$n\" -ge 18 ] && command -v google-chrome >/dev/null 2>&1; then echo BROWSER_READY; else echo NOT_READY; fi",
    8_000
  ).catch(() => null);
  return Boolean(r?.stdout.includes("BROWSER_READY"));
}

/** Honest English phase for the step UI, read from the setup log's own step markers. */
export function setupPhase(log: string): string {
  if (/BROWSER READY/.test(log)) return "Browser ready — finishing background setup…";
  if (/\[0\/5\]/.test(log)) return "Preparing your browser (first time only)…";
  if (/waiting for another package install/i.test(log)) return "Waiting for another install to finish…";
  return "Preparing your browser (first time only)…";
}

export async function startCodeSetup(sb: Sb) { await startJob(sb, "codesetup", CODE_SETUP_SCRIPT); }
