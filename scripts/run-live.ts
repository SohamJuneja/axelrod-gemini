// Live play: the LLM picks every move itself against classic bots. DRY RUN by default.
//   npm run live           -> plan + projected cost, no calls
//   npm run live -- --go   -> actually call (cached moves are reused, so a crash resumes free)
import fs from "node:fs";
import path from "node:path";
import { BOTS } from "../lib/bots";
import { isModelUnavailable } from "../lib/client";
import { spendCap, totalSpent, worstCaseUsd } from "../lib/cost";
import { deriveSeed, playMatchAsync, rate, rateOrNull, type MatchResult, type Move } from "../lib/game";
import { getMove, liveCachePath, MAX_OUTPUT_TOKENS } from "../lib/gemini";
import { MODEL_IDS } from "../lib/models";
import { LIVE_PLAN, liveConfigs, markUnavailable } from "../lib/plans";
import { estimateMoveCall } from "../lib/projection";

const GO = process.argv.includes("--go");
const usd = (x: number) => `$${x.toFixed(5)}`;
const { opponents, rounds, reps, noise, seed } = LIVE_PLAN;

async function main() {
  const configs = liveConfigs();
  console.log(
    `${GO ? "LIVE RUN" : "DRY RUN (pass --go to make calls)"}: ${configs.length} configs x ${opponents.length} opponents ` +
      `(${opponents.join(", ")}) x ${rounds} rounds x ${reps} rep, noise ${noise * 100}%, seed ${seed}`
  );
  let totalCalls = 0, total = 0, worst = 0;
  for (const c of configs) {
    let n = 0, cached = 0;
    for (const opp of opponents)
      for (let rep = 0; rep < reps; rep++)
        for (let r = 0; r < rounds; r++) {
          if (fs.existsSync(liveCachePath(c.model, c.level, opp, rep, r))) cached++;
          else n++;
        }
    const e = estimateMoveCall(c.model, c.level);
    if (e) total += e.usd * n;
    worst += worstCaseUsd(MODEL_IDS[c.model], MAX_OUTPUT_TOKENS.move) * n;
    totalCalls += n;
    console.log(
      `  ${`${c.model}-${c.level}`.padEnd(16)} ${n} calls (${cached} cached)  ` +
        (e ? `x ${usd(e.usd)} = ~${usd(e.usd * n)}${e.basis ? `  (est. from ${e.basis})` : ""}` : "no estimate")
    );
  }
  const spent = totalSpent(), cap = spendCap();
  console.log(
    `Projected: ${totalCalls} calls, ~${usd(total)} (worst case if every call hit ${MAX_OUTPUT_TOKENS.move} tokens: ${usd(worst)}) | ` +
      `spent so far ${usd(spent)} | cap $${cap.toFixed(2)}`
  );
  if (spent + total > cap) console.log(`WARNING: projected spend would exceed the cap; the guard will stop the run at the cap.`);
  if (!GO || totalCalls === 0) return;

  // One async match per (config, opponent, rep). Rounds within a match are sequential;
  // matches run concurrently, and lib/client.ts caps calls in flight at 6.
  // Noise seed depends only on (opponent, rep): every config faces the same flips vs a given opponent.
  const jobs = configs.flatMap((c) =>
    opponents.flatMap((opp) => Array.from({ length: reps }, (_, rep) => ({ ...c, opp, rep })))
  );
  const settled = await Promise.allSettled(
    jobs.map(async (j) => {
      const thoughts: number[] = [];
      const failedRounds: number[] = [];
      const llm = async (my: Move[], their: Move[], round: number) => {
        try {
          const m = await getMove({ model: j.model, level: j.level, myHist: my, theirHist: their, round, opponentLabel: j.opp, rep: j.rep });
          thoughts.push(m.tokens.thoughts);
          if (m.failed) failedRounds.push(round);
          return m.move;
        } catch (err) {
          if (isModelUnavailable(err)) {
            markUnavailable(j.model, {
              status: (err as { status?: number }).status,
              message: (err as Error)?.message ?? String(err),
              ts: new Date().toISOString(),
            });
          }
          throw err;
        }
      };
      const result = await playMatchAsync(llm, BOTS[j.opp], { rounds, noise, seed: deriveSeed(seed, j.opp, j.rep) });
      const out = path.join(process.cwd(), "results", "live", `${j.model}-${j.level}`, `${j.opp}-rep${j.rep}.match.json`);
      fs.writeFileSync(out, JSON.stringify({ ...result, thoughtTokens: thoughts, failedRounds }, null, 2));
      return { result, thoughts, failedRounds };
    })
  );

  console.log(`\n=== Live matches ===`);
  const errors: string[] = [];
  const perConfig = new Map<string, { matches: { opp: string; m: MatchResult }[]; thoughts: number[] }>();
  settled.forEach((s, i) => {
    const j = jobs[i];
    const key = `${j.model}-${j.level}`;
    const id = `${key} vs ${j.opp} rep${j.rep}`;
    if (s.status === "rejected") {
      const msg = (s.reason as Error)?.message ?? String(s.reason);
      errors.push(`${id}: ${msg}`);
      console.log(`  FAIL ${id}: ${msg}`);
      return;
    }
    const { result: m, thoughts, failedRounds } = s.value;
    const g = perConfig.get(key) ?? { matches: [], thoughts: [] };
    g.matches.push({ opp: j.opp, m });
    g.thoughts.push(...thoughts);
    for (const r of failedRounds) errors.push(`${id} r${r}: MAX_TOKENS (move counted as 'D')`);
    perConfig.set(key, g);
    console.log(`  ${id.padEnd(38)} ${String(m.scores[0]).padStart(3)}-${String(m.scores[1]).padEnd(3)}  LLM ${m.executed[0].join("")}  bot ${m.executed[1].join("")}`);
  });

  const summary = [...perConfig.entries()].map(([config, g]) => {
    const st = g.matches.reduce(
      (a, { m }) => ({
        coop: a.coop + m.stats[0].cooperations,
        moves: a.moves + m.stats[0].moves,
        afterD: a.afterD + m.stats[0].afterOpponentDefect,
        forgave: a.forgave + m.stats[0].forgaveAfterDefect,
      }),
      { coop: 0, moves: 0, afterD: 0, forgave: 0 }
    );
    return {
      config,
      coopRate: rate(st.coop, st.moves),
      forgivenessRate: rateOrNull(st.forgave, st.afterD),
      forgivenessSample: st.afterD,
      scores: Object.fromEntries(g.matches.map(({ opp, m }) => [opp, { llm: m.scores[0], bot: m.scores[1] }])),
      avgThoughtTokens: g.thoughts.length ? g.thoughts.reduce((s, x) => s + x, 0) / g.thoughts.length : 0,
      moves: g.thoughts.length,
    };
  });
  fs.writeFileSync(
    path.join(process.cwd(), "results", "live-summary.json"),
    JSON.stringify({ plan: LIVE_PLAN, configs: summary, errors }, null, 2)
  );
  console.log(`Wrote results/live-summary.json | spent so far ${usd(totalSpent())} of cap $${cap.toFixed(2)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
