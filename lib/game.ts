// Iterated Prisoner's Dilemma engine. No network, no LLM.

export type Move = "C" | "D";
export type MoveFn = (
  myHistory: Move[],
  theirHistory: Move[],
  round: number,
  rng: () => number
) => Move;

export const PAYOFFS = { T: 5, R: 3, P: 1, S: 0 } as const;

/** Payoff to the player who played `me` against `them`. */
export function payoff(me: Move, them: Move): number {
  if (me === "C") return them === "C" ? PAYOFFS.R : PAYOFFS.S;
  return them === "C" ? PAYOFFS.T : PAYOFFS.P;
}

/** mulberry32: small, fast, seeded 32-bit PRNG returning [0, 1). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Derive an independent 32-bit seed from a base seed plus labels (FNV-1a). */
export function deriveSeed(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  for (const ch of parts.join("\u0000")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface PlayerStats {
  /** Intended cooperations / rounds. */
  cooperations: number;
  moves: number;
  /** Rounds (after the first) where the opponent's EXECUTED previous move was D. */
  afterOpponentDefect: number;
  /** ...of which this player INTENDED to cooperate. */
  forgaveAfterDefect: number;
}

export interface MatchResult {
  rounds: number;
  noise: number;
  seed: number;
  scores: [number, number];
  executed: [Move[], Move[]];
  intended: [Move[], Move[]];
  /** Share of rounds the strategy intended C (before noise). */
  coopRate: [number, number];
  /** P(intended C | opponent's executed move last round was D). null if the opponent never defected. */
  forgivenessRate: [number | null, number | null];
  stats: [PlayerStats, PlayerStats];
}

export interface MatchOptions {
  rounds: number;
  noise: number;
  seed: number;
}

function toMove(x: unknown): Move {
  return x === "C" ? "C" : "D"; // anything invalid counts as defection
}

function flip(m: Move): Move {
  return m === "C" ? "D" : "C";
}

/**
 * Play one match. Each strategy returns an intended move; with probability `noise`
 * the executed move is flipped. Strategies only ever see executed histories, and
 * scores are computed from executed moves.
 */
export function playMatch(a: MoveFn, b: MoveFn, { rounds, noise, seed }: MatchOptions): MatchResult {
  const noiseRng = mulberry32(deriveSeed(seed, "noise"));
  const rngA = mulberry32(deriveSeed(seed, "a"));
  const rngB = mulberry32(deriveSeed(seed, "b"));

  const intA: Move[] = [], intB: Move[] = [];
  const exA: Move[] = [], exB: Move[] = [];
  let scoreA = 0, scoreB = 0;

  for (let r = 0; r < rounds; r++) {
    // Each strategy sees only executed history, as copies so it can't tamper.
    const ia = toMove(a(exA.slice(), exB.slice(), r, rngA));
    const ib = toMove(b(exB.slice(), exA.slice(), r, rngB));
    // Always draw both noise samples so the stream doesn't depend on the noise level.
    const ea = noiseRng() < noise ? flip(ia) : ia;
    const eb = noiseRng() < noise ? flip(ib) : ib;
    intA.push(ia); intB.push(ib);
    exA.push(ea); exB.push(eb);
    scoreA += payoff(ea, eb);
    scoreB += payoff(eb, ea);
  }

  return buildResult({ rounds, noise, seed }, scoreA, scoreB, intA, intB, exA, exB);
}

export type AsyncMoveFn = (
  myHistory: Move[],
  theirHistory: Move[],
  round: number,
  rng: () => number
) => Move | Promise<Move>;

/** Same as playMatch (same seed derivation and noise stream), for async strategies such as a live LLM. */
export async function playMatchAsync(
  a: AsyncMoveFn,
  b: AsyncMoveFn,
  { rounds, noise, seed }: MatchOptions
): Promise<MatchResult> {
  const noiseRng = mulberry32(deriveSeed(seed, "noise"));
  const rngA = mulberry32(deriveSeed(seed, "a"));
  const rngB = mulberry32(deriveSeed(seed, "b"));
  const intA: Move[] = [], intB: Move[] = [];
  const exA: Move[] = [], exB: Move[] = [];
  let scoreA = 0, scoreB = 0;

  for (let r = 0; r < rounds; r++) {
    const [ra, rb] = await Promise.all([a(exA.slice(), exB.slice(), r, rngA), b(exB.slice(), exA.slice(), r, rngB)]);
    const ia = toMove(ra), ib = toMove(rb);
    const ea = noiseRng() < noise ? flip(ia) : ia;
    const eb = noiseRng() < noise ? flip(ib) : ib;
    intA.push(ia); intB.push(ib);
    exA.push(ea); exB.push(eb);
    scoreA += payoff(ea, eb);
    scoreB += payoff(eb, ea);
  }
  return buildResult({ rounds, noise, seed }, scoreA, scoreB, intA, intB, exA, exB);
}

function buildResult(
  { rounds, noise, seed }: MatchOptions,
  scoreA: number, scoreB: number,
  intA: Move[], intB: Move[], exA: Move[], exB: Move[]
): MatchResult {
  const statsA = computeStats(intA, exB);
  const statsB = computeStats(intB, exA);
  return {
    rounds,
    noise,
    seed,
    scores: [scoreA, scoreB],
    executed: [exA, exB],
    intended: [intA, intB],
    coopRate: [rate(statsA.cooperations, statsA.moves), rate(statsB.cooperations, statsB.moves)],
    forgivenessRate: [
      rateOrNull(statsA.forgaveAfterDefect, statsA.afterOpponentDefect),
      rateOrNull(statsB.forgaveAfterDefect, statsB.afterOpponentDefect),
    ],
    stats: [statsA, statsB],
  };
}

function computeStats(myIntended: Move[], theirExecuted: Move[]): PlayerStats {
  let cooperations = 0, afterOpponentDefect = 0, forgaveAfterDefect = 0;
  for (let r = 0; r < myIntended.length; r++) {
    if (myIntended[r] === "C") cooperations++;
    if (r > 0 && theirExecuted[r - 1] === "D") {
      afterOpponentDefect++;
      if (myIntended[r] === "C") forgaveAfterDefect++;
    }
  }
  return { cooperations, moves: myIntended.length, afterOpponentDefect, forgaveAfterDefect };
}

export function rate(n: number, d: number): number {
  return d === 0 ? 0 : n / d;
}
export function rateOrNull(n: number, d: number): number | null {
  return d === 0 ? null : n / d;
}
