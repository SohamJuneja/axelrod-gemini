// Cost projections from measured usage (no API calls).
import fs from "node:fs";
import path from "node:path";
import { usdFor } from "./cost";
import { LEVELS, MODEL_IDS, type Level, type ModelKey } from "./models";

export interface CalibrationEntry {
  model: ModelKey;
  level: Level;
  promptTok: number;
  outTok: number;
  thoughtTok: number;
  usd: number;
}

export interface Estimate {
  promptTok: number;
  outTok: number;
  thoughtTok: number;
  usd: number;
  /** Where the numbers came from, when not a direct measurement. */
  basis?: string;
}

const CALIBRATION_FILE = () => path.join(process.cwd(), "results", "calibration.json");
const FALLBACK_MULT: Record<Level, number> = { low: 1, medium: 2, high: 4, xhigh: 8 };

export function readCalibration(): CalibrationEntry[] {
  const f = CALIBRATION_FILE();
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as CalibrationEntry[]) : [];
}

export function writeCalibration(entries: CalibrationEntry[]) {
  fs.mkdirSync(path.dirname(CALIBRATION_FILE()), { recursive: true });
  fs.writeFileSync(CALIBRATION_FILE(), JSON.stringify(entries, null, 2));
}

/**
 * Per-call estimate for a live move: that config's calibration call if it has one,
 * else another model's calibration at the same level, repriced for this model.
 */
export function estimateMoveCall(model: ModelKey, level: Level, calib = readCalibration()): Estimate | null {
  const c = calib.find((e) => e.model === model && e.level === level);
  if (c) return { promptTok: c.promptTok, outTok: c.outTok, thoughtTok: c.thoughtTok, usd: c.usd };
  const proxy = calib.find((e) => e.level === level && e.model !== "hydrogen") ?? calib.find((e) => e.level === level);
  if (!proxy) return null;
  return {
    promptTok: proxy.promptTok,
    outTok: proxy.outTok,
    thoughtTok: proxy.thoughtTok,
    usd: usdFor(MODEL_IDS[model], proxy.promptTok, proxy.outTok, proxy.thoughtTok),
    basis: `${proxy.model}-${proxy.level} tokens, ${model} prices`,
  };
}

/**
 * Thinking-token multiplier per level relative to low, measured on hydrogen in calibration.
 * Falls back to 1/2/4/8 for any level that can't be measured. Never below 1.
 */
export function levelMultipliers(calib = readCalibration()): { mult: Record<Level, number>; measured: Level[] } {
  const h = (l: Level) => calib.find((e) => e.model === "hydrogen" && e.level === l);
  const low = h("low")?.thoughtTok ?? 0;
  const mult = { ...FALLBACK_MULT };
  const measured: Level[] = [];
  if (low > 0) {
    for (const l of LEVELS) {
      const t = h(l)?.thoughtTok;
      if (t !== undefined) {
        mult[l] = Math.max(1, t / low);
        measured.push(l);
      }
    }
  }
  return { mult, measured };
}

/** Base usage for a strategy call: the original hydrogen-low-1 smoke-test result (now .legacy.json). */
export function strategyBaseUsage(): { promptTok: number; outTok: number; thoughtTok: number } {
  const f = path.join(process.cwd(), "strategies", "hydrogen-low-1.legacy.json");
  if (!fs.existsSync(f)) throw new Error("strategies/hydrogen-low-1.legacy.json missing; can't estimate strategy cost");
  const t = (JSON.parse(fs.readFileSync(f, "utf8")) as { tokens: Record<string, number> }).tokens;
  return { promptTok: t.prompt ?? 0, outTok: t.output ?? 0, thoughtTok: t.thoughts ?? 0 };
}

/** Strategy call estimate: hydrogen-low-1 usage, thoughts scaled by level, priced per model. */
export function estimateStrategyCall(model: ModelKey, level: Level, calib = readCalibration()): Estimate {
  const base = strategyBaseUsage();
  const { mult } = levelMultipliers(calib);
  const thoughtTok = Math.round(base.thoughtTok * mult[level]);
  return {
    promptTok: base.promptTok,
    outTok: base.outTok,
    thoughtTok,
    usd: usdFor(MODEL_IDS[model], base.promptTok, base.outTok, thoughtTok),
  };
}
