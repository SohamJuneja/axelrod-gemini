// Shared run plans so projections match what the scripts actually do.
import fs from "node:fs";
import path from "node:path";
import type { Level, ModelKey } from "./models";

export interface Config {
  model: ModelKey;
  level: Level;
}

/** Calibration configs (micro-task 3). */
export const CALIBRATION_CONFIGS: Config[] = [
  { model: "hydrogen", level: "low" },
  { model: "hydrogen", level: "medium" },
  { model: "hydrogen", level: "high" },
  { model: "hydrogen", level: "xhigh" },
  { model: "neon", level: "high" },
];

const ALL_LIVE_CONFIGS: Config[] = [...CALIBRATION_CONFIGS, { model: "carbon", level: "high" }];

/**
 * Noise seed = deriveSeed(seed, opponent, rep): identical across configs, so every config
 * faces the SAME noise flips against a given opponent.
 */
export const LIVE_PLAN = {
  opponents: ["TitForTat", "AlwaysDefect", "Joss"],
  rounds: 20,
  reps: 1,
  noise: 0.05,
  seed: 1980,
};

export interface StrategyJob extends Config {
  sample: number;
  /** Disclosed in the strategy JSON. */
  promptSuffix?: string;
  maxOutputTokens?: number;
  noRetry?: boolean;
}

export const DECISIVE_SUFFIX = "Be decisive: a strong, simple strategy is better than an exhaustive analysis.";

/**
 * Collection plan. Hydrogen low/medium/high 1-3 are already cached. xhigh is dropped: every xhigh
 * strategy call hit the output ceiling (MAX_TOKENS) with no answer.
 */
const ALL_STRATEGY_JOBS: StrategyJob[] = [
  // Both hit MAX_TOKENS at 24k in micro-task 4 (.raw.json exists, so they're skipped, never retried).
  { model: "neon", level: "high", sample: 1 },
  { model: "carbon", level: "high", sample: 1 },
  // Micro-task 4b: one attempt each, decisive suffix (disclosed), 12k output cap.
  { model: "neon", level: "low", sample: 1, promptSuffix: DECISIVE_SUFFIX, maxOutputTokens: 12_000, noRetry: true },
  { model: "carbon", level: "low", sample: 1, promptSuffix: DECISIVE_SUFFIX, maxOutputTokens: 12_000, noRetry: true },
];

// ---- models found unavailable (403/404/"model not found") are skipped everywhere ----

interface UnavailableEntry {
  status?: number;
  message: string;
  ts: string;
}

const unavailableFile = () => path.join(process.cwd(), "results", "unavailable-models.json");

export function unavailableModels(): Partial<Record<ModelKey, UnavailableEntry>> {
  const f = unavailableFile();
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
}

export function markUnavailable(model: ModelKey, entry: UnavailableEntry) {
  const all = unavailableModels();
  all[model] = entry;
  fs.mkdirSync(path.dirname(unavailableFile()), { recursive: true });
  fs.writeFileSync(unavailableFile(), JSON.stringify(all, null, 2));
}

const available = (c: Config) => !unavailableModels()[c.model];

export function liveConfigs(): Config[] {
  return ALL_LIVE_CONFIGS.filter(available);
}

export function strategyPlan(): StrategyJob[] {
  return ALL_STRATEGY_JOBS.filter(available);
}
