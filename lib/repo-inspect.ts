// Exact answers about the cloned repository. The computer counts and searches; the model only reports.
export const INSPECT_OPS = ["count_lines", "tree", "search", "read_file", "largest_files", "todos", "find_secrets", "dependencies", "history"] as const;
export type InspectOp = (typeof INSPECT_OPS)[number];
export type InspectArgs = { path?: string; query?: string; regex?: boolean; from?: number; to?: number; limit?: number };

const PY = String.raw`
import base64, json, os, re, subprocess, sys
op, a = sys.argv[1], json.loads(base64.b64decode(sys.argv[2]))
def git(*x): return subprocess.run(["git", "-c", "core.quotepath=off", *x], capture_output=True, text=True, errors="replace").stdout
sub = str(a.get("path") or "").strip().strip("/")
if sub in (".", "./"): sub = ""
every = [f for f in git("ls-files", "-co", "--exclude-standard", "-z").split("\0") if f and os.path.isfile(f) and not os.path.islink(f)]
files = [f for f in every if not sub or f == sub or f.startswith(sub + "/")]
limit = max(1, min(int(a.get("limit") or 0) or 40, 200))
out = []
def lines(f):
    with open(f, "rb") as h: b = h.read()
    if b"\0" in b[:8000]: return None
    return b.decode("utf-8", "replace").splitlines()
def done(more=""):
    t = "\n".join(out) + more
    print(t[:11000] + ("\n(cut off: narrow it with path or query)" if len(t) > 11000 else ""))
    sys.exit(0)
if sub and not files and op != "history":
    out.append("Nothing found under " + sub); done()

if op == "count_lines":
    LOCK = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "Cargo.lock", "composer.lock"}
    by, big, binary, lock = {}, [], 0, 0
    for f in files:
        ls = lines(f)
        if ls is None: binary += 1; continue
        if os.path.basename(f) in LOCK: lock += len(ls); continue
        e = os.path.splitext(f)[1].lower() or "(no extension)"
        r = by.setdefault(e, [0, 0, 0]); r[0] += 1; r[1] += len(ls); r[2] += sum(1 for x in ls if x.strip())
        big.append((len(ls), f))
    t = [sum(r[i] for r in by.values()) for i in range(3)]
    out.append(f"Exact count{' under ' + sub if sub else ''}: {t[1]} lines ({t[2]} not blank) in {t[0]} text files.")
    out.append("type | files | lines | not blank")
    out += [f"{e} | {r[0]} | {r[1]} | {r[2]}" for e, r in sorted(by.items(), key=lambda x: -x[1][1])]
    if lock: out.append(f"Not included above: {lock} lines of lock files.")
    if binary: out.append(f"Not included: {binary} binary files.")
    out.append("Longest files: " + ", ".join(f"{f} ({n})" for n, f in sorted(big, reverse=True)[:8]))
elif op == "tree":
    seen = {}
    depth = max(1, min(int(a.get("limit") or 2), 5))
    for f in files:
        parts = (f[len(sub) + 1:] if sub and f != sub else f).split("/")
        key = "/".join(parts[:depth]) + ("/" if len(parts) > depth else "")
        seen[key] = seen.get(key, 0) + 1
    out += [f"{k} ({n} files)" if k.endswith("/") else k for k, n in sorted(seen.items())]
elif op in ("search", "todos", "find_secrets"):
    if op == "search":
        q = str(a.get("query") or "")
        if not q: out.append("Give a query."); done()
        try: pats = [("", re.compile(q if a.get("regex") else re.escape(q), re.I))]
        except re.error as e: out.append("Bad regex: " + str(e)); done()
    elif op == "todos": pats = [("", re.compile(r"\b(TODO|FIXME|HACK|XXX)\b"))]
    else:
        pats = [("AWS key", re.compile(r"AKIA[0-9A-Z]{16}")), ("GitHub token", re.compile(r"gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}")),
                ("API secret key", re.compile(r"\bsk-[A-Za-z0-9_-]{32,}")), ("Google API key", re.compile(r"AIza[0-9A-Za-z_-]{35}")),
                ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")), ("Slack token", re.compile(r"xox[abprs]-[A-Za-z0-9-]{20,}"))]
    n = 0
    for f in files:
        for i, x in enumerate(lines(f) or [], 1):
            for name, p in pats:
                if p.search(x):
                    n += 1
                    # a found secret is never printed, only where it is
                    if n <= limit: out.append(f"{f}:{i}: {name}" if op == "find_secrets" else f"{f}:{i}: {x.strip()[:200]}")
    out.insert(0, f"{n} matching line(s) in {len(files)} files" + (f", showing {limit}" if n > limit else "") + ".")
elif op == "read_file":
    if sub not in every: out.append("Give the exact path of one file (see repo.tree)."); done()
    ls = lines(sub)
    if ls is None: out.append("That is a binary file."); done()
    s = max(1, int(a.get("from") or 1)); e = min(len(ls), int(a.get("to") or s + 199), s + 299)
    out.append(f"{sub}: lines {s}-{e} of {len(ls)}")
    out += [f"{i}| {ls[i - 1][:400]}" for i in range(s, e + 1)]
elif op == "largest_files":
    out += [f"{os.path.getsize(f) / 1024:.1f} KB  {f}" for f in sorted(files, key=os.path.getsize, reverse=True)[:limit]]
elif op == "dependencies":
    for f in files:
        base = os.path.basename(f)
        if base == "package.json":
            try: j = json.load(open(f, encoding="utf-8"))
            except Exception: out.append(f + ": not valid JSON"); continue
            for k in ("dependencies", "devDependencies"):
                if j.get(k): out.append(f"{f} {k} ({len(j[k])}): " + ", ".join(f"{n}@{v}" for n, v in j[k].items()))
        elif base == "requirements.txt":
            out.append(f + ": " + ", ".join(x.strip() for x in lines(f) or [] if x.strip() and not x.startswith("#")))
    if not out: out.append("No package.json or requirements.txt found.")
elif op == "history":
    out.append(git("log", f"-{limit}", "--date=short", "--pretty=%h %ad %an: %s", "--", sub or ".").strip() or "No commits.")
done()
`;

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Shell command that answers one question, run inside the repository folder. */
export function inspectScript(root: string, op: InspectOp, args: InspectArgs): string {
  const data = Buffer.from(JSON.stringify(args)).toString("base64");
  return `cd ${q(root)} 2>/dev/null && [ -d .git ] || { echo "The workspace is empty on the current computer. Clone the repository again."; exit 0; }\npython3 -c ${q(PY)} ${op} ${data}`;
}
