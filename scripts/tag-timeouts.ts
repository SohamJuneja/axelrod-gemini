// Post-process live results (ZERO API calls):
//  - every cached move that hit MAX_TOKENS gets "timeout": true
//  - every match.json gets a per-round "timeout" array for the LLM side + "timeoutRounds"
// Idempotent; safe to re-run.
import fs from "node:fs";
import path from "node:path";
import { LIVE_PLAN } from "../lib/plans";

const LIVE = path.join(process.cwd(), "results", "live");
let movesTagged = 0, matchesTagged = 0;

for (const cfg of fs.existsSync(LIVE) ? fs.readdirSync(LIVE) : []) {
  const dir = path.join(LIVE, cfg);
  if (!fs.statSync(dir).isDirectory()) continue;

  for (const f of fs.readdirSync(dir).filter((x) => /-rep\d+-r\d+\.json$/.test(x))) {
    const p = path.join(dir, f);
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    const isTimeout = m.failed === "MAX_TOKENS";
    if (isTimeout && m.timeout !== true) {
      m.timeout = true;
      fs.writeFileSync(p, JSON.stringify(m, null, 2));
      movesTagged++;
    }
  }

  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".match.json"))) {
    const p = path.join(dir, f);
    const match = JSON.parse(fs.readFileSync(p, "utf8"));
    const [opp, repPart] = f.replace(".match.json", "").split("-rep");
    const rep = Number(repPart);
    const timeout: boolean[] = [];
    for (let r = 0; r < (match.rounds ?? LIVE_PLAN.rounds); r++) {
      const mp = path.join(dir, `${opp}-rep${rep}-r${r}.json`);
      timeout.push(fs.existsSync(mp) ? JSON.parse(fs.readFileSync(mp, "utf8")).failed === "MAX_TOKENS" : false);
    }
    match.timeout = timeout; // LLM side, per round
    match.timeoutRounds = timeout.flatMap((t, r) => (t ? [r] : []));
    fs.writeFileSync(p, JSON.stringify(match, null, 2));
    matchesTagged++;
  }
}
console.log(`Tagged ${movesTagged} timeout move file(s); updated ${matchesTagged} match file(s) with per-round timeout flags.`);
