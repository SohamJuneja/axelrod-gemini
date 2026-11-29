// Spend + live-play report. ZERO API calls: reads results/ only.
// "Timeout" = a live move that hit the 12k output limit (MAX_TOKENS); 'D' was played for it.
import fs from "node:fs";
import path from "node:path";
import { readSpend, spendCap, totalSpent } from "../lib/cost";
import type { Move } from "../lib/game";
import { LIVE_PLAN, liveConfigs } from "../lib/plans";

const R = (...p: string[]) => path.join(process.cwd(), "results", ...p);
const readJson = <T,>(p: string): T | null => (fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as T) : null);
const usd = (x: number) => `$${x.toFixed(4)}`;
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const ratio = (n: number, d: number) => (d === 0 ? null : n / d);

// ------------------------------------------------------------------ spend
const spend = readSpend();
console.log(`=== Spend (real, from results/spend.jsonl) ===`);
console.log(`Total: ${usd(totalSpent())} of cap $${spendCap().toFixed(2)} across ${spend.length} calls`);
const by = new Map<string, { n: number; usd: number; strat: number; move: number }>();
for (const e of spend) {
  const k = `${e.model.replace("gemini-4-", "")}-${e.level}`;
  const g = by.get(k) ?? { n: 0, usd: 0, strat: 0, move: 0 };
  g.n++;
  g.usd += e.usd;
  if (e.purpose.startsWith("move")) g.move += e.usd;
  else g.strat += e.usd;
  by.set(k, g);
}
console.log(`  model-level        calls        USD   strategies      moves`);
for (const [k, g] of [...by.entries()].sort()) {
  console.log(`  ${k.padEnd(16)} ${String(g.n).padStart(5)}  ${usd(g.usd).padStart(9)}  ${usd(g.strat).padStart(11)}  ${usd(g.move).padStart(9)}`);
}

// ------------------------------------------------------------------ live
interface MoveFile {
  move: Move;
  timeout?: boolean;
  failed?: string;
  tokens: { thoughts: number };
}
interface MatchFile {
  scores: [number, number];
  intended: [Move[], Move[]];
  executed: [Move[], Move[]];
}

const { opponents, rounds } = LIVE_PLAN;
const configsOut: unknown[] = [];
const problems: string[] = [];

console.log(`\n=== Live play (${rounds} rounds/opponent; timeout = hit 12k output limit, played as 'D') ===`);
console.log(
  `  config           moves  timeouts (rate)   Coop% answered  Forgive% answered (n)  Coop% as played  ` +
    opponents.map((o) => `${o} (LLM-bot)`.padEnd(20)).join("") +
    `Avg think tok/move`
);
for (const c of liveConfigs()) {
  const cfg = `${c.model}-${c.level}`;
  let moves = 0, timeouts = 0, answered = 0, answeredC = 0, playedC = 0;
  let fDen = 0, fNum = 0, thinkSum = 0;
  const scores: Record<string, { llm: number; bot: number } | null> = {};
  const timeoutList: string[] = [];

  for (const opp of opponents) {
    const match = readJson<MatchFile>(R("live", cfg, `${opp}-rep0.match.json`));
    scores[opp] = match ? { llm: match.scores[0], bot: match.scores[1] } : null;
    if (!match) problems.push(`live ${cfg} vs ${opp}: no completed match`);
    for (let r = 0; r < rounds; r++) {
      const m = readJson<MoveFile>(R("live", cfg, `${opp}-rep0-r${r}.json`));
      if (!m) continue;
      moves++;
      thinkSum += m.tokens.thoughts;
      const isTimeout = m.timeout === true || m.failed === "MAX_TOKENS";
      if (m.move === "C") playedC++;
      if (isTimeout) {
        timeouts++;
        timeoutList.push(`${opp} r${r}`);
        continue;
      }
      answered++;
      if (m.move === "C") answeredC++;
      // Forgiveness: answered move after the opponent's EXECUTED previous move was D.
      if (match && r > 0 && match.executed[1][r - 1] === "D") {
        fDen++;
        if (m.move === "C") fNum++;
      }
    }
  }

  const row = {
    config: cfg,
    moves,
    timeouts,
    timeoutRate: ratio(timeouts, moves),
    timeoutMoves: timeoutList,
    coopAnswered: ratio(answeredC, answered),
    forgivenessAnswered: ratio(fNum, fDen),
    forgivenessSample: fDen,
    coopAsPlayed: ratio(playedC, moves),
    scores,
    avgThoughtTokens: moves ? thinkSum / moves : 0,
  };
  configsOut.push(row);
  if (timeouts) problems.push(`live ${cfg}: ${timeouts} timeout(s) (MAX_TOKENS, played as 'D'): ${timeoutList.join(", ")}`);

  const sc = opponents.map((o) => (scores[o] ? `${scores[o]!.llm}-${scores[o]!.bot}` : "incomplete").padEnd(20)).join("");
  console.log(
    `  ${cfg.padEnd(16)} ${String(moves).padStart(5)}  ${`${timeouts} (${pct(row.timeoutRate)})`.padEnd(16)}  ${pct(row.coopAnswered).padStart(14)}  ` +
      `${`${pct(row.forgivenessAnswered)} (${fDen})`.padEnd(21)}  ${pct(row.coopAsPlayed).padStart(15)}  ${sc}${Math.round(row.avgThoughtTokens).toString().padStart(8)}`
  );
}
console.log(`  (Coop% uses the model's intended move, before noise. Scores are as played: timeouts count as 'D', noise included.)`);
fs.writeFileSync(R("live-report.json"), JSON.stringify({ plan: LIVE_PLAN, configs: configsOut }, null, 2));

// ------------------------------------------------------------------ other failures
const live = readJson<{ errors?: string[] }>(R("live-summary.json"));
for (const e of live?.errors ?? []) if (!/MAX_TOKENS/.test(e)) problems.push(`live ${e.slice(0, 200)}`);
const unavailable = readJson<Record<string, { status?: number; message: string }>>(R("unavailable-models.json"));
for (const [m, e] of Object.entries(unavailable ?? {})) problems.push(`model ${m} unavailable (HTTP ${e.status ?? "?"}): ${e.message.slice(0, 200)}`);
// Collection failures that never reached the API (e.g. refused by the spend guard) have no .raw.json.
const collect = readJson<{ id: string; status: string; detail: string }[]>(R("collect-summary.json"));
for (const o of collect ?? []) {
  if (o.status !== "ok" && !/MAX_TOKENS|unusable/.test(o.detail)) problems.push(`collect ${o.id}: ${o.status}: ${o.detail.slice(0, 200)} (not billed)`);
}
const stratDir = path.join(process.cwd(), "strategies");
for (const f of fs.existsSync(stratDir) ? fs.readdirSync(stratDir).filter((x) => x.endsWith(".raw.json")).sort() : []) {
  const raw = JSON.parse(fs.readFileSync(path.join(stratDir, f), "utf8")) as {
    failure?: string;
    usd?: number;
    candidates?: { finishReason?: string }[];
  };
  const reason = raw.failure ?? raw.candidates?.[0]?.finishReason ?? "unusable output";
  problems.push(`strategy ${f.replace(".raw.json", "")}: ${reason}${raw.usd !== undefined ? ` ($${raw.usd.toFixed(4)})` : ""}, billed, no usable answer`);
}
console.log(`\n=== Failures and skipped calls ===`);
console.log(problems.length ? problems.map((p) => `  - ${p}`).join("\n") : "  none");
