// EXACTLY 5 getMove calls (one per LIVE_CONFIG), all cached. Re-running costs nothing.
import fs from "node:fs";
import { callsInLast24h, spendCap, totalSpent } from "../lib/cost";
import type { Move } from "../lib/game";
import { getMove, strategyCachePath, type LiveMove } from "../lib/gemini";
import { CALIBRATION_CONFIGS, LIVE_PLAN, liveConfigs, strategyPlan } from "../lib/plans";
import {
  estimateMoveCall,
  estimateStrategyCall,
  levelMultipliers,
  writeCalibration,
  type CalibrationEntry,
} from "../lib/projection";

// Fixed history: 6 rounds; opponent defected in round 4 (index 3), cooperated otherwise.
const MY: Move[] = ["C", "C", "C", "C", "C", "C"];
const THEIRS: Move[] = ["C", "C", "C", "D", "C", "C"];

const usd = (x: number) => `$${x.toFixed(5)}`;
const oneLine = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t || "(none)";
};

async function main() {
  console.log(`Spent so far: ${usd(totalSpent())} of cap $${spendCap().toFixed(2)} | calls in last 24h: ${callsInLast24h()}`);
  console.log(`Calibration history  You: ${MY.join("")}  Them: ${THEIRS.join("")}  -> deciding round 7\n`);

  const settled = await Promise.allSettled(
    CALIBRATION_CONFIGS.map((c) =>
      getMove({ ...c, myHist: MY, theirHist: THEIRS, round: MY.length, opponentLabel: "calibration", rep: 0 })
    )
  );

  console.log("\n=== Calibration (1 call per config) ===");
  console.log("model     level   move  in/out/think tokens     USD       latency");
  console.log("-".repeat(68));
  const calib: CalibrationEntry[] = [];
  settled.forEach((s, i) => {
    const c = CALIBRATION_CONFIGS[i];
    const head = `${c.model.padEnd(9)} ${c.level.padEnd(7)}`;
    if (s.status === "rejected") {
      console.log(`${head} FAILED: ${(s.reason as Error)?.message ?? s.reason}`);
      return;
    }
    const m: LiveMove = s.value;
    const tok = `${m.tokens.prompt}/${m.tokens.output}/${m.tokens.thoughts}`;
    console.log(`${head} ${m.move.padEnd(5)} ${tok.padEnd(22)}  ${usd(m.usd)}  ${m.latencyMs} ms`);
    console.log(`    reasoning: ${m.reasoning}`);
    console.log(`    thoughts:  ${oneLine(m.thoughtSummary, 110)}`);
    calib.push({ model: c.model, level: c.level, promptTok: m.tokens.prompt, outTok: m.tokens.output, thoughtTok: m.tokens.thoughts, usd: m.usd });
  });
  writeCalibration(calib);

  // (a) live run projection
  const { opponents, rounds, reps, noise } = LIVE_PLAN;
  const LIVE_CONFIGS = liveConfigs();
  const perConfigCalls = opponents.length * rounds * reps;
  console.log(`\n=== Projection (a): live run ===`);
  console.log(`${LIVE_CONFIGS.length} configs x ${opponents.length} opponents (${opponents.join(", ")}) x ${rounds} rounds x ${reps} rep, noise ${noise * 100}%`);
  let liveTotal = 0, liveCalls = 0;
  for (const c of LIVE_CONFIGS) {
    const e = estimateMoveCall(c.model, c.level, calib);
    if (!e) {
      console.log(`  ${c.model}-${c.level}: no calibration data, can't project`);
      continue;
    }
    liveTotal += e.usd * perConfigCalls;
    liveCalls += perConfigCalls;
    console.log(`  ${`${c.model}-${c.level}`.padEnd(16)} ${perConfigCalls} calls x ${usd(e.usd)} = ${usd(e.usd * perConfigCalls)}`);
  }
  console.log(`  TOTAL: ${liveCalls} calls, ~${usd(liveTotal)}  (prompt grows ~1 token/round with history; ignored)`);

  // (b) strategy collection projection
  const { mult, measured } = levelMultipliers(calib);
  console.log(`\n=== Projection (b): strategy collection ===`);
  console.log(
    `Base: hydrogen-low-1 usage. Thinking-token multipliers vs low: ` +
      (["low", "medium", "high", "xhigh"] as const).map((l) => `${l} x${mult[l].toFixed(2)}${measured.includes(l) ? "" : " (fallback)"}`).join(", ")
  );
  console.log(`(multipliers measured on hydrogen move calls; neon/carbon assumed to scale the same)`);
  let stratTotal = 0, stratCalls = 0, skipped = 0;
  const groups = new Map<string, { n: number; each: number }>();
  for (const j of strategyPlan()) {
    if (fs.existsSync(strategyCachePath(j.model, j.level, j.sample))) {
      skipped++;
      continue;
    }
    const e = estimateStrategyCall(j.model, j.level, calib);
    const k = `${j.model}-${j.level}`;
    const g = groups.get(k) ?? { n: 0, each: e.usd };
    g.n++;
    groups.set(k, g);
    stratTotal += e.usd;
    stratCalls++;
  }
  for (const [k, g] of groups) console.log(`  ${k.padEnd(16)} ${g.n} calls x ${usd(g.each)} = ${usd(g.n * g.each)}`);
  console.log(`  TOTAL: ${stratCalls} calls (${skipped} already cached, skipped), ~${usd(stratTotal)}`);

  console.log(`\nProjected (a)+(b): ${liveCalls + stratCalls} calls, ~${usd(liveTotal + stratTotal)}`);
  console.log(`Spent so far: ${usd(totalSpent())} of cap $${spendCap().toFixed(2)} | calls in last 24h: ${callsInLast24h()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
