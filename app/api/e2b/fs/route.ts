import { NextResponse } from "next/server";
import { connect, exec } from "@/lib/e2b-server";
import { writeBinary } from "@/lib/sandbox-core";
import { readBody, requestStatus } from "@/lib/request";
import { cleanFileName, uploadChunkScript } from "@/lib/cloud-browser-core";

export const runtime = "nodejs";
export const maxDuration = 60;

// The Files and Changes tabs: this chat's computer, its home folder only. Hidden folders (the browser's profile and so on) are never shown.
// Limits/chunk size keep in sync with components/dashboard/pc/api.ts. Big files move in 2 MB chunks
// (put-chunk / get-chunk) so no single request or response carries the whole file.
const HOME = "/home/user";
const MAX_GET = 50 * 1024 * 1024;
const MAX_PUT = 25 * 1024 * 1024;
const MAX_PREVIEW = 4 * 1024 * 1024;
const CHUNK = 2 * 1024 * 1024;
const MAX_TEXT = 60_000;
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf",
};
const mimeFor = (name: string) => MIME[String(name).split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
const previewKindFor = (name: string): "image" | "pdf" | null => {
  const mime = mimeFor(name);
  return mime.startsWith("image/") ? "image" : mime === "application/pdf" ? "pdf" : null;
};

function rel(input: unknown): string {
  const parts = String(input ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === "." || p.startsWith(".") || p.includes("\0"))) throw new Error("That path is not allowed.");
  // Never silently truncate: a cut path points at a DIFFERENT file, and delete/rename
  // would then act on that other file.
  const joined = parts.join("/");
  if (joined.length > 400 || parts.some((p) => p.length > 255)) throw new Error("That path is too long.");
  return joined;
}
const abs = (r: string) => (r ? `${HOME}/${r}` : HOME);
/** Shell guard: the real path (symlinks resolved) must stay inside the home folder. */
const inside = (p: string) => `P=$(realpath -m ${q(p)}); case "$P" in ${HOME}|${HOME}/*) ;; *) echo "outside" >&2; exit 9;; esac;`;
/**
 * Like inside(), but only the PARENT folder is resolved: $P is the entry itself, so
 * deleting/renaming a symlink acts on the link, not on the file/folder it points to
 * (realpath on the full path used to delete the target's contents).
 */
const insideParent = (r: string) => {
  const parts = r.split("/");
  const base = parts.pop() ?? "";
  const parent = parts.length ? `${HOME}/${parts.join("/")}` : HOME;
  return `D=$(realpath -m ${q(parent)}); case "$D" in ${HOME}|${HOME}/*) ;; *) echo "outside" >&2; exit 9;; esac; P="$D"/${q(base)};`;
};
const cleanName = (n: string) => cleanFileName(n);
const intIn = (v: unknown, min: number, max: number, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(what);
  return n;
};

type Sb = Awaited<ReturnType<typeof connect>>;

/**
 * One upload chunk: appended to a hidden temp file next to the destination; the final chunk renames
 * it into place. `offset` must equal what is already there, so a lost/duplicated chunk fails loudly
 * instead of silently corrupting the file.
 */
async function putChunk(sb: Sb, dirRel: string, name: string, uploadId: string, offset: number, total: number, bytes: Buffer) {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(uploadId)) throw new Error("Bad upload id.");
  if (bytes.length > CHUNK) throw new Error("Upload chunk is too big.");
  if (offset + bytes.length > total) throw new Error("The upload got out of sync. Try again.");
  const tempName = `.${name}.venus-upload-${uploadId}`;
  // Guard first (the folder must really be inside home), then stage the chunk, then the
  // idempotent append: a chunk re-sent after a network drop is recognised, not doubled.
  const prep = await exec(sb, `${inside(abs(dirRel))} mkdir -p "$P" || exit 3`, 10_000);
  if (prep.exitCode !== 0) throw new Error("Could not use that folder.");
  await writeBinary(sb, `${abs(dirRel)}/${tempName}.part`, bytes);
  const app = await exec(
    sb,
    uploadChunkScript({ guard: inside(abs(dirRel)), name, tempName, offset, total, chunkLength: bytes.length }),
    20_000,
  );
  if (app.exitCode === 7) throw new Error("The upload got out of sync. Try again.");
  if (app.exitCode !== 0) throw new Error("Could not save the file in the computer.");
  return { ok: true, name, received: offset + bytes.length, done: offset + bytes.length >= total };
}

export async function POST(req: Request) {
  try {
    // A 2 MB chunk is ~2.8 MB of base64 in JSON, above the default 2 MB body cap.
    const b = await readBody(req, { maxBytes: 4 * 1024 * 1024 });
    const sandboxId = String(b.sandboxId || "");
    if (!sandboxId) return NextResponse.json({ error: "Missing computer." }, { status: 400 });
    const sb = await connect(String(b.apiKey || ""), sandboxId);
    const action = String(b.action || "");

    if (action === "list") {
      const r = rel(b.path);
      const hide = r ? "" : " ! -name venus-newtab ! -name snap";
      const out = await exec(sb, `${inside(abs(r))} [ -d "$P" ] || { echo "Folder not found." >&2; exit 3; }; cd "$P" && find . -mindepth 1 -maxdepth 1 ! -name '.*' ! -name node_modules${hide} -printf '%Y\\t%f\\t%s\\t%T@\\n' | sort -t$'\\t' -k2,2f | head -500`, 15_000);
      if (out.exitCode !== 0) throw new Error(out.stderr.trim() || "Could not open the folder.");
      const items = out.stdout.split("\n").filter(Boolean).map((l) => {
        const [t, name, size, at] = l.split("\t");
        return { dir: t === "d", name, size: Number(size) || 0, at: Math.round((Number(at) || 0) * 1000) };
      });
      items.sort((a, c) => Number(c.dir) - Number(a.dir) || a.name.localeCompare(c.name));
      return NextResponse.json({ path: r, items });
    }

    if (action === "search") {
      const query = String(b.query ?? "").trim().slice(0, 80);
      if (query.length < 2) return NextResponse.json({ items: [] });
      // Escape find -iname glob characters so the query is a plain substring match.
      const pattern = "*" + query.replace(/[\\*?[\]]/g, "\\$&") + "*";
      const out = await exec(
        sb,
        `cd ${HOME} && find . -mindepth 1 \\( -name '.*' -o -name node_modules -o -name venus-newtab -o -name snap \\) -prune -o -iname ${q(pattern)} -printf '%Y\\t%P\\t%s\\t%T@\\n' 2>/dev/null | sort -t$'\\t' -k2,2f | head -100`,
        20_000,
      );
      const items = out.stdout.split("\n").filter(Boolean).map((l) => {
        const [t, path, size, at] = l.split("\t");
        return { dir: t === "d", path, name: path.split("/").pop() ?? path, size: Number(size) || 0, at: Math.round((Number(at) || 0) * 1000) };
      }).filter((it) => it.path && !it.path.split("/").some((p) => p.startsWith(".")));
      items.sort((a, c) => Number(c.dir) - Number(a.dir) || a.path.localeCompare(c.path));
      return NextResponse.json({ items: items.slice(0, 100) });
    }

    if (action === "read") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      const name = r.split("/").pop() ?? r;
      const kind = previewKindFor(name);
      const s = await exec(sb, `${inside(abs(r))} [ -f "$P" ] && stat -c %s "$P" || echo -1`, 8_000);
      const size = parseInt(s.stdout.trim(), 10);
      if (!(size >= 0)) throw new Error("File not found.");
      if (kind) {
        if (size > MAX_PREVIEW) return NextResponse.json({ kind: "binary", size, mime: mimeFor(name), previewTooBig: true, text: "" });
        const d = await exec(sb, `${inside(abs(r))} base64 -w0 "$P"`, 30_000);
        if (d.exitCode !== 0) throw new Error("File not found.");
        // The file grew between the size check and the read: do not ship an oversized preview.
        if (d.stdout.trim().length > Math.ceil(MAX_PREVIEW / 3) * 4) return NextResponse.json({ kind: "binary", size, mime: mimeFor(name), previewTooBig: true, text: "" });
        return NextResponse.json({ kind, size, mime: mimeFor(name), data: d.stdout.trim(), text: "" });
      }
      const out = await exec(sb, `${inside(abs(r))} [ -f "$P" ] || exit 3; if [ ${size} -eq 0 ] || grep -Iq . "$P"; then echo "text"; head -c ${MAX_TEXT} "$P"; else echo "binary"; fi`, 15_000);
      if (out.exitCode !== 0) throw new Error("File not found.");
      const nl = out.stdout.indexOf("\n");
      const head = (nl < 0 ? out.stdout : out.stdout.slice(0, nl)).trim();
      return NextResponse.json({ kind: head === "text" ? "text" : "binary", size, mime: mimeFor(name), text: head === "text" ? (nl < 0 ? "" : out.stdout.slice(nl + 1)) : "" });
    }

    if (action === "get" || action === "get-chunk") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      const s = await exec(sb, `${inside(abs(r))} [ -f "$P" ] && stat -c %s "$P" || echo -1`, 8_000);
      const size = parseInt(s.stdout.trim(), 10);
      if (!(size >= 0)) throw new Error("File not found.");
      if (size > MAX_GET) throw new Error("This file is bigger than 50 MB. Ask the agent to upload it to a link instead.");
      const name = r.split("/").pop();
      if (action === "get") {
        const d = await exec(sb, `${inside(abs(r))} base64 -w0 "$P"`, 30_000);
        return NextResponse.json({ name, size, data: d.stdout.trim() });
      }
      const offset = intIn(b.offset, 0, MAX_GET, "Bad download offset.");
      const length = intIn(b.length, 1, CHUNK, "Bad download chunk size.");
      if (offset > size) throw new Error("The download got out of sync. Try again.");
      const d = await exec(sb, `${inside(abs(r))} tail -c +${offset + 1} "$P" | head -c ${length} | base64 -w0`, 30_000);
      if (d.exitCode !== 0) throw new Error("File not found.");
      return NextResponse.json({ name, size, offset, data: d.stdout.trim(), done: offset + length >= size });
    }

    if (action === "put") {
      const dir = rel(b.path);
      const name = cleanName(String(b.name || ""));
      const bytes = Buffer.from(String(b.data || ""), "base64");
      if (bytes.length > MAX_PUT) throw new Error("Files up to 25 MB can be uploaded here.");
      // Same temp-file + rename as chunked upload: writing straight to the destination
      // followed a symlink there and overwrote whatever it pointed at.
      const uploadId = "put" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      return NextResponse.json(await putChunk(sb, dir, name, uploadId, 0, bytes.length, bytes));
    }

    if (action === "put-chunk") {
      const dir = rel(b.path);
      const name = cleanName(String(b.name || ""));
      const total = intIn(b.total, 0, MAX_PUT, "Files up to 25 MB can be uploaded here.");
      const offset = intIn(b.offset, 0, MAX_PUT, "Bad upload offset.");
      const bytes = Buffer.from(String(b.data || ""), "base64");
      return NextResponse.json(await putChunk(sb, dir, name, String(b.uploadId || ""), offset, total, bytes));
    }

    if (action === "rename") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file or folder.");
      if (/[\\/]/.test(String(b.name || ""))) throw new Error("Use a name, not a path.");
      const name = cleanName(String(b.name || ""));
      if (name === r.split("/").pop()) return NextResponse.json({ ok: true, name });
      const out = await exec(
        sb,
        // insideParent: renaming a symlink renames the link. A broken symlink still counts
        // as existing (both as source and as a destination that needs confirmation), and a
        // confirmed replace really replaces: plain mv onto an existing folder used to move
        // the file INSIDE that folder under its old name instead of renaming it.
        `${insideParent(r)} SRC="$P"; { [ -e "$SRC" ] || [ -L "$SRC" ]; } || { echo "File not found." >&2; exit 3; }; DST="$D"/${q(name)}; if { [ -e "$DST" ] || [ -L "$DST" ]; } && [ ${b.overwrite ? 1 : 0} -ne 1 ]; then echo "A file with that name already exists." >&2; exit 4; fi; if [ ${b.overwrite ? 1 : 0} -eq 1 ]; then rm -rf -- "$DST"; fi; mv -- "$SRC" "$DST"`,
        15_000,
      );
      if (out.exitCode === 4) return NextResponse.json({ error: "A file with that name already exists.", exists: true }, { status: 409 });
      if (out.exitCode !== 0) throw new Error(out.stderr.trim() || "Could not rename it.");
      return NextResponse.json({ ok: true, name });
    }

    if (action === "mkdir") {
      const r = rel(b.path);
      if (!r) throw new Error("Give the folder a name.");
      const m = await exec(sb, `${inside(abs(r))} if [ -e "$P" ] && [ ! -d "$P" ]; then echo "A file with that name already exists." >&2; exit 4; fi; mkdir -p "$P"`, 8_000);
      if (m.exitCode !== 0) throw new Error(m.stderr.trim() || "Could not create the folder.");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file or folder.");
      const m = await exec(sb, `${insideParent(r)} rm -rf -- "$P"`, 15_000);
      if (m.exitCode !== 0) throw new Error("Could not delete it.");
      return NextResponse.json({ ok: true });
    }

    if (action === "changes") {
      const recent = await exec(
        sb,
        `cd ${HOME} && find . -type f -mmin -1440 ! -path '*/.*' ! -path '*/node_modules/*' ! -path './venus-newtab/*' ! -path './snap/*' -printf '%P\\t%s\\t%T@\\n' 2>/dev/null | sort -t$'\\t' -k3,3nr | head -400`,
        20_000,
      );
      const files = recent.stdout.split("\n").filter(Boolean).map((l) => {
        const [path, size, at] = l.split("\t");
        return { path, size: Number(size) || 0, at: Math.round((Number(at) || 0) * 1000) };
      }).sort((x, y) => y.at - x.at).slice(0, 150);
      const git = await exec(
        sb,
        `cd ${HOME} && for d in $(find . -maxdepth 3 -name .git -type d ! -path '*/node_modules/*' 2>/dev/null | head -5); do r=$(dirname "$d"); echo "@@REPO $r"; git -C "$r" status --porcelain 2>/dev/null | head -200; done`,
        25_000,
      ).catch(() => ({ stdout: "" }));
      const repos: Array<{ repo: string; items: Array<{ code: string; path: string }> }> = [];
      for (const line of git.stdout.split("\n")) {
        if (line.startsWith("@@REPO ")) repos.push({ repo: line.slice(7).replace(/^\.\/?/, "") || ".", items: [] });
        else if (line.trim() && repos.length) repos[repos.length - 1].items.push({ code: line.slice(0, 2).trim() || "M", path: line.slice(3) });
      }
      return NextResponse.json({ files, repos });
    }

    if (action === "diff") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      const out = await exec(
        sb,
        // A deleted file has no [ -f ] but still has a git diff: show that instead of "not found".
        `${inside(abs(r))} D=$(dirname "$P"); T=$(git -C "$D" rev-parse --show-toplevel 2>/dev/null); if [ -n "$T" ]; then X=$(git -C "$T" diff HEAD -- "$P" 2>/dev/null | head -c ${MAX_TEXT}); if [ -n "$X" ]; then echo "diff"; echo "$X"; exit 0; fi; fi; [ -f "$P" ] || exit 3; if grep -Iq . "$P"; then echo "text"; head -c ${MAX_TEXT} "$P"; else echo "binary"; fi`,
        20_000,
      );
      if (out.exitCode !== 0) throw new Error("File not found.");
      const nl = out.stdout.indexOf("\n");
      const kind = (nl < 0 ? out.stdout : out.stdout.slice(0, nl)).trim();
      return NextResponse.json({ kind, text: nl < 0 ? "" : out.stdout.slice(nl + 1) });
    }

    if (action === "revert") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      // Same repo-root resolution as "diff". A file in HEAD goes back to the committed version;
      // a new/untracked file is only deleted when the caller explicitly confirmed that.
      const out = await exec(
        sb,
        `${inside(abs(r))} D=$(dirname "$P"); T=$(git -C "$D" rev-parse --show-toplevel 2>/dev/null); [ -n "$T" ] || { echo "This file is not in a project (git repo), so it cannot be reverted." >&2; exit 3; }; case "$T" in ${HOME}|${HOME}/*) ;; *) exit 9;; esac; RP=\${P#"$T"/}; [ "$RP" != "$P" ] || exit 9; if git -C "$T" cat-file -e "HEAD:$RP" 2>/dev/null; then git -C "$T" checkout HEAD -- "$P" || exit 6; echo reverted; elif [ ${b.deleteUntracked ? 1 : 0} -eq 1 ]; then git -C "$T" rm -f --cached --ignore-unmatch -- "$P" >/dev/null 2>&1; rm -rf -- "$P"; echo deleted; else echo "This file is new (not in git yet). Confirm deleting it to revert." >&2; exit 5; fi`,
        20_000,
      );
      if (out.exitCode !== 0) throw new Error(out.stderr.trim() || "Could not revert it.");
      return NextResponse.json({ ok: true, mode: out.stdout.trim() });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Files failed." }, { status: requestStatus(err) });
  }
}
