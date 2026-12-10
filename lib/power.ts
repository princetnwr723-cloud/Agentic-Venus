import { type ProviderId } from "@/lib/providers";
import { tierOf } from "@/lib/router";

// The power adjuster shown inside the model picker (Instant / Balanced / High).
// It changes two real things:
//   1) WHICH model answers: Instant steps down to the provider's fast model (when one is configured), Balanced and High use the model the person picked.
//   2) HOW the agent works and replies: each level adds a short instruction block to the system prompt.
// The label always names the model that is really used, so it never over-promises.

export type PowerLevel = "instant" | "balanced" | "high";
export const POWER_LEVELS: PowerLevel[] = ["instant", "balanced", "high"];

const KEY = "av:power";

export function getPowerPref(): PowerLevel {
  try {
    const v = localStorage.getItem(KEY);
    return v === "instant" || v === "high" ? v : "balanced";
  } catch {
    return "balanced";
  }
}

export function setPowerPref(level: PowerLevel) {
  try {
    localStorage.setItem(KEY, level);
  } catch {
    // ignore
  }
}

/** The model that really answers at this power level. */
export function powerModel(level: PowerLevel, provider: ProviderId, model: string): string {
  if (level !== "instant") return model;
  const fast = tierOf(provider)?.fast;
  return fast && fast !== model ? fast : model;
}

const TEXT: Record<PowerLevel, { title: string; blurb: string; prompt: string }> = {
  instant: {
    title: "Instant",
    blurb: "Fast and short. Direct answers, no long planning.",
    prompt:
      "\n\nPOWER MODE: INSTANT. Answer in the fewest words that are still correct, usually 1 to 4 sentences. No preamble and no recap. Do not write a plan or list options unless asked. Take the shortest path and avoid extra tool calls. If the task clearly needs deep work, say so in one line and suggest switching to High power.",
  },
  balanced: {
    title: "Balanced",
    blurb: "Clear answers with brief reasoning. Good for everyday work.",
    prompt:
      "\n\nPOWER MODE: BALANCED. Give a clear, complete answer of normal length. Think briefly before answering, state a key assumption when there is one, and use tools when they help.",
  },
  high: {
    title: "High",
    blurb: "Full power. Plans first, verifies, and checks its own work.",
    prompt:
      "\n\nPOWER MODE: HIGH (maximum power). Work like a careful senior engineer. 1) State the goal and your assumptions in one line. 2) Plan the steps before acting. 3) Use tools to confirm facts wherever they can. 4) Re-check your own answer for mistakes before you finish. 5) Give a thorough, well-structured result with the reasoning behind key choices and the next step. Never skip verification to save time.",
  },
};

export function powerPrompt(level: PowerLevel): string {
  return TEXT[level].prompt;
}

/** What the picker shows for a level: its name, a one-line description, and the model it will perform like. */
export function powerInfo(level: PowerLevel, provider: ProviderId, model: string) {
  const used = powerModel(level, provider, model);
  return { title: TEXT[level].title, blurb: TEXT[level].blurb, likeModel: used };
}
