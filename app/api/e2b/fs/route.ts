import { NextResponse } from "next/server";
import { connect, exec } from "@/lib/e2b-server";
import { writeBinary } from "@/lib/sandbox-core";
import { readBody, requestStatus } from "@/lib/request";

export const runtime = "nodejs";
export const maxDuration = 60;

// The Files and Changes tabs: this chat's computer, its home folder only. Hidden folders (the browser's profile and so on) are never shown.
const HOME = "/home/user";
const MAX_GET = 8 * 1024 * 1024;
const MAX_PUT = 3 * 1024 * 1024;
const MAX_TEXT = 60_000;
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

function rel(input: unknown): string {
  const parts = String(input ?? "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === "." || p.startsWith(".") || p.includes("\0"))) throw new Error("That path is not allowed.");
  return parts.join("/").slice(0, 400);
}
const abs = (r: string) => (r ? `${HOME}/${r}` : HOME);
/** Shell guard: the real path (symlinks resolved) must stay inside the home folder. */
const inside = (p: string) => `P=$(realpath -m ${q(p)}); case "$P" in ${HOME}|${HOME}/*) ;; *) echo "outside" >&2; exit 9;; esac;`;
const cleanName = (n: string) => {
  const s = String(n ?? "").split(/[\\/]/).pop()!.replace(/[^\w.\- ()\[\]]/g, "_").replace(/^\.+/, "").slice(0, 120);
  if (!s) throw new Error("Bad file name.");
  return s;
};

export async function POST(req: Request) {
  try {
    const b = await readBody(req);
    const sandboxId = String(b.sandboxId || "");
    if (!sandboxId) return NextResponse.json({ error: "Missing computer." }, { status: 400 });
    const sb = await connect(String(b.apiKey || ""), sandboxId);
    const action = String(b.action || "");

    if (action === "list") {
      const r = rel(b.path);
      const hide = r ? "" : " ! -name venus-newtab ! -name snap";
      const out = await exec(sb, `${inside(abs(r))} [ -d "$P" ] || { echo "Folder not found." >&2; exit 3; }; cd "$P" && find . -mindepth 1 -maxdepth 1 ! -name '.*' ! -name node_modules${hide} -printf '%y\\t%f\\t%s\\t%T@\\n' | head -500`, 15_000);
      if (out.exitCode !== 0) throw new Error(out.stderr.trim() || "Could not open the folder.");
      const items = out.stdout.split("\n").filter(Boolean).map((l) => {
        const [t, name, size, at] = l.split("\t");
        return { dir: t === "d", name, size: Number(size) || 0, at: Math.round((Number(at) || 0) * 1000) };
      });
      items.sort((a, c) => Number(c.dir) - Number(a.dir) || a.name.localeCompare(c.name));
      return NextResponse.json({ path: r, items });
    }

    if (action === "read") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      const out = await exec(sb, `${inside(abs(r))} [ -f "$P" ] || exit 3; S=$(stat -c %s "$P"); if [ "$S" -eq 0 ] || grep -Iq . "$P"; then echo "text $S"; head -c ${MAX_TEXT} "$P"; else echo "binary $S"; fi`, 15_000);
      if (out.exitCode !== 0) throw new Error("File not found.");
      const nl = out.stdout.indexOf("\n");
      const head = (nl < 0 ? out.stdout : out.stdout.slice(0, nl)).trim().split(" ");
      return NextResponse.json({ kind: head[0] === "text" ? "text" : "binary", size: Number(head[1]) || 0, text: head[0] === "text" ? (nl < 0 ? "" : out.stdout.slice(nl + 1)) : "" });
    }

    if (action === "get") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file.");
      const s = await exec(sb, `${inside(abs(r))} [ -f "$P" ] && stat -c %s "$P" || echo -1`, 8_000);
      const size = parseInt(s.stdout.trim(), 10);
      if (!(size >= 0)) throw new Error("File not found.");
      if (size > MAX_GET) throw new Error("This file is bigger than 8 MB. Ask the agent to upload it to a link instead.");
      const d = await exec(sb, `${inside(abs(r))} base64 -w0 "$P"`, 30_000);
      return NextResponse.json({ name: r.split("/").pop(), data: d.stdout.trim() });
    }

    if (action === "put") {
      const dir = rel(b.path);
      const name = cleanName(String(b.name || ""));
      const bytes = Buffer.from(String(b.data || ""), "base64");
      if (bytes.length > MAX_PUT) throw new Error("Files up to 3 MB can be uploaded here.");
      const m = await exec(sb, `${inside(abs(dir))} mkdir -p "$P"`, 8_000);
      if (m.exitCode !== 0) throw new Error("Could not use that folder.");
      await writeBinary(sb, `${abs(dir)}/${name}`, bytes);
      return NextResponse.json({ ok: true, name });
    }

    if (action === "mkdir") {
      const r = rel(b.path);
      if (!r) throw new Error("Give the folder a name.");
      const m = await exec(sb, `${inside(abs(r))} mkdir -p "$P"`, 8_000);
      if (m.exitCode !== 0) throw new Error("Could not create the folder.");
      return NextResponse.json({ ok: true });
    }

    if (action === "delete") {
      const r = rel(b.path);
      if (!r) throw new Error("Pick a file or folder.");
      const m = await exec(sb, `${inside(abs(r))} rm -rf -- "$P"`, 15_000);
      if (m.exitCode !== 0) throw new Error("Could not delete it.");
      return NextResponse.json({ ok: true });
    }

    if (action === "changes") {
      const recent = await exec(
        sb,
        `cd ${HOME} && find . -type f -mmin -1440 ! -path '*/.*' ! -path '*/node_modules/*' ! -path './venus-newtab/*' ! -path './snap/*' -printf '%P\\t%s\\t%T@\\n' 2>/dev/null | head -400`,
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
        `${inside(abs(r))} [ -f "$P" ] || exit 3; D=$(dirname "$P"); T=$(git -C "$D" rev-parse --show-toplevel 2>/dev/null); if [ -n "$T" ]; then X=$(git -C "$T" diff HEAD -- "$P" 2>/dev/null | head -c ${MAX_TEXT}); if [ -n "$X" ]; then echo "diff"; echo "$X"; exit 0; fi; fi; if grep -Iq . "$P"; then echo "text"; head -c ${MAX_TEXT} "$P"; else echo "binary"; fi`,
        20_000,
      );
      if (out.exitCode !== 0) throw new Error("File not found.");
      const nl = out.stdout.indexOf("\n");
      const kind = (nl < 0 ? out.stdout : out.stdout.slice(0, nl)).trim();
      return NextResponse.json({ kind, text: nl < 0 ? "" : out.stdout.slice(nl + 1) });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Files failed." }, { status: requestStatus(err) });
  }
}
