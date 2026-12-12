export type Risk = "read" | "write";
export type ToolSpec = { name: string; description: string; params: string; risk: Risk; source: string };
export type ToolResult = {
  ok: boolean; text: string;
  needsApproval?: { summary: string; risk: Risk };
  flagged?: string[];   // the output tried to instruct the agent (prompt injection)
  risk?: Risk;
};
/**
 * Lets a tool save something for this chat (e.g. the agent's own inbox login) into the encrypted vault.
 * baseUrl / origin = the public address of this site (used when the agent has to hand the owner a sign-in button).
 */
export type ToolCtx = {
  uid: string; chatId: string; save: (key: string, value: string) => Promise<void>;
  baseUrl?: string; origin?: string;
  /** the model this run uses (a tool that starts more AI work, like a video, uses the same one) */
  model?: { provider: string; model: string };
  /** Lets a tool show ONE picture to the model of this run and get its answer (video.look uses it to review the frames of a video). Missing in runs that have no model of their own. */
  vision?: (prompt: string, image: { mediaType: string; data: string }) => Promise<string>;
};
