// Pure helpers for the cloud browser / computer: shell quoting, the one-at-a-time job
// starter, file-name cleaning, address-bar parsing and create-fallback classification.
// No I/O here, so node --test can run the generated shell for real.

export const shellQuote = (v: string): string => "'" + String(v).replace(/'/g, "'\\''") + "'";

/**
 * Start /tmp/jobs/<id>.sh in the background, but only ONE copy at a time.
 * A second start while the first is still running must not truncate its log, delete its
 * exit file or overwrite the script bash is still reading (double setup installs raced
 * exactly like that). The lock is an flock held by the wrapper process; the job itself
 * runs with the lock fd closed so daemons it spawns cannot hold the lock forever.
 * Prints "started" or "already-running".
 */
export function startJobScript(jobId: string, script: string, dir = "/tmp/jobs"): string {
  if (!/^[a-z0-9]+$/.test(jobId)) throw new Error("Bad job id.");
  const b64 = Buffer.from(script, "utf8").toString("base64");
  const f = `${dir}/${jobId}`;
  return [
    `mkdir -p ${dir}`,
    `exec 9>${f}.lock`,
    `if command -v flock >/dev/null 2>&1 && ! flock -n 9; then echo already-running; exit 0; fi`,
    `rm -f ${f}.exit ${f}.log`,
    `echo ${b64} | base64 -d > ${f}.sh`,
    `(nohup bash -lc 'bash ${f}.sh > ${f}.log 2>&1 9>&-; echo $? > ${f}.exit' >/dev/null 2>&1 < /dev/null &)`,
    `echo started`,
  ].join("\n");
}

/**
 * May a failed sandbox create be retried with weaker options (no lifecycle / autoPause)?
 * Only when the error says those options were refused. A network drop, timeout or 5xx is
 * ambiguous: the sandbox may already exist, and retrying would create a second, orphaned
 * computer that keeps billing/pausing forever. Those errors must surface instead.
 */
export function isSandboxCreateFallbackError(message: string): boolean {
  return /lifecycle|auto_?pause|unknown (field|option|property|parameter)|unrecognized (field|option|parameter)|invalid (lifecycle|option|parameter|argument).*(lifecycle|pause|timeout)|unsupported.*(lifecycle|pause|option)|additional properties/i.test(
    String(message ?? ""),
  );
}

/** The template call-shape fallback (create(template, opts) vs create({template})) is only for argument-shape errors. */
export function isTemplateShapeError(message: string): boolean {
  return /template.*(must be|expected|invalid|type)|expected.*template|invalid argument|is not a function|unknown (field|option|property)/i.test(String(message ?? ""));
}

/**
 * The configured template does not exist on E2B (env set, template never built, or built
 * under another account). This is refused BEFORE anything is created, so retrying with
 * the next template, and finally the default image, can never double-create.
 */
export function isTemplateMissingError(message: string): boolean {
  const m = String(message ?? "");
  return /template[^.]{0,80}(not found|does not exist|doesn't exist|unknown|missing)/i.test(m)
    || /(not found|does not exist)[^.]{0,80}template/i.test(m)
    || /\b404\b[^.]{0,80}template/i.test(m);
}

/** Templates to try in order: the plan's own, then the shared one, then "" (E2B default image). Known-bad ones are skipped. */
export function templateCandidates(perPlan: string, shared: string, knownBad: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  for (const t of [String(perPlan ?? "").trim(), String(shared ?? "").trim()]) {
    if (t && !out.includes(t) && !knownBad.has(t)) out.push(t);
  }
  out.push("");
  return out;
}

/**
 * A safe file name: basename only, plain characters, max 120 chars. When a long name is
 * shortened the extension is kept (cutting ".pdf" off made downloads unopenable and two
 * long names collide into one file).
 */
export function cleanFileName(name: string, max = 120): string {
  const n = String(name ?? "").split(/[\\/]/).pop()!.replace(/[^\w.\- ()[\]]/g, "_").replace(/^\.+/, "");
  if (!n) throw new Error("Bad file name.");
  if (n.length <= max) return n;
  const dot = n.lastIndexOf(".");
  const ext = dot > 0 && n.length - dot <= 16 ? n.slice(dot) : "";
  return n.slice(0, max - ext.length).replace(/[. ]+$/, "") + ext;
}

/** What a person typed in the address bar -> a safe address. Words become a web search. */
export function addressFromInput(input: string): string {
  const raw = String(input ?? "").trim();
  if (!raw) throw new Error("Type an address or a search.");
  if (raw.length > 2000) throw new Error("That address is too long.");
  if (/^about:blank$/i.test(raw)) return "about:blank";
  if (/^https?:\/\//i.test(raw)) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new Error("That address does not look right."); }
    if (!u.hostname) throw new Error("That address does not look right.");
    return u.toString();
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(raw)) throw new Error("Only http and https addresses can be opened.");
  const looksLikeHost =
    !/\s/.test(raw) &&
    (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(raw) ||
      /^localhost(:\d+)?([/?#].*)?$/i.test(raw) ||
      /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#].*)?$/i.test(raw));
  // addresses on this computer itself (a dev server) are plain http
  if (looksLikeHost) return (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0)/i.test(raw) ? "http://" : "https://") + raw;
  return "https://www.google.com/search?q=" + encodeURIComponent(raw);
}

/** Which tab to show after closing `id`: the neighbour Chrome would activate, not always the first. */
export function tabAfterClose<T extends { id: string }>(tabs: T[], id: string): string {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return tabs[0]?.id ?? "";
  return tabs[i + 1]?.id ?? tabs[i - 1]?.id ?? "";
}

/**
 * One upload chunk, appended idempotently. `guard` is a shell prefix that sets $P to the
 * destination folder (real path, already checked to be inside the allowed area); the chunk
 * bytes are already in "$P/<tempName>.part". Re-sending the same chunk (the response was
 * lost to a network drop after the server appended it) is recognised by comparing the
 * tail of the temp file, instead of failing "out of sync" or appending twice. Re-sending
 * the final chunk after it was already moved into place is recognised the same way.
 * Exit codes: 0 ok, 7 out of sync, 3 folder unusable.
 */
export function uploadChunkScript(o: {
  guard: string;
  name: string;
  tempName: string;
  offset: number;
  total: number;
  chunkLength: number;
}): string {
  const { guard, offset, total, chunkLength: len } = o;
  const done = offset + len >= total;
  return [
    `${guard} mkdir -p "$P" || exit 3`,
    `T="$P"/${shellQuote(o.tempName)}; D="$P"/${shellQuote(o.name)}; PART="$T.part"`,
    `S=$(stat -c %s "$T" 2>/dev/null || echo -1)`,
    // already moved into place by an earlier final chunk whose reply was lost
    `if [ "$S" -eq -1 ] && [ ${done ? 1 : 0} -eq 1 ] && [ ${offset} -gt 0 ] && [ -f "$D" ] && [ "$(stat -c %s "$D")" -eq ${total} ] && tail -c ${len} "$D" | cmp -s - "$PART"; then rm -f "$PART"; echo already-saved; exit 0; fi`,
    // this exact chunk was already appended (lost reply): do not append it twice
    `if [ "$S" -eq ${offset + len} ] && [ ${len} -gt 0 ] && tail -c ${len} "$T" | cmp -s - "$PART"; then rm -f "$PART"; ${done ? `mv -f -- "$T" "$D" || exit 3;` : ""} echo duplicate; exit 0; fi`,
    `if [ ${offset} -eq 0 ]; then : > "$T" || exit 3; elif [ "$S" -ne ${offset} ]; then rm -f "$PART"; exit 7; fi`,
    `if [ ${len} -gt 0 ]; then cat "$PART" >> "$T" || exit 3; fi`,
    `rm -f "$PART"`,
    `[ "$(stat -c %s "$T")" -eq ${offset + len} ] || exit 7`,
    done ? `mv -f -- "$T" "$D" || exit 3` : `true`,
    `echo ok`,
  ].join("; ");
}
