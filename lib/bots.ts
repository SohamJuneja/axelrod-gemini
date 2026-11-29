// Classic strategies, run natively (trusted code, no sandbox).
import type { Move, MoveFn } from "./game";

const last = (h: Move[]): Move | undefined => h[h.length - 1];

export const TitForTat: MoveFn = (_my, their) => last(their) ?? "C";

export const TitForTwoTats: MoveFn = (_my, their) => {
  const n = their.length;
  return n >= 2 && their[n - 1] === "D" && their[n - 2] === "D" ? "D" : "C";
};

export const GrimTrigger: MoveFn = (_my, their) => (their.includes("D") ? "D" : "C");

export const AlwaysDefect: MoveFn = () => "D";

export const AlwaysCooperate: MoveFn = () => "C";

export const RandomBot: MoveFn = (_my, _their, _round, rng) => (rng() < 0.5 ? "C" : "D");

/** TFT, but after an opponent defection cooperates anyway 1/3 of the time. */
export const GenerousTFT: MoveFn = (_my, their, _round, rng) => {
  if (last(their) !== "D") return "C";
  return rng() < 1 / 3 ? "C" : "D";
};

/** Win-stay, lose-shift: cooperate iff both players made the same move last round. */
export const Pavlov: MoveFn = (my, their) => {
  if (my.length === 0) return "C";
  return last(my) === last(their) ? "C" : "D";
};

/** TFT that sneaks in a defection 10% of the time it would otherwise cooperate. */
export const Joss: MoveFn = (_my, their, _round, rng) => {
  if (last(their) === "D") return "D";
  return rng() < 0.1 ? "D" : "C";
};

export const BOTS: Record<string, MoveFn> = {
  TitForTat,
  TitForTwoTats,
  GrimTrigger,
  AlwaysDefect,
  AlwaysCooperate,
  Random: RandomBot,
  GenerousTFT,
  Pavlov,
  Joss,
};
