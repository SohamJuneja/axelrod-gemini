// Smoke test: exactly ONE submitStrategy call (low, sample 1). Cached after first run.
import { submitStrategy } from "../lib/gemini";
import { loadStrategy, type Move } from "../lib/sandbox";

// Seeded PRNG (mulberry32) so runs are reproducible.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const s = await submitStrategy({ model: "hydrogen", level: "low", sample: 1 });

  console.log("\n=== Strategy ===");
  console.log("Name:       ", s.name);
  console.log("Philosophy: ", s.philosophy, `(${s.philosophy.trim().split(/\s+/).length} words)`);
  console.log("Model:      ", s.model, `| level: ${s.level}`);
  console.log("Code:\n" + s.code);

  const move = loadStrategy(s.code, s.name);
  const rng = mulberry32(42);
  const mine: Move[] = [];
  const theirs: Move[] = [];
  for (let round = 0; round < 10; round++) {
    const m = move(mine, theirs, round, rng);
    mine.push(m);
    theirs.push("C"); // Always-Cooperate
  }

  console.log("\n=== 10 rounds vs Always-Cooperate ===");
  console.log("Strategy: ", mine.join(" "));
  console.log("Opponent: ", theirs.join(" "));

  console.log("\n=== Usage ===");
  console.log("Tokens:   ", s.tokens);
  console.log("Latency:  ", `${s.latencyMs} ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
