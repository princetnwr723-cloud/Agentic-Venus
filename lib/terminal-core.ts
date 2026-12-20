// Shell scripts of the agent's terminal tools. PURE (strings only), so the tests run them in a real shell.
export const MAX_COMMAND = 1000; // short enough that the approval card always shows all of it
export const JOB_ID = /^t[a-z0-9]{4,24}$/;
const DIR = "/tmp/venus-term";
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const num = (v: unknown, d: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(Number(v)) || d));

// prints the state and the start and end of the output
const report = (id: string, waitS: number, dir: string) => `f=${dir}/${id}
i=0; while [ ! -f $f.exit ] && [ $i -lt ${waitS * 2} ]; do sleep 0.5; i=$((i+1)); done
if [ -f $f.exit ]; then echo "EXIT $(cat $f.exit)"; else echo RUNNING; fi
if [ ! -f $f.log ]; then echo "(no such job on this computer)"; elif [ $(wc -c < $f.log) -gt 9000 ]; then head -c 3000 $f.log; printf '\\n... (middle cut) ...\\n'; tail -c 6000 $f.log; else cat $f.log; fi`;

export function startScript(id: string, command: string, root: string, o: { timeoutS?: unknown; waitS?: number; dir?: string } = {}): string {
  if (!/^[a-z0-9]+$/.test(id)) throw new Error("Bad job id.");
  const dir = o.dir ?? DIR, f = `${dir}/${id}`;
  const b64 = Buffer.from(command, "utf8").toString("base64");
  // inside the cloned repository when there is one, otherwise the home folder; every command has an end
  const inner = `cd ${q(root)} 2>/dev/null || cd "$HOME"; export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH" CI=1 DEBIAN_FRONTEND=noninteractive; timeout -k 5 ${num(o.timeoutS, 600, 1, 1800)} bash ${f}.sh > ${f}.log 2>&1 < /dev/null 9>&-; echo $? > ${f}.exit`;
  // One copy per job id: a repeated start (retry / double submit) reports the running job
  // instead of overwriting its script and log. The stale .exit is removed before launch,
  // so a reused id can never report the previous run's exit code.
  return `mkdir -p ${dir}
exec 9>${f}.lock
if command -v flock >/dev/null 2>&1 && ! flock -n 9; then
${report(id, o.waitS ?? 25, dir)}
exit 0
fi
echo ${b64} | base64 -d > ${f}.sh
: > ${f}.log
rm -f ${f}.exit
setsid bash -c ${q(inner)} > /dev/null 2>&1 < /dev/null &
echo $! > ${f}.pid
${report(id, o.waitS ?? 25, dir)}`;
}

export const checkScript = (id: string, waitS = 25, dir = DIR): string => report(id, waitS, dir);

export const stopScript = (id: string, dir = DIR): string => `f=${dir}/${id}
[ -f $f.exit ] || { [ -f $f.pid ] && kill -KILL -- -$(cat $f.pid) 2>/dev/null; echo 130 > $f.exit; }
${report(id, 0, dir)}`;

/** One command in the chat's terminal log. */
export type TermEntry = { id: string; command: string; by: "agent" | "you"; state: "running" | "done" | "lost"; exit?: number; output: string; cwd?: string; at: number };

/** Adds a line that reports the folder the command ended in, so the next typed command starts there. */
export const keepFolder = (command: string): string => `${command}\n__c=$?\necho "@@CWD:$(pwd)"\nexit $__c`;

export function parseResult(raw: string): { state: TermEntry["state"]; exit?: number; output: string; cwd?: string } {
  const nl = raw.indexOf("\n");
  const head = (nl < 0 ? raw : raw.slice(0, nl)).trim();
  let cwd: string | undefined;
  const output = (nl < 0 ? "" : raw.slice(nl + 1)).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split("\n").filter((l) => {
    const m = /^@@CWD:(.*)$/.exec(l);
    if (m) cwd = m[1].trim() || undefined;
    return !m;
  }).join("\n").trim();
  const exit = /^EXIT (\d+)$/.exec(head)?.[1];
  const state = exit !== undefined ? "done" : head === "RUNNING" && !output.startsWith("(no such job") ? "running" : "lost";
  return { state, ...(exit !== undefined ? { exit: Number(exit) } : {}), output, ...(cwd ? { cwd } : {}) };
}

/** What the model reads. */
export function formatResult(id: string, raw: string): string {
  const r = parseResult(raw);
  const state = r.state === "running" ? `Still running (job ${id}). Use terminal.check to read the rest, or terminal.stop.`
    : r.exit === 0 ? "Finished, exit code 0." : r.exit === 124 ? "Stopped: it ran longer than its time limit (exit code 124)."
    : r.exit !== undefined ? `FAILED, exit code ${r.exit}.` : "The computer gave no answer.";
  return `${state}\n${r.output || "(no output)"}`;
}
