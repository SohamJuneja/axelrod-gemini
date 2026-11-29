import { ThinkingLevel } from "@google/genai";

export type ModelKey = "hydrogen" | "neon" | "carbon";
export type Level = "low" | "medium" | "high" | "xhigh";

export const LEVELS: Level[] = ["low", "medium", "high", "xhigh"];

export const MODEL_IDS: Record<ModelKey, string> = {
  hydrogen: "gemini-4-hydrogen",
  neon: "gemini-4-neon",
  carbon: "gemini-4-carbon",
};

/** Accepts "hydrogen" or "gemini-4-hydrogen". */
export function modelKey(m: string): ModelKey {
  const k = m.replace(/^gemini-4-/, "");
  if (k === "hydrogen" || k === "neon" || k === "carbon") return k;
  throw new Error(`Unknown model: ${m}`);
}

// ThinkingConfig.thinkingLevel enum, verified in node_modules/@google/genai/dist/genai.d.ts.
export const THINKING: Record<Level, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.XHIGH,
};
