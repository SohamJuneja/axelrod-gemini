import { MatchStrip, type MatchMove } from "@/components/MatchStrip";

type HeroProps = {
  topEightGemini: number;
  totalStrategies: number;
  evolutionGeminiCount: number;
  evolutionTopCount: number;
  matchMoves: MatchMove[];
};

export function Hero({
  topEightGemini,
  totalStrategies,
  evolutionGeminiCount,
  evolutionTopCount,
  matchMoves,
}: HeroProps) {
  return (
    <section className="hero section-wrap" aria-labelledby="hero-title">
      <p className="eyebrow"><span className="eyebrow-dot" />A Gemini 4 experiment</p>
      <h1 id="hero-title">
        Axelrod&apos;s Tournament,
        <br />
        Re-run with Gemini 4
      </h1>
      <div className="hero-intro">
        <p className="lede">
          After a game-theory exam, I took an endsems study break to revisit
          Robert Axelrod&apos;s 1980 tournament. The Prisoner&apos;s Dilemma is a
          repeated choice: cooperate for shared gains, or defect for a quick win
          and risk retaliation. I asked Gemini 4—Hydrogen, Neon and Carbon—to
          write strategies, then made them play.
        </p>
      </div>

      <div className="stat-grid" aria-label="Experiment highlights">
        <article className="stat-card">
          <p className="stat-value">
            Top {topEightGemini} <span>of {totalStrategies}</span>
          </p>
          <p className="stat-label">
            Gemini strategies&apos; places in the noisy tournament
          </p>
          <span className="stat-rule stat-rule-blue" />
        </article>
        <article className="stat-card">
          <p className="stat-value">
            {evolutionGeminiCount} <span>of top {evolutionTopCount}</span>
          </p>
          <p className="stat-label">
            Gemini strategies among evolution survivors after 150 generations
          </p>
          <span className="stat-rule stat-rule-teal" />
        </article>
        <article className="stat-card">
          <p className="stat-value stat-phrase">More forgiving</p>
          <p className="stat-label">
            Live Gemini forgave where its own written rules would have defected
          </p>
          <span className="stat-rule stat-rule-coral" />
        </article>
      </div>

      <div className="match-preview">
        <div className="match-caption">
          <div>
            <p className="section-kicker">A match, move by move</p>
            <p className="match-title">
              <span className="gemini-text">Neon · High</span>
              <span className="match-vs">vs</span>
              Joss
            </p>
          </div>
          <span className="round-count">20 ROUNDS</span>
        </div>
        <MatchStrip moves={matchMoves} />
        <div className="match-legend">
          <span><i className="legend-chip cooperate-chip" /> Cooperate</span>
          <span><i className="legend-chip defect-chip" /> Defect</span>
          <span><i className="legend-chip noise-chip" /> Noise flip</span>
          <span className="match-note">Executed moves · 5% noise</span>
        </div>
      </div>
    </section>
  );
}
