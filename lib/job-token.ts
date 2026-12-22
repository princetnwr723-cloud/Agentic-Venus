import { verifyUser } from "@/lib/server-auth";
import { repairJobId, signJobCore, verifyJobTokenCore } from "@/lib/job-token-core";

export { jobTokenReady, repairJobId, validJobId } from "@/lib/job-token-core";

/** A chat can have several Venus Apps projects. Their workspace ids look like "<chatId>__<suffix>"; tools always belong to the chat. */
export const chatIdOfWorkspace = (ws: string): string => String(ws ?? "").split("__")[0];

/**
 * A short-lived pass for ONE background job. The sandbox never sees the user's tokens: it calls the server with this.
 * Works without ROUTINE_RUNNER_SECRET: the key is derived from another strong server secret (see job-token-core).
 * A malformed job id is repaired, never a reason for chat to stop.
 */
export function signJob(uid: string, workspaceOrChatId: string, jobId: string, ttlMs?: number): string {
  return signJobCore(uid, chatIdOfWorkspace(workspaceOrChatId), repairJobId(jobId), ttlMs);
}

export function verifyJobToken(token: string): { uid: string; chatId: string; jobId: string } | null {
  return verifyJobTokenCore(token);
}

export async function authFromRequest(req: Request, fallbackUid?: unknown): Promise<{ uid: string; chatId?: string; job: boolean; email?: string }> {
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (bearer.startsWith("job:")) {
    const c = verifyJobToken(bearer);
    if (!c) throw new Error("Job token is invalid or expired.");
    return { uid: c.uid, chatId: c.chatId, job: true };
  }
  const { uid, email } = await verifyUser(req, fallbackUid);
  return { uid, job: false, email };
}
