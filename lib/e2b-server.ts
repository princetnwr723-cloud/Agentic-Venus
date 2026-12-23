// Server-only. One E2B Desktop sandbox per chat.
import { NEWTAB_SERVER_CMD, NEWTAB_URL, newtabSetupScript } from "@/lib/browser-newtab";
import { browserControlViolation } from "@/lib/pc-guard";
import type { Sandbox as SandboxClass } from "@e2b/desktop";
import { createSignedDownload, createSignedUpload } from "@/lib/supabase-server";
import { assertDeviceOnline, localSandbox } from "@/lib/local-relay";
import { deviceFromKey, isLocalKey, isLocalSandboxId, sandboxIdOf } from "@/lib/local-relay-core";
import { E2B_NOT_CONFIGURED, resolveE2bKey } from "@/lib/e2b-key";
import { machineForPlan, type PlanId } from "@/lib/plans";
import { idlePauseMinutes } from "@/lib/browser-persistence-core";
import { isSandboxCreateFallbackError, isTemplateMissingError, isTemplateShapeError, templateCandidates } from "@/lib/cloud-browser-core";

// Idle auto-pause: how long the browser may sit unused before E2B pauses it (memory + files + logins kept, paused = free).
// Default 5 minutes so credits are only spent while work happens; every connect() during a task pushes it forward again.
// E2B_IDLE_MINUTES overrides (2..240). A paused browser resumes in about a second with tabs and logins intact.
export const SANDBOX_IDLE_MINUTES = idlePauseMinutes(process.env.E2B_IDLE_MINUTES);
const SANDBOX_TIMEOUT_MS = SANDBOX_IDLE_MINUTES * 60 * 1000;

type DesktopSandbox = InstanceType<typeof SandboxClass>;

export async function loadSdk(): Promise<{ Sandbox: typeof SandboxClass }> {
  try {
    const mod = (await import("@e2b/desktop")) as unknown as {
      Sandbox?: typeof SandboxClass;
      default?: { Sandbox?: typeof SandboxClass };
    };
    const Sandbox = mod.Sandbox ?? mod.default?.Sandbox;
    if (!Sandbox) throw new Error("@e2b/desktop loaded but has no Sandbox export.");
    return { Sandbox };
  } catch (err) {
    const m = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new Error(`E2B SDK failed to load on the server → ${m}`);
  }
}

function describeError(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const issues = (err as { issues?: Array<{ path?: unknown[]; message?: string }> }).issues;
    if (Array.isArray(issues) && issues.length > 0) {
      return issues
        .map((iss) => `${Array.isArray(iss.path) && iss.path.length ? iss.path.join(".") : "input"}: ${iss.message ?? "invalid value"}`)
        .join("; ");
    }
    const message = (err as { message?: string }).message;
    const name = (err as { name?: string }).name;
    if (message) return `${name ? name + ": " : ""}${message}`;
  }
  try {
    const raw = JSON.stringify(err);
    if (raw && raw !== "{}") return `${fallback} Raw error: ${raw}`;
  } catch {
    // ignore
  }
  return `${fallback} (${String(err)})`;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// The real E2B key comes from the server environment (E2B_API_KEY); whatever the caller passes is only a marker
// ("venus-managed") or a local computer key. See lib/e2b-key.ts.
function cleanKey(apiKey: string): string {
  return resolveE2bKey(apiKey);
}

export const GONE_PREFIX = "SANDBOX_GONE";
export const LOCAL_VIEW_PREFIX = "venus-view://";

/**
 * connect() also RESUMES a paused sandbox and pushes the idle expiry forward.
 * keepTimeout is for read-only polling (the tab strip): it must not keep resetting the
 * idle clock, or a browser left open in a visible tab would never auto-pause and would
 * burn credits forever. Callers that poll should also check sandboxPaused() first, so a
 * paused browser is not woken just to be looked at.
 */
export async function connect(apiKey: string, sandboxId: string, opts?: { keepTimeout?: boolean }): Promise<DesktopSandbox> {
  // A computer on the user's own PC (through the desktop app): no E2B key is needed.
  // The user switched this account to a CLOUD (E2B) computer: this chat's old phone/PC computer is "gone", so a cloud one is made.
  if (isLocalSandboxId(sandboxId) && cleanKey(apiKey) && !isLocalKey(cleanKey(apiKey))) throw new Error(`${GONE_PREFIX}: the computer was switched from your phone/PC to the cloud computer.`);
  if (isLocalSandboxId(sandboxId)) return localSandbox(sandboxId) as unknown as DesktopSandbox;
  // The key is a local computer's key (desktop app or phone) but this chat still remembers an old CLOUD computer: it can never work
  // with that key, so say "gone" and the app starts a new computer on the local one.
  if (isLocalKey(cleanKey(apiKey))) throw new Error(`${GONE_PREFIX}: this chat's computer was a cloud computer; the computer on your own device is used now.`);
  if (!cleanKey(apiKey)) throw new Error(E2B_NOT_CONFIGURED);
  const { Sandbox } = await loadSdk();
  try {
    return (await Sandbox.connect(sandboxId, { apiKey: cleanKey(apiKey), ...(opts?.keepTimeout ? {} : { timeoutMs: SANDBOX_TIMEOUT_MS }) } as never)) as unknown as DesktopSandbox;
  } catch (err) {
    const msg = describeError(err, "Could not reach the computer.");
    if (/not found|404|does not exist|expired|doesn't exist/i.test(msg)) {
      throw new Error(`${GONE_PREFIX}: this computer has expired or was deleted.`);
    }
    throw new Error(msg);
  }
}

/** Is this saved browser paused right now? Asks the control plane only: never wakes it. null = could not tell. */
export async function sandboxPaused(apiKey: string, sandboxId: string): Promise<boolean | null> {
  if (isLocalSandboxId(sandboxId)) return false;
  if (isLocalKey(cleanKey(apiKey))) return null;
  if (!cleanKey(apiKey)) throw new Error(E2B_NOT_CONFIGURED);
  const { Sandbox } = await loadSdk();
  const S = Sandbox as unknown as { getInfo?: (id: string, o?: Record<string, unknown>) => Promise<{ state?: string }> };
  if (typeof S.getInfo !== "function") return null;
  try {
    const info = await S.getInfo(sandboxId, { apiKey: cleanKey(apiKey) });
    return info?.state === "paused";
  } catch (err) {
    const msg = describeError(err, "Could not reach the computer.");
    if (/not found|404|does not exist|expired|doesn't exist/i.test(msg)) throw new Error(`${GONE_PREFIX}: this computer has expired or was deleted.`);
    return null;
  }
}

type RunResult = { stdout?: string; stderr?: string; exitCode?: number };

function loose(sandbox: DesktopSandbox) {
  return sandbox as unknown as {
    stream: {
      start: (opts?: Record<string, unknown>) => Promise<unknown>;
      stop?: () => Promise<unknown>;
      getUrl: (opts?: Record<string, unknown>) => unknown;
    };
    commands: { run: (cmd: string, opts?: Record<string, unknown>) => Promise<unknown> };
  };
}

/** Runs a shell command; a non-zero exit code is returned, not thrown. */
export async function exec(sandbox: DesktopSandbox, cmd: string, timeoutMs = 30_000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const r = (await loose(sandbox).commands.run(cmd, { timeoutMs })) as RunResult;
    return { stdout: r?.stdout ?? "", stderr: r?.stderr ?? "", exitCode: r?.exitCode ?? 0 };
  } catch (err) {
    const e = err as RunResult;
    if (e && typeof e.exitCode === "number") return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", exitCode: e.exitCode };
    throw err;
  }
}

function pickString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "url" in value) {
    const u = (value as { url?: unknown }).url;
    if (typeof u === "string") return u;
  }
  return null;
}

/** Only used when no prebuilt template is configured (E2B_TEMPLATE): installs Chrome on a stock image. Slow; the template avoids it. */
async function startProvisioningInBackground(sandbox: DesktopSandbox) {
  const cmd = `
cat > /tmp/provision.sh <<'EOF'
set -e
echo 'DPkg::Lock::Timeout "900";' | sudo tee /etc/apt/apt.conf.d/99locktimeout >/dev/null
export DEBIAN_FRONTEND=noninteractive
if ! command -v google-chrome >/dev/null 2>&1; then
  sudo apt-get update -y
  curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  sudo apt-get install -y /tmp/chrome.deb || sudo apt-get -f install -y
fi
mkdir -p ~/Documents ~/Downloads
echo provisioned
EOF
nohup bash /tmp/provision.sh > /tmp/provision.log 2>&1 < /dev/null &
echo started
`.trim();
  try {
    await exec(sandbox, cmd, 20_000);
  } catch {
    // not fatal
  }
}

/**
 * Durable computer recovery: E2B lifecycle persistence is the fast path, while this
 * backup protects the user's workspace if the underlying sandbox is eventually gone.
 * Credentials/browser profiles are intentionally excluded; those are stored encrypted
 * in the Vault/browser-profile layer instead.
 */
const shellQuote = (v: string) => "'" + v.replace(/'/g, "'\\''") + "'";

export async function backupComputerState(apiKeyInput: string, sandboxId: string, uid: string, chatId: string): Promise<string> {
  const sandbox = await connect(apiKeyInput, sandboxId);
  const safeUid = uid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const safeChat = chatId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  if (!safeUid || !safeChat) throw new Error("Bad recovery identity.");
  const path = `${safeUid}/pc-recovery/${safeChat}/latest.tgz`;
  const upload = await createSignedUpload(path);
  const cmd = `
set -e
rm -f /tmp/venus-pc-recovery.tgz
# Keep a small machine manifest for reinstall/recovery diagnostics.
{ echo '--- Venus PC recovery manifest ---'; date -u; echo '--- packages ---'; dpkg-query -W -f='\${Package}\t\${Version}\n' 2>/dev/null | tail -n 3000; } > /tmp/venus-pc-manifest.txt || true
tar -czf /tmp/venus-pc-recovery.tgz --ignore-failed-read -C /home/user work venus-assets Documents Desktop Downloads .code-version .code-ready .npm-global -C /tmp venus-pc-manifest.txt 2>/dev/null || true
# Never overwrite the last good recovery with an empty/corrupt archive.
[ -s /tmp/venus-pc-recovery.tgz ] && tar -tzf /tmp/venus-pc-recovery.tgz >/dev/null 2>&1 || { echo "backup archive is empty or corrupt" >&2; exit 4; }
code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 55 -X PUT ${shellQuote(upload)} -H 'Content-Type: application/gzip' -H 'x-upsert: true' --data-binary @/tmp/venus-pc-recovery.tgz)
echo $code
`.trim();
  const r = await exec(sandbox, cmd, 58_000);
  if (r.stdout.trim().split(/\s+/).pop() !== "200") throw new Error("Durable PC backup failed: " + (r.stderr || r.stdout).slice(-300));
  return path;
}

/** Restores only user/workspace state from a durable PC backup. Secrets are never restored from this archive. */
export async function restoreComputerState(sandbox: DesktopSandbox, signedUrl: string): Promise<boolean> {
  if (!/^https?:\/\//i.test(signedUrl)) return false;
  const r = await exec(sandbox, `rm -f /tmp/venus-pc-recovery.tgz && curl -fsSL --max-time 55 -o /tmp/venus-pc-recovery.tgz ${shellQuote(signedUrl)} && tar -tzf /tmp/venus-pc-recovery.tgz >/dev/null && tar -xzf /tmp/venus-pc-recovery.tgz -C /home/user && echo restored`, 58_000);
  return r.exitCode === 0 && r.stdout.includes("restored");
}

export async function recoveryDownloadUrl(path: string, expiresIn = 600): Promise<string> {
  return createSignedDownload(path, expiresIn);
}

export type PersistenceMode = "lifecycle" | "autoPause" | "none";

/**
 * E2B fixes a sandbox's CPU/RAM in the TEMPLATE it is built from, so each plan has its own
 * template (same image, bigger machine): E2B_TEMPLATE_FREE / _PRO / _PLUS / _MAX, falling back
 * to the shared E2B_TEMPLATE. A paused sandbox keeps the size it was created with; a plan
 * upgrade applies to the next new browser (the saved one is never silently recreated, so
 * logins and tabs are never lost). See docs/BROWSER_PERSISTENCE.md.
 */
export function templateForPlan(planId: PlanId): string {
  const per = String(process.env[`E2B_TEMPLATE_${planId.toUpperCase()}`] ?? "").trim();
  return per || String(process.env.E2B_TEMPLATE ?? "").trim();
}

// Templates E2B told us do not exist (env set, template never built). Remembered for a
// while so every open does not waste a failed try; after that we check again in case
// the owner built it meanwhile.
const badTemplates = new Map<string, number>();
const BAD_TEMPLATE_MS = 6 * 60 * 60 * 1000;
function knownBadTemplates(): Set<string> {
  const now = Date.now();
  for (const [t, at] of badTemplates) if (now - at > BAD_TEMPLATE_MS) badTemplates.delete(t);
  return new Set(badTemplates.keys());
}

/** True when this plan really gets its own machine size (its template is configured, or it is the shared Free size). */
export function machineConfiguredForPlan(planId: PlanId): boolean {
  if (planId === "free") return true;
  return Boolean(String(process.env[`E2B_TEMPLATE_${planId.toUpperCase()}`] ?? "").trim());
}

export async function createSandbox(
  apiKeyInput: string,
  opts?: { provision?: boolean; timezone?: string; lang?: string; agent?: { name?: string; hex?: string; svg?: string }; planId?: PlanId; idempotencyKey?: string }
): Promise<{ sandboxId: string; persistence: PersistenceMode; planId: PlanId; machine: { vCpu: number; ramGiB: number }; machineConfigured: boolean; templateFallback: boolean }> {
  const apiKey = cleanKey(apiKeyInput);
  if (isLocalKey(apiKey)) {
    const deviceId = deviceFromKey(apiKey);
    await assertDeviceOnline(deviceId);
    const planId = opts?.planId ?? "free";
    return { sandboxId: sandboxIdOf(deviceId), persistence: "lifecycle", planId, machine: machineForPlan(planId), machineConfigured: false, templateFallback: false };
  }
  if (!apiKey) throw new Error(E2B_NOT_CONFIGURED);

  const { Sandbox } = await loadSdk();
  // network.allowPublicTraffic: newer E2B accounts/SDKs can lock a sandbox's web addresses behind an "e2b-traffic-access-token" header.
  // The live screen (noVNC iframe), previews and the voice server are opened by the browser, which cannot send that header: it showed "403 MISSING TRAFFIC ACCESS TOKEN".
  // E2B_TEMPLATE = the prebuilt browser image (see e2b-template/): Chrome, Node, tools and the live view are already inside,
  // so the sandbox is ready in a second or two. TZ / VENUS_LANG make the browser show the person's own time and language.
  const planId: PlanId = opts?.planId ?? "free";
  const perPlanTemplate = String(process.env[`E2B_TEMPLATE_${planId.toUpperCase()}`] ?? "").trim();
  const sharedTemplate = String(process.env.E2B_TEMPLATE ?? "").trim();
  // A configured template may not exist on E2B (never built). That must never stop the
  // browser: try the plan template, then the shared one, then the default image, which
  // provisions Chrome itself. The owner sees a plain note, never a red technical error.
  const candidates = templateCandidates(perPlanTemplate, sharedTemplate, knownBadTemplates());
  const wantedTemplate = perPlanTemplate || sharedTemplate;
  const tz = /^[A-Za-z0-9_+\-\/]{1,60}$/.test(opts?.timezone ?? "") ? (opts?.timezone as string) : "";
  const lang = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(opts?.lang ?? "") ? (opts?.lang as string) : "";
  const envs: Record<string, string> = { ...(tz ? { TZ: tz } : {}), ...(lang ? { VENUS_LANG: lang } : {}) };
  const idem = /^[a-z0-9-]{1,200}$/.test(opts?.idempotencyKey ?? "") ? (opts?.idempotencyKey as string) : "";

  let sandbox: DesktopSandbox | undefined;
  let persistence: PersistenceMode = "none";
  let lastErr: unknown;
  let templateUsed = "";
  for (let c = 0; c < candidates.length && !sandbox; c++) {
    const template = candidates[c];
    const base = { apiKey, timeoutMs: SANDBOX_TIMEOUT_MS, network: { allowPublicTraffic: true }, resolution: [1920, 1080] as [number, number], ...(template ? { template } : {}), ...(Object.keys(envs).length ? { envs } : {}) };
    const suffix = c === 0 ? "" : `-t${c}`;
    const attempts: Array<{ mode: PersistenceMode; opts: Record<string, unknown> }> = [
      { mode: "lifecycle", opts: { ...base, lifecycle: { onTimeout: "pause", autoResume: true }, ...(idem ? { idempotencyKey: idem + suffix } : {}) } },
      { mode: "autoPause", opts: { ...base, autoPause: true, ...(idem ? { idempotencyKey: idem + suffix + "-b" } : {}) } },
      { mode: "none", opts: { ...base, ...(idem ? { idempotencyKey: idem + suffix + "-c" } : {}) } },
    ];
    for (let i = 0; i < attempts.length; i++) {
      const a = attempts[i];
      try {
        if (template) {
          const rest: Record<string, unknown> = { ...(a.opts as Record<string, unknown>) };
          delete rest.template;
          try { sandbox = (await (Sandbox as unknown as { create: (t: string, o: unknown) => Promise<unknown> }).create(template, rest)) as unknown as DesktopSandbox; }
          catch (err) {
            if (!isTemplateShapeError(describeError(err, ""))) throw err;
            sandbox = (await Sandbox.create({ ...rest, template } as never)) as unknown as DesktopSandbox;
          }
        } else {
          sandbox = (await Sandbox.create(a.opts as never)) as unknown as DesktopSandbox;
        }
        persistence = a.mode;
        templateUsed = template;
        break;
      } catch (err) {
        lastErr = err;
        const msg = describeError(err, "");
        if (template && isTemplateMissingError(msg)) { badTemplates.set(template, Date.now()); break; }
        if (i === attempts.length - 1 || !isSandboxCreateFallbackError(msg)) break;
      }
    }
    // Only a missing template moves to the next candidate; other failures surface.
    if (!sandbox && !(candidates[c] && isTemplateMissingError(describeError(lastErr, "")))) break;
  }
  const templateFallback = Boolean(wantedTemplate) && templateUsed !== wantedTemplate;
  if (!sandbox) {
    const msg = describeError(lastErr, "Could not create a computer.");
    throw new Error(isTemplateMissingError(msg) ? "Your cloud computer could not start just now. Please try again in a moment." : msg);
  }

  // Look at what was really created (a missing/ignored template gives the stock desktop image, which has no Chrome).
  const probe = await exec(sandbox, "command -v google-chrome >/dev/null 2>&1 && echo chrome; echo probed", 10_000).catch(() => null);
  if (!probe?.stdout.includes("chrome") && opts?.provision !== false) await startProvisioningInBackground(sandbox);
  await ensureBrowserOnly(sandbox, { timezone: tz, lang, agent: opts?.agent });
  return { sandboxId: (sandbox as unknown as { sandboxId: string }).sandboxId, persistence, planId, machine: machineForPlan(planId), machineConfigured: machineConfiguredForPlan(planId) && !templateFallback, templateFallback };
}

/**
 * Browser only, no desktop. On the stock e2b desktop image (no E2B_TEMPLATE) the desktop panel, icons and wallpaper would show,
 * so they are shut down and Chrome is started maximized with the one profile the agent uses. Safe to run again and again
 * (a resumed sandbox, a reload of the view). With the prebuilt template this is already what the sandbox does at boot.
 */
export async function ensureBrowserOnly(sandbox: DesktopSandbox, opts?: { timezone?: string; lang?: string; agent?: { name?: string; hex?: string; svg?: string } }): Promise<void> {
  const tz = /^[A-Za-z0-9_+\-\/]{1,60}$/.test(opts?.timezone ?? "") ? (opts?.timezone as string) : "";
  const lang = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(opts?.lang ?? "") ? (opts?.lang as string) : "";
  const script = `
export DISPLAY=:0
${tz ? `export TZ=${shellQuote(tz)}` : ""}
exec 9>/tmp/browser-watch2.lock; if command -v flock >/dev/null 2>&1; then flock -n 9 || exit 0; fi
xsetroot -solid black 2>/dev/null
mkdir -p /home/user/.chrome-agent
# Make every Chrome window fill the whole screen (the window must never be a small box in a corner).
fit() {
  GEO=$(xdotool getdisplaygeometry 2>/dev/null) || return
  W=\${GEO% *}; H=\${GEO#* }
  for wid in $(xdotool search --onlyvisible --name " - Google Chrome$" 2>/dev/null); do
    eval "$(xdotool getwindowgeometry --shell $wid 2>/dev/null)"
    if [ "\${WIDTH:-0}" -gt 300 ] 2>/dev/null && { [ "$WIDTH" -lt $((W-8)) ] || [ "$HEIGHT" -lt $((H-8)) ]; }; then
      xdotool windowmove $wid 0 0 windowsize $wid $W $H 2>/dev/null
    fi
  done
}
while true; do
  pkill -x xfce4-panel; pkill -x xfdesktop; pkill -x xfce4-power-manager; pkill -x Thunar; pkill -x xfce4-terminal; pkill -x xterm
  # the agent (or a profile restore) is restarting Chrome on purpose: do not race it
  ${NEWTAB_SERVER_CMD}
  if [ -n "$(find /tmp/chrome-restart.lock -mmin -2 2>/dev/null)" ]; then sleep 1; continue; fi
  if command -v google-chrome >/dev/null 2>&1 && ! pgrep -f "remote-debugging-port=9222" >/dev/null 2>&1; then
    GEO=$(xdotool getdisplaygeometry 2>/dev/null || echo "1920 1080")
    setsid nohup google-chrome --no-sandbox --test-type --no-first-run --no-default-browser-check --disable-blink-features=AutomationControlled --remote-debugging-port=9222 --user-data-dir=/home/user/.chrome-agent --window-position=0,0 --window-size=$(echo $GEO | tr ' ' ',') --password-store=basic ${lang ? "--lang=" + shellQuote(lang) : ""} ${NEWTAB_URL} >/dev/null 2>&1 < /dev/null &
    sleep 1
  fi
  fit
  sleep 1
done
`.trim();
  const b64 = Buffer.from(script, "utf8").toString("base64");
  // Setup page + watchdog start in parallel (they were sequential round-trips on every resume).
  const setup = Buffer.from(newtabSetupScript(opts?.agent ? { ...opts.agent, tz, lang } : undefined), "utf8").toString("base64");
  // Write via a unique temp file + rename: two overlapping ensure calls (double open,
  // refresh mid-task) used to truncate the watchdog/setup script while the other copy
  // was launching it, leaving a half-written script and no watchdog.
  await Promise.allSettled([
    exec(sandbox, `T=$(mktemp /tmp/newtab-setup.XXXXXX.sh) && echo ${setup} | base64 -d > "$T" && bash "$T"; C=$?; rm -f "$T"; exit $C`, 20_000),
    exec(sandbox, `pkill -f "[b]rowser-watch.sh"; T=$(mktemp /tmp/browser-watch.XXXXXX) && echo ${b64} | base64 -d > "$T" && mv -f "$T" /tmp/browser-watch-v2.sh && (setsid nohup bash /tmp/browser-watch-v2.sh >/dev/null 2>&1 < /dev/null &); echo ok`, 15_000),
  ]);
}

/** Fast health check used on warm/resume: is Chrome's control port answering? Never recreates anything. */
export async function browserHealth(apiKey: string, sandboxId: string): Promise<{ ok: boolean; chrome: boolean; ms: number }> {
  const t0 = Date.now();
  const sandbox = await connect(apiKey, sandboxId);
  const r = await exec(sandbox, "curl -fsS -m 2 http://127.0.0.1:9222/json/version >/dev/null && echo chrome-ok || echo chrome-down", 6_000).catch(() => null);
  return { ok: true, chrome: Boolean(r?.stdout.includes("chrome-ok")), ms: Date.now() - t0 };
}

export async function pauseSandbox(apiKeyInput: string, sandboxId: string): Promise<void> {
  if (isLocalSandboxId(sandboxId)) return; // the desktop app stops an idle local computer itself
  const apiKey = cleanKey(apiKeyInput);
  const { Sandbox } = await loadSdk();
  const S = Sandbox as unknown as {
    pause?: (id: string, o?: Record<string, unknown>) => Promise<unknown>;
    betaPause?: (id: string, o?: Record<string, unknown>) => Promise<unknown>;
  };
  try {
    if (typeof S.pause === "function") { await S.pause(sandboxId, { apiKey }); return; }
    if (typeof S.betaPause === "function") { await S.betaPause(sandboxId, { apiKey }); return; }
    const sb = (await connect(apiKey, sandboxId)) as unknown as { pause?: () => Promise<unknown>; betaPause?: () => Promise<unknown> };
    if (typeof sb.pause === "function") { await sb.pause(); return; }
    if (typeof sb.betaPause === "function") { await sb.betaPause(); return; }
  } catch (err) {
    const msg = describeError(err, "Could not pause the computer.");
    if (/already.*paus|paused/i.test(msg)) return;
    if (/not found|404|does not exist|expired/i.test(msg)) throw new Error(`${GONE_PREFIX}: this computer has expired or was deleted.`);
    throw new Error(msg);
  }
  throw new Error("This version of the E2B SDK has no pause feature, so the computer was left running (nothing was deleted).");
}

export async function deleteSandbox(apiKey: string, sandboxId: string): Promise<void> {
  if (isLocalSandboxId(sandboxId)) return; // never wipes the user's own disk; "Reset computer" lives in the desktop app
  // Kill by id through the control plane: connect() would first WAKE a paused browser
  // (and fail the delete entirely if the wake hiccuped) just to delete it.
  if (!isLocalKey(cleanKey(apiKey)) && cleanKey(apiKey)) {
    const { Sandbox } = await loadSdk();
    const S = Sandbox as unknown as { kill?: (id: string, o?: Record<string, unknown>) => Promise<unknown> };
    if (typeof S.kill === "function") {
      try { await S.kill(sandboxId, { apiKey: cleanKey(apiKey) }); return; }
      catch (err) {
        const msg = describeError(err, "Could not delete the computer.");
        if (/not found|404|does not exist|expired/i.test(msg)) return;
        throw new Error(msg);
      }
    }
  }
  try {
    const sandbox = await connect(apiKey, sandboxId);
    await (sandbox as unknown as { kill: () => Promise<void> }).kill();
  } catch (err) {
    if ((err instanceof Error ? err.message : "").startsWith(GONE_PREFIX)) return;
    throw err;
  }
}

export async function getScreenUrl(apiKey: string, sandboxId: string, agent?: { name?: string; hex?: string; svg?: string }): Promise<string> {
  // A computer on the user's own phone or PC has no web screen server. The website draws its live picture itself
  // (components/dashboard/LocalScreen.tsx: screenshots + taps through /api/e2b/view), so we only say "this one is local".
  if (isLocalSandboxId(sandboxId)) {
    if (cleanKey(apiKey) && !isLocalKey(cleanKey(apiKey))) throw new Error(`${GONE_PREFIX}: the computer was switched from your phone/PC to the cloud computer.`);
    return LOCAL_VIEW_PREFIX + sandboxId;
  }
  const sandbox = await connect(apiKey, sandboxId);
  await ensureBrowserOnly(sandbox, { agent });
  const stream = loose(sandbox).stream;
  let problem = "";

  try { await stream.start(); } catch (e) { problem = errMsg(e); }
  try { const u = pickString(stream.getUrl()); if (u) return u; } catch (e) { problem ||= errMsg(e); }

  // After a resume the old screen servers are still in memory; clean up and start fresh.
  try { await exec(sandbox, "pkill -f '[n]ovnc_proxy'; pkill -f '[w]ebsockify'; pkill -x x11vnc; sleep 1; true", 20_000); } catch { /* ignore */ }
  try { await stream.stop?.(); } catch { /* ignore */ }
  try { await stream.start(); } catch (e) { problem = errMsg(e); }
  try { const u = pickString(stream.getUrl()); if (u) return u; } catch (e) { problem = errMsg(e); }

  try {
    const host = (sandbox as unknown as { getHost?: (p: number) => string }).getHost?.(6080);
    if (host) return `https://${host}/vnc.html?autoconnect=true&resize=scale`;
  } catch { /* ignore */ }

  throw new Error(`The live screen could not be started: ${problem || "unknown error"}`);
}

export type Screenshot = { data: string; mediaType: string; width: number; height: number };

// ---- Screen helpers: they talk to the desktop directly with an explicit DISPLAY, so they also work right after a resume ----
const DISPLAY_PREFIX = "export DISPLAY=:0; ";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isLocalSandbox = (sandbox: DesktopSandbox) => isLocalSandboxId(String((sandbox as unknown as { sandboxId?: string }).sandboxId ?? ""));

/** Starts a program on the desktop and detaches it, so it keeps running after this command has ended. */
async function startOnDesktop(sandbox: DesktopSandbox, command: string): Promise<void> {
  const r = await exec(sandbox, `${DISPLAY_PREFIX}setsid nohup bash -c ${shellQuote(command)} >/dev/null 2>&1 < /dev/null & sleep 2; echo started`, 20_000);
  if (!r.stdout.includes("started")) throw new Error(`Could not start the program: ${(r.stderr || r.stdout).slice(-200)}`);
}

/** One xdotool call on the desktop (mouse and keyboard). */
async function xdo(sandbox: DesktopSandbox, args: string, timeoutMs = 20_000): Promise<void> {
  const r = await exec(sandbox, `${DISPLAY_PREFIX}xdotool ${args}`, timeoutMs);
  if (r.exitCode !== 0) throw new Error(`The screen action failed: ${(r.stderr || r.stdout || "xdotool error").trim().slice(-200)}`);
}

async function screenshotViaShell(sandbox: DesktopSandbox): Promise<Buffer> {
  // Unique file per shot: the live view, the agent and a second tab can all ask at once,
  // and one shared /tmp file meant they deleted/overwrote each other's picture.
  const cmd = `${DISPLAY_PREFIX}F=$(mktemp /tmp/venus-shot.XXXXXX.png); (scrot -o $F || import -window root $F) >/dev/null 2>&1; if [ -s $F ]; then echo VENUS_SHOT_BEGIN; base64 -w0 $F; echo; echo VENUS_SHOT_END; else echo VENUS_SHOT_FAILED; fi; rm -f $F`;
  const r = await exec(sandbox, cmd, 30_000);
  const m = /VENUS_SHOT_BEGIN\s*([A-Za-z0-9+/=]+)\s*VENUS_SHOT_END/.exec(r.stdout);
  if (!m) throw new Error(`The desktop gave no picture${r.stderr ? ": " + r.stderr.slice(-160) : " (is the desktop running?)"}`);
  const buf = Buffer.from(m[1], "base64");
  if (buf.length < 100) throw new Error("The desktop gave an empty picture.");
  return buf;
}

/** Wake the desktop display: after a resume the framebuffer can stay black
 * (DPMS asleep / screensaver) while the stream itself is healthy. */
export async function wakeDisplay(apiKey: string, sandboxId: string): Promise<void> {
  if (isLocalSandboxId(sandboxId)) return;
  const sandbox = await connect(apiKey, sandboxId);
  await exec(sandbox, `${DISPLAY_PREFIX}xset dpms force on 2>/dev/null; xset s off 2>/dev/null; xset -dpms 2>/dev/null; xdotool mousemove 960 540 2>/dev/null; true`, 20_000).catch(() => {});
}

export async function takeScreenshot(apiKey: string, sandboxId: string): Promise<Screenshot> {
  const sandbox = await connect(apiKey, sandboxId);
  let buf: Buffer | null = null;
  let problem = "";
  if (!isLocalSandboxId(sandboxId)) {
    for (let i = 0; i < 3 && !buf; i++) {
      try { buf = await screenshotViaShell(sandbox); } catch (e) { problem = errMsg(e); if (i < 2) await sleep(1500); }
    }
  }
  if (!buf) {
    try {
      const bytes = await (sandbox as unknown as { screenshot: () => Promise<Uint8Array> }).screenshot();
      buf = Buffer.from(bytes);
    } catch (e) {
      throw new Error(`Could not take a screenshot${problem ? " (" + problem + ")" : ""}: ${errMsg(e)}`);
    }
  }
  if (!buf) throw new Error("Could not take a screenshot.");
  const isPng = buf.length > 24 && buf.toString("ascii", 1, 4) === "PNG";
  const jpg = isPng ? null : jpegSize(buf);
  return {
    data: buf.toString("base64"),
    mediaType: isPng ? "image/png" : "image/jpeg",
    width: isPng ? buf.readUInt32BE(16) : jpg?.width ?? 1440,
    height: isPng ? buf.readUInt32BE(20) : jpg?.height ?? 900,
  };
}

/** The real size of a JPEG (the phone computer sends JPEG). A wrong size would make every click land in the wrong place. */
function jpegSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

// ---- Shell jobs (run in a REAL terminal window so the user can watch) ----

export type ShellResult = { jobId: string; done: boolean; exitCode?: number; output: string };

function cleanOutput(s: string): string {
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "").trim();
}

async function pollJob(sandbox: DesktopSandbox, jobId: string, maxMs: number): Promise<ShellResult> {
  const wait = Number.isFinite(maxMs) ? Math.min(30_000, Math.max(0, maxMs)) : 0;
  const deadline = Date.now() + wait;
  for (;;) {
    const r = await exec(sandbox, `cat /tmp/jobs/${jobId}.exit 2>/dev/null; echo ---; tail -c 3500 /tmp/jobs/${jobId}.log 2>/dev/null`, 10_000);
    const idx = r.stdout.indexOf("---\n");
    const exitStr = (idx >= 0 ? r.stdout.slice(0, idx) : "").trim();
    const log = cleanOutput(idx >= 0 ? r.stdout.slice(idx + 4) : r.stdout);
    const done = exitStr !== "";
    if (done || Date.now() >= deadline) return { jobId, done, exitCode: done ? Number(exitStr) : undefined, output: log };
    await new Promise((res) => setTimeout(res, 2500));
  }
}

export async function shellStart(apiKey: string, sandboxId: string, command: string, waitMs = 28_000): Promise<ShellResult> {
  // The terminal and the browser are separate: a command can never be used to drive the browser.
  const blocked = browserControlViolation(command);
  if (blocked) return { jobId: "blocked", done: true, exitCode: 126, output: blocked };
  const sandbox = await connect(apiKey, sandboxId);
  // Random suffix: two commands started in the same millisecond used to share one job id
  // and overwrite each other's script, log and exit file.
  const jobId = "j" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const b64 = Buffer.from(command, "utf8").toString("base64");

  // The command runs in the background of the sandbox (no window is opened: the browser stays the only thing on screen).
  const runner = `#!/bin/bash
cd ~
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH" CI=1 DEBIAN_FRONTEND=noninteractive
bash /tmp/jobs/${jobId}.sh > /tmp/jobs/${jobId}.log 2>&1
echo $? > /tmp/jobs/${jobId}.exit
`;
  const rb64 = Buffer.from(runner, "utf8").toString("base64");
  await exec(sandbox, `mkdir -p /tmp/jobs && rm -f /tmp/jobs/${jobId}.exit && echo ${b64} | base64 -d > /tmp/jobs/${jobId}.sh && echo ${rb64} | base64 -d > /tmp/jobs/${jobId}.run.sh && (setsid nohup bash /tmp/jobs/${jobId}.run.sh >/dev/null 2>&1 < /dev/null & echo $! > /tmp/jobs/${jobId}.pid) ; echo ok`, 15_000);
  return pollJob(sandbox, jobId, Math.min(28_000, Math.max(500, Number.isFinite(waitMs) ? waitMs : 28_000)));
}

export async function shellCheck(apiKey: string, sandboxId: string, jobId: string, waitMs = 30_000): Promise<ShellResult> {
  if (!/^j[a-z0-9]+$/.test(jobId)) throw new Error("Invalid job id.");
  const sandbox = await connect(apiKey, sandboxId);
  return pollJob(sandbox, jobId, Math.min(30_000, Math.max(500, Number.isFinite(waitMs) ? waitMs : 30_000)));
}

/**
 * Stop a shell job and everything it started. The old pkill -f '/tmp/jobs/<id>' matched
 * the stopping shell's OWN command line and killed itself before it could write the exit
 * file or kill the job's children (a plain `sleep` survived as an orphan). Kill the
 * process group recorded at start; the bracketed pkill is only a fallback.
 */
export async function shellStop(apiKey: string, sandboxId: string, jobId: string): Promise<ShellResult> {
  if (!/^j[a-z0-9]+$/.test(jobId)) throw new Error("Invalid job id.");
  const sandbox = await connect(apiKey, sandboxId);
  const bracketed = `/tmp/jobs/[${jobId[0]}]${jobId.slice(1)}`;
  await exec(
    sandbox,
    `P=$(cat /tmp/jobs/${jobId}.pid 2>/dev/null); if [ -n "$P" ]; then kill -TERM -- -$P 2>/dev/null; sleep 0.3; kill -KILL -- -$P 2>/dev/null; fi; pkill -KILL -f '${bracketed}' 2>/dev/null; [ -f /tmp/jobs/${jobId}.exit ] || echo 130 > /tmp/jobs/${jobId}.exit; true`,
    10_000,
  ).catch(() => null);
  return pollJob(sandbox, jobId, 1_000);
}

// ---- Screen actions ----

export type PcAction = {
  type: string;
  x?: number; y?: number; text?: string; keys?: string; direction?: string; amount?: number; seconds?: number;
  summary?: string; url?: string; query?: string; command?: string; job?: string; app?: string;
};

const KEY_ALIASES: Record<string, string> = {
  enter: "Return", return: "Return", esc: "Escape", escape: "Escape", backspace: "BackSpace",
  delete: "Delete", del: "Delete", tab: "Tab", space: "space", control: "ctrl", ctrl: "ctrl",
  alt: "alt", shift: "shift", left: "Left", right: "Right", up: "Up", down: "Down",
  pageup: "Prior", pagedown: "Next", home: "Home", end: "End",
};
const normalizeKey = (k: string) => KEY_ALIASES[k.trim().toLowerCase()] ?? k.trim();

function normalizeUrl(input: string): string {
  const raw = String(input ?? "").trim();
  if (!raw) throw new Error("open_url needs a url.");
  if (raw.length > 4000) throw new Error("That address is too long.");
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  if (!/^https?:\/\//i.test(withScheme)) throw new Error("Only http(s) links can be opened.");
  let u: URL;
  try { u = new URL(withScheme); } catch { throw new Error("That address does not look right."); }
  if (!u.hostname) throw new Error("That address does not look right.");
  return u.toString();
}

const CHROME_CMD = "google-chrome --no-sandbox --test-type --no-first-run --no-default-browser-check --remote-debugging-port=9222 --user-data-dir=/home/user/.chrome-agent --start-maximized";

export async function openUrl(sandbox: DesktopSandbox, url: string) {
  if (isLocalSandbox(sandbox)) {
    const d = sandbox as unknown as { open?: (target: string) => Promise<unknown> };
    try {
      if (typeof d.open === "function") { await d.open(url); return; }
    } catch { /* fall through */ }
    const safeLocal = url.replace(/'/g, "%27");
    await exec(sandbox, `DISPLAY=:0 nohup xdg-open '${safeLocal}' >/dev/null 2>&1 &`, 15_000);
    return;
  }
  // A new tab in the Chrome that is already running (same profile, same logins). If it is not running, start it with that profile.
  const quoted = shellQuote(url);
  const tab = await exec(sandbox, `curl -fsS -m 5 -X PUT ${shellQuote("http://127.0.0.1:9222/json/new?" + encodeURIComponent(url))} >/dev/null && echo tab`, 10_000).catch(() => null);
  if (tab?.stdout.includes("tab")) return;
  await startOnDesktop(sandbox, `${CHROME_CMD} ${quoted}`);
}

export async function performAction(apiKey: string, sandboxId: string, action: PcAction): Promise<string> {
  const sandbox = await connect(apiKey, sandboxId);
  const local = isLocalSandboxId(sandboxId);
  const d = sandbox as unknown as {
    leftClick: (x: number, y: number) => Promise<void>;
    doubleClick: (x: number, y: number) => Promise<void>;
    rightClick: (x: number, y: number) => Promise<void>;
    write: (text: string) => Promise<void>;
    press: (key: string | string[]) => Promise<void>;
    scroll: (direction: "up" | "down", amount: number) => Promise<void>;
  };
  const coord = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(10_000, Math.max(0, Math.round(Number(v)))) : 0);
  const x = coord(action.x);
  const y = coord(action.y);

  switch (action.type) {
    case "click": {
      if (local) await d.leftClick(x, y); else await xdo(sandbox, `mousemove ${x} ${y} click 1`);
      return `click (${x}, ${y})`;
    }
    case "double_click": {
      if (local) await d.doubleClick(x, y); else await xdo(sandbox, `mousemove ${x} ${y} click --repeat 2 --delay 90 1`);
      return `double-click (${x}, ${y})`;
    }
    case "right_click": {
      if (local) await d.rightClick(x, y); else await xdo(sandbox, `mousemove ${x} ${y} click 3`);
      return `right-click (${x}, ${y})`;
    }
    case "type": {
      const text = String(action.text ?? "").slice(0, 20_000);
      if (local) {
        await d.write(text);
      } else if (text) {
        const b64 = Buffer.from(text, "utf8").toString("base64");
        const r = await exec(sandbox, `${DISPLAY_PREFIX}F=$(mktemp /tmp/venus-type.XXXXXX.txt) && echo ${b64} | base64 -d > "$F" && xdotool type --delay 6 --file "$F"; code=$?; rm -f "$F"; exit $code`, Math.min(120_000, 20_000 + text.length * 40));
        if (r.exitCode !== 0) throw new Error(`Typing failed: ${(r.stderr || r.stdout || "xdotool error").trim().slice(-200)}`);
      }
      return `type "${text.slice(0, 60)}"`;
    }
    case "key": {
      const keys = action.keys ?? "";
      const parts = (keys.includes("+") ? keys.split("+") : [keys]).map(normalizeKey);
      if (parts.length === 0 || parts.some((k) => !/^[A-Za-z0-9_]+$/.test(k))) throw new Error(`Unknown key "${keys}".`);
      if (local) await d.press(parts.length > 1 ? parts : parts[0]); else await xdo(sandbox, `key --clearmodifiers ${parts.join("+")}`);
      return `press ${keys}`;
    }
    case "scroll": {
      const direction = action.direction === "up" ? "up" : "down";
      const amount = Math.min(30, Math.max(1, Math.round(Number.isFinite(Number(action.amount)) ? Number(action.amount) : 3)));
      if (local) await d.scroll(direction, amount); else await xdo(sandbox, `click --repeat ${amount} --delay 40 ${direction === "up" ? 4 : 5}`);
      return `scroll ${direction}`;
    }
    case "wait": {
      const seconds = Math.min(Math.max(Number.isFinite(Number(action.seconds)) ? Number(action.seconds) : 2, 1), 5);
      await sleep(seconds * 1000);
      return `wait ${seconds}s`;
    }
    case "open_url": {
      const url = normalizeUrl(action.url ?? "");
      await openUrl(sandbox, url);
      await sleep(1200); // smart wait: the next screenshot/step re-checks; no fixed 4s page wait
      return `open ${url}`;
    }
    case "search": {
      const q = (action.query ?? "").trim();
      if (!q) throw new Error("search needs a query.");
      await openUrl(sandbox, `https://duckduckgo.com/?q=${encodeURIComponent(q)}`);
      await sleep(1200);
      return `search "${q.slice(0, 80)}"`;
    }
    case "launch": {
      // There is only the browser. "launch" is kept so older callers still work: every app name opens the browser.
      if (local) await exec(sandbox, `DISPLAY=:0 nohup ${CHROME_CMD} >/dev/null 2>&1 &`, 15_000); else await startOnDesktop(sandbox, CHROME_CMD);
      await sleep(1000);
      return "browser";
    }
    default:
      throw new Error(`Unknown action type "${action.type}".`);
  }
}