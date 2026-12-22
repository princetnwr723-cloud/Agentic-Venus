export type DiveStatus = "working" | "needs_approval" | "done" | "stuck" | "blocked";
export type DiveAction = {
  type: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  dy?: number;
  ms?: number;
  text?: string;
  key?: string;
  label?: string;
  name?: string;
};
export type DiveStepValue = {
  command: string;
  frame: string;
  mediaType: string;
  model: string;
  provider: string;
  apiKey: string;
  history: string[];
  screen: { width: number; height: number } | null;
  step: number;
  stream: { live: boolean; frameSeq: number } | null;
  redirect: string | null;
  platform: string;
  provisional: boolean;
  bucket: "in-chat" | "standalone";
  sessionId: string;
  context: string | null;
  agentName: string | null;
  elements: Array<{ label: string; role: string; x: number; y: number }>;
  crop: { x: number; y: number; w: number; h: number } | null;
};
export type DiveStepResult = {
  status: DiveStatus;
  annotation: string;
  actions: DiveAction[];
  requiresApproval?: boolean;
  approval?: { reason: string; proposed: DiveAction[] };
  blockedReason?: string;
  parseError?: boolean;
  provisional?: boolean;
};

export const DIVE_STATUSES: DiveStatus[];
export const DIVE_ACTION_TYPES: string[];
export const MAX_COMMAND_CHARS: number;
export const MAX_FRAME_B64_CHARS: number;
export const MAX_HISTORY_ITEMS: number;
export const MAX_ACTIONS: number;
export const RECOMMENDED_DIVE_MODELS: string[];
export const MODEL_GUIDANCE: string;

export function inferDiveProvider(model: string): string;
export function validateDiveStep(
  body: unknown,
): { ok: true; value: DiveStepValue } | { ok: false; status: number; code: string; error: string };
export function buildDivePrompt(input: {
  command: string;
  history?: string[];
  screen?: { width: number; height: number } | null;
  step?: number;
  redirect?: string | null;
  platform?: string;
  provisional?: boolean;
  context?: string | null;
  agentName?: string | null;
  elements?: Array<{ label: string; role?: string; x: number; y: number }>;
  crop?: { x: number; y: number; w: number; h: number } | null;
}): { system: string; user: string };
export function parseDiveReply(text: string): DiveStepResult;
export function applyDiveSafetyGate(result: DiveStepResult, opts?: { provisional?: boolean }): DiveStepResult;
