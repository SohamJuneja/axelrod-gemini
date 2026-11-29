// Round-robin tournament (including self-play, as in Axelrod 1980). No network, no LLM.
import fs from "node:fs";
import path from "node:path";
import { BOTS } from "./bots";
import { deriveSeed, playMatch, rate, rateOrNull, type MoveFn } from "./game";
import { loadStrategy } from "./sandbox";

export interface Player {
  /** Unique, stable id (used for seeding, so adding players doesn't change other pairs). */
  id: string;
  name: string;
  source: "bot" | "llm";
  /** Fresh move function per match, so no state can leak between matches. */
  create: () => MoveFn;
}

export function botPlayers(): Player[] {
  return Object.entries(BOTS).map(([name, fn]) => ({
    id: `bot:${name}`,
    name,
    source: "bot",
    create: () => fn,
  }));
}

/** Load strategies/*.json (written by micro-task 1) and run each through the vm sandbox. */
export function llmPlayers(dir = path.join(process.cwd(), "strategies")): Player[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    // Exclude legacy samples (old prompt) and raw dumps of unusable outputs.
    .filter((f) => f.endsWith(".json") && !f.endsWith(".legacy.json") && !f.endsWith(".raw.json"))
    .sort()
    .flatMap((file): Player[] => {
      const base = path.basename(file, ".json");
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as {
        name?: unknown;
        code?: unknown;
        promptSuffix?: unknown;
      };
      if (typeof data.code !== "string") {
        console.warn(`[tournament] ${file}: no code field, skipped`);
        return [];
      }
      const code = data.code;
      const name = typeof data.name === "string" && data.name ? data.name : base;
      // Disclose non-standard prompts on the leaderboard itself.
      const tag = data.promptSuffix ? `${base}, +suffix` : base;
      return [{ id: `llm:${base}`, name: `${name} [${tag}]`, source: "llm", create: () => loadStrategy(code, base) }];
    });
}

export interface TournamentOptions {
  rounds?: number;
  noise: number;
  reps?: number;
  seed: number;
}

export interface LeaderboardRow {
  rank: number;
  id: string;
  name: string;
  source: "bot" | "llm";
  /** Mean score per match, averaged over all opponents (incl. self) and reps. */
  avgScore: number;
  coopRate: number;
  forgivenessRate: number | null;
}

export interface TournamentResult {
  options: Required<TournamentOptions>;
  players: { id: string; name: string; source: "bot" | "llm" }[];
  /** matrix[i][j] = mean score of player i in a match against player j. */
  matrix: number[][];
  leaderboard: LeaderboardRow[];
}

export function runTournament(players: Player[], opts: TournamentOptions): TournamentResult {
  const options = { rounds: 200, reps: 20, ...opts };
  const { rounds, noise, reps, seed } = options;
  const n = players.length;
  const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const agg = players.map(() => ({ coop: 0, moves: 0, afterD: 0, forgave: 0 }));

  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let sumI = 0, sumJ = 0;
      for (let rep = 0; rep < reps; rep++) {
        const m = playMatch(players[i].create(), players[j].create(), {
          rounds,
          noise,
          seed: deriveSeed(seed, players[i].id, players[j].id, rep),
        });
        sumI += m.scores[0];
        sumJ += m.scores[1];
        for (const [k, st] of [[i, m.stats[0]], [j, m.stats[1]]] as const) {
          agg[k].coop += st.cooperations;
          agg[k].moves += st.moves;
          agg[k].afterD += st.afterOpponentDefect;
          agg[k].forgave += st.forgaveAfterDefect;
        }
      }
      if (i === j) {
        matrix[i][i] = (sumI + sumJ) / (2 * reps); // self-play: average of both seats
      } else {
        matrix[i][j] = sumI / reps;
        matrix[j][i] = sumJ / reps;
      }
    }
  }

  const rows = players.map((p, i) => ({
    id: p.id,
    name: p.name,
    source: p.source,
    avgScore: matrix[i].reduce((s, x) => s + x, 0) / n,
    coopRate: rate(agg[i].coop, agg[i].moves),
    forgivenessRate: rateOrNull(agg[i].forgave, agg[i].afterD),
  }));
  const leaderboard = rows
    .sort((a, b) => b.avgScore - a.avgScore || a.id.localeCompare(b.id))
    .map((r, k) => ({ rank: k + 1, ...r }));

  return {
    options,
    players: players.map(({ id, name, source }) => ({ id, name, source })),
    matrix,
    leaderboard,
  };
}
