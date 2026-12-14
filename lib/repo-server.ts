// Server-only. Clone a GitHub repository into the chat's Venus Apps workspace, edit files there, push all changes back.
// The GitHub token is only passed to git for a single command (http.extraheader): it is never written into .git/config.
import { inspectScript, type InspectArgs, type InspectOp } from "@/lib/repo-inspect";
import { getAdminDb } from "@/lib/firebase-admin";
import { connect, createSandbox, exec, GONE_PREFIX } from "@/lib/e2b-server";
import { writeBinary } from "@/lib/sandbox-core";
import { resolveValue } from "@/lib/vault";
import { resolveConnectorsSafe } from "@/lib/tools/connectors";
import { unpack } from "@/lib/tools/catalog";
import { q, resolvePath, wsRoot, type Sb } from "@/lib/sandbox-core";
import { parseRepo, validBranch } from "@/lib/repo-parse";
import { pickE2bKeyFor } from "@/lib/e2b-key-server";
import { checkTestCommand, detectTestCommand, ffmpegScript, prBody, prTitle, verdictOf, videoLines, type ProjectFiles, type TestRun } from "@/lib/pr-proof-core";
import { createSignedDownload, createSignedUpload } from "@/lib/supabase-server";

export type RepoInfo = { owner: string; name: string; branch: string; at: number };

const ID = /^[A-Za-z0-9_-]{4,160}$/;
const userRef = (uid: string) => getAdminDb().collection("users").doc(uid);
const chatRef = (uid: string, chatId: string) => userRef(uid).collection("chats").doc(chatId);
const bash = (sb: Sb, script: string, ms = 30_000) => exec(sb, `bash -c ${q(script)}`, ms);
const kv = (out: string, key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(out)?.[1]?.trim() ?? "";
const scrub = (s: string, b64: string) => (b64 ? s.split(b64).join("***") : s).replace(/AUTHORIZATION: basic \S+/gi, "AUTHORIZATION: basic ***");
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

export async function repoInfo(uid: string, chatId: string): Promise<RepoInfo | null> {
  if (!ID.test(chatId)) return null;
  const d = (await chatRef(uid, chatId).get()).data() as { repo?: RepoInfo } | undefined;
  return d?.repo?.owner && d.repo.name ? d.repo : null;
}
async function requireRepo(uid: string, chatId: string): Promise<RepoInfo> {
  const r = await repoInfo(uid, chatId);
  if (!r) throw new Error("No repository is cloned in this workspace yet. Clone one first (/clone owner/name).");
  return r;
}

/** The coding computer of this chat (slot "code", the same one Venus Apps uses). Created if the chat has none yet. */
export async function codeSandboxFor(uid: string, chatId: string): Promise<{ sb: Sb; sandboxId: string }> {
  if (!ID.test(chatId)) throw new Error("Bad chat id.");
  const user = userRef(uid);
  const udata = (await user.get()).data() as { e2bKey?: string } | undefined;
  const key = await pickE2bKeyFor(uid, udata?.e2bKey ? await resolveValue(uid, udata.e2bKey) : "");
  const cref = chatRef(uid, chatId);
  const cd = ((await cref.get()).data() ?? {}) as { computers?: Record<string, string> };
  let sid = cd.computers?.code || "";
  const fresh = async () => {
    const c = await createSandbox(key, { provision: false });
    await cref.update({ "computers.code": c.sandboxId });
    return c.sandboxId;
  };
  if (!sid) sid = await fresh();
  try {
    return { sb: await connect(key, sid), sandboxId: sid };
  } catch (e) {
    if (!(e instanceof Error) || !e.message.startsWith(GONE_PREFIX)) throw e;
    sid = await fresh();
    return { sb: await connect(key, sid), sandboxId: sid };
  }
}

/** Token of the GitHub connector of this chat (plugin token first, then GitHub OAuth). Empty string = public access only. */
export async function githubTokenFor(uid: string, chatId: string): Promise<string> {
  const snap = await chatRef(uid, chatId).get();
  const stored: Record<string, string> = {};
  for (const [k, v] of Object.entries(((snap.data() as { connectors?: Record<string, unknown> } | undefined)?.connectors) ?? {})) if (typeof v === "string") stored[k] = v;
  const { connectors } = await resolveConnectorsSafe(uid, stored);
  const plugin = connectors.github ? unpack(connectors.github)[0] : "";
  if (plugin) return plugin;
  const o = connectors["oauth:github_oauth"];
  if (o) { try { const j = JSON.parse(o) as { access?: string }; if (j.access) return j.access; } catch { return o; } }
  return "";
}

// ---------------- clone ----------------
export async function runClone(uid: string, chatId: string, o: { repo: string; branch?: string; full?: boolean }) {
  const ref = parseRepo(o.repo);
  if (!ref) throw new Error("Give the repository as owner/name or a github.com link.");
  const branch = (o.branch || ref.branch || "").trim();
  if (branch && !validBranch(branch)) throw new Error("That branch name is not valid.");
  const token = await githubTokenFor(uid, chatId);
  const { sb } = await codeSandboxFor(uid, chatId);
  const root = wsRoot(chatId);
  const url = `https://github.com/${ref.owner}/${ref.name}.git`;
  const b64 = token ? Buffer.from(`x-access-token:${token}`).toString("base64") : "";
  const depth = o.full ? "" : "--depth 1";
  const br = branch ? `--branch ${q(branch)} --single-branch` : "";

  const script = `
export GIT_TERMINAL_PROMPT=0
export GHB64=${q(b64)}
command -v git >/dev/null 2>&1 || sudo apt-get install -y git >/dev/null 2>&1
GA=()
if [ -n "$GHB64" ]; then GA=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $GHB64"); fi
ROOT=${q(root)}
URL=${q(url)}
BR=${q(branch)}
mkdir -p "$(dirname "$ROOT")"
BACKUP=""
MODE=clone
if [ -d "$ROOT/.git" ] && [ "$(git -C "$ROOT" remote get-url origin 2>/dev/null)" = "$URL" ]; then
  MODE=update
  if [ -n "$BR" ]; then
    git -C "$ROOT" "\${GA[@]}" fetch origin "+refs/heads/$BR:refs/remotes/origin/$BR" 2>&1 | tail -n 3
    git -C "$ROOT" checkout -B "$BR" "origin/$BR" 2>&1 | tail -n 3
  else
    git -C "$ROOT" "\${GA[@]}" pull --ff-only 2>&1 | tail -n 3
  fi
else
  if [ -n "$(ls -A "$ROOT" 2>/dev/null)" ]; then BACKUP="$ROOT.old-$(date +%s)"; mv "$ROOT" "$BACKUP"; fi
  rm -rf "$ROOT"
  git "\${GA[@]}" clone ${depth} ${br} "$URL" "$ROOT" 2>&1 | tail -n 4
  if [ ! -d "$ROOT/.git" ]; then
    if [ -n "$BACKUP" ]; then mv "$BACKUP" "$ROOT"; fi
    echo "RESULT=FAILED"
    exit 0
  fi
fi
cd "$ROOT"
git config user.name "Venus Apps"
git config user.email "venus@users.noreply.github.com"
mkdir -p .git/info
for f in VENUS.md .venus/; do grep -qxF "$f" .git/info/exclude 2>/dev/null || echo "$f" >> .git/info/exclude; done
echo "RESULT=OK"
echo "MODE=$MODE"
echo "BRANCH=$(git rev-parse --abbrev-ref HEAD)"
echo "COMMIT=$(git rev-parse --short HEAD)"
echo "FILES=$(git ls-files | wc -l)"
echo "BACKUP=$BACKUP"
`;
  const r = await bash(sb, script, 56_000);
  const out = scrub(`${r.stdout}\n${r.stderr}`, b64);
  if (kv(out, "RESULT") !== "OK") {
    const tail = out.split("\n").filter((l) => l.trim() && !/^RESULT=/.test(l)).slice(-4).join(" ").slice(0, 300);
    throw new Error(`Could not clone ${ref.owner}/${ref.name}. ${tail || "No output."}${token ? "" : " If the repository is private, connect GitHub in Connectors first."}`);
  }
  const info: RepoInfo = { owner: ref.owner, name: ref.name, branch: kv(out, "BRANCH") || branch || "main", at: Date.now() };
  await chatRef(uid, chatId).update({ repo: info });
  return {
    ok: true as const, owner: ref.owner, name: ref.name, repo: `${ref.owner}/${ref.name}`, branch: info.branch,
    commit: kv(out, "COMMIT"), files: Number(kv(out, "FILES")) || 0, mode: kv(out, "MODE") || "clone", backup: kv(out, "BACKUP"),
  };
}

// ---------------- status ----------------
export async function runStatus(uid: string, chatId: string) {
  const info = await repoInfo(uid, chatId);
  if (!info) return { cloned: false as const };
  const { sb } = await codeSandboxFor(uid, chatId);
  const root = wsRoot(chatId);
  const r = await bash(sb, `cd ${q(root)} 2>/dev/null && [ -d .git ] || { echo RESULT=NOREPO; exit 0; }
echo RESULT=OK
echo BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo DIRTY=$(git status --porcelain | wc -l)
echo FILES=$(git ls-files | wc -l)
echo LAST=$(git log -1 --pretty=%s | head -c 90)
echo @@LIST
git status --porcelain | head -n 15`, 25_000);
  if (kv(r.stdout, "RESULT") !== "OK") return { cloned: false as const, note: "The workspace is empty on the current computer. Clone the repository again." };
  return {
    cloned: true as const, repo: `${info.owner}/${info.name}`, branch: kv(r.stdout, "BRANCH"), dirty: Number(kv(r.stdout, "DIRTY")) || 0,
    files: Number(kv(r.stdout, "FILES")) || 0, last: kv(r.stdout, "LAST"), changes: (r.stdout.split("@@LIST\n")[1] ?? "").trim(),
  };
}

// ---------------- exact questions about the cloned repo ----------------
export async function runInspect(uid: string, chatId: string, op: InspectOp, args: InspectArgs): Promise<string> {
  await requireRepo(uid, chatId);
  const { sb } = await codeSandboxFor(uid, chatId);
  const r = await bash(sb, inspectScript(wsRoot(chatId), op, args), 50_000);
  return r.stdout.trim() || `Could not read the repository. ${r.stderr.trim().slice(-300)}`;
}

// ---------------- write one file into the cloned repo ----------------
export async function runWriteFile(uid: string, chatId: string, o: { path: string; content: string; remove?: boolean }): Promise<string> {
  const info = await requireRepo(uid, chatId);
  const p = String(o.path ?? "").trim();
  if (!p) throw new Error("path is required.");
  const abs = resolvePath(chatId, p); // refuses "..", .git and anything outside the workspace
  if (abs === wsRoot(chatId)) throw new Error("path must be a file inside the repository.");
  const { sb } = await codeSandboxFor(uid, chatId);
  if (o.remove) {
    await bash(sb, `rm -f ${q(abs)}`, 15_000);
    return `Deleted ${p} in the workspace copy of ${info.owner}/${info.name}. It is not on GitHub yet: call repo.push.`;
  }
  let c = String(o.content ?? "");
  if (c.length > 800_000) throw new Error("The file is too large.");
  if (!c.endsWith("\n")) c += "\n";
  await writeBinary(sb, abs, Buffer.from(c, "utf8"));
  return `Wrote ${p} (${c.length} bytes) in the workspace copy of ${info.owner}/${info.name}. It is not on GitHub yet: call repo.push.`;
}

// ---------------- push ----------------
export async function runPush(uid: string, chatId: string, o: { branch?: string; message?: string; direct?: boolean }) {
  const info = await requireRepo(uid, chatId);
  const token = await githubTokenFor(uid, chatId);
  if (!token) throw new Error("GitHub is not connected for this chat. Open Connectors → GitHub and paste a token that can write to the repository (classic token with the repo scope, or a fine-grained token with Contents: Read and write).");
  const { sb } = await codeSandboxFor(uid, chatId);
  const root = wsRoot(chatId);

  const probe = await bash(sb, `cd ${q(root)} 2>/dev/null && [ -d .git ] || { echo RESULT=NOREPO; exit 0; }
echo RESULT=OK
echo CUR=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
echo ORIGIN=$(git remote get-url origin 2>/dev/null)`, 25_000);
  if (kv(probe.stdout, "RESULT") !== "OK") throw new Error("The workspace on the coding computer is empty. Clone the repository again (/clone owner/name).");
  const cur = kv(probe.stdout, "CUR") || "HEAD";
  const origin = parseRepo(kv(probe.stdout, "ORIGIN")) ?? { owner: info.owner, name: info.name };

  const wanted = (o.branch || "").trim();
  if (wanted && !validBranch(wanted)) throw new Error("That branch name is not valid.");
  const onDefault = cur === "main" || cur === "master";
  let target = wanted || (cur === "HEAD" ? `venus/changes-${stamp()}` : o.direct ? cur : onDefault ? `venus/changes-${stamp()}` : cur);
  if (!validBranch(target)) target = `venus/changes-${stamp()}`;
  const msg = (o.message || "Update from Venus Apps").replace(/[\r\n]+/g, " ").slice(0, 120);
  const b64 = Buffer.from(`x-access-token:${token}`).toString("base64");

  const script = `
export GIT_TERMINAL_PROMPT=0
export GHB64=${q(b64)}
cd ${q(root)}
git config user.name "Venus Apps"
git config user.email "venus@users.noreply.github.com"
${target !== cur ? `git checkout -B ${q(target)} 2>&1 | tail -n 2` : ""}
git add -A
CHANGED=$(git diff --cached --name-only | wc -l)
if [ "$CHANGED" -gt 0 ]; then git commit -q -m ${q(msg)} 2>&1 | tail -n 2; fi
OUT=$(git -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $GHB64" push -u origin ${q(target)} 2>&1)
CODE=$?
echo "CODE=$CODE"
echo "CHANGED=$CHANGED"
echo "COMMIT=$(git rev-parse --short HEAD)"
echo "@@OUT"
echo "$OUT" | tail -n 12
`;
  const r = await bash(sb, script, 56_000);
  const out = scrub(r.stdout, b64);
  const pushOut = (out.split("@@OUT\n")[1] ?? "").trim();
  if (kv(out, "CODE") !== "0") {
    const hint = /403|denied|permission|not authorized/i.test(pushOut) ? " Your GitHub token needs write access to this repository."
      : /rejected|non-fast-forward|fetch first/i.test(pushOut) ? " The remote branch has newer commits: push to a new branch instead (say \"push to branch my-changes\")." : "";
    throw new Error(`Push failed: ${pushOut.slice(-300) || "no output"}${hint}`);
  }
  const changed = Number(kv(out, "CHANGED")) || 0;
  const base = `https://github.com/${origin.owner}/${origin.name}`;
  const branchUrl = `${base}/tree/${encodeURI(target)}`;
  const isDefaultTarget = target === "main" || target === "master";
  return {
    ok: true as const, branch: target, commit: kv(out, "COMMIT"), changed, onDefault: isDefaultTarget, url: branchUrl,
    compareUrl: isDefaultTarget ? "" : `${base}/compare/${encodeURI(target)}?expand=1`,
    note: changed > 0 ? `Pushed ${changed} changed file(s) to branch ${target} of ${origin.owner}/${origin.name}.` : /up-to-date/i.test(pushOut) ? `Nothing new to push: branch ${target} is already up to date.` : `No file changes to commit; pushed branch ${target}.`,
  };
}

// ---------------------------------------------------------------- pull request with proof (tests + screen recording)
// A test run can take longer than one tool call may last, so it is two steps: repo.test_start begins the tests in the background on the
// coding computer, repo.pr_proof collects the result (waiting is the agent's next step, not a blocked request), records the proof video,
// pushes the branch and opens the pull request. The agent never merges.
const PROOF = "/tmp/venus-proof";

async function probeProject(sb: Sb, root: string): Promise<ProjectFiles> {
  const r = await bash(sb, `cd ${q(root)} 2>/dev/null || exit 0
[ -f package.json ] && { echo "@@PKG"; head -c 20000 package.json; echo; echo "@@END"; }
{ [ -f pytest.ini ] || [ -f conftest.py ] || [ -d tests ] || grep -qs pytest pyproject.toml requirements.txt 2>/dev/null; } && echo "PYTEST=1"
[ -f go.mod ] && echo "GOMOD=1"
[ -f Cargo.toml ] && echo "CARGO=1"
grep -qs '^test:' Makefile 2>/dev/null && echo "MAKETEST=1"
true`, 20_000);
  const pkg = /@@PKG\n([\s\S]*?)\n@@END/.exec(r.stdout)?.[1];
  return { packageJson: pkg, pytest: /PYTEST=1/.test(r.stdout), goMod: /GOMOD=1/.test(r.stdout), cargo: /CARGO=1/.test(r.stdout), makefileTest: /MAKETEST=1/.test(r.stdout) };
}

export async function prProofStart(uid: string, chatId: string, o: { test?: string }): Promise<{ cmd: string | null; message: string }> {
  await requireRepo(uid, chatId);
  const { sb } = await codeSandboxFor(uid, chatId);
  const root = wsRoot(chatId);
  let cmd: string | null;
  if (o.test) { const c = checkTestCommand(o.test); if (!c.ok) throw new Error(c.reason); cmd = c.cmd; }
  else cmd = detectTestCommand(await probeProject(sb, root));
  // the tests run in the background with NO access token in their environment: only the push step ever sees the GitHub token
  const start = cmd
    ? `rm -rf ${PROOF} && mkdir -p ${PROOF} && cd ${q(root)} && echo ${q(cmd)} > ${PROOF}/cmd && date +%s > ${PROOF}/t0
setsid nohup env -u GHB64 bash -c ${q(`cd ${q(root)}; timeout 600 ${cmd} > ${PROOF}/log 2>&1; echo $? > ${PROOF}/code; echo $(( $(date +%s) - $(cat ${PROOF}/t0) )) > ${PROOF}/secs`)} > /dev/null 2>&1 < /dev/null &
echo started`
    : `rm -rf ${PROOF} && mkdir -p ${PROOF} && echo none > ${PROOF}/cmd && echo started`;
  const r = await bash(sb, start, 25_000);
  if (!/started/.test(r.stdout)) throw new Error("Could not start the tests on the coding computer.");
  return { cmd, message: cmd ? `Tests started in the background: ${cmd}. Do other useful work, then call repo.pr_proof; if the tests are still running it says so and you call it again a little later.` : "No test command was found in this project, so the pull request will say that no tests were run. Call repo.pr_proof when the changes are ready." };
}

export async function prProofFinish(uid: string, chatId: string, o: { title: string; summary?: string; base?: string; draft?: boolean; branch?: string }): Promise<{ state: "running" | "opened"; message: string; url?: string }> {
  const info = await requireRepo(uid, chatId);
  const token = await githubTokenFor(uid, chatId);
  if (!token) throw new Error("GitHub is not connected for this chat. Open Connectors → GitHub and add a token that can write to the repository.");
  const { sb } = await codeSandboxFor(uid, chatId);
  const root = wsRoot(chatId);

  const st = await bash(sb, `[ -f ${PROOF}/cmd ] || { echo STATE=NONE; exit 0; }
echo "CMD=$(head -c 200 ${PROOF}/cmd)"
if [ "$(cat ${PROOF}/cmd)" = none ]; then echo STATE=NOTESTS; elif [ -f ${PROOF}/code ]; then echo STATE=DONE; echo "CODE=$(cat ${PROOF}/code)"; echo "SECS=$(cat ${PROOF}/secs 2>/dev/null || echo 0)"; else echo STATE=RUNNING; echo "ELAPSED=$(( $(date +%s) - $(cat ${PROOF}/t0 2>/dev/null || date +%s) ))"; fi
echo "@@TAIL"; tail -c 6000 ${PROOF}/log 2>/dev/null; true`, 20_000);
  const state = kv(st.stdout, "STATE");
  const tail = st.stdout.split("@@TAIL\n")[1] ?? "";
  if (state === "NONE") throw new Error("No test run was started. Call repo.test_start first (it also works when the project has no tests).");
  if (state === "RUNNING") {
    const last = tail.trim().split("\n").slice(-6).join("\n");
    return { state: "running", message: `The tests are still running (${kv(st.stdout, "ELAPSED")}s so far, at most 10 minutes).${last ? ` Last output:\n${last}` : ""}\nContinue with something else and call repo.pr_proof again in a moment.` };
  }
  const cmd = kv(st.stdout, "CMD");
  const run: TestRun = state === "DONE"
    ? { cmd, code: Number(kv(st.stdout, "CODE")), seconds: Number(kv(st.stdout, "SECS")) || 0, tail, timedOut: Number(kv(st.stdout, "CODE")) === 124 }
    : { cmd: null, code: null, seconds: 0, tail: "" };

  // ---- the proof video (a failure here never blocks the pull request)
  let videoUrl = "", videoNote = "";
  try {
    const text = Buffer.from(videoLines(run).join("\n"), "utf8").toString("base64");
    const script = `echo ${q(text)} | base64 -d > ${PROOF}/video.txt\n${ffmpegScript({ textFile: `${PROOF}/video.txt`, out: `${PROOF}/proof.mp4`, verdict: verdictOf(run), seconds: 8 + Math.min(10, Math.ceil(videoLines(run).length / 5)) })}`;
    await bash(sb, script, 40_000);
    const path = `${uid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)}/pr-proof/${chatId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)}/${stamp()}.mp4`;
    const up = await createSignedUpload(path);
    const put = await bash(sb, `curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -X PUT ${q(up)} -H 'Content-Type: video/mp4' -H 'x-upsert: true' --data-binary @${PROOF}/proof.mp4`, 40_000);
    if (put.stdout.trim().split(/\s+/).pop() === "200") videoUrl = await createSignedDownload(path, 7 * 24 * 3600);
    else videoNote = "The screen recording could not be uploaded.";
  } catch { videoNote = "The screen recording could not be made on this computer."; }

  // ---- push the branch, then open the pull request
  const title = prTitle(o.title);
  const push = await runPush(uid, chatId, { branch: o.branch, message: title });
  const gh = async (path: string, init?: RequestInit) => fetch(`https://api.github.com${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(15_000) });
  const repoRes = await gh(`/repos/${info.owner}/${info.name}`);
  const base = (o.base || "").trim() || ((await repoRes.json().catch(() => ({}))) as { default_branch?: string }).default_branch || "main";
  if (!validBranch(base)) throw new Error("That base branch name is not valid.");
  if (push.branch === base) throw new Error(`The changes are on ${base} itself, so there is nothing to compare. Push to a new branch (say \"branch my-fix\") and try again.`);
  const files = (await bash(sb, `cd ${q(root)} && git diff --name-only "$(git merge-base HEAD origin/${base} 2>/dev/null || echo HEAD~1)" HEAD 2>/dev/null | head -50`, 20_000).catch(() => ({ stdout: "" }))).stdout.split("\n").map((x) => x.trim()).filter(Boolean);
  const body = prBody({ summary: o.summary || "", branch: push.branch, run, videoUrl, videoNote, files });
  const res = await gh(`/repos/${info.owner}/${info.name}/pulls`, { method: "POST", body: JSON.stringify({ title, head: push.branch, base, body, draft: o.draft === true }) });
  const j = (await res.json().catch(() => ({}))) as { html_url?: string; message?: string; errors?: Array<{ message?: string }> };
  const verdict = verdictOf(run);
  const proofLine = `${verdict === "passed" ? "Tests passed" : verdict === "failed" ? "TESTS FAILED" : "No tests were run"}${videoUrl ? `, screen recording attached: ${videoUrl}` : ""}`;
  if (res.ok && j.html_url) return { state: "opened", url: j.html_url, message: `Pull request opened: ${j.html_url}\n${proofLine}. Nothing is merged: the owner reviews it.` };
  if (res.status === 422) {
    const ex = await gh(`/repos/${info.owner}/${info.name}/pulls?head=${encodeURIComponent(info.owner + ":" + push.branch)}&state=open`);
    const list = (await ex.json().catch(() => [])) as Array<{ html_url?: string; number?: number }>;
    if (list[0]?.html_url) {
      await gh(`/repos/${info.owner}/${info.name}/issues/${list[0].number}/comments`, { method: "POST", body: JSON.stringify({ body: `New push with proof.\n\n${body}` }) }).catch(() => null);
      return { state: "opened", url: list[0].html_url, message: `A pull request for ${push.branch} already exists: ${list[0].html_url}. I added the new proof as a comment.\n${proofLine}.` };
    }
    throw new Error(`GitHub did not open the pull request: ${(j.errors?.[0]?.message || j.message || "validation failed").slice(0, 200)}. The branch ${push.branch} was pushed: ${push.compareUrl || push.url}`);
  }
  throw new Error(`GitHub did not open the pull request (HTTP ${res.status}: ${String(j.message || "").slice(0, 160)}). The branch ${push.branch} was pushed: ${push.compareUrl || push.url}`);
}
