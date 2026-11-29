"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Move = {
  intended: string;
  executed: string;
  noiseFlip: boolean;
  timeout?: boolean;
  reasoning: string;
  thought: string;
};

type ReplayRound = {
  round: number;
  llm: Move;
  bot: {
    intended: string;
    executed: string;
    noiseFlip: boolean;
  };
};

type ReplayMatch = {
  opponent: string;
  rounds: ReplayRound[];
};

type ReplayConfig = {
  config: string;
  model: string;
  level: string;
  matches: ReplayMatch[];
};

type SameAnswerRow = {
  config: string;
  moves: string[];
};

type Disagreement = {
  config: string;
  opponent: string;
  round: number;
  llmMove: string;
  reasoning: string;
  nDisagree: number;
  unanimous: boolean;
  strategyNames: string[];
};

type EvolutionData = {
  names: string[];
  ids: string[];
  generations: number;
  shares: number[][];
  takeaway: string;
};

type MethodologyData = {
  models: { key: string; id: string }[];
  tournament: {
    rounds: number;
    reps: number;
    noise: number[];
    seed: number;
  };
  live: {
    rounds: number;
    reps: number;
    noise: number;
    seed: number;
    maxOutputTokensPerMove: number;
  };
  spend: { totalUsd: number; calls: number };
  prompts: Record<string, string | { text: string; usedBy: string[] }>;
  budgetLimited: string[];
};

const opponents = ["TitForTat", "AlwaysDefect", "Joss"] as const;

function configLabel(config: string) {
  const [model = "", level = ""] = config.split("-");
  const modelName = model.charAt(0).toUpperCase() + model.slice(1);
  const levelName = level.charAt(0).toUpperCase() + level.slice(1);
  return `${modelName} · ${levelName}`;
}

function payoff(left: string, right: string) {
  if (left === "C" && right === "C") return [3, 3];
  if (left === "D" && right === "D") return [1, 1];
  return left === "D" ? [5, 0] : [0, 5];
}

function ScorePair({ rounds, count }: { rounds: ReplayRound[]; count: number }) {
  const [gemini, bot] = useMemo(
    () =>
      rounds.slice(0, count).reduce(
        (scores, round) => {
          const [geminiPoints, botPoints] = payoff(
            round.llm.executed,
            round.bot.executed,
          );
          return [scores[0] + geminiPoints, scores[1] + botPoints];
        },
        [0, 0],
      ),
    [count, rounds],
  );

  return (
    <div className="replay-scoreboard" aria-label="Running scores">
      <span><b>Gemini</b><strong className="score-value score-animated" key={`gemini-${gemini}`}>{gemini}</strong></span>
      <span><b>Classic</b><strong className="score-value score-animated" key={`classic-${bot}`}>{bot}</strong></span>
    </div>
  );
}

function MoveSquare({
  move,
  index,
  active,
  player,
}: {
  move: Move | ReplayRound["bot"];
  index: number;
  active: boolean;
  player: string;
}) {
  const timedOut = "timeout" in move && move.timeout;
  const flipped = move.noiseFlip;

  return (
    <span
      className={`replay-square ${move.executed === "C" ? "move-cooperate" : "move-defect"} ${
        active ? "is-current" : ""
      } ${timedOut ? "is-timeout" : ""}`}
      title={
        timedOut
          ? "exceeded our 12K-token budget, scored as D"
          : `Round ${index + 1}: ${player} ${move.executed}${flipped ? " · noise flipped this move" : ""}`
      }
    >
      {move.executed}
      {flipped && <i className="replay-noise-dot" aria-hidden="true" />}
    </span>
  );
}

export function LiveReplay({ configs }: { configs: ReplayConfig[] }) {
  const [configId, setConfigId] = useState("neon-high");
  const [opponent, setOpponent] = useState<(typeof opponents)[number]>("Joss");
  const [played, setPlayed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fast, setFast] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const autoStarted = useRef(false);
  const config = configs.find((item) => item.config === configId) ?? configs[0];
  const match = config.matches.find((item) => item.opponent === opponent);

  if (!match) {
    throw new Error(`Missing public live match for ${config.config} vs ${opponent}.`);
  }

  const rounds = match.rounds;
  const currentIndex = Math.min(played, rounds.length - 1);
  const currentRound = rounds[currentIndex];

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !autoStarted.current) {
          autoStarted.current = true;
          setPlaying(true);
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;

    const timer = window.setInterval(() => {
      setPlayed((current) => {
        if (current >= rounds.length) {
          window.clearInterval(timer);
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, fast ? 250 : 700);

    return () => window.clearInterval(timer);
  }, [fast, rounds.length, playing]);

  function resetPlayback() {
    setPlayed(0);
    setPlaying(false);
  }

  function step() {
    setPlaying(false);
    setPlayed((current) => Math.min(current + 1, rounds.length));
  }

  const noiseFlipped =
    currentRound.llm.noiseFlip || currentRound.bot.noiseFlip;

  return (
    <section className="study-section live-replay-section" id="live-replay" ref={sectionRef}>
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />02 — Watch Gemini play</p>
          <h2>One move at a time.</h2>
        </div>

        <div className="replay-toolbar">
          <label>
            <span>Gemini configuration</span>
            <select
              value={config.config}
              onChange={(event) => {
                setConfigId(event.target.value);
                resetPlayback();
              }}
            >
              {configs.map((item) => (
                <option key={item.config} value={item.config}>
                  {configLabel(item.config)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Opponent</span>
            <select
              value={opponent}
              onChange={(event) => {
                setOpponent(event.target.value as (typeof opponents)[number]);
                resetPlayback();
              }}
            >
              {opponents.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <div className="replay-controls" aria-label="Replay controls">
            <button
              type="button"
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                  return;
                }
                if (played >= rounds.length) setPlayed(0);
                setPlaying(true);
              }}
            >
              {playing ? "Pause" : played >= rounds.length ? "Replay" : "Play"}
            </button>
            <button type="button" onClick={step}             disabled={played >= rounds.length}>
              Step →
            </button>
            <button
              className="speed-toggle"
              type="button"
              aria-label={`Playback speed ${fast ? "2" : "1"} times. Toggle speed.`}
              onClick={() => setFast((value) => !value)}
            >
              {fast ? "2×" : "1×"}
            </button>
          </div>
        </div>

        <div className="replay-layout">
          <div className="replay-board">
            <div className="replay-player-row">
              <span className="replay-player gemini-text">{configLabel(config.config)}</span>
              <div className="replay-moves">
                {rounds.map((round, index) => (
                  <MoveSquare
                    active={index === currentIndex}
                    index={index}
                    key={round.round}
                    move={round.llm}
                    player="Gemini"
                  />
                ))}
              </div>
            </div>
            <div className="replay-player-row">
              <span className="replay-player">{opponent}</span>
              <div className="replay-moves">
                {rounds.map((round, index) => (
                  <MoveSquare
                    active={index === currentIndex}
                    index={index}
                    key={round.round}
                    move={round.bot}
                    player={opponent}
                  />
                ))}
              </div>
            </div>
            <div className="replay-underboard">
              <span>Round {Math.min(played, rounds.length)} / {rounds.length}</span>
              <ScorePair count={played} rounds={rounds} />
            </div>
          </div>

          <aside className="replay-detail" aria-live="polite">
            <div className="replay-round-head">
              <span className="section-kicker">Round {currentRound.round}</span>
              <span className="replay-move-pair">
                <b className={currentRound.llm.executed === "C" ? "cooperate-text" : "defect-text"}>
                  Gemini {currentRound.llm.executed}
                </b>
                <span>·</span>
                <b className={currentRound.bot.executed === "C" ? "cooperate-text" : "defect-text"}>
                  {opponent} {currentRound.bot.executed}
                </b>
              </span>
            </div>
            {noiseFlipped && <span className="inline-badge noise-badge">Noise flipped this</span>}
            {currentRound.llm.timeout && (
              <span className="inline-badge timeout-badge">Exceeded 12K-token budget · scored D</span>
            )}
            <p className="reasoning-copy">{currentRound.llm.reasoning}</p>
            <details className="thought-disclosure">
              <summary>Thought-summary excerpt</summary>
              <p>{currentRound.llm.thought.trim().slice(0, 680)}</p>
            </details>
          </aside>
        </div>
      </div>
    </section>
  );
}

export function SameAnswer({
  rows,
  calls,
  distinctReasoning,
  headline,
}: {
  rows: SameAnswerRow[];
  calls: number;
  distinctReasoning: number;
  headline: string;
}) {
  return (
    <section className="study-section" id="same-answer">
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />03 — Different models, same answer</p>
          <h2>Five voices. One sequence.</h2>
          <p className="study-deck">TitForTat · 20 rounds · each row is the move Gemini actually played.</p>
        </div>
        <div className="same-answer-list">
          {rows.map((row) => (
            <div className="same-answer-row" key={row.config}>
              <span className="same-answer-label">{configLabel(row.config)}</span>
              <div className="same-answer-moves" aria-label={`${configLabel(row.config)}: ${row.moves.join("")}`}>
                {row.moves.map((move, index) => (
                  <span
                    className={`answer-square ${move === "C" ? "move-cooperate" : "move-defect"}`}
                    key={index}
                    title={`Round ${index + 1}: ${move}`}
                  >
                    {move}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="same-answer-caption">
          {calls} separate API calls across 3 models, with {distinctReasoning} different
          reasoning texts; {headline}
        </p>
      </div>
    </section>
  );
}

export function OwnAdvice({
  agreements,
  disagreements,
}: {
  agreements: { config: string; pooledAgreement: number }[];
  disagreements: Disagreement[];
}) {
  return (
    <section className="study-section" id="own-advice">
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />04 — More forgiving than its own rulebook</p>
          <h2>Rules on paper. Choices in play.</h2>
        </div>
        <div className="agreement-grid">
          {agreements.map((item) => (
            <article className="agreement-card" key={item.config}>
              <span>{configLabel(item.config)}</span>
              <strong>{(item.pooledAgreement * 100).toFixed(1)}<small>%</small></strong>
              <p>agreement with its three written strategies</p>
            </article>
          ))}
        </div>
        <div className="disagreement-grid">
          {disagreements.map((item, index) => (
            <article className="disagreement-card" key={`${item.config}-${item.opponent}-${item.round}`}>
              <p className="section-kicker">Disagreement {String(index + 1).padStart(2, "0")} · Round {item.round} vs {item.opponent}</p>
              <p className="disagreement-config">{configLabel(item.config)}</p>
              <div className="move-verdicts">
                <span><small>Written strategies</small><b className="defect-text">D</b></span>
                <span><small>Live Gemini</small><b className="cooperate-text">{item.llmMove}</b></span>
              </div>
              <blockquote>“{item.reasoning}”</blockquote>
              <p className="strategy-note">
                All {item.nDisagree} written strategies ({item.strategyNames.join(", ")}) chose D.
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const classicPalette = ["#737b83", "#899198", "#626a72", "#a0a5aa", "#555e67", "#777e85", "#969ba0", "#6a727b", "#858c92"];
const geminiPalette = ["#8ab4ff", "#6f9ce9", "#a2c2ff", "#5e8bd4", "#91aff0", "#7ca8f5", "#b2cbff", "#668ed0", "#9ab8f5", "#759de0", "#adc5fa"];

function shortStrategyName(name: string) {
  return name.replace(/\s*\[[^\]]+\]/, "");
}

function configSuffix(id: string) {
  return id.replace(/^llm:/, "").replace(/-1$/, "");
}

export function Evolution({ data }: { data: EvolutionData }) {
  const [visibleGeneration, setVisibleGeneration] = useState(data.generations);
  const [playing, setPlaying] = useState(false);
  const plot = { left: 36, top: 16, width: 760, height: 276 };
  const topFive = data.shares[data.generations]
    .map((share, index) => ({ share, index }))
    .sort((a, b) => b.share - a.share)
    .slice(0, 5);
  const shownRows = data.shares.slice(0, visibleGeneration + 1);

  useEffect(() => {
    if (!playing) return;

    const timer = window.setInterval(() => {
      setVisibleGeneration((current) => {
        if (current >= data.generations) {
          window.clearInterval(timer);
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 38);
    return () => window.clearInterval(timer);
  }, [data.generations, playing]);

  function togglePlay() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (visibleGeneration >= data.generations) setVisibleGeneration(0);
    setPlaying(true);
  }

  function layerPath(index: number) {
    const upper: string[] = [];
    const lower: string[] = [];
    shownRows.forEach((row, generation) => {
      const below = row.slice(0, index).reduce((sum, share) => sum + share, 0);
      const top = below + row[index];
      const x = plot.left + (generation / data.generations) * plot.width;
      upper.push(`${generation === 0 ? "M" : "L"}${x.toFixed(2)},${(plot.top + (1 - top) * plot.height).toFixed(2)}`);
      lower.push(`${x.toFixed(2)},${(plot.top + (1 - below) * plot.height).toFixed(2)}`);
    });
    return `${upper.join(" ")} ${lower.reverse().map((point) => `L${point}`).join(" ")} Z`;
  }

  function labelY(index: number) {
    const row = data.shares[data.generations];
    const before = row.slice(0, index).reduce((sum, share) => sum + share, 0);
    return plot.top + (1 - before - row[index] / 2) * plot.height;
  }

  return (
    <section className="study-section evolution-section" id="evolution">
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />05 — 150 generations later</p>
          <h2>Cooperation, selected.</h2>
          <p className="evolution-takeaway">{data.takeaway}</p>
        </div>
        <div className="chart-toolbar">
          <div>
            <span className="section-kicker">Population share · 5% noise</span>
            <span className="chart-generation">Generation {visibleGeneration} / {data.generations}</span>
          </div>
          <button type="button" className="play-chart-button" onClick={togglePlay}>
            {playing ? "Pause" : visibleGeneration === data.generations ? "Play from start" : "Play"} {playing ? "Ⅱ" : "▶"}
          </button>
        </div>
        <div className="evolution-chart-wrap">
          <svg
            aria-label={`Stacked area chart of 20 strategies over ${data.generations} generations with 5% noise.`}
            className="evolution-chart"
            role="img"
            viewBox="0 0 1080 330"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((share) => {
              const y = plot.top + (1 - share) * plot.height;
              return (
                <g key={share}>
                  <line x1={plot.left} x2={plot.left + plot.width} y1={y} y2={y} className="chart-gridline" />
                  <text x="0" y={y + 4} className="chart-axis-label">{Math.round(share * 100)}%</text>
                </g>
              );
            })}
            {data.names.map((_, index) => {
              const isGemini = data.ids[index].startsWith("llm:");
              const color = isGemini
                ? geminiPalette[(index - 9) % geminiPalette.length]
                : classicPalette[index % classicPalette.length];
              return (
                <path
                  d={layerPath(index)}
                  fill={color}
                  key={data.ids[index]}
                  opacity={isGemini ? 0.88 : 0.84}
                  stroke="#0b0d10"
                  strokeWidth="0.5"
                >
                  <title>{shortStrategyName(data.names[index])}</title>
                </path>
              );
            })}
            <text x={plot.left} y="318" className="chart-axis-label">Generation 0</text>
            <text x={plot.left + plot.width} y="318" textAnchor="end" className="chart-axis-label">
              Generation {visibleGeneration}
            </text>
            {visibleGeneration === data.generations && topFive.map(({ index, share }) => (
              <g key={data.ids[index]}>
                <line
                  x1={plot.left + plot.width}
                  x2="812"
                  y1={labelY(index)}
                  y2={labelY(index)}
                  stroke={data.ids[index].startsWith("llm:") ? geminiPalette[(index - 9) % geminiPalette.length] : classicPalette[index % classicPalette.length]}
                  strokeWidth="1"
                />
                <text x="820" y={labelY(index) + 3} className="chart-top-label">
                  {shortStrategyName(data.names[index])} · {(share * 100).toFixed(1)}%
                  <title>{`${data.names[index]} · ${configSuffix(data.ids[index])}`}</title>
                </text>
              </g>
            ))}
          </svg>
        </div>
        <div className="evolution-legend">
          {data.names.map((name, index) => {
            const isGemini = data.ids[index].startsWith("llm:");
            const color = isGemini
              ? geminiPalette[(index - 9) % geminiPalette.length]
              : classicPalette[index % classicPalette.length];
            return (
              <span key={data.ids[index]}>
                <i style={{ backgroundColor: color }} />
                {shortStrategyName(name)}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function Methodology({ data }: { data: MethodologyData }) {
  const budgetLimited = data.budgetLimited.length
    ? data.budgetLimited.map(configLabel).join(", ")
    : "None";

  return (
    <section className="study-section methodology-section" id="methodology">
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />06 — How this was run</p>
          <h2>A small experiment, in full.</h2>
        </div>
        <ul className="methodology-list">
          <li>
            <span>Models and levels</span>
            <p>{data.models.map((model) => model.id).join(" · ")}. Live configurations used Hydrogen Low, Medium and High, Neon High, and Carbon High. Budget-limited configs: {budgetLimited}.</p>
          </li>
          <li>
            <span>Tournaments</span>
            <p>{data.tournament.rounds} rounds × {data.tournament.reps} seeded repetitions per pair, with {data.tournament.noise.map((noise) => `${noise * 100}%`).join(" and ")} noise.</p>
          </li>
          <li>
            <span>Live matches</span>
            <p>{data.live.rounds} rounds × {data.live.reps} repetition at {data.live.noise * 100}% noise; fixed seed {data.live.seed}.</p>
          </li>
          <li>
            <span>Cost and budget</span>
            <p>{data.live.maxOutputTokensPerMove.toLocaleString()} output tokens per move · {data.spend.calls} API calls · ${data.spend.totalUsd.toFixed(2)} estimated spend.</p>
          </li>
          <li id="prompt-suffix">
            <span>Prompt disclosure †</span>
            <p>The dagger marks strategies generated with an extra prompt suffix, a short instruction to favor a decisive, simple strategy.</p>
          </li>
          <li>
            <span>Caveats</span>
            <p>Live play is one repetition, so these are observations, not significance tests. Classic bots include post-1980 strategies.</p>
          </li>
        </ul>

        <p className="budget-note">
          At Extra High, Hydrogen&apos;s reasoning often exceeded the 12K-token
          per-move budget we set to control cost; those moves were scored as
          defections, so its live results reflect our budget, not the model&apos;s
          play. Data included in the repo.
        </p>

        <details className="prompt-details">
          <summary>Read the prompts used in the experiment</summary>
          {Object.entries(data.prompts).map(([name, value]) => {
            const text = typeof value === "string" ? value : value.text;
            const suffix = typeof value === "string" ? "" : ` · used by ${value.usedBy.join(", ")}`;
            return (
              <details className="prompt-item" key={name}>
                <summary>{name}{suffix}</summary>
                <pre>{text}</pre>
              </details>
            );
          })}
        </details>

        <div className="methodology-links">
          <a href="https://github.com/SohamJuneja/axelrod-gemini" rel="noreferrer" target="_blank">
            GitHub repository ↗
          </a>
          <a
            href="https://github.com/SohamJuneja/axelrod-gemini/tree/main/public/data"
            rel="noreferrer"
            target="_blank"
          >
            Raw public data ↗
          </a>
        </div>
      </div>
    </section>
  );
}

type StrategyCard = {
  id: string;
  model: string;
  level: string;
  sample: number;
  name: string;
  philosophy: string;
  promptSuffix: string | null;
};

export function Strategies({ items }: { items: StrategyCard[] }) {
  return (
    <section className="study-section strategies-section" id="strategies">
      <div className="study-section-inner">
        <div className="study-heading">
          <p className="eyebrow"><span className="eyebrow-dot" />07 — The submitted strategies</p>
          <h2>Eleven ways to play.</h2>
          <p className="study-deck">
            Each entry is one independently generated strategy. Read the model&apos;s
            proposed rule before seeing how it performed.
          </p>
        </div>
        <div className="strategy-card-grid">
          {items.map((item) => (
            <article className="strategy-card" key={item.id}>
              <div className="strategy-card-meta">
                <span>{configLabel(`${item.model.replace("gemini-4-", "")}-${item.level}`)}</span>
                <span>Sample {item.sample}</span>
              </div>
              <h3>
                {item.name}
                {item.promptSuffix && <a aria-label="Strategy used an extra prompt suffix; see methodology" href="#prompt-suffix">†</a>}
              </h3>
              <p>{item.philosophy}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
