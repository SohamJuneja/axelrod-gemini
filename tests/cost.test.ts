// Spend-guard tests. Offline: uses a throwaway ledger in a temp dir, never the real one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admit, guard, recordSpend, reservedInFlightUsd, worstCaseUsd } from "../lib/cost";

const origCwd = process.cwd();
let tmp = "";

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "axelrod-cost-"));
  process.chdir(tmp);
  process.env.SPEND_CAP_USD = "1";
});
afterAll(() => {
  process.chdir(origCwd);
  delete process.env.SPEND_CAP_USD;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const entry = (usd: number) => ({
  ts: new Date().toISOString(), model: "gemini-4-hydrogen", level: "low", purpose: "test",
  promptTok: 0, outTok: 0, thoughtTok: 0, usd,
});

describe("spend guard", () => {
  it("worst case = maxOutputTokens x output price", () => {
    expect(worstCaseUsd("gemini-4-neon", 24_000)).toBeCloseTo(0.36);
    expect(worstCaseUsd("gemini-4-hydrogen", 12_000)).toBeCloseTo(0.09);
  });

  it("throws when spent + this call's worst case reaches the cap", async () => {
    recordSpend(entry(0.7));
    expect(() => guard(0.2)).not.toThrow();
    expect(() => guard(0.3)).toThrow(/SPEND CAP HIT/);
    await expect(admit(0.3)).rejects.toThrow(/SPEND CAP HIT/);
  });

  it("counts in-flight worst cases: a call waits until in-flight calls settle, then re-checks", async () => {
    // spent 0.7, cap 1. First call reserves 0.2 -> 0.9 in use.
    const release1 = await admit(0.2);
    expect(reservedInFlightUsd()).toBeCloseTo(0.2);
    expect(() => guard(0.2)).toThrow(/SPEND CAP HIT/); // 0.7 + 0.2 + 0.2 >= 1

    let admitted = false;
    const second = admit(0.2).then((rel) => { admitted = true; return rel; });
    await new Promise((r) => setTimeout(r, 20));
    expect(admitted).toBe(false); // blocked by the in-flight reservation

    recordSpend(entry(0.05)); // first call actually cost 0.05 -> spent 0.75
    release1();
    const release2 = await second; // 0.75 + 0.2 < 1 -> admitted
    expect(admitted).toBe(true);
    release2();

    // A waiting call that still can't fit once nothing is in flight throws instead of hanging.
    const r3 = await admit(0.2);
    const blocked = admit(0.2);
    recordSpend(entry(0.1)); // spent 0.85; 0.85 + 0.2 >= 1
    r3();
    await expect(blocked).rejects.toThrow(/SPEND CAP HIT/);
    expect(reservedInFlightUsd()).toBe(0);
  });
});
