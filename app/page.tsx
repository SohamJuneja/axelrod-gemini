import analysis from "@/public/data/analysis.json";
import live from "@/public/data/live.json";
import noNoise from "@/public/data/tournament-noise0.json";
import noiseFive from "@/public/data/tournament-noise5.json";
import { Hero } from "@/components/Hero";
import { Leaderboard } from "@/components/Leaderboard";
import {
  Evolution,
  LiveReplay,
  Methodology,
  OwnAdvice,
  SameAnswer,
  Strategies,
} from "@/components/Placeholders";

const tournament = analysis.headlines.tournaments.find(
  (item) => item.tournament === "Noise 5%",
);
const evolutionMatch = analysis.headlines.evolution.text.match(
  /(\d+) of the top (\d+)/,
);
const noisyEntries = noiseFive.leaderboard;

if (!tournament || !evolutionMatch) {
  throw new Error("Public analysis data is missing the expected headline metrics.");
}

const topEightGemini = tournament.geminiStrategiesAboveBestBot;
const totalStrategies = tournament.players;
const evolutionGeminiCount = Number(evolutionMatch[1]);
const evolutionTopCount = Number(evolutionMatch[2]);

const liveMatch = live.configs
  .find((config) => config.config === "neon-high")
  ?.matches.find((match) => match.opponent === "Joss");

if (!liveMatch || liveMatch.rounds.length !== live.plan.rounds) {
  throw new Error("Public live data is missing the Neon-high vs Joss match.");
}

const matchMoves = liveMatch.rounds.map((round) => ({
  gemini: round.llm.executed,
  classic: round.bot.executed,
}));

export default function Home() {
  return (
    <>
      <header className="site-header">
        <a className="wordmark" href="#top" aria-label="Axelrod Gemini, top">
          <span className="wordmark-mark" aria-hidden="true">
            A
          </span>
          <span>THE COOPERATION STUDY</span>
        </a>
        <nav className="site-nav" aria-label="Page sections">
          <a href="#leaderboard">Tournament</a>
          <a href="#evolution">Evolution</a>
          <a href="#methodology">Methodology</a>
        </nav>
      </header>

      <main id="top">
        <Hero
          topEightGemini={topEightGemini}
          totalStrategies={totalStrategies}
          evolutionGeminiCount={evolutionGeminiCount}
          evolutionTopCount={evolutionTopCount}
          matchMoves={matchMoves}
        />
        <Leaderboard noNoise={noNoise.leaderboard} noiseFive={noisyEntries} />
        <div className="placeholder-sections">
          <LiveReplay />
          <SameAnswer />
          <OwnAdvice />
          <Evolution />
          <Strategies />
          <Methodology />
        </div>
      </main>

      <footer className="site-footer">
        <span>A study of cooperation, noise, and the rules we write.</span>
        <a href="#top">Back to top ↑</a>
      </footer>
    </>
  );
}
