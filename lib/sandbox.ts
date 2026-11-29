import vm from "node:vm";
import { types } from "node:util";

export type Move = "C" | "D";
export type MoveFn = (
  myHistory: Move[],
  theirHistory: Move[],
  round: number,
  rng: () => number
) => Move;

const MOVE_TIMEOUT_MS = 500;

/*
 * Isolation notes:
 * - The context global has a null prototype: no require, process, module, Buffer, etc.
 * - Math.random and Date are removed; eval / new Function from strings are disabled.
 * - No host-realm object ever reaches strategy code. Host objects expose
 *   `.constructor.constructor` (the host Function), which escapes to `process`.
 *   So histories cross as strings and are rebuilt as in-context arrays, and the
 *   host rng is wrapped in an in-context closure that only returns a number.
 * - The bridge (__args/__run) is installed before the strategy loads, as
 *   non-configurable properties, so strategy code can't hook or replace it.
 */
const BOOTSTRAP = `
"use strict";
delete Math.random;
Date = undefined;
(function (g) {
  var moveFn = null;
  Object.defineProperty(g, "__args", { value: null, writable: true, configurable: false, enumerable: false });
  Object.defineProperty(g, "__setMove", {
    value: function (f) { if (moveFn === null && typeof f === "function") moveFn = f; return moveFn !== null; },
    writable: false, configurable: false, enumerable: false
  });
  Object.defineProperty(g, "__run", {
    value: function () {
      var a = g.__args; g.__args = null;
      var my = a.my === "" ? [] : a.my.split("");
      var their = a.their === "" ? [] : a.their.split("");
      var round = a.round;
      var hostRng = a.rng;
      var rng = function () { return Number(hostRng()); };
      return moveFn(my, their, round, rng);
    },
    writable: false, configurable: false, enumerable: false
  });
})(this);
`;

// Tournaments run thousands of moves; cap repeated warnings per strategy label.
const MAX_WARNINGS_PER_LABEL = 5;
const warnCounts = new Map<string, number>();
function warn(label: string, msg: string) {
  const n = (warnCounts.get(label) ?? 0) + 1;
  warnCounts.set(label, n);
  if (n <= MAX_WARNINGS_PER_LABEL) console.warn(`[sandbox] ${label}: ${msg}`);
  if (n === MAX_WARNINGS_PER_LABEL) console.warn(`[sandbox] ${label}: further warnings suppressed`);
}

function safeMessage(err: unknown): string {
  try {
    if (err instanceof Error) return err.message; // host-realm errors (e.g. timeout)
    if (err === null || typeof err !== "object") return String(err);
    if (types.isProxy(err)) return "<thrown proxy>";
    const d = Object.getOwnPropertyDescriptor(err, "message");
    return d && typeof d.value === "string" ? d.value : "<non-Error thrown>";
  } catch {
    return "<unreadable error>";
  }
}

/** Load a strategy's source into an isolated vm context and return a callable move(). */
export function loadStrategy(code: string, label = "strategy"): MoveFn {
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: "afterEvaluate", // promise jobs run inside the timeout window
  });
  vm.runInContext(BOOTSTRAP, context, { timeout: MOVE_TIMEOUT_MS });

  let loaded = false;
  try {
    vm.runInContext(code, context, { timeout: MOVE_TIMEOUT_MS, filename: `${label}.js` });
    loaded =
      vm.runInContext(`typeof move === "function" && __setMove(move)`, context, {
        timeout: MOVE_TIMEOUT_MS,
      }) === true;
    if (!loaded) warn(label, `no function named move() defined`);
  } catch (err) {
    warn(label, `failed to load: ${safeMessage(err)}`);
  }

  const call = new vm.Script(`__run()`);

  return (myHistory, theirHistory, round, rng) => {
    if (!loaded) return "D";
    try {
      // Only primitives (and the rng, which __run wraps before strategy code sees it).
      (context as Record<string, unknown>).__args = {
        my: myHistory.join(""),
        their: theirHistory.join(""),
        round,
        rng,
      };
      const out: unknown = call.runInContext(context, { timeout: MOVE_TIMEOUT_MS });
      if (out === "C" || out === "D") return out;
      warn(label, `invalid output (${typeof out}) at round ${round}, using 'D'`);
      return "D";
    } catch (err) {
      warn(label, `error at round ${round}: ${safeMessage(err)}, using 'D'`);
      return "D";
    }
  };
}
