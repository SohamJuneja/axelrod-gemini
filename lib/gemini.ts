// Gemini-facing functions. Every request goes through lib/client.ts (spend guard + ledger).
import { Type } from "@google/genai";
import fs from "node:fs";
import path from "node:path";
import { callModel } from "./client";
import type { Move } from "./game";
import { MODEL_IDS, modelKey, THINKING, type Level, type ModelKey } from "./models";
import { movePrompt, promptHash, STRATEGY_PROMPT } from "./prompt";

export type { Level, ModelKey } from "./models";

/** Output cap per call (thinking tokens count toward it). Also sets each call's worst-case cost. */
export const MAX_OUTPUT_TOKENS = { strategy: 24_000, move: 12_000 };

// ---------------------------------------------------------------- strategies

export interface StrategyResult {
  name: string;
  philosophy: string;
  code: string;
  model: string;
  level: Level;
  tokens: { prompt?: number; output?: number; thoughts?: number; total?: number };
  latencyMs: number;
  usd?: number;
  promptHash?: string;
  /** Disclosure: extra line appended to STRATEGY_PROMPT for this sample only (absent = standard prompt). */
  promptSuffix?: string;
  maxOutputTokens?: number;
}

const STRATEGY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING },
    philosophy: { type: Type.STRING },
    code: { type: Type.STRING },
  },
  required: ["name", "philosophy", "code"],
  propertyOrdering: ["name", "philosophy", "code"],
};

export function strategyCachePath(model: ModelKey | string, level: Level, sample: number): string {
  return path.join(process.cwd(), "strategies", `${modelKey(model)}-${level}-${sample}.json`);
}

export async function submitStrategy({
  model,
  level,
  sample,
  promptSuffix,
  maxOutputTokens = MAX_OUTPUT_TOKENS.strategy,
  noRetry = false,
}: {
  model: ModelKey | string;
  level: Level;
  sample: number;
  /** Appended to the standard prompt on its own line, and recorded in the result JSON. */
  promptSuffix?: string;
  maxOutputTokens?: number;
  /** One attempt only: don't retry 429/5xx. */
  noRetry?: boolean;
}): Promise<StrategyResult> {
  const prompt = promptSuffix ? `${STRATEGY_PROMPT}\n\n${promptSuffix}` : STRATEGY_PROMPT;
  const key = modelKey(model);
  const file = strategyCachePath(key, level, sample);
  if (fs.existsSync(file)) {
    console.log(`[gemini] cache hit: ${path.relative(process.cwd(), file)} (no API call)`);
    return JSON.parse(fs.readFileSync(file, "utf8")) as StrategyResult;
  }

  const id = `${key}-${level}-${sample}`;
  const rawFile = file.replace(/\.json$/, ".raw.json");
  if (fs.existsSync(rawFile)) {
    // A paid call already failed for this sample; never pay for it again automatically.
    throw new Error(`Strategy ${id}: previously failed (see ${path.relative(process.cwd(), rawFile)}); not retrying`);
  }
  console.log(`[gemini] cache miss -> calling ${MODEL_IDS[key]} for strategy ${id}`);
  const { response, latencyMs, tokens, usd, finishReason } = await callModel({
    purpose: `strategy ${id}${promptSuffix ? " (+suffix)" : ""}`,
    model: MODEL_IDS[key],
    level,
    contents: prompt,
    maxRetries: noRetry ? 0 : undefined,
    config: {
      responseMimeType: "application/json",
      responseSchema: STRATEGY_SCHEMA,
      maxOutputTokens,
      thinkingConfig: { thinkingLevel: THINKING[level] },
    },
  });

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disclosure = { ...(promptSuffix ? { promptSuffix } : {}), maxOutputTokens, promptHash: promptHash(prompt) };
  const saveRaw = (reason: string) =>
    fs.writeFileSync(rawFile, JSON.stringify({ failure: reason, tokens, usd, ...disclosure, response }, null, 2));

  if (finishReason === "MAX_TOKENS") {
    saveRaw("MAX_TOKENS");
    throw new Error(`Strategy ${id}: MAX_TOKENS (${tokens.thoughts} thinking tokens, $${usd.toFixed(4)}); raw saved, not retrying`);
  }

  const text = response.text;
  let parsed: { name: string; philosophy: string; code: string };
  try {
    if (!text) throw new Error(`empty response (finishReason ${finishReason ?? "?"})`);
    parsed = JSON.parse(text);
  } catch (err) {
    // Keep the paid-for output so it isn't lost.
    saveRaw(`unusable: ${(err as Error).message}`);
    throw new Error(`Strategy ${id}: model output unusable (raw saved): ${(err as Error).message}`);
  }

  const result: StrategyResult = {
    name: parsed.name,
    philosophy: parsed.philosophy,
    code: parsed.code,
    model: response.modelVersion ?? MODEL_IDS[key],
    level,
    tokens,
    latencyMs,
    usd,
    ...disclosure,
  };
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  console.log(`[gemini] cached -> ${path.relative(process.cwd(), file)}`);
  return result;
}

// ---------------------------------------------------------------- live play

export interface LiveMove {
  move: Move;
  reasoning: string;
  thoughtSummary: string;
  /** true if the model's answer wasn't a valid move and 'D' was substituted. */
  invalid?: boolean;
  /** Set when the call failed after being billed (e.g. "MAX_TOKENS"); raw response is in the .raw.json. */
  failed?: string;
  /** true when the model ran out of its 12k output budget (MAX_TOKENS) and 'D' was played for it. */
  timeout?: boolean;
  model: string;
  level: Level;
  opponentLabel: string;
  rep: number;
  round: number;
  history: { my: string; their: string };
  tokens: { prompt: number; output: number; thoughts: number; total: number };
  usd: number;
  latencyMs: number;
  promptHash: string;
  ts: string;
}

const MOVE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    move: { type: Type.STRING, enum: ["C", "D"] },
    reasoning: { type: Type.STRING },
  },
  required: ["move", "reasoning"],
  propertyOrdering: ["move", "reasoning"],
};

/** Some levels return the thought summary as JSON {"summary": "..."}; keep just the text. */
export function normalizeThought(text: string): string {
  const t = text.trim();
  if (!t.startsWith("{")) return t;
  try {
    const j = JSON.parse(t) as { summary?: unknown };
    if (j && typeof j.summary === "string") return j.summary.trim();
  } catch {
    /* not JSON: keep as-is */
  }
  return t;
}

const safeLabel = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");

export function liveCachePath(model: ModelKey | string, level: Level, opponentLabel: string, rep: number, round: number): string {
  return path.join(
    process.cwd(),
    "results",
    "live",
    `${modelKey(model)}-${level}`,
    `${safeLabel(opponentLabel)}-rep${rep}-r${round}.json`
  );
}

export async function getMove(args: {
  model: ModelKey | string;
  level: Level;
  myHist: Move[]; // EXECUTED moves
  theirHist: Move[]; // EXECUTED moves
  round: number; // 0-based
  opponentLabel: string; // for cache path only; never shown to the model
  rep: number;
}): Promise<LiveMove> {
  const { level, myHist, theirHist, round, opponentLabel, rep } = args;
  const key = modelKey(args.model);
  if (myHist.length !== round || theirHist.length !== round) {
    throw new Error(`getMove: history length (${myHist.length}/${theirHist.length}) != round ${round}`);
  }
  const history = { my: myHist.join(""), their: theirHist.join("") };
  const file = liveCachePath(key, level, opponentLabel, rep, round);

  if (fs.existsSync(file)) {
    const cached = JSON.parse(fs.readFileSync(file, "utf8")) as LiveMove;
    if (cached.history.my !== history.my || cached.history.their !== history.their) {
      throw new Error(
        `Cached move ${path.relative(process.cwd(), file)} was made for a different history ` +
          `(${cached.history.my}/${cached.history.their} vs ${history.my}/${history.their}). ` +
          `Not overwriting a paid result; move or delete it deliberately.`
      );
    }
    return { ...cached, thoughtSummary: normalizeThought(cached.thoughtSummary ?? "") };
  }

  const prompt = movePrompt(myHist, theirHist, round);
  const { response, latencyMs, tokens, usd, finishReason } = await callModel({
    purpose: `move ${key}-${level} vs ${opponentLabel} rep${rep} r${round}`,
    model: MODEL_IDS[key],
    level,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: MOVE_SCHEMA,
      maxOutputTokens: MAX_OUTPUT_TOKENS.move,
      thinkingConfig: { thinkingLevel: THINKING[level], includeThoughts: true },
    },
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });

  if (finishReason === "MAX_TOKENS") {
    // Billed but no answer: save raw, record as a failure, substitute 'D', and cache that
    // so neither this run nor a resumed run pays for the same move again.
    fs.writeFileSync(file.replace(/\.json$/, ".raw.json"), JSON.stringify({ failure: "MAX_TOKENS", tokens, usd, response }, null, 2));
    console.warn(`[gemini] ${key}-${level} vs ${opponentLabel} r${round}: MAX_TOKENS (${tokens.thoughts} thinking, $${usd.toFixed(4)}); using 'D', not retrying`);
    const failed: LiveMove = {
      move: "D",
      reasoning: "",
      thoughtSummary: "",
      invalid: true,
      failed: "MAX_TOKENS",
      timeout: true,
      model: response.modelVersion ?? MODEL_IDS[key],
      level,
      opponentLabel,
      rep,
      round,
      history,
      tokens,
      usd,
      latencyMs,
      promptHash: promptHash(prompt),
      ts: new Date().toISOString(),
    };
    fs.writeFileSync(file, JSON.stringify(failed, null, 2));
    return failed;
  }

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const thoughtSummary = parts
    .filter((p) => p.thought && p.text)
    .map((p) => normalizeThought(p.text ?? ""))
    .join("\n")
    .trim();

  let move: Move = "D";
  let reasoning = "";
  let invalid = false;
  try {
    const parsed = JSON.parse(response.text ?? "") as { move?: unknown; reasoning?: unknown };
    if (parsed.move === "C" || parsed.move === "D") move = parsed.move;
    else invalid = true;
    reasoning = typeof parsed.reasoning === "string" ? parsed.reasoning : "";
  } catch {
    invalid = true;
    reasoning = `<unparseable: ${(response.text ?? "").slice(0, 200)}>`;
  }
  if (invalid) console.warn(`[gemini] ${key}-${level} r${round}: invalid move output, using 'D'`);

  const result: LiveMove = {
    move,
    reasoning,
    thoughtSummary,
    ...(invalid ? { invalid } : {}),
    model: response.modelVersion ?? MODEL_IDS[key],
    level,
    opponentLabel,
    rep,
    round,
    history,
    tokens,
    usd,
    latencyMs,
    promptHash: promptHash(prompt),
    ts: new Date().toISOString(),
  };
  // Cache even invalid answers: the call was paid for.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  return result;
}
