// Discrete replicator dynamics over a pairwise payoff matrix.

export interface EvolutionResult {
  names: string[];
  generations: number;
  /** shares[g][i] = population share of strategy i at generation g (g = 0..generations). */
  shares: number[][];
}

/**
 * x_i(t+1) = x_i(t) * f_i / f̄, where f_i = Σ_j x_j * M[i][j] and f̄ = Σ_i x_i * f_i.
 * Payoffs are non-negative, so shares stay in [0, 1] and sum to 1.
 */
export function replicator(
  matrix: number[][],
  names: string[],
  { generations = 150 }: { generations?: number } = {}
): EvolutionResult {
  const n = matrix.length;
  let x = new Array<number>(n).fill(1 / n);
  const shares = [x.slice()];

  for (let g = 0; g < generations; g++) {
    const f = matrix.map((row) => row.reduce((s, m, j) => s + m * x[j], 0));
    const mean = x.reduce((s, xi, i) => s + xi * f[i], 0);
    if (mean <= 0) {
      shares.push(x.slice()); // degenerate: nobody scores, population frozen
      continue;
    }
    x = x.map((xi, i) => (xi * f[i]) / mean);
    shares.push(x.slice());
  }

  return { names, generations, shares };
}
