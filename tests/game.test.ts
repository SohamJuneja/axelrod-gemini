// Sanity tests. No network: does not import lib/gemini.ts.
import { describe, expect, it } from "vitest";
import { playMatch } from "../lib/game";
import { AlwaysDefect, Joss, RandomBot, TitForTat } from "../lib/bots";
import { botPlayers, runTournament } from "../lib/tournament";

describe("playMatch", () => {
  it("TFT vs AlwaysDefect, 200 rounds, no noise = 199 vs 204", () => {
    const m = playMatch(TitForTat, AlwaysDefect, { rounds: 200, noise: 0, seed: 1 });
    expect(m.scores).toEqual([199, 204]);
  });

  it("TFT vs TFT, 200 rounds, no noise = 600 each", () => {
    const m = playMatch(TitForTat, TitForTat, { rounds: 200, noise: 0, seed: 1 });
    expect(m.scores).toEqual([600, 600]);
  });

  it("same seed gives an identical match (with noise and rng use)", () => {
    const opts = { rounds: 200, noise: 0.05, seed: 42 };
    expect(playMatch(RandomBot, Joss, opts)).toEqual(playMatch(RandomBot, Joss, opts));
  });

  it("different seed gives a different noisy match", () => {
    const a = playMatch(RandomBot, Joss, { rounds: 200, noise: 0.05, seed: 42 });
    const b = playMatch(RandomBot, Joss, { rounds: 200, noise: 0.05, seed: 43 });
    expect(a.executed).not.toEqual(b.executed);
  });

  it("noise flips executed moves, but strategies see only executed history", () => {
    const m = playMatch(TitForTat, TitForTat, { rounds: 200, noise: 0.05, seed: 7 });
    expect(m.intended[0]).not.toEqual(m.executed[0]);
    // TFT's intended move in round r must equal the opponent's EXECUTED move in r-1.
    for (let r = 1; r < 200; r++) expect(m.intended[0][r]).toBe(m.executed[1][r - 1]);
  });
});

describe("runTournament", () => {
  it("same seed gives an identical tournament", () => {
    const opts = { rounds: 200, noise: 0.05, reps: 3, seed: 1980 };
    expect(runTournament(botPlayers(), opts)).toEqual(runTournament(botPlayers(), opts));
  });
});
