"use client";

import { useState } from "react";

type Entry = {
  rank: number;
  id: string;
  name: string;
  source: string;
  avgScore: number;
  coopRate: number;
};

type LeaderboardProps = {
  noNoise: Entry[];
  noiseFive: Entry[];
};

function sourceLabel(entry: Entry) {
  if (entry.source === "bot") return "Classic";

  const [, config = ""] = entry.id.split(":");
  const [model = "Gemini", level = ""] = config.split("-");
  const modelName = model.charAt(0).toUpperCase() + model.slice(1);
  const levelName = level ? level.charAt(0).toUpperCase() + level.slice(1) : "";

  return `${modelName} · ${levelName}`;
}

function displayName(entry: Entry) {
  return entry.name.replace(/\s*\[[^\]]+\]/, "");
}

export function Leaderboard({ noNoise, noiseFive }: LeaderboardProps) {
  const [noise, setNoise] = useState<"0" | "5">("5");
  const entries = noise === "0" ? noNoise : noiseFive;
  const highestScore = Math.max(...entries.map((entry) => entry.avgScore));
  const bestClassicRank = Math.min(
    ...entries.filter((entry) => entry.source === "bot").map((entry) => entry.rank),
  );

  return (
    <section className="leaderboard-section section-wrap" id="leaderboard">
      <div className="section-heading">
        <div>
          <p className="eyebrow"><span className="eyebrow-dot" />01 — The tournament</p>
          <h2>One field. Twenty strategies.</h2>
        </div>
        <div className="noise-toggle" aria-label="Tournament noise">
          <button
            aria-pressed={noise === "0"}
            className={noise === "0" ? "active" : ""}
            onClick={() => setNoise("0")}
            type="button"
          >
            No noise
          </button>
          <button
            aria-pressed={noise === "5"}
            className={noise === "5" ? "active" : ""}
            onClick={() => setNoise("5")}
            type="button"
          >
            5% noise
          </button>
        </div>
      </div>

      <div className="table-scroll">
        <table className="leaderboard-table">
          <thead>
            <tr>
              <th scope="col" className="rank-column">#</th>
              <th scope="col">Strategy</th>
              <th scope="col">Source</th>
              <th scope="col" className="score-column">Avg. score</th>
              <th scope="col" className="coop-column">Cooperation</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const isGemini = entry.source === "llm";
              const isSuffix = entry.name.includes("+suffix");
              const isBestClassic =
                !isGemini && entry.rank === bestClassicRank;

              return (
                <tr
                  className={isGemini ? "gemini-row" : "classic-row"}
                  key={entry.id}
                >
                  <td className="rank-cell">{String(entry.rank).padStart(2, "0")}</td>
                  <td className="strategy-cell">
                    <span className="strategy-name">{displayName(entry)}</span>
                    {isSuffix && (
                      <a
                        aria-label={`${displayName(entry)} prompt suffix, see methodology`}
                        className="suffix-mark"
                        href="#prompt-suffix"
                      >
                        †
                      </a>
                    )}
                    {isBestClassic && (
                      <span className="best-classic">best classic strategy</span>
                    )}
                  </td>
                  <td>
                    <span className={`source-badge ${isGemini ? "source-gemini" : ""}`}>
                      {sourceLabel(entry)}
                    </span>
                  </td>
                  <td className="score-cell">
                    <span className="score-value">{entry.avgScore.toFixed(1)}</span>
                    <span className="score-track" aria-hidden="true">
                      <span style={{ width: `${(entry.avgScore / highestScore) * 100}%` }} />
                    </span>
                  </td>
                  <td className="coop-cell">{(entry.coopRate * 100).toFixed(1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="table-note">
        Each strategy played every other (including itself) for 200 rounds × 20
        seeded repetitions.
      </p>
    </section>
  );
}
