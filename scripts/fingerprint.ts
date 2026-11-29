// Strategy fingerprints -> public/data/fingerprints.json. ZERO API calls.
// Behavioral probes are deterministic (seeded); code probes are regex hints over the source.
import fs from "node:fs";
import path from "node:path";
import * as prettier from "prettier";
import { BOTS, RandomBot } from "../lib/bots";
import { deriveSeed, mulberry32, playMatch, type Move, type MoveFn } from "../lib/game";
import { loadStrategy } from "../lib/sandbox";

const ROOT = process.cwd();
const SEED = 1980;
const PROFILE_ROUNDS = 5000;
const SCENARIO_SEEDS = 100;
const WINDOW_PAIRS = 150;
const WINDOW_MAX = 12;

interface Player {
  id: string;
  name: string;
  source: "bot" | "llm";
  philosophy?: string;
  code: string;
  promptSuffix?: string;
  create: () => MoveFn;
}

// ---------------------------------------------------------------- players
const bots: Player[] = Object.entries(BOTS).map(([name, fn]) => ({
  id: `bot:${name}`, name, source: "bot", code: fn.toString(), create: () => fn,
}));
const stratDir = path.join(ROOT, "strategies");
const llms: Player[] = fs
  .readdirSync(stratDir)
  .filter((f) => f.endsWith(".json") && !f.endsWith(".legacy.json") && !f.endsWith(".raw.json"))
  .sort()
  .map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(stratDir, f), "utf8"));
    const id = f.replace(".json", "");
    return {
      id, name: s.name, source: "llm" as const, philosophy: s.philosophy, code: s.code,
      promptSuffix: s.promptSuffix, create: () => loadStrategy(s.code, id),
    };
  });
const players = [...bots, ...llms];

// ---------------------------------------------------------------- helpers
const C = (n: number): Move[] => Array(n).fill("C");
const pC = (moves: Move[]) => moves.filter((m) => m === "C").length / moves.length;
const r3 = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 1000);

/** P(C) for a fixed scripted history, over seeded rng draws. */
function scenarioP(p: Player, my: Move[], their: Move[], tag: string): number {
  const fn = p.create();
  const out: Move[] = [];
  for (let s = 0; s < SCENARIO_SEEDS; s++) out.push(fn(my.slice(), their.slice(), my.length, mulberry32(deriveSeed(SEED, tag, p.id, s))));
  return pC(out);
}

// 1) memory-one profile vs Random, 5,000 rounds, no noise
type State = "CC" | "CD" | "DC" | "DD";
function profile(p: Player) {
  const m = playMatch(p.create(), RandomBot, { rounds: PROFILE_ROUNDS, noise: 0, seed: deriveSeed(SEED, "profile", p.id) });
  const counts: Record<State, { n: number; c: number }> = { CC: { n: 0, c: 0 }, CD: { n: 0, c: 0 }, DC: { n: 0, c: 0 }, DD: { n: 0, c: 0 } };
  for (let r = 1; r < PROFILE_ROUNDS; r++) {
    const st = (m.executed[0][r - 1] + m.executed[1][r - 1]) as State; // my move + their move
    counts[st].n++;
    if (m.intended[0][r] === "C") counts[st].c++;
  }
  return Object.fromEntries(
    (Object.keys(counts) as State[]).map((k) => [k, { p: counts[k].n ? r3(counts[k].c / counts[k].n) : null, n: counts[k].n }])
  ) as Record<State, { p: number | null; n: number }>;
}

// 2) contrition vs generosity (scripted 12-round histories)
function contritionAndGenerosity(p: Player) {
  // Contrition: my round-11 D (e.g. a noise flip) was punished by their round-12 D. Does it accept that and cooperate?
  const contrition = scenarioP(p, [...C(10), "D", "C"], [...C(11), "D"], "contrition");
  // Generosity: an unprovoked D after a long cooperative run.
  const generosity = scenarioP(p, C(12), [...C(11), "D"], "generosity");
  return { contrition, generosity, contrite: contrition >= 0.9 && contrition - generosity >= 0.3 };
}

// 3) exploiter cutoff: same last-3-round context, varying the opponent's earlier cooperation rate
function exploiterCurve(p: Player) {
  const curve: { oppCoopRate: number; forgiveness: number }[] = [];
  for (let k = 1; k <= 9; k++) {
    const rate = k / 10;
    const prefix: Move[] = [];
    for (let i = 0; i < 37; i++) prefix.push(Math.floor((i + 1) * (1 - rate)) > Math.floor(i * (1 - rate)) ? "D" : "C");
    const their: Move[] = [...prefix, "C", "C", "D"];
    const my: Move[] = their.map((_, t) => (t === 0 ? "C" : their[t - 1])); // a TFT-like self
    my[37] = "C"; my[38] = "C"; my[39] = "C";
    curve.push({ oppCoopRate: rate, forgiveness: r3(scenarioP(p, my, their, `cutoff-${k}`))! });
  }
  const lo = Math.min(...curve.filter((c) => c.oppCoopRate <= 0.3).map((c) => c.forgiveness));
  const hi = Math.max(...curve.filter((c) => c.oppCoopRate >= 0.7).map((c) => c.forgiveness));
  const detected = hi - lo >= 0.5;
  const mid = (hi + lo) / 2;
  const cutoff = detected ? curve.find((c) => c.forgiveness >= mid)?.oppCoopRate ?? null : null;
  return { curve, detected, cutoff };
}

// 4) history window: smallest k such that histories sharing the last k rounds always get the same move
function historyWindow(p: Player): number | "full" {
  const fn = p.create();
  const rnd = mulberry32(deriveSeed(SEED, "window", p.id));
  const randHist = (n: number, pD: number): Move[] => Array.from({ length: n }, () => (rnd() < pD ? "D" : "C"));
  const L = 40;
  for (let k = 0; k <= WINDOW_MAX; k++) {
    let differs = false;
    for (let i = 0; i < WINDOW_PAIRS && !differs; i++) {
      // Include nearly-all-C histories so whole-history triggers (e.g. GrimTrigger) are visible.
      const pD = [0.03, 0.15, 0.5][i % 3];
      const tailMy = randHist(k, pD), tailTheir = randHist(k, pD);
      const a = { my: [...randHist(L - k, pD), ...tailMy], their: [...randHist(L - k, pD), ...tailTheir] };
      const b = { my: [...randHist(L - k, pD), ...tailMy], their: [...randHist(L - k, pD), ...tailTheir] };
      const seed = deriveSeed(SEED, "window-rng", p.id, k, i);
      if (fn(a.my, a.their, L, mulberry32(seed)) !== fn(b.my, b.their, L, mulberry32(seed))) differs = true;
    }
    if (!differs) return k;
  }
  return "full";
}

// 5) round-based / endgame logic: all-cooperative histories of every length 0..299, under 12 rng seeds.
// Only DETERMINISTIC defections (same under every seed) that depend on the round count; constant or
// random defection (AlwaysDefect, Random, Joss) is not round logic.
const ROUND_SEEDS = 12;
function roundLogic(p: Player) {
  const fn = p.create();
  const det: Move[] = [];
  for (let L = 0; L < 300; L++) {
    const moves = new Set<Move>();
    for (let s = 0; s < ROUND_SEEDS; s++) moves.add(fn(C(L), C(L), L, mulberry32(deriveSeed(SEED, "rounds", p.id, L, s))));
    det.push(moves.size === 1 ? [...moves][0] : ("?" as Move));
  }
  const detD = det.flatMap((m, L) => (m === "D" ? [L + 1] : []));
  const detC = det.filter((m) => m === "C").length;
  const dependsOnRound = detD.length > 0 && detC > 0;
  return {
    deterministicDefectRoundsOnAllCHistory: detD.slice(0, 12),
    count: detD.length,
    roundBased: dependsOnRound,
    endgame: dependsOnRound && detD.some((r) => r >= 100) && det.slice(10, 100).includes("C"),
  };
}

// 6) code hints
function codeHints(code: string) {
  const roundConsts = [...code.matchAll(/\b(round|\w*[Hh]istory\.length|n|len|turn)\s*(<=|>=|<|>|===|==|%)\s*(\d+)/g)]
    .map((m) => `${m[1]} ${m[2]} ${m[3]}`)
    .filter((s) => !/\b0$/.test(s));
  const lookbacks = [...code.matchAll(/\[\s*(?:round|\w+\.length|n|len|i)\s*-\s*(\d+)\s*\]/g), ...code.matchAll(/slice\(\s*-(\d+)/g)].map((m) => Number(m[1]));
  const loopsOverHistory = /for\s*\([^)]*<\s*(round|\w+\.length|n|len)|\.(filter|reduce|forEach|includes|indexOf|lastIndexOf|some|every)\(/.test(code);
  const divides = /\/\s*(round|\w+\.length|\w*count\w*|\w*total\w*|n|len|\(.*?\))/i.test(code);
  return {
    usesRng: /\brng\s*\(/.test(code),
    roundComparisons: [...new Set(roundConsts)].slice(0, 8),
    maxFixedLookback: lookbacks.length ? Math.max(...lookbacks) : null,
    scansWholeHistory: loopsOverHistory,
    countsRates: loopsOverHistory && divides,
  };
}

// ---------------------------------------------------------------- run
async function main() {
  const results = [];
  for (const p of players) {
    const t0 = Date.now();
    const prof = profile(p);
    const cg = contritionAndGenerosity(p);
    const ex = exploiterCurve(p);
    const win = historyWindow(p);
    const rl = roundLogic(p);
    const hints = codeHints(p.code);
    let formatted = p.code;
    try {
      formatted = (await prettier.format(p.code, { parser: "babel", printWidth: 100 })).trim();
    } catch {
      /* keep raw */
    }
    const features = {
      contrite: cg.contrite,
      generosity: r3(cg.generosity),
      contrition: r3(cg.contrition),
      exploiterCutoff: ex.detected,
      exploiterCutoffAt: ex.cutoff,
      historyWindow: win,
      usesMoreThanLast2Rounds: win === "full" || (typeof win === "number" && win > 2),
      endgameLogic: rl.endgame,
      roundBasedLogic: rl.roundBased,
      warmUpRules: hints.roundComparisons.filter((s) => (s.startsWith("round") || s.includes("length")) && Number(s.split(" ").pop()) <= 20),
      countsCooperationRates: hints.countsRates,
      randomized: hints.usesRng,
    };
    results.push({ ...p, create: undefined, code: formatted, profile: prof, features, probes: { exploiterCurve: ex.curve, roundLogic: rl, codeHints: hints }, ms: Date.now() - t0 });
  }

  // closest bot by memory-one profile distance (dims where both are defined)
  const states: State[] = ["CC", "CD", "DC", "DD"];
  // Only states both players visited >= MIN_N times count; need >= 2 such states.
  const MIN_N = 30;
  const dist = (a: Record<State, { p: number | null; n: number }>, b: Record<State, { p: number | null; n: number }>) => {
    const dims = states.filter((s) => a[s].n >= MIN_N && b[s].n >= MIN_N);
    if (dims.length < 2) return null;
    return { d: Math.sqrt(dims.reduce((s, k) => s + (a[k].p! - b[k].p!) ** 2, 0) / dims.length), dims };
  };
  const botResults = results.filter((r) => r.source === "bot");
  const BOOL_FEATURES = ["contrite", "exploiterCutoff", "usesMoreThanLast2Rounds", "endgameLogic", "roundBasedLogic", "countsCooperationRates", "randomized"] as const;
  const botHas = Object.fromEntries(BOOL_FEATURES.map((f) => [f, botResults.some((b) => b.features[f])]));
  const final = results.map((r) => {
    if (r.source !== "llm") return { ...r, locksIntoDefectionVsRandom: false, closestBot: null, uniqueFeatures: [] as string[] };
    const ranked = botResults
      .map((b) => ({ bot: b.name, res: dist(r.profile, b.profile) }))
      .filter((x) => x.res !== null)
      .sort((a, b) => a.res!.d - b.res!.d);
    // Against Random, some strategies lock into permanent defection; flag it so the frontend can explain.
    const locksIntoDefection = r.profile.DD.n + r.profile.DC.n > 0.9 * (PROFILE_ROUNDS - 1);
    return {
      ...r,
      locksIntoDefectionVsRandom: locksIntoDefection,
      closestBot: ranked[0] ? { name: ranked[0].bot, distance: r3(ranked[0].res!.d), statesCompared: ranked[0].res!.dims } : null,
      uniqueFeatures: BOOL_FEATURES.filter((f) => r.features[f] && !botHas[f]),
    };
  });

  // ---- print strategies
  console.log(`=== Strategies (${llms.length} LLM) ===`);
  for (const r of final.filter((x) => x.source === "llm")) {
    console.log(`\n--- ${r.id}: ${r.name}${r.promptSuffix ? "  [prompt suffix used]" : ""}`);
    console.log(`Philosophy: ${r.philosophy}`);
    console.log(r.code);
  }

  // ---- print table
  const f = (x: number | null) => (x === null ? "  n/a" : x.toFixed(2).padStart(5));
  console.log(`\n=== Fingerprints (memory-one profile vs Random, ${PROFILE_ROUNDS} rounds, no noise; CD = I cooperated, they defected) ===`);
  console.log(`id                   P(C|CC) P(C|CD) P(C|DC) P(C|DD)  contrite gener. cutoff window  round/endgame  closest bot (d)        unique vs bots`);
  for (const r of final) {
    const pr = r.profile;
    const ft = r.features;
    const rl = ft.endgameLogic ? "endgame" : ft.roundBasedLogic ? "round-based" : ft.warmUpRules.length ? "warm-up only" : "-";
    const cb = (r.closestBot ? `${r.closestBot.name} (${r.closestBot.distance})` : "-") + (r.locksIntoDefectionVsRandom ? " *" : "");
    console.log(
      `${r.id.replace("bot:", "").padEnd(20)} ${f(pr.CC.p)}   ${f(pr.CD.p)}   ${f(pr.DC.p)}   ${f(pr.DD.p)}    ${(ft.contrite ? "yes" : "no").padEnd(6)} ${f(ft.generosity)}  ${(ft.exploiterCutoff ? `<${ft.exploiterCutoffAt}` : "-").padEnd(5)} ${String(ft.historyWindow).padStart(5)}   ${rl.padEnd(13)}  ${cb.padEnd(22)} ${r.uniqueFeatures.join(", ") || "-"}`
    );
  }

  const out = {
    generatedAt: new Date().toISOString(),
    method: {
      profile: `Memory-one profile: ${PROFILE_ROUNDS} rounds vs Random (seeded, no noise). P(C | last round), state = my move + their move; CD = I cooperated, they defected.`,
      contrition: "P(C) at round 13 after: I defected in round 11 (e.g. a noise flip) and they retaliated in round 12. Contrite = >= 0.9 and >= 0.3 above generosity.",
      generosity: "P(C) at round 13 after 11 mutual cooperations and one unprovoked opponent defection.",
      exploiterCutoff: "Forgiveness of a single defection with an identical last-3-round context, while the opponent's earlier cooperation rate varies 10%..90%. Detected if forgiveness differs by >= 0.5 between low and high rates.",
      historyWindow: `Smallest k (0..${WINDOW_MAX}) such that histories sharing the last k rounds always produce the same move (${WINDOW_PAIRS} random pairs per k, same rng seed); 'full' if none.`,
      roundLogic: "Moves on all-cooperative histories of length 0..299: any D means round-based logic; D at round >= 100 means endgame logic. Plus regex hints over the code.",
      closestBot: "RMS distance between memory-one profiles over states both players visited at least 30 times (need 2+ states).",
      lockInNote: "* = against Random this strategy locks into permanent defection (>90% of rounds in DC/DD), so its vs-Random profile is AlwaysDefect-like.",
      seed: SEED,
    },
    players: final.map(({ create, ...rest }) => rest),
  };
  fs.mkdirSync(path.join(ROOT, "public", "data"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "public", "data", "fingerprints.json"), JSON.stringify(out));
  console.log(`* = against Random it locks into permanent defection (exploiter detection), so its vs-Random profile matches a defecting bot.`);
  console.log(`\nWrote public/data/fingerprints.json (${(fs.statSync(path.join(ROOT, "public", "data", "fingerprints.json")).size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
