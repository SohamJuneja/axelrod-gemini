import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://axelrod-gemini.vercel.app"),
  title: "Axelrod's Tournament, Re-run with Gemini 4",
  description:
    "An editorial research piece on cooperation, noise, and Gemini 4 in Axelrod's iterated Prisoner's Dilemma tournament.",
  openGraph: {
    title: "Axelrod's Tournament, Re-run with Gemini 4",
    description:
      "Five strategies from Gemini 4 enter Axelrod's iterated Prisoner's Dilemma. What happens when they play?",
    type: "website",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "Axelrod's Tournament, Re-run with Gemini 4",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Axelrod's Tournament, Re-run with Gemini 4",
    description:
      "An editorial research piece on cooperation, noise, and Gemini 4.",
    images: ["/og.png"],
  },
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
