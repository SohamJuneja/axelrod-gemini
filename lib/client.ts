// The ONLY place that talks to the Gemini API. Guards spend, records spend,
// retries 429/5xx with backoff, and limits concurrency to 4.
import {
  ApiError,
  GoogleGenAI,
  type GenerateContentConfig,
  type GenerateContentResponse,
} from "@google/genai";
import fs from "node:fs";
import path from "node:path";
import { admit, PRICES, recordSpend, usdFor, worstCaseUsd } from "./cost";
import { getEnv } from "./env";

const API_LOCK_FILE = () => path.join(process.cwd(), "results", "API_LOCKED");

const MAX_PARALLEL = 4;
const MAX_RETRIES = 4;
const BASE_DELAY_MS = 2000;
const MAX_DELAY_MS = 60_000;

let ai: GoogleGenAI | null = null;
function client(): GoogleGenAI {
  if (ai) return ai;
  const apiKey = getEnv("GEMINI_API_KEY");
  if (!apiKey) throw new Error("GEMINI_API_KEY not found in environment or axelrod-gemini/.env.local");
  ai = new GoogleGenAI({ apiKey });
  return ai;
}

// --- concurrency limit ---
let active = 0;
const waiters: (() => void)[] = [];
async function acquire() {
  if (active < MAX_PARALLEL) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  active++;
}
function release() {
  active--;
  waiters.shift()?.();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelayMs(err: unknown, attempt: number): number {
  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  if (m) return Math.min(MAX_DELAY_MS, Math.ceil(Number(m[1]) * 1000) + 250);
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt + Math.floor(Math.random() * 500));
}

/** 403/404 or "model not found": the model isn't available to this key. */
export function isModelUnavailable(err: unknown): boolean {
  const status = err instanceof ApiError ? err.status : undefined;
  const msg = err instanceof Error ? err.message : String(err);
  return status === 403 || status === 404 || /model[^.]*not found|not found[^.]*model/i.test(msg);
}

export interface CallResult {
  response: GenerateContentResponse;
  latencyMs: number;
  tokens: { prompt: number; output: number; thoughts: number; total: number };
  usd: number;
  attempts: number;
  finishReason?: string;
}

export async function callModel(args: {
  purpose: string;
  model: string; // full id, e.g. "gemini-4-hydrogen"
  level: string;
  contents: string;
  config: GenerateContentConfig;
  /** Override retry count for 429/5xx (0 = single attempt). */
  maxRetries?: number;
}): Promise<CallResult> {
  // Permanent kill switch: the project owner ended paid calls after micro-task 5A.
  if (fs.existsSync(API_LOCK_FILE())) {
    throw new Error(`API LOCKED: ${API_LOCK_FILE()} exists; paid calls are permanently disabled for this project`);
  }
  const { purpose, model, level, contents, config } = args;
  const maxRetries = args.maxRetries ?? MAX_RETRIES;
  if (!PRICES[model]) throw new Error(`No price for model "${model}"; refusing to call it`);
  // A bounded worst case is required for the cap guard, so every call must set maxOutputTokens.
  if (!config.maxOutputTokens || config.maxOutputTokens <= 0) {
    throw new Error(`${purpose}: maxOutputTokens must be set (the spend guard needs a worst case)`);
  }
  const worst = worstCaseUsd(model, config.maxOutputTokens);

  await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      // Before EVERY request (including retries): spent + in-flight worst cases + this worst case < cap.
      const releaseReservation = await admit(worst);
      const t0 = Date.now();
      try {
        const response = await client().models.generateContent({ model, contents, config });
        const latencyMs = Date.now() - t0;

        const u = response.usageMetadata;
        if (!u) console.warn(`[api] ${purpose}: response had no usageMetadata; recording 0 tokens`);
        const tokens = {
          prompt: u?.promptTokenCount ?? 0,
          output: u?.candidatesTokenCount ?? 0,
          thoughts: u?.thoughtsTokenCount ?? 0,
          total: u?.totalTokenCount ?? 0,
        };
        const usd = usdFor(model, tokens.prompt, tokens.output, tokens.thoughts);
        recordSpend({
          ts: new Date().toISOString(),
          model,
          level,
          purpose,
          promptTok: tokens.prompt,
          outTok: tokens.output,
          thoughtTok: tokens.thoughts,
          usd,
        });
        releaseReservation(); // only after the real cost is in the ledger
        // MAX_TOKENS is returned (not thrown) so the caller saves .raw.json and records a failure.
        // It is never retried: the tokens were billed.
        const finishReason = response.candidates?.[0]?.finishReason;
        return { response, latencyMs, tokens, usd, attempts: attempt + 1, finishReason };
      } catch (err) {
        releaseReservation(); // API errors (429/5xx/4xx) aren't billed
        const status = err instanceof ApiError ? err.status : undefined;
        const msg = err instanceof Error ? err.message : String(err);
        const dailyQuota = status === 429 && /PerDay/i.test(msg);
        const retryable = (status === 429 && !dailyQuota) || (status !== undefined && status >= 500 && status < 600);
        if (!retryable || attempt >= maxRetries) {
          console.error(`[api] ${purpose} (${model}, ${level}) failed${dailyQuota ? " (daily quota, not retrying)" : ""}. Error verbatim:`);
          console.error(err);
          throw err;
        }
        const delay = retryDelayMs(err, attempt);
        console.warn(`[api] ${purpose}: HTTP ${status}, retry ${attempt + 1}/${maxRetries} in ${delay} ms`);
        await sleep(delay);
      }
    }
  } finally {
    release();
  }
}
