// Strategy collection. DRY RUN by default; makes API calls only with --go.
//   npm run collect           -> plan + projected cost, no calls
//   npm run collect -- --go   -> actually call (cached samples are skipped)
// If a model answers 403/404/"model not found", it's marked unavailable in
// results/unavailable-models.json and skipped everywhere (collection and live).
import fs from "node:fs";
import path from "node:path";
import { isModelUnavailable } from "../lib/client";
import { spendCap, totalSpent, worstCaseUsd } from "../lib/cost";
import { MAX_OUTPUT_TOKENS, strategyCachePath, submitStrategy } from "../lib/gemini";
import { MODEL_IDS, type ModelKey } from "../lib/models";
import { markUnavailable, strategyPlan, type StrategyJob } from "../lib/plans";
import { estimateStrategyCall } from "../lib/projection";

const GO = process.argv.includes("--go");
const usd = (x: number) => `$${x.toFixed(5)}`;
const idOf = (j: StrategyJob) => `${j.model}-${j.level}-${j.sample}`;

type Outcome = { id: string; status: "ok" | "failed" | "skipped"; detail: string; usd?: number };

async function main() {
  const plan = strategyPlan();
  const cached = plan.filter((j) => fs.existsSync(strategyCachePath(j.model, j.level, j.sample)));
  const prevFailed = plan.filter(
    (j) => !cached.includes(j) && fs.existsSync(strategyCachePath(j.model, j.level, j.sample).replace(/\.json$/, ".raw.json"))
  );
  const todo = plan.filter((j) => !cached.includes(j) && !prevFailed.includes(j));
  console.log(
    `${GO ? "LIVE RUN" : "DRY RUN (pass --go to make calls)"}: ${todo.length} calls planned, ${cached.length} cached, ` +
      `${prevFailed.length} previously failed (not retried)`
  );
  let total = 0, worst = 0;
  for (const j of todo) {
    const e = estimateStrategyCall(j.model, j.level);
    const cap = j.maxOutputTokens ?? MAX_OUTPUT_TOKENS.strategy;
    const w = worstCaseUsd(MODEL_IDS[j.model], cap);
    total += e.usd;
    worst += w;
    const flags = [`max ${cap} tok`, j.noRetry ? "1 attempt" : "", j.promptSuffix ? `suffix: "${j.promptSuffix}"` : ""].filter(Boolean).join(", ");
    console.log(`  ${idOf(j).padEnd(18)} ~${e.promptTok}/${e.outTok}/${e.thoughtTok} tok  ~${usd(e.usd)}  (worst case ${usd(w)}; ${flags})`);
  }
  for (const j of prevFailed) console.log(`  ${idOf(j).padEnd(18)} SKIP: previously failed, .raw.json exists`);
  const spent = totalSpent(), cap = spendCap();
  console.log(`Projected: ~${usd(total)} (worst case ${usd(worst)}) | spent so far ${usd(spent)} | cap $${cap.toFixed(2)}`);
  if (spent + total > cap) console.log(`WARNING: projected spend would exceed the cap; the guard will stop the run at the cap.`);
  if (!GO || todo.length === 0) return;

  // Per model: run ONE job first as an availability probe, then the rest in parallel.
  // Models run concurrently; lib/client.ts caps calls in flight at 6.
  const outcomes: Outcome[] = [];
  const run = async (j: StrategyJob): Promise<boolean> => {
    try {
      const s = await submitStrategy(j);
      outcomes.push({ id: idOf(j), status: "ok", detail: s.name, usd: s.usd });
      return true;
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      if (isModelUnavailable(err)) {
        markUnavailable(j.model, { status: (err as { status?: number }).status, message: msg, ts: new Date().toISOString() });
        outcomes.push({ id: idOf(j), status: "failed", detail: `model unavailable: ${msg}` });
        return false;
      }
      outcomes.push({ id: idOf(j), status: "failed", detail: msg });
      return true; // other errors don't block the model's remaining jobs
    }
  };

  const byModel = new Map<ModelKey, StrategyJob[]>();
  for (const j of todo) byModel.set(j.model, [...(byModel.get(j.model) ?? []), j]);
  await Promise.all(
    [...byModel.values()].map(async ([first, ...rest]) => {
      if (!(await run(first))) {
        for (const j of rest) outcomes.push({ id: idOf(j), status: "skipped", detail: `${j.model} unavailable` });
        return;
      }
      await Promise.all(rest.map(run));
    })
  );

  const order = new Map(todo.map((j, i) => [idOf(j), i]));
  outcomes.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  console.log(`\n=== Collection results ===`);
  for (const o of outcomes) {
    console.log(`  ${o.status.toUpperCase().padEnd(7)} ${o.id.padEnd(18)} ${o.detail}${o.usd !== undefined ? `  ${usd(o.usd)}` : ""}`);
  }
  fs.writeFileSync(path.join(process.cwd(), "results", "collect-summary.json"), JSON.stringify(outcomes, null, 2));
  console.log(`Spent so far: ${usd(totalSpent())} of cap $${cap.toFixed(2)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
