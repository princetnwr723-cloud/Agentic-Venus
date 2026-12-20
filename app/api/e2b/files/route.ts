import { NextResponse } from "next/server";
import { connect, exec } from "@/lib/e2b-server";
import { listBrowserFiles, typeIntoBrowser } from "@/lib/browser-profile";
import { writeBinary } from "@/lib/sandbox-core";
import { readBody, requestStatus } from "@/lib/request";
import { cleanFileName, uploadChunkScript } from "@/lib/cloud-browser-core";

export const runtime = "nodejs";
export const maxDuration = 60;

// The browser's file box (Downloads / Documents) and typing from a phone. Big files move in 2 MB
// chunks (put-chunk / get-chunk): uploads up to 25 MB, downloads up to 50 MB. Limits keep in sync
// with components/dashboard/pc/api.ts and app/api/e2b/fs.
const HOME = "/home/user";
const MAX_GET = 50 * 1024 * 1024;
const MAX_PUT = 25 * 1024 * 1024;
const CHUNK = 2 * 1024 * 1024;
const DIRS = ["Downloads", "Documents"] as const;
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

const safeName = (name: string): string => cleanFileName(name);
/** A file in Downloads/Documents or one subfolder of it (the list shows those too). */
function safeRel(name: string): string {
  const parts = String(name ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  // Preserve the real name (unicode and all); only traversal/hidden parts are refused.
  // The shell guard below still checks the resolved path stays in the folder.
  if (!parts.length || parts.length > 2 || parts.some((x) => x === ".." || x === "." || x.startsWith(".") || x.includes("\0") || x.length > 255)) throw new Error("Bad file name.");
  return parts.join("/");
}
function safeDir(dir: string): (typeof DIRS)[number] {
  if (!(DIRS as readonly string[]).includes(dir)) throw new Error("Bad folder.");
  return dir as (typeof DIRS)[number];
}
const intIn = (v: unknown, min: number, max: number, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(what);
  return n;
};
/** Shell guard: the real path (symlinks resolved) must stay inside that Downloads/Documents folder. */
const insideDir = (dir: string, p: string) =>
  `P=$(realpath -m ${q(p)}); case "$P" in ${HOME}/${dir}|${HOME}/${dir}/*) ;; *) echo "outside" >&2; exit 9;; esac;`;

type Sb = Awaited<ReturnType<typeof connect>>;

/** One upload chunk into Downloads: appended to a hidden temp file, renamed into place on the final chunk. */
async function putChunk(sb: Sb, name: string, uploadId: string, offset: number, total: number, bytes: Buffer) {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(uploadId)) throw new Error("Bad upload id.");
  if (bytes.length > CHUNK) throw new Error("Upload chunk is too big.");
  if (offset + bytes.length > total) throw new Error("The upload got out of sync. Try again.");
  const dirAbs = `${HOME}/Downloads`;
  const tempName = `.${name}.venus-upload-${uploadId}`;
  const prep = await exec(sb, `${insideDir("Downloads", dirAbs)} mkdir -p "$P" || exit 3`, 10_000);
  if (prep.exitCode !== 0) throw new Error("Could not use the Downloads folder.");
  await writeBinary(sb, `${dirAbs}/${tempName}.part`, bytes);
  const app = await exec(
    sb,
    uploadChunkScript({ guard: insideDir("Downloads", dirAbs), name, tempName, offset, total, chunkLength: bytes.length }),
    20_000,
  );
  if (app.exitCode === 7) throw new Error("The upload got out of sync. Try again.");
  if (app.exitCode !== 0) throw new Error("Could not save the file in the computer.");
  return { ok: true, name, received: offset + bytes.length, done: offset + bytes.length >= total };
}

export async function POST(req: Request) {
  try {
    // A 2 MB chunk is ~2.8 MB of base64 in JSON, above the default 2 MB body cap.
    const body = await readBody(req, { maxBytes: 4 * 1024 * 1024 });
    const sandboxId = String(body.sandboxId || "");
    if (!sandboxId) return NextResponse.json({ error: "Missing sandbox id." }, { status: 400 });
    const sb = await connect(String(body.apiKey || ""), sandboxId);
    switch (String(body.action || "")) {
      case "list":
        return NextResponse.json({ files: await listBrowserFiles(sb) });
      case "get":
      case "get-chunk": {
        const dir = safeDir(String(body.dir || ""));
        const name = safeRel(String(body.name || ""));
        const p = `${HOME}/${dir}/${name}`;
        const s = await exec(sb, `${insideDir(dir, p)} [ -f "$P" ] && stat -c %s "$P" || echo -1`, 8_000);
        const size = parseInt(s.stdout.trim(), 10);
        if (!(size >= 0)) throw new Error("File not found.");
        if (size > MAX_GET) throw new Error("This file is bigger than 50 MB. Ask the agent to upload it to a link instead.");
        if (body.action === "get") {
          const d = await exec(sb, `${insideDir(dir, p)} base64 -w0 "$P"`, 30_000);
          return NextResponse.json({ name, size, data: d.stdout.trim() });
        }
        const offset = intIn(body.offset, 0, MAX_GET, "Bad download offset.");
        const length = intIn(body.length, 1, CHUNK, "Bad download chunk size.");
        if (offset > size) throw new Error("The download got out of sync. Try again.");
        const d = await exec(sb, `${insideDir(dir, p)} tail -c +${offset + 1} "$P" | head -c ${length} | base64 -w0`, 30_000);
        if (d.exitCode !== 0) throw new Error("File not found.");
        return NextResponse.json({ name, size, offset, data: d.stdout.trim(), done: offset + length >= size });
      }
      case "put": {
        const name = safeName(String(body.name || ""));
        const bytes = Buffer.from(String(body.data || ""), "base64");
        if (bytes.length > MAX_PUT) throw new Error("Files up to 25 MB can be uploaded here.");
        const uploadId = "put" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        return NextResponse.json(await putChunk(sb, name, uploadId, 0, bytes.length, bytes));
      }
      case "put-chunk": {
        const name = safeName(String(body.name || ""));
        const total = intIn(body.total, 0, MAX_PUT, "Files up to 25 MB can be uploaded here.");
        const offset = intIn(body.offset, 0, MAX_PUT, "Bad upload offset.");
        const bytes = Buffer.from(String(body.data || ""), "base64");
        return NextResponse.json(await putChunk(sb, name, String(body.uploadId || ""), offset, total, bytes));
      }
      case "type":
        await typeIntoBrowser(sb, String(body.text ?? ""), Boolean(body.enter));
        return NextResponse.json({ ok: true });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Files failed." }, { status: requestStatus(err) });
  }
}
