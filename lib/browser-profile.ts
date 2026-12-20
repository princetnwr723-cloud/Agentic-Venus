// Server-only. Two small jobs for the browser sandbox:
//  1) an ENCRYPTED backup of the Chrome profile (logins, cookies, extensions) so they survive a deleted or expired sandbox;
//  2) the file box: list / download / upload files in the sandbox's Downloads and Documents folders.
// The profile is sealed with the same AES-256-GCM key as the vault, bound to (user, chat). Nothing is stored in plain text.
import { connect, exec } from "@/lib/e2b-server";
import { writeBinary } from "@/lib/sandbox-core";
import { createSignedDownload, createSignedUpload } from "@/lib/supabase-server";
import { loadKeys, seal, unseal, writeKey } from "@/lib/vault-crypto";
import { cleanFileName } from "@/lib/cloud-browser-core";

type Sb = Awaited<ReturnType<typeof connect>>;
const clean = (s: string) => String(s ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
const profilePath = (uid: string, chat: string) => `${clean(uid)}/pc-recovery/${clean(chat)}/chrome-profile.json`;
const aadName = (chat: string) => `chrome-profile:${clean(chat)}`;
const MAX_PROFILE_B64 = 4_000_000;

/** The chat id inside a recovery path like "<uid>/pc-recovery/<chat>/latest.tgz". */
export function chatOfRecoveryPath(path: string): string {
  return /\/pc-recovery\/([A-Za-z0-9_-]{1,80})\//.exec(path)?.[1] ?? "";
}

// Only what keeps a person signed in and their extensions: cookies, saved logins, form data, settings, extensions. No cache, no history.
// Include the SQLite -wal/-shm sidecars: Chrome is usually RUNNING during backup, and
// recent cookies/logins live in the WAL until checkpoint. Backing up only the main db
// file silently restored stale (or missing) logins.
const PROFILE_TAR =
  "cd /home/user/.chrome-agent 2>/dev/null && tar -czf /tmp/chrome-profile.tgz --ignore-failed-read 'Local State' Default/Cookies Default/Cookies-journal Default/Cookies-wal Default/Cookies-shm " +
  "'Default/Login Data' 'Default/Login Data-journal' 'Default/Login Data-wal' 'Default/Login Data-shm' 'Default/Login Data For Account' 'Default/Login Data For Account-journal' 'Default/Login Data For Account-wal' 'Default/Login Data For Account-shm' 'Default/Web Data' 'Default/Web Data-journal' 'Default/Web Data-wal' 'Default/Web Data-shm' Default/Preferences 'Default/Secure Preferences' " +
  "Default/Extensions 'Default/Local Extension Settings' 'Default/Extension State' 'Default/Sync Data' 2>/dev/null";

export async function backupBrowserProfile(apiKey: string, sandboxId: string, uid: string, chatId: string): Promise<boolean> {
  const sb = await connect(apiKey, sandboxId);
  const r = await exec(sb, `${PROFILE_TAR}; [ -s /tmp/chrome-profile.tgz ] && base64 -w0 /tmp/chrome-profile.tgz`, 25_000);
  const b64 = r.stdout.trim();
  if (!b64 || b64.length > MAX_PROFILE_B64) return false;
  const sealed = seal(b64, clean(uid), aadName(chatId), writeKey());
  const url = await createSignedUpload(profilePath(uid, chatId));
  const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json", "x-upsert": "true" }, body: JSON.stringify(sealed) });
  return res.ok;
}

export async function restoreBrowserProfile(sb: Sb, uid: string, chatId: string): Promise<boolean> {
  const url = await createSignedDownload(profilePath(uid, chatId), 600);
  const res = await fetch(url);
  if (!res.ok) return false;
  const sealed = (await res.json()) as { iv: string; ct: string; tag: string };
  const { plain } = unseal(sealed, clean(uid), aadName(chatId), loadKeys().all);
  await writeBinary(sb, "/tmp/chrome-profile.tgz", Buffer.from(plain, "base64"));
  // The watchdog waits while the lock exists, so Chrome is not relaunched on top of the half-restored profile.
  const x = await exec(
    sb,
    // Bracketed pattern: plain pkill -f 'remote-debugging-port=9222' also matches this
    // shell's own command line and killed the restore before it extracted anything.
    "touch /tmp/chrome-restart.lock; pkill -f '[r]emote-debugging-port=9222'; sleep 1; mkdir -p /home/user/.chrome-agent && tar -tzf /tmp/chrome-profile.tgz >/dev/null && tar -xzf /tmp/chrome-profile.tgz -C /home/user/.chrome-agent; C=$?; rm -f /tmp/chrome-profile.tgz /tmp/chrome-restart.lock; [ $C -eq 0 ] && echo restored",
    30_000
  );
  return x.stdout.includes("restored");
}

// ---------------- file box ----------------
export type BoxFile = { dir: "Downloads" | "Documents"; name: string; size: number; at: number };
const DIRS = ["Downloads", "Documents"] as const;
const MAX_GET = 8 * 1024 * 1024;
const MAX_PUT = 3 * 1024 * 1024;

const safeName = (name: string): string => cleanFileName(name);
function safeDir(dir: string): "Downloads" | "Documents" {
  if (!(DIRS as readonly string[]).includes(dir)) throw new Error("Bad folder.");
  return dir as "Downloads" | "Documents";
}

export async function listBrowserFiles(sb: Sb): Promise<BoxFile[]> {
  // %P keeps the subfolder (Downloads/sub/file.txt): with only the basename (%f) the
  // download looked for Downloads/file.txt and fetched a different file, or none.
  const r = await exec(sb, `cd /home/user && for d in Downloads Documents; do [ -d $d ] && find $d -maxdepth 2 -type f ! -name '*.crdownload' ! -name '.*' -printf "$d\\t%P\\t%s\\t%T@\\n"; done | sort -t$'\\t' -k4 -nr | head -200`, 15_000);
  return r.stdout.split("\n").filter(Boolean).map((l) => {
    const [dir, name, size, at] = l.split("\t");
    return { dir: dir as BoxFile["dir"], name, size: Number(size) || 0, at: Math.round((Number(at) || 0) * 1000) };
  });
}

export async function readBrowserFile(sb: Sb, dir: string, name: string): Promise<{ name: string; data: string }> {
  const d = safeDir(dir), n = safeName(name);
  const p = `/home/user/${d}/${n}`;
  const s = await exec(sb, `stat -c %s ${q(p)} 2>/dev/null || echo -1`, 8_000);
  const size = parseInt(s.stdout.trim(), 10);
  if (!(size >= 0)) throw new Error("File not found.");
  if (size > MAX_GET) throw new Error("This file is bigger than 8 MB. Ask the agent to upload it to a link instead.");
  const r = await exec(sb, `base64 -w0 ${q(p)}`, 30_000);
  return { name: n, data: r.stdout.trim() };
}

export async function putBrowserFile(sb: Sb, name: string, bytes: Buffer): Promise<string> {
  if (bytes.length > MAX_PUT) throw new Error("Files up to 3 MB can be uploaded here.");
  const n = safeName(name);
  const path = `/home/user/Downloads/${n}`;
  await writeBinary(sb, path, bytes);
  return n;
}

/** Real keyboard typing into whatever has focus in the browser (a phone keyboard cannot reach the remote view reliably). */
export async function typeIntoBrowser(sb: Sb, text: string, enter: boolean): Promise<void> {
  const t = String(text ?? "").slice(0, 2000);
  // 20ms/char x 2000 chars = 40s: the old fixed 20s timeout killed long pastes halfway
  // (and a retry typed the first half again). Faster delay + a timeout that fits.
  if (t) await exec(sb, `DISPLAY=:0 xdotool type --delay 6 --clearmodifiers -- ${q(t)}`, Math.min(55_000, 10_000 + t.length * 20));
  if (enter) await exec(sb, "DISPLAY=:0 xdotool key Return", 8_000);
}
