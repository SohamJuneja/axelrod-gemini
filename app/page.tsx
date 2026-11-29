import analysis from "@/public/data/analysis.json";
import evolution from "@/public/data/evolution-noise5.json";
import live from "@/public/data/live.json";
import meta from "@/public/data/meta.json";
import noNoise from "@/public/data/tournament-noise0.json";
import noiseFive from "@/public/data/tournament-noise5.json";
import strategies from "@/public/data/strategies.json";
import { Hero } from "@/components/Hero";
import { Leaderboard } from "@/components/Leaderboard";
import {
  Evolution,
  LiveReplay,
  Methodology,
  OwnAdvice,
  SameAnswer,
  Strategies,
} from "@/components/StudySections";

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
const heroMatch = live.configs
  .find((config) => config.config === "neon-high")
  ?.matches.find((match) => match.opponent === "Joss");

if (!heroMatch || heroMatch.rounds.length !== live.plan.rounds) {
  throw new Error("Public live data is missing the Neon-high vs Joss match.");
}

const matchMoves = heroMatch.rounds.map((round) => ({
  gemini: round.llm.executed,
  classic: round.bot.executed,
  noiseFlip: round.llm.noiseFlip || round.bot.noiseFlip,
}));

const replayConfigs = live.configs
  .filter((config) => !config.budgetLimited)
  .map((config) => ({
    config: config.config,
    model: config.model,
    level: config.level,
    matches: config.matches.map((match) => ({
      opponent: match.opponent,
      rounds: match.rounds.map((round) => ({
        round: round.round,
        llm: {
          intended: round.llm.intended,
          executed: round.llm.executed,
          noiseFlip: round.llm.noiseFlip,
          timeout: round.llm.timeout,
          reasoning: round.llm.reasoning,
          thought: round.llm.thought,
        },
        bot: {
          intended: round.bot.intended,
          executed: round.bot.executed,
          noiseFlip: round.bot.noiseFlip,
        },
      })),
    })),
  }));

const sameAnswerConfigs = [
  "hydrogen-low",
  "hydrogen-medium",
  "hydrogen-high",
  "neon-high",
  "carbon-high",
];
const sameAnswerRows = sameAnswerConfigs.map((configId) => {
  const config = replayConfigs.find((item) => item.config === configId);
  const match = config?.matches.find((item) => item.opponent === "TitForTat");
  if (!match) {
    throw new Error(`Public live data is missing ${configId} vs TitForTat.`);
  }
  return {
    config: configId,
    moves: match.rounds.map((round) => round.llm.executed),
  };
});

const sameAnswerMatches = replayConfigs
  .map((config) => config.matches.find((match) => match.opponent === "TitForTat"))
  .filter((match) => match !== undefined);
const sameAnswerCalls = sameAnswerMatches.reduce(
  (total, match) => total + match.rounds.length,
  0,
);
const distinctReasoning = new Set(
  sameAnswerMatches.flatMap((match) => match.rounds.map((round) => round.llm.reasoning)),
).size;
const sameAnswerHeadline = analysis.headlines.identicalPlay.find(
  (item) => item.opponent === "TitForTat",
);

if (!sameAnswerHeadline) {
  throw new Error("Public analysis data is missing its TitForTat comparison.");
}

const sameAnswerCaption = sameAnswerHeadline.text;

const agreements = analysis.followsOwnAdvice.map((item) => ({
  config: item.config,
  pooledAgreement: item.pooledAgreement,
}));
const disagreements = analysis.interestingDisagreements.map((item) => ({
  config: item.config,
  opponent: item.opponent,
  round: item.round,
  llmMove: item.llmMove,
  reasoning: item.reasoning,
  nDisagree: item.nDisagree,
  unanimous: item.unanimous,
  strategyNames: Object.keys(item.strategyMoves).map((id) => {
    const strategy = strategies.strategies.find((candidate) => candidate.id === id);
    if (!strategy) {
      throw new Error(`Public strategy data is missing ${id}.`);
    }
    return strategy.name;
  }),
}));

export default function Home() {
  return (
    <>
      <header className="site-header">
        <a className="wordmark" href="#top" aria-label="Axelrod Gemini, top">
          <span className="wordmark-mark" aria-hidden="true">A</span>
          <span>THE COOPERATION STUDY</span>
        </a>
        <nav className="site-nav" aria-label="Page sections">
          <a href="#leaderboard">Tournament</a>
          <a href="#live-replay">Live replay</a>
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
        <LiveReplay configs={replayConfigs} />
        <SameAnswer
          rows={sameAnswerRows}
          calls={sameAnswerCalls}
          distinctReasoning={distinctReasoning}
          headline={sameAnswerCaption}
        />
        <OwnAdvice agreements={agreements} disagreements={disagreements} />
        <Evolution
          data={{
            names: evolution.names,
            ids: evolution.ids,
            generations: evolution.generations,
            shares: evolution.shares,
            takeaway: analysis.headlines.evolution.text,
          }}
        />
        <Methodology
          data={{
            models: meta.models,
            tournament: meta.tournament,
            live: meta.live,
            spend: meta.spend,
            prompts: meta.prompts,
            budgetLimited: analysis.methodology.budgetLimited,
          }}
        />
        <Strategies
          items={strategies.strategies.map((strategy) => ({
            id: strategy.id,
            model: strategy.model,
            level: strategy.level,
            sample: strategy.sample,
            name: strategy.name,
            philosophy: strategy.philosophy,
            promptSuffix: strategy.promptSuffix,
          }))}
        />
      </main>

      <footer className="site-footer">
        <span>
          Built by Soham Juneja ·{" "}
          <a href="https://x.com/juneja_soham" rel="noreferrer" target="_blank">
            @juneja_soham
          </a>{" "}
          · Gemini 4 Hydrogen, Neon &amp; Carbon via the Gemini API
        </span>
        <a href="#top">Back to top ↑</a>
      </footer>
    </>
  );
}
