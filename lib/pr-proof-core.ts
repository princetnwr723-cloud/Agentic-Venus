// Pull request with proof. PURE (tested with node --test): which test command may run, how the proof video is made, how the PR text reads.
// The run itself (sandbox, upload, GitHub) is in repo-server.ts.

export type ProjectFiles = { packageJson?: string; pytest?: boolean; goMod?: boolean; cargo?: boolean; makefileTest?: boolean };

/** The project's own test command, found from its files. null = nothing recognisable (the PR then says "no tests were run", it never pretends). */
export function detectTestCommand(f: ProjectFiles): string | null {
  if (f.packageJson) {
    try {
      const j = JSON.parse(f.packageJson) as { scripts?: Record<string, string> };
      const t = j.scripts?.test;
      if (t && !/no test specified/i.test(t)) return "npm test --silent";
    } catch { /* unreadable package.json: fall through */ }
  }
  if (f.pytest) return "python3 -m pytest -q -x";
  if (f.goMod) return "go test ./...";
  if (f.cargo) return "cargo test --quiet";
  if (f.makefileTest) return "make test";
  return null;
}

// Only well-known test runners, no shell syntax at all: the command comes from an agent, and text it read on the way could have steered it.
const ALLOWED = /^(npm|pnpm|yarn|bun)( run)? test( --?[A-Za-z0-9=_.:-]+)*$|^npx (vitest|jest|mocha)( run)?( --?[A-Za-z0-9=_.:-]+| [A-Za-z0-9_./-]+)*$|^(python3?|py) -m (pytest|unittest)( --?[A-Za-z0-9=_.:-]+| [A-Za-z0-9_./-]+)*$|^pytest( --?[A-Za-z0-9=_.:-]+| [A-Za-z0-9_./-]+)*$|^go test( --?[A-Za-z0-9=_.:-]+| [A-Za-z0-9_./.-]+)*$|^cargo test( --?[A-Za-z0-9=_.:-]+| [A-Za-z0-9_./-]+)*$|^node --test( [A-Za-z0-9_./*-]+)*$|^make test$/;
export function checkTestCommand(cmd: unknown): { ok: true; cmd: string } | { ok: false; reason: string } {
  const c = String(cmd ?? "").trim().replace(/\s+/g, " ");
  if (!c) return { ok: false, reason: "No test command." };
  if (c.length > 160 || /[;&|<>$`\\(){}\n"'*?!~]/.test(c.replace(/^node --test.*$/, (m) => m.replace(/\*/g, "")))) return { ok: false, reason: "A test command is one plain command: no pipes, quotes, variables or chaining." };
  if (!ALLOWED.test(c)) return { ok: false, reason: "Only the usual test runners are allowed (npm/pnpm/yarn test, vitest, jest, pytest, go test, cargo test, node --test, make test)." };
  return { ok: true, cmd: c };
}

export type TestRun = { cmd: string | null; code: number | null; seconds: number; tail: string; timedOut?: boolean };
export type Verdict = "passed" | "failed" | "none";
export const verdictOf = (t: TestRun): Verdict => (t.cmd === null || t.code === null ? "none" : t.code === 0 && !t.timedOut ? "passed" : "failed");

const clean = (s: string) => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r/g, "");

/** The terminal text shown in the video: the last lines, ANSI colours removed, long lines cut. */
export function videoLines(t: TestRun, max = 38): string[] {
  const lines = clean(t.tail).split("\n").map((l) => l.replace(/\t/g, "  ").slice(0, 110));
  const body = lines.slice(-max);
  const v = verdictOf(t);
  return [`$ ${t.cmd ?? "(no test command found)"}`, ...body, "", v === "passed" ? `=== PASSED in ${t.seconds}s ===` : v === "failed" ? `=== FAILED (exit ${t.code}${t.timedOut ? ", timed out" : ""}) after ${t.seconds}s ===` : "=== no tests were run ==="];
}

/** A shell script that turns text into a short mp4 (dark terminal look, the text scrolls up). Only fixed paths and file names are used. */
export function ffmpegScript(o: { textFile: string; out: string; seconds?: number; verdict: Verdict }): string {
  const secs = Math.min(40, Math.max(6, Math.round(o.seconds ?? 12)));
  const colour = o.verdict === "passed" ? "0x4ade80" : o.verdict === "failed" ? "0xf87171" : "0xfacc15";
  // the text file is drawn once and moved up over time; the last 4 seconds hold still so the verdict stays readable
  const y = `if(lt(t,2),h-60,max(h-60-(t-2)*lines_speed, final_y))`;
  return [
    `set -e`,
    `FONT=$(fc-match -f '%{file}' 'Liberation Mono' 2>/dev/null || echo /usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf)`,
    `N=$(wc -l < ${o.textFile})`,
    `FINAL=$(( 720 - 50 - N * 24 )); [ $FINAL -gt 40 ] && FINAL=40`,
    `SPEED=$(( (720 - 60 - FINAL) / ${Math.max(2, secs - 6)} + 1 ))`,
    `ffmpeg -y -loglevel error -f lavfi -i color=c=0x0b1020:s=1280x720:r=15:d=${secs} -vf "drawtext=fontfile='$FONT':textfile=${o.textFile}:fontcolor=0xe5e7eb:fontsize=18:line_spacing=4:x=48:y='${y.replace("lines_speed", "$SPEED").replace("final_y", "$FINAL")}',drawbox=x=0:y=0:w=1280:h=6:color=${colour}:t=fill" -pix_fmt yuv420p -movflags +faststart ${o.out}`,
    `test -s ${o.out}`,
  ].join("\n");
}

export type PrBodyIn = { summary: string; branch: string; run: TestRun; videoUrl?: string; videoNote?: string; files?: string[]; chat?: string };
export function prBody(i: PrBodyIn): string {
  const v = verdictOf(i.run);
  const badge = v === "passed" ? "✅ Tests passed" : v === "failed" ? "❌ Tests failed" : "⚠️ No tests were run";
  const lines = [
    i.summary.trim().slice(0, 3000) || "Change made by Venus.",
    "",
    "## Proof",
    `${badge}${i.run.cmd ? ` — \`${i.run.cmd}\`` : ""}${i.run.code !== null ? ` (exit ${i.run.code}, ${i.run.seconds}s)` : ""}`,
    i.videoUrl ? `🎬 [Screen recording of the test run](${i.videoUrl}) _(link valid for 7 days)_` : i.videoNote ? `🎬 ${i.videoNote}` : "",
    i.files?.length ? `\n**Changed files** (${i.files.length}): ${i.files.slice(0, 20).map((f) => `\`${f}\``).join(", ")}${i.files.length > 20 ? ", …" : ""}` : "",
    v === "failed" ? "\n<details><summary>Last test output</summary>\n\n```\n" + clean(i.run.tail).split("\n").slice(-40).join("\n").replace(/```/g, "'''").slice(-3500) + "\n```\n</details>" : "",
    "",
    "_Opened by Venus. Review before merging: the agent never merges by itself._",
  ];
  return lines.filter((l, n) => l !== "" || lines[n - 1] !== "").join("\n").slice(0, 60_000);
}

export const prTitle = (t: unknown): string => String(t ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 120) || "Changes from Venus";
