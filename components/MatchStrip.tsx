"use client";

import { useEffect, useState } from "react";

export type MatchMove = {
  gemini: string;
  classic: string;
};

export function MatchStrip({ moves }: { moves: MatchMove[] }) {
  const [revealed, setRevealed] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRevealed((current) => (current >= moves.length ? 0 : current + 1));
    }, 170);

    return () => window.clearInterval(timer);
  }, [moves.length]);

  return (
    <div
      className="match-strip"
      role="img"
      aria-label={`Twenty-round match. Gemini played ${moves.map((move) => move.gemini).join("")}; Joss played ${moves.map((move) => move.classic).join("")}.`}
    >
      {moves.map((move, index) => {
        const isVisible = index < revealed;

        return (
          <span
            className={`match-square ${isVisible ? "is-revealed" : ""} ${
              move.gemini === "C" ? "move-cooperate" : "move-defect"
            }`}
            key={index}
            title={`Round ${index + 1}: Neon ${move.gemini}, Joss ${move.classic}`}
          >
            <span>{move.gemini}</span>
            <i className={move.classic === "C" ? "opponent-cooperate" : "opponent-defect"} />
          </span>
        );
      })}
    </div>
  );
}
