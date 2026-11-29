// Export frontend data to public/data/ (target < 2 MB total). ZERO API calls.
import fs from "node:fs";
import path from "node:path";
import { readSpend, totalSpent, PRICES } from "../lib/cost";
import type { Move } from "../lib/game";
import { MODEL_IDS } from "../lib/models";
import { DECISIVE_SUFFIX, LIVE_PLAN, liveConfigs } from "../lib/plans";
import { movePrompt, STRATEGY_PROMPT } from "../lib/prompt";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "public", "data");
const R = (...p: string[]) => path.join(ROOT, "results", ...p);
const readJson = <T,>(p: string): T => JSON.parse(fs.readFileSync(p, "utf8")) as T;
fs.mkdirSync(OUT, { recursive: true });
const write = (name: string, data: unknown) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(data));
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

const analysis = readJson<{ liveByConfig: { config: string; budgetLimited: boolean; timeoutRate: number }[] }>(R("analysis.json"));
const budgetLimited = new Set(analysis.liveByConfig.filter((c) => c.budgetLimited).map((c) => c.config));

// ---------------------------------------------------------------- live.json
interface MoveFile {
  move: Move; reasoning: string; thoughtSummary: string; timeout?: boolean; failed?: string;
  tokens: { prompt: number; output: number; thoughts: number }; usd: number; model: string;
}
interface MatchFile { scores: [number, number]; intended: [Move[], Move[]]; executed: [Move[], Move[]] }

const live = {
  plan: LIVE_PLAN,
  configs: liveConfigs().map((c) => {
    const cfg = `${c.model}-${c.level}`;
    return {
      config: cfg,
      model: MODEL_IDS[c.model],
      level: c.level,
      budgetLimited: budgetLimited.has(cfg),
      timeoutRate: analysis.liveByConfig.find((x) => x.config === cfg)?.timeoutRate ?? null,
      matches: LIVE_PLAN.opponents.map((opp) => {
        const m = readJson<MatchFile>(R("live", cfg, `${opp}-rep0.match.json`));
        return {
          opponent: opp,
          scores: { llm: m.scores[0], bot: m.scores[1] },
          rounds: m.intended[0].map((_, r) => {
            const mv = readJson<MoveFile>(R("live", cfg, `${opp}-rep0-r${r}.json`));
            const timeout = mv.timeout === true || mv.failed === "MAX_TOKENS";
            return {
              round: r + 1,
              llm: {
                intended: m.intended[0][r],
                executed: m.executed[0][r],
                noiseFlip: m.intended[0][r] !== m.executed[0][r],
                timeout,
                reasoning: timeout ? "" : mv.reasoning,
                thought: (mv.thoughtSummary ?? "").slice(0, 200),
                thoughtTokens: mv.tokens.thoughts,
              },
              bot: {
                intended: m.intended[1][r],
                executed: m.executed[1][r],
                noiseFlip: m.intended[1][r] !== m.executed[1][r],
              },
            };
          }),
        };
      }),
    };
  }),
};
write("live.json", live);

// ---------------------------------------------------------------- strategies.json
const stratDir = path.join(ROOT, "strategies");
const stratFiles = fs.readdirSync(stratDir).sort();
const strategies = stratFiles
  .filter((f) => f.endsWith(".json") && !f.endsWith(".legacy.json") && !f.endsWith(".raw.json"))
  .map((f) => {
    const s = readJson<Record<string, unknown> & { tokens?: Record<string, number> }>(path.join(stratDir, f));
    const id = f.replace(".json", "");
    const [model, level, sample] = id.split("-");
    return {
      id,
      model: `gemini-4-${model}`,
      level,
      sample: Number(sample),
      name: s.name,
      philosophy: s.philosophy,
      code: s.code,
      tokens: s.tokens,
      usd: s.usd,
      promptSuffix: s.promptSuffix ?? null,
      maxOutputTokens: s.maxOutputTokens ?? null,
      promptHash: s.promptHash ?? null,
    };
  });
const failedStrategies = stratFiles
  .filter((f) => f.endsWith(".raw.json"))
  .map((f) => {
    const raw = readJson<{ failure?: string; usd?: number; candidates?: { finishReason?: string }[] }>(path.join(stratDir, f));
    return { id: f.replace(".raw.json", ""), reason: raw.failure ?? raw.candidates?.[0]?.finishReason ?? "unusable", usd: raw.usd ?? null };
  });
write("strategies.json", {
  strategies,
  failed: failedStrategies,
  excluded: [{ id: "hydrogen-low-1.legacy", reason: "Generated with an earlier prompt wording (noise described as 'occasionally' instead of '5%'); not used in tournaments." }],
});

// ---------------------------------------------------------------- tournaments + evolution
for (const f of ["tournament-noise0.json", "tournament-noise5.json"]) {
  const t = readJson<{ options: unknown; players: unknown; matrix: number[][]; leaderboard: unknown }>(R(f));
  write(f, { ...t, matrix: t.matrix.map((row) => row.map((x) => Math.round(x * 100) / 100)) });
}
const evo = readJson<{ names: string[]; generations: number; shares: number[][] }>(R("evolution-noise5.json"));
const t5ids = readJson<{ players: { id: string }[] }>(R("tournament-noise5.json")).players.map((p) => p.id);
write("evolution-noise5.json", { names: evo.names, ids: t5ids, generations: evo.generations, shares: evo.shares.map((g) => g.map(r5)) });

// ---------------------------------------------------------------- analysis.json
fs.copyFileSync(R("analysis.json"), path.join(OUT, "analysis.json"));

// ---------------------------------------------------------------- meta.json
const spend = readSpend();
const byModelLevel: Record<string, { calls: number; usd: number }> = {};
for (const e of spend) {
  const k = `${e.model}|${e.level}`;
  byModelLevel[k] = byModelLevel[k] ?? { calls: 0, usd: 0 };
  byModelLevel[k].calls++;
  byModelLevel[k].usd += e.usd;
}
const failedUsd = failedStrategies.reduce((s, f) => s + (f.usd ?? 0), 0);
const meta = {
  generatedAt: new Date().toISOString(),
  models: Object.entries(MODEL_IDS).map(([key, id]) => ({ key, id, priceUsdPer1M: PRICES[id] })),
  prompts: {
    strategy: STRATEGY_PROMPT,
    strategySuffix: { text: DECISIVE_SUFFIX, usedBy: strategies.filter((s) => s.promptSuffix).map((s) => s.id) },
    liveMoveTemplate: movePrompt(["C", "C", "C"], ["C", "D", "C"], 3),
    liveMoveTemplateNote: "Example rendered for round 4 with a 3-round history; the history lines change every round.",
  },
  tournament: { rounds: 200, reps: 20, noise: [0, 0.05], seed: 1980, sandboxTimeoutMs: 500, evolutionGenerations: evo.generations },
  live: { ...LIVE_PLAN, maxOutputTokensPerMove: 12000, noiseSeedNote: "Noise flips depend only on (opponent, rep), so every config faced the same flips against a given opponent." },
  spend: {
    totalUsd: Math.round(totalSpent() * 10000) / 10000,
    calls: spend.length,
    byModelLevel: Object.entries(byModelLevel).map(([k, v]) => {
      const [model, level] = k.split("|");
      return { model, level, calls: v.calls, usd: Math.round(v.usd * 10000) / 10000 };
    }),
    billedFailedStrategyCallsUsd: Math.round(failedUsd * 10000) / 10000,
    note: "Costs computed from the configured price table and the API's reported token counts, not from an invoice.",
  },
  caveats: [
    "Every xhigh strategy request (hydrogen and neon) ran out of output budget (MAX_TOKENS) without an answer; carbon rejected xhigh as unsupported. No xhigh strategies exist.",
    "neon-high and carbon-high strategy requests also hit MAX_TOKENS at 24k tokens. neon and carbon are represented by one low-level strategy each, generated with an extra prompt line (see prompts.strategySuffix).",
    `Live hydrogen-xhigh timed out on ${Math.round((analysis.liveByConfig.find((c) => c.config === "hydrogen-xhigh")?.timeoutRate ?? 0) * 100)}% of moves (12k-token cap); those moves were played as 'D'. It is flagged budgetLimited and kept out of headline charts.`,
    "carbon-high live play timed out on 10% of moves (played as 'D').",
    "Live play is short: 20 rounds x 1 rep per opponent. Several configs played identical sequences because they made the same choices under the same noise flips.",
    "Cooperation and forgiveness rates use intended moves (before noise); live rates exclude timeouts.",
    "One hydrogen-low-1 sample from an earlier prompt wording is excluded (strategies.json -> excluded).",
    "Some neon thought summaries contain the JSON answer itself rather than a reasoning summary.",
  ],
};
write("meta.json", meta);

// ---------------------------------------------------------------- size report
let total = 0;
for (const f of fs.readdirSync(OUT).sort()) {
  const size = fs.statSync(path.join(OUT, f)).size;
  total += size;
  console.log(`  ${f.padEnd(26)} ${(size / 1024).toFixed(1).padStart(8)} KB`);
}
console.log(`  ${"TOTAL".padEnd(26)} ${(total / 1024).toFixed(1).padStart(8)} KB  (limit 2048 KB)${total > 2 * 1024 * 1024 ? "  OVER LIMIT" : ""}`);
