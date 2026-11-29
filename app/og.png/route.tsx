import { ImageResponse } from "next/og";

export const runtime = "edge";
export const contentType = "image/png";
export const size = { width: 1200, height: 630 };

export async function GET() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "58px 72px",
          backgroundColor: "#0b0d10",
          color: "#ece9e2",
          fontFamily: "Georgia, serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span
            style={{
              width: 28,
              height: 28,
              border: "1px solid #454c54",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#3ad1b0",
              fontSize: 18,
            }}
          >
            A
          </span>
          <span
            style={{
              color: "#a7adb3",
              fontFamily: "monospace",
              fontSize: 12,
              letterSpacing: "0.14em",
            }}
          >
            A GEMINI 4 EXPERIMENT
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: 72,
              lineHeight: 0.98,
              letterSpacing: "-0.04em",
            }}
          >
            <span>Axelrod&apos;s Tournament,</span>
            <span>Re-run with Gemini 4</span>
          </div>
          <span
            style={{
              color: "#aeb3ba",
              fontFamily: "Arial, sans-serif",
              fontSize: 20,
            }}
          >
            Five strategies. Twenty players. One question of cooperation.
          </span>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {Array.from({ length: 20 }, (_, index) => {
            const cooperate = index % 7 !== 5;
            return (
              <span
                key={index}
                style={{
                  width: 34,
                  height: 34,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid #252a30",
                  backgroundColor: "#11151a",
                  color: cooperate ? "#3ad1b0" : "#ff6b5b",
                  fontFamily: "monospace",
                  fontSize: 14,
                }}
              >
                {cooperate ? "C" : "D"}
              </span>
            );
          })}
        </div>
      </div>
    ),
    size,
  );
}
