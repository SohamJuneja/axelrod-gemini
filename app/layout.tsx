import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Axelrod's Tournament, Re-run with Gemini 4",
  description:
    "An editorial research piece on cooperation, noise, and Gemini 4 in Axelrod's iterated Prisoner's Dilemma tournament.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
