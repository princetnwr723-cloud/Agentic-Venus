import type { Def } from "./plugins";
import { prProofFinish, prProofStart, runClone, runInspect, runPush, runStatus, runWriteFile } from "@/lib/repo-server";
import type { InspectArgs, InspectOp } from "@/lib/repo-inspect";
import { OWNER_TOOLS } from "./owner-tools";
import { TERMINAL_TOOLS } from "./terminal";

const s = (v: unknown, n = 4000) => String(v ?? "").trim().slice(0, n);
const need = <T,>(ctx: T | undefined): T => { if (!ctx) throw new Error("This tool only works from a chat."); return ctx; };

const inspect = (op: InspectOp, params: string, description: string): Def => ({
  name: `repo.${op}`, risk: "read", params, description: `${description} Needs repo.clone first.`,
  run: async (a, _c, ctx) => {
    const c = need(ctx);
    return runInspect(c.uid, c.chatId, op, a as InspectArgs);
  },
});

// REPO_TOOLS is already part of every chat's free tool list, so the profile.* and dashboard.* tools ride along with it.
export const REPO_TOOLS: Def[] = [
  ...OWNER_TOOLS,
  ...TERMINAL_TOOLS,
  inspect("count_lines", "path?:folder or file", "Exact line count of the cloned repo by file type (ts, tsx, js, css...). ALWAYS use this for any question about lines of code; never count by hand."),
  inspect("tree", "path?:folder, limit?:number (depth 1-5)", "All folders and files of the repo."),
  inspect("search", "query:string, path?:folder, regex?:boolean, limit?:number", "Find text in every file, with file and line number."),
  inspect("read_file", "path:string, from?:number, to?:number", "Read one file with line numbers, up to 300 lines at a time."),
  inspect("largest_files", "path?:folder, limit?:number", "The biggest files."),
  inspect("todos", "path?:folder, limit?:number", "Every TODO, FIXME and HACK comment."),
  inspect("find_secrets", "path?:folder", "Look for API keys and private keys committed in the code. Shows file and line, never the key."),
  inspect("dependencies", "path?:folder", "Packages listed in package.json and requirements.txt."),
  inspect("history", "path?:file or folder, limit?:number", "Recent commits."),
  {
    name: "repo.status", risk: "read", params: "",
    description: "Is a GitHub repository cloned in this chat's workspace? Shows the repo, branch and how many files are changed. Check it before touching repo files.",
    run: async (_a, _c, ctx) => {
      const c = need(ctx);
      const r = await runStatus(c.uid, c.chatId);
      if (!r.cloned) return `No repository is cloned in the workspace.${"note" in r && r.note ? " " + r.note : ""}`;
      return `Cloned: ${r.repo} · branch ${r.branch} · ${r.files} files · ${r.dirty} changed file(s) not pushed yet · last commit: ${r.last}${r.changes ? "\n" + r.changes : ""}`;
    },
  },
  {
    name: "repo.clone", risk: "write", params: "repo:owner/name or GitHub URL, branch?:string",
    description: "Clone a GitHub repository into this chat's workspace (an older workspace is kept as a backup folder). Afterwards the files are visible in Apps. Private repos use the GitHub connector token.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const r = await runClone(c.uid, c.chatId, { repo: s(a.repo, 300), branch: s(a.branch, 100) || undefined });
      return `Cloned ${r.repo} (branch ${r.branch}, ${r.files} files) into the workspace.${r.backup ? ` The old workspace was kept at ${r.backup}.` : ""} It is visible in Apps.`;
    },
  },
  {
    name: "repo.write_file", risk: "write", params: "path:string (inside the repo), content:string, delete?:boolean",
    description: "Create, overwrite or delete ONE file inside the cloned repository (in the workspace). It does not upload anything yet: call repo.push afterwards. Use this for simple file changes instead of anything heavier.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      return runWriteFile(c.uid, c.chatId, { path: s(a.path, 300), content: String(a.content ?? ""), remove: a.delete === true });
    },
  },
  {
    name: "repo.push", risk: "write", params: "message?:string, branch?:string, direct?:boolean",
    description: "Commit ALL changes in the cloned repository and push them to GitHub. On main/master it pushes to a NEW branch (venus/changes-…) unless direct:true or an explicit branch is given. Needs the GitHub connector token.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const r = await runPush(c.uid, c.chatId, { message: s(a.message, 120) || undefined, branch: s(a.branch, 100) || undefined, direct: a.direct === true });
      return `${r.note}\nBranch: ${r.url}${r.compareUrl ? `\nOpen a pull request: ${r.compareUrl}` : ""}`;
    },
  },
  {
    name: "repo.test_start", risk: "write", params: "test?:string (a plain test command such as \"npm test\" or \"pytest\"; leave out to use the project's own)",
    description: "Start the project's tests in the BACKGROUND on the coding computer (after you changed files with repo.write_file). It returns at once. Then call repo.pr_proof. The tests run without any GitHub token.",
    run: async (a, _c, ctx) => { const c = need(ctx); return (await prProofStart(c.uid, c.chatId, { test: s(a.test, 160) || undefined })).message; },
  },
  {
    name: "repo.pr_proof", risk: "write", params: "title:string (the pull request title), summary?:string (what changed and why, for the reviewer), base?:string (default: the repo's main branch), draft?:boolean, branch?:string (a new branch name; default venus/changes-<time>)",
    description: "Finish a fix as a PULL REQUEST WITH PROOF: collects the test result of repo.test_start (if the tests still run it says so: call it again later), records a short screen recording of the test run, pushes a new branch and opens the pull request with the result and the video link. It never merges and never pushes to the main branch. Order of work: repo.clone, edit files, repo.test_start, repo.pr_proof.",
    run: async (a, _c, ctx) => {
      const c = need(ctx);
      const r = await prProofFinish(c.uid, c.chatId, { title: s(a.title, 200), summary: s(a.summary, 3000) || undefined, base: s(a.base, 100) || undefined, draft: a.draft === true || a.draft === "true", branch: s(a.branch, 100) || undefined });
      return r.message;
    },
  },
];