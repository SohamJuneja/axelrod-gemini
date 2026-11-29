// Spend ledger + hard cap. Every API call is admitted and recorded here (via lib/client.ts).
import fs from "node:fs";
import path from "node:path";
import { getEnv } from "./env";

/** USD per 1M tokens. Thinking tokens are billed as output. */
export const PRICES: Record<string, { in: number; out: number }> = {
  "gemini-4-hydrogen": { in: 1.5, out: 7.5 },
  "gemini-4-neon": { in: 3, out: 15 },
  "gemini-4-carbon": { in: 2, out: 10 },
};

export const DEFAULT_SPEND_CAP_USD = 10;

export interface SpendEntry {
  ts: string;
  model: string;
  level: string;
  purpose: string;
  promptTok: number;
  outTok: number;
  thoughtTok: number;
  usd: number;
}

export function spendFile(): string {
  return path.join(process.cwd(), "results", "spend.jsonl");
}

export function usdFor(model: string, promptTok: number, outTok: number, thoughtTok: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for model "${model}"; refusing to call it`);
  return (promptTok * p.in + (outTok + thoughtTok) * p.out) / 1_000_000;
}

export function readSpend(): SpendEntry[] {
  const file = spendFile();
  if (!fs.existsSync(file)) return [];
  const out: SpendEntry[] = [];
  for (const [i, line] of fs.readFileSync(file, "utf8").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as SpendEntry);
    } catch {
      // A corrupt ledger must not silently lower the total: fail closed.
      throw new Error(`spend.jsonl line ${i + 1} is not valid JSON; fix the ledger before making calls`);
    }
  }
  return out;
}

export function totalSpent(): number {
  return readSpend().reduce((s, e) => s + (Number.isFinite(e.usd) ? e.usd : 0), 0);
}

export function callsInLast24h(): number {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  return readSpend().filter((e) => Date.parse(e.ts) >= cutoff).length;
}

export function spendCap(): number {
  const raw = getEnv("SPEND_CAP_USD");
  if (raw === undefined) return DEFAULT_SPEND_CAP_USD;
  const cap = Number(raw);
  if (!Number.isFinite(cap) || cap < 0) throw new Error(`SPEND_CAP_USD="${raw}" is not a valid number`);
  return cap;
}

/** Worst-case cost of one call: maxOutputTokens x the model's output price (thinking counts as output). */
export function worstCaseUsd(model: string, maxOutputTokens: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for model "${model}"; refusing to call it`);
  return (maxOutputTokens * p.out) / 1_000_000;
}

// Worst-case USD reserved by calls currently in flight.
let reservedUsd = 0;
let releaseWaiters: (() => void)[] = [];

export function reservedInFlightUsd(): number {
  return reservedUsd;
}

/** Throws if spent + worst case of every call in flight + this call's worst case >= cap. */
export function guard(worstUsd = 0): void {
  const total = totalSpent();
  const cap = spendCap();
  if (total + reservedUsd + worstUsd >= cap) {
    throw new Error(
      `SPEND CAP HIT: spent $${total.toFixed(4)} + in-flight worst case $${reservedUsd.toFixed(4)} ` +
        `+ this call's worst case $${worstUsd.toFixed(4)} >= cap $${cap.toFixed(2)}`
    );
  }
}

/**
 * Call before EVERY API request. Reserves this call's worst case and returns a release function.
 * Release only AFTER recordSpend, so the ledger + reservations never under-count.
 * If the call doesn't fit only because of other in-flight reservations, it waits for them to settle
 * and re-checks the real ledger. If it can't fit with nothing in flight, it throws SPEND CAP HIT.
 */
export async function admit(worstUsd: number): Promise<() => void> {
  for (;;) {
    try {
      guard(worstUsd);
    } catch (err) {
      if (reservedUsd <= 0) throw err;
      await new Promise<void>((resolve) => releaseWaiters.push(resolve));
      continue;
    }
    reservedUsd += worstUsd;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      reservedUsd = Math.max(0, reservedUsd - worstUsd);
      const waiting = releaseWaiters;
      releaseWaiters = [];
      waiting.forEach((fn) => fn());
    };
  }
}

export function recordSpend(entry: SpendEntry): void {
  const file = spendFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
}
