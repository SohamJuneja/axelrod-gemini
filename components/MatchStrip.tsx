"use client";

import { useEffect, useState } from "react";

export type MatchMove = {
  gemini: string;
  classic: string;
  noiseFlip: boolean;
};

export function MatchStrip({ moves }: { moves: MatchMove[] }) {
  const [revealed, setRevealed] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRevealed(moves.length);
      return;
    }

    const timer = window.setInterval(() => {
      setRevealed((current) => {
        if (current >= moves.length) {
          window.clearInterval(timer);
          return current;
        }

        return current + 1;
      });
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
            title={`Round ${index + 1}: Neon ${move.gemini}, Joss ${move.classic}${move.noiseFlip ? " · noise flip" : ""}`}
          >
            <span>{move.gemini}</span>
            {move.noiseFlip && <i className="noise-flip-dot" aria-label="Noise flip" />}
          </span>
        );
      })}
    </div>
  );
}
