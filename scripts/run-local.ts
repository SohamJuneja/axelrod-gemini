// Local tournament + evolution. ZERO API calls: reads cached strategies/*.json only.
import fs from "node:fs";
import path from "node:path";
import { botPlayers, llmPlayers, runTournament, type TournamentResult } from "../lib/tournament";
import { replicator } from "../lib/evolution";

const SEED = 1980;
const RESULTS = path.join(process.cwd(), "results");

const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);

function printLeaderboard(title: string, r: TournamentResult) {
  console.log(`\n=== ${title} (rounds=${r.options.rounds}, reps=${r.options.reps}, seed=${r.options.seed}) ===`);
  const w = Math.max(4, ...r.leaderboard.map((x) => x.name.length));
  console.log(`${"#".padStart(2)}  ${"Name".padEnd(w)}  Source  Avg score  Coop %  Forgive %`);
  console.log("-".repeat(w + 42));
  for (const x of r.leaderboard) {
    console.log(
      `${String(x.rank).padStart(2)}  ${x.name.padEnd(w)}  ${x.source.padEnd(6)}  ${x.avgScore.toFixed(2).padStart(9)}  ${pct(x.coopRate).padStart(6)}  ${pct(x.forgivenessRate).padStart(9)}`
    );
  }
}

function main() {
  const llm = llmPlayers();
  const players = [...botPlayers(), ...llm];
  console.log(`Players: ${players.length} (${players.length - llm.length} bots, ${llm.length} LLM from strategies/)`);

  fs.mkdirSync(RESULTS, { recursive: true });

  const t0 = Date.now();
  const noise0 = runTournament(players, { noise: 0, seed: SEED });
  const noise5 = runTournament(players, { noise: 0.05, seed: SEED });
  console.log(`Tournaments done in ${Date.now() - t0} ms`);

  fs.writeFileSync(path.join(RESULTS, "tournament-noise0.json"), JSON.stringify(noise0, null, 2));
  fs.writeFileSync(path.join(RESULTS, "tournament-noise5.json"), JSON.stringify(noise5, null, 2));

  const evo = replicator(noise5.matrix, noise5.players.map((p) => p.name), { generations: 150 });
  fs.writeFileSync(path.join(RESULTS, "evolution-noise5.json"), JSON.stringify(evo, null, 2));

  printLeaderboard("Noise 0%", noise0);
  printLeaderboard("Noise 5%", noise5);

  const final = evo.shares[evo.shares.length - 1];
  const top = final
    .map((share, i) => ({ name: evo.names[i], share }))
    .sort((a, b) => b.share - a.share)
    .slice(0, 5);
  console.log(`\n=== Evolution (noise 5%, ${evo.generations} generations): top 5 survivors ===`);
  top.forEach((t, k) => console.log(`${k + 1}. ${t.name.padEnd(40)} ${(t.share * 100).toFixed(2)}%`));
  console.log(`\nWrote results/tournament-noise0.json, results/tournament-noise5.json, results/evolution-noise5.json`);
}

main();
