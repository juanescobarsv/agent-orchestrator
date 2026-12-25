import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { EVALS_ROOT, loadCases, SUITES } from "./dataset";
import { EVALS_DOC, renderEvals } from "./publish";
import {
  gateFailures,
  KNOWN_MISSES,
  readJson,
  REMEASURE_FILE,
  resultPath,
  resultSchema,
  speedupFailures,
  speedupSchema,
  type EvalResult,
} from "./results";

const results = SUITES.map((suite) => readJson(resultPath(suite, "heldout"), resultSchema));
const speedup = readJson(resolve(EVALS_ROOT, "results/speedup.json"), speedupSchema);
const versionOf = (r: EvalResult) => loadCases(r.suite, "heldout", z.unknown()).version;

describe("eval gate", () => {
  it("committed results miss their targets only where a miss is published", () => {
    expect(results.map((r) => r.suite)).toEqual([...SUITES]);
    const remeasure = readJson(resolve(EVALS_ROOT, REMEASURE_FILE), speedupSchema);
    const misses = [
      ...results.flatMap((r) => gateFailures(r, versionOf(r))),
      ...speedupFailures(remeasure).map((m) => `re-measure ${m}`),
    ];
    expect(misses).toEqual(KNOWN_MISSES);
    for (const m of KNOWN_MISSES) expect(readFileSync(EVALS_DOC, "utf8")).toContain(`- ${m}`);
  });

  it("the committed speedup attains 0.85 of the critical-path bound with 3 complete run pairs at $1.00 per run at most", () => {
    expect(speedup.runs.length).toBeGreaterThanOrEqual(12);
    expect(speedupFailures(speedup)).toEqual([]);
  });

  it("fails a doctored result below target or older than its dataset", () => {
    const r = results[0] as EvalResult;
    const [name, m] = Object.entries(r.metrics)[0] as [string, EvalResult["metrics"][string]];
    const low = {
      ...r,
      metrics: { ...r.metrics, [name]: { ...m, value: r.suite === "injection" ? 1 : 0 } },
    };
    expect(gateFailures(low, versionOf(r))).toEqual([
      expect.stringContaining(`${r.suite}.${name}`),
    ]);
    expect(gateFailures({ ...r, datasetVersion: "v0" }, versionOf(r))[0]).toContain("dataset v0");
  });

  it("fails doctored speedup data: slow concurrency 4, a stopped run, too few pairs, high cost", () => {
    const doctor = (f: (r: (typeof speedup.runs)[number]) => object) => ({
      ...speedup,
      runs: speedup.runs.map((r) => ({ ...r, status: "completed", ...f(r) })),
    });
    expect(speedupFailures(doctor(() => ({})))).toEqual([]);
    const slow = doctor((r) => (r.concurrency === 4 ? { wallMs: r.wallMs * 2 } : {}));
    expect(speedupFailures(slow)).toEqual([
      expect.stringMatching(
        /^market-clean: concurrency 4 attains 0\.\d\d of the critical-path bound/,
      ),
      expect.stringMatching(
        /^vendor-demo: concurrency 4 attains 0\.\d\d of the critical-path bound/,
      ),
    ]);
    const stopped = doctor((r) =>
      r.run === 1 && r.concurrency === 1 ? { status: "budget_stopped" } : {},
    );
    expect(speedupFailures(stopped)).toEqual([
      "market-clean: 1 runs did not complete",
      "vendor-demo: 1 runs did not complete",
    ]);
    const few = { ...speedup, runs: speedup.runs.filter((r) => r.run !== 3) };
    expect(speedupFailures(few).join()).toContain("2 run pairs, need 3");
    expect(speedupFailures(doctor(() => ({ costUsd: 1.5 }))).join()).toContain("$1.50 > $1.00");
  });

  it("docs/evals.md is generated from results", () => {
    expect(readFileSync(EVALS_DOC, "utf8")).toBe(renderEvals());
  });
});
