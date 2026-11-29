// Analysis of cached results -> results/analysis.json. ZERO API calls.
import fs from "node:fs";
import path from "node:path";
import { deriveSeed, mulberry32, type Move } from "../lib/game";
import { LIVE_PLAN, liveConfigs } from "../lib/plans";
import { loadStrategy } from "../lib/sandbox";

const ROOT = process.cwd();
const R = (...p: string[]) => path.join(ROOT, "results", ...p);
const readJson = <T,>(p: string): T => JSON.parse(fs.readFileSync(p, "utf8")) as T;
const ratio = (n: number, d: number) => (d === 0 ? null : n / d);
const round4 = (x: number | null) => (x === null ? null : Math.round(x * 10000) / 10000);
const TIMEOUT_BUDGET_LIMIT = 0.25;

interface MoveFile {
  move: Move;
  reasoning: string;
  thoughtSummary: string;
  timeout?: boolean;
  failed?: string;
  tokens: { thoughts: number };
}
interface MatchFile {
  scores: [number, number];
  intended: [Move[], Move[]];
  executed: [Move[], Move[]];
}
interface LeaderRow {
  rank: number;
  id: string;
  name: string;
  source: "bot" | "llm";
  avgScore: number;
}
interface Tournament {
  players: { id: string; name: string }[];
  leaderboard: LeaderRow[];
}

const { opponents, rounds } = LIVE_PLAN;
const configs = liveConfigs().map((c) => `${c.model}-${c.level}`);
const isTimeout = (m: MoveFile) => m.timeout === true || m.failed === "MAX_TOKENS";
const loadMove = (cfg: string, opp: string, r: number) => readJson<MoveFile>(R("live", cfg, `${opp}-rep0-r${r}.json`));
const loadMatch = (cfg: string, opp: string) => readJson<MatchFile>(R("live", cfg, `${opp}-rep0.match.json`));

// ------------------------------------------------------------ 1. per config x opponent
const byConfigOpponent = configs.flatMap((cfg) =>
  opponents.map((opp) => {
    const match = loadMatch(cfg, opp);
    let answered = 0, coop = 0, fDen = 0, fNum = 0, timeouts = 0, think = 0;
    for (let r = 0; r < rounds; r++) {
      const m = loadMove(cfg, opp, r);
      think += m.tokens.thoughts;
      if (isTimeout(m)) { timeouts++; continue; }
      answered++;
      if (m.move === "C") coop++;
      if (r > 0 && match.executed[1][r - 1] === "D") {
        fDen++;
        if (m.move === "C") fNum++;
      }
    }
    return {
      config: cfg,
      opponent: opp,
      answered,
      timeouts,
      coopAnswered: round4(ratio(coop, answered)),
      forgivenessAnswered: round4(ratio(fNum, fDen)),
      forgivenessSample: fDen,
      score: { llm: match.scores[0], bot: match.scores[1] },
      avgThoughtTokens: Math.round(think / rounds),
    };
  })
);

const byConfig = configs.map((cfg) => {
  const rows = byConfigOpponent.filter((r) => r.config === cfg);
  const timeouts = rows.reduce((s, r) => s + r.timeouts, 0);
  const moves = rows.length * rounds;
  const timeoutRate = timeouts / moves;
  return {
    config: cfg,
    moves,
    timeouts,
    timeoutRate: round4(timeoutRate),
    budgetLimited: timeoutRate > TIMEOUT_BUDGET_LIMIT,
    totalScore: rows.reduce((s, r) => s + r.score.llm, 0),
  };
});

// ------------------------------------------------------------ 2. identical-play groups
const identicalPlay = opponents.map((opp) => {
  const groups = new Map<string, string[]>();
  for (const cfg of configs) {
    const seq = loadMatch(cfg, opp).intended[0].join("");
    groups.set(seq, [...(groups.get(seq) ?? []), cfg]);
  }
  return {
    opponent: opp,
    groups: [...groups.entries()]
      .map(([moves, cfgs]) => ({ configs: cfgs, moves, score: loadMatch(cfgs[0], opp).scores }))
      .sort((a, b) => b.configs.length - a.configs.length),
  };
});

// ------------------------------------------------------------ 3. follows its own advice
interface StrategyFile { name: string; code: string }
const advice = (["low", "medium", "high"] as const).map((level) => {
  const cfg = `hydrogen-${level}`;
  const strats = [1, 2, 3]
    .map((s) => ({ id: `hydrogen-${level}-${s}`, file: path.join(ROOT, "strategies", `hydrogen-${level}-${s}.json`) }))
    .filter((s) => fs.existsSync(s.file))
    .map((s) => ({ ...s, data: readJson<StrategyFile>(s.file) }));
  const agree = new Map(strats.map((s) => [s.id, { n: 0, agree: 0 }]));
  const points: {
    config: string; opponent: string; round: number; llmMove: Move; reasoning: string;
    history: { my: string; their: string }; strategyMoves: Record<string, Move>; nDisagree: number; unanimous: boolean;
  }[] = [];

  for (const opp of opponents) {
    const match = loadMatch(cfg, opp);
    for (let r = 0; r < rounds; r++) {
      const m = loadMove(cfg, opp, r);
      if (isTimeout(m)) continue;
      const my = match.executed[0].slice(0, r);
      const their = match.executed[1].slice(0, r);
      const strategyMoves: Record<string, Move> = {};
      for (const s of strats) {
        const fn = loadStrategy(s.data.code, s.id);
        const rng = mulberry32(deriveSeed(LIVE_PLAN.seed, "advice", s.id, opp, r));
        strategyMoves[s.id] = fn(my, their, r, rng);
        const a = agree.get(s.id)!;
        a.n++;
        if (strategyMoves[s.id] === m.move) a.agree++;
      }
      const sm = Object.values(strategyMoves);
      const nDisagree = sm.filter((x) => x !== m.move).length;
      if (nDisagree > 0) {
        points.push({
          config: cfg, opponent: opp, round: r + 1, llmMove: m.move, reasoning: m.reasoning,
          history: { my: my.join(""), their: their.join("") }, strategyMoves, nDisagree,
          unanimous: new Set(sm).size === 1,
        });
      }
    }
  }
  const pooled = [...agree.values()].reduce((s, a) => ({ n: s.n + a.n, agree: s.agree + a.agree }), { n: 0, agree: 0 });
  return {
    config: cfg,
    strategies: strats.map((s) => ({
      id: s.id,
      name: s.data.name,
      decisions: agree.get(s.id)!.n,
      agreement: round4(ratio(agree.get(s.id)!.agree, agree.get(s.id)!.n)),
    })),
    pooledAgreement: round4(ratio(pooled.agree, pooled.n)),
    decisionPoints: pooled.n / Math.max(1, strats.length),
    disagreementPoints: points,
  };
});

// Most interesting: all 3 strategies disagree with the LLM, and agree with each other; then spread across
// configs/opponents; later rounds first (more history behind the decision).
const allPoints = advice.flatMap((a) => a.disagreementPoints);
allPoints.sort((a, b) => b.nDisagree - a.nDisagree || Number(b.unanimous) - Number(a.unanimous) || b.round - a.round);
const interesting: typeof allPoints = [];
for (const pass of [2, 1, 0]) {
  for (const p of allPoints) {
    if (interesting.length >= 3) break;
    if (interesting.includes(p)) continue;
    const sameCfgOpp = interesting.some((q) => q.config === p.config && q.opponent === p.opponent);
    const sameOpp = interesting.some((q) => q.opponent === p.opponent);
    if ((pass === 2 && (sameOpp || sameCfgOpp)) || (pass === 1 && sameCfgOpp)) continue;
    interesting.push(p);
  }
}

// ------------------------------------------------------------ 4. headlines
const parseLlm = (id: string) => {
  const m = id.match(/^llm:(hydrogen|neon|carbon)-(low|medium|high|xhigh)-(\d+)$/);
  return m ? { model: `gemini-4-${m[1]}`, level: m[2], sample: Number(m[3]) } : null;
};
const suffixUsed = (id: string) => {
  const f = path.join(ROOT, "strategies", `${id.replace(/^llm:/, "")}.json`);
  return fs.existsSync(f) ? Boolean(readJson<{ promptSuffix?: string }>(f).promptSuffix) : false;
};

function tournamentHeadline(label: string, file: string) {
  const t = readJson<Tournament>(R(file));
  const lb = t.leaderboard;
  const bestBot = lb.find((r) => r.source === "bot")!;
  const above = lb.filter((r) => r.source === "llm" && r.rank < bestBot.rank).length;
  const top = lb[0];
  const topMeta = top.source === "llm" ? parseLlm(top.id) : null;
  return {
    tournament: label,
    players: lb.length,
    bestClassicBot: { name: bestBot.name, rank: bestBot.rank, avgScore: bestBot.avgScore },
    geminiStrategiesAboveBestBot: above,
    topStrategy: {
      name: top.name,
      id: top.id,
      source: top.source,
      ...(topMeta ?? {}),
      avgScore: top.avgScore,
      promptSuffix: top.source === "llm" ? suffixUsed(top.id) : false,
    },
    text:
      `${label}: ${above} Gemini strateg${above === 1 ? "y" : "ies"} finished above the best classic bot ` +
      `(${bestBot.name}, rank ${bestBot.rank} of ${lb.length}). Top: ${top.name}` +
      (topMeta ? ` (${topMeta.model}, ${topMeta.level})` : "") + ` with ${top.avgScore.toFixed(1)} points per match.`,
  };
}

const noise0 = tournamentHeadline("Noise 0%", "tournament-noise0.json");
const noise5 = tournamentHeadline("Noise 5%", "tournament-noise5.json");

const evo = readJson<{ names: string[]; shares: number[][]; generations: number }>(R("evolution-noise5.json"));
const t5 = readJson<Tournament>(R("tournament-noise5.json"));
const final = evo.shares[evo.shares.length - 1];
const top5 = final
  .map((share, i) => ({ id: t5.players[i].id, name: evo.names[i], share }))
  .sort((a, b) => b.share - a.share)
  .slice(0, 5);
const geminiTop5 = top5.filter((x) => x.id.startsWith("llm:"));
const geminiTotalShare = final.reduce((s, x, i) => s + (t5.players[i].id.startsWith("llm:") ? x : 0), 0);

// Headlines exclude budget-limited configs (full groups, including them, are in identicalPlay).
const headlineConfigs = byConfig.filter((c) => !c.budgetLimited).map((c) => c.config);
const identicalHeadlines = identicalPlay.map((g) => {
  const groups = g.groups
    .map((x) => ({ ...x, configs: x.configs.filter((c) => headlineConfigs.includes(c)) }))
    .filter((x) => x.configs.length > 0)
    .sort((a, b) => b.configs.length - a.configs.length);
  const big = groups[0];
  return {
    opponent: g.opponent,
    largestGroup: big.configs,
    configsConsidered: headlineConfigs.length,
    text: `vs ${g.opponent}: ${big.configs.length} of ${headlineConfigs.length} configs played the identical 20-move sequence (${big.configs.join(", ")}).`,
  };
});

const headlines = {
  tournaments: [noise0, noise5],
  identicalPlay: identicalHeadlines,
  evolution: {
    generations: evo.generations,
    geminiInTop5: geminiTop5.map((x) => ({ ...x, share: round4(x.share), ...(parseLlm(x.id) ?? {}) })),
    geminiTop5Share: round4(geminiTop5.reduce((s, x) => s + x.share, 0)),
    geminiTotalShare: round4(geminiTotalShare),
    text:
      `After ${evo.generations} generations at 5% noise, ${geminiTop5.length} of the top 5 survivors are Gemini strategies, ` +
      `holding ${(geminiTop5.reduce((s, x) => s + x.share, 0) * 100).toFixed(1)}% of the population ` +
      `(${(geminiTotalShare * 100).toFixed(1)}% across all Gemini strategies).`,
  },
};

// ------------------------------------------------------------ 5. methodology + write
const analysis = {
  generatedAt: new Date().toISOString(),
  livePlan: LIVE_PLAN,
  methodology: {
    timeoutDefinition: "A live move that hit the 12,000-token output limit (finishReason MAX_TOKENS). It was billed, has no answer, and was played as 'D'.",
    coopAndForgiveness: "Computed on ANSWERED moves only (timeouts excluded), from the model's intended move before noise. Forgiveness = P(C | opponent's executed previous move was D).",
    scores: "As played: timeouts count as 'D', noise included.",
    budgetLimitedRule: `timeoutRate > ${TIMEOUT_BUDGET_LIMIT}. Budget-limited configs are greyed out and kept out of headline charts.`,
    budgetLimited: byConfig.filter((c) => c.budgetLimited).map((c) => c.config),
    followsOwnAdvice: "Each answered live decision replayed through the same config's 3 written strategies (sandboxed, seeded rng), using the executed history the model saw.",
  },
  liveByConfig: byConfig,
  liveByConfigOpponent: byConfigOpponent,
  identicalPlay,
  followsOwnAdvice: advice.map(({ disagreementPoints, ...rest }) => ({ ...rest, disagreements: disagreementPoints.length })),
  interestingDisagreements: interesting,
  headlines,
};
fs.writeFileSync(R("analysis.json"), JSON.stringify(analysis, null, 2));

// ------------------------------------------------------------ print
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
console.log(`=== 1. Live, per config x opponent (answered moves; scores as played) ===`);
console.log(`  config           opponent      answered  timeouts  coop     forgive (n)    score    avg think`);
for (const r of byConfigOpponent) {
  const flag = byConfig.find((c) => c.config === r.config)!.budgetLimited ? "  [budgetLimited]" : "";
  console.log(
    `  ${r.config.padEnd(16)} ${r.opponent.padEnd(13)} ${String(r.answered).padStart(8)}  ${String(r.timeouts).padStart(8)}  ${pct(r.coopAnswered).padStart(6)}  ` +
      `${`${pct(r.forgivenessAnswered)} (${r.forgivenessSample})`.padEnd(13)} ${`${r.score.llm}-${r.score.bot}`.padStart(6)}  ${String(r.avgThoughtTokens).padStart(8)}${flag}`
  );
}
console.log(`\n=== 2. Identical-play groups (by intended moves as played) ===`);
for (const g of identicalPlay) {
  console.log(`  vs ${g.opponent}:`);
  for (const x of g.groups) console.log(`    ${x.moves}  ${x.score[0]}-${x.score[1]}  ${x.configs.join(", ")}`);
}
console.log(`\n=== 3. Follows its own advice (live decision vs the config's own written strategies) ===`);
for (const a of advice) {
  console.log(`  ${a.config}: pooled agreement ${pct(a.pooledAgreement)} over ${a.decisionPoints} answered decisions`);
  for (const s of a.strategies) console.log(`    ${s.id.padEnd(18)} ${s.name.padEnd(28)} ${pct(s.agreement)}`);
}
console.log(`  Most interesting disagreements:`);
for (const p of interesting) {
  console.log(`    - ${p.config} vs ${p.opponent}, round ${p.round}: live chose ${p.llmMove}; strategies chose ${Object.entries(p.strategyMoves).map(([k, v]) => `${k.split("-").pop()}=${v}`).join(" ")}`);
  console.log(`      history  you ${p.history.my}  them ${p.history.their}`);
  console.log(`      reasoning: "${p.reasoning}"`);
}
console.log(`\n=== 4. Headlines ===`);
for (const h of headlines.tournaments) console.log(`  - ${h.text}${h.topStrategy.promptSuffix ? " (prompt suffix used; disclosed)" : ""}`);
for (const h of headlines.identicalPlay) console.log(`  - ${h.text}`);
console.log(`  - ${headlines.evolution.text}`);
for (const g of headlines.evolution.geminiInTop5) console.log(`      ${g.name}: ${pct(g.share)}`);
console.log(`\n=== 5. Methodology flags ===`);
for (const c of byConfig) console.log(`  ${c.config.padEnd(16)} timeout rate ${pct(c.timeoutRate).padStart(6)}  budgetLimited: ${c.budgetLimited}`);
console.log(`\nWrote results/analysis.json`);
