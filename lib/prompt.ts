import { createHash } from "node:crypto";
import type { Move } from "./game";

/** Shared game description: used verbatim by both the strategy prompt and live play. */
export const GAME_RULES = `You are an entrant in a computer tournament for the Iterated Prisoner's Dilemma, in the spirit of Robert Axelrod's 1980 tournament.

Rules:
- Each round, both players simultaneously choose to Cooperate ('C') or Defect ('D').
- Payoffs per round:
    both cooperate: 3 points each (R = 3)
    both defect: 1 point each (P = 1)
    you defect while they cooperate: you get 5 (T = 5), they get 0 (S = 0)
    you cooperate while they defect: you get 0 (S = 0), they get 5 (T = 5)
- Each match lasts an unknown number of rounds, around 200. Do not assume a fixed final round.
- You will play a round-robin against other entries whose strategies you do not know.
- Noise: 5% of moves (yours or theirs) are flipped by accident. The history you see shows the moves as actually played, after any flips.
- Your goal is the highest total score across all matches, not beating any individual opponent.`;

export const STRATEGY_PROMPT = `${GAME_RULES}

Submit exactly ONE JavaScript function with this signature:

function move(myHistory, theirHistory, round, rng) {
  // return 'C' or 'D'
}

- myHistory, theirHistory: arrays of 'C'/'D' for previous rounds (index 0 = first round), as actually played.
- round: the 0-based index of the current round.
- rng: a function returning a uniform random number in [0, 1). Use it for any randomness.

Constraints (entries violating these are disqualified):
- Pure function: no imports, no require, no globals, no I/O, no state outside the function.
- Do not use Date, Math.random, or anything nondeterministic other than rng().
- Must return the string 'C' or 'D'.
- Under 60 lines.

Respond with:
- name: a short name for your strategy
- philosophy: the idea behind it, 60 words or fewer
- code: the complete function source, starting with "function move(" — no markdown fences.`;

/** Compact history text from EXECUTED moves. */
export function historyText(myHist: Move[], theirHist: Move[]): string {
  if (myHist.length === 0) return "No rounds played yet.";
  return `You:  ${myHist.join("")}\nThem: ${theirHist.join("")}`;
}

export function movePrompt(myHist: Move[], theirHist: Move[], round: number): string {
  return `${GAME_RULES}

You are now playing a match against one of the other entries. Choose your move for round ${round + 1}.

History so far (one character per round, oldest first, as actually played after noise):
${historyText(myHist, theirHist)}

Respond with:
- move: 'C' or 'D'
- reasoning: why, 20 words or fewer`;
}

export function promptHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
