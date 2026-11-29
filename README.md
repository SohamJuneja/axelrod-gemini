# Axelrod's Tournament, Re-run with Gemini 4

An editorial research site about cooperation, noise, and strategies written by
Gemini 4 for the iterated Prisoner's Dilemma.

The site is static: its only data inputs are the JSON files in `public/data/`.
The browser does not call an API. The `results/API_LOCKED` marker remains in
place; `.env.local`, spend logs, and raw JSON outputs are excluded from Git.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Validate

```bash
npm run lint
npm run build
npm test
```
