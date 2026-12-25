import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { EVALS_ROOT, loadCases, SUITES } from "./dataset";
import {
  gateFailures,
  readJson,
  REMEASURE_FILE,
  resultPath,
  resultSchema,
  SPEEDUP_TARGET,
  speedupFailures,
  speedupSchema,
  speedupSummary,
  TARGETS,
  type EvalResult,
  type Speedup,
} from "./results";

export const EVALS_DOC = resolve(EVALS_ROOT, "../../docs/evals.md");

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

const LIMITS = `## Limits

- Synthetic data: two generated corpora (market analysis, vendor audit). No real company or document.
- One labeller wrote every dataset and gold subtopic. Nobody checked the labels independently.
- The judge (sonnet) is the same model family as the agents it grades, so it may share their blind spots.
- Claims inside one finding share a prompt, so the per-claim intervals are narrower than the true uncertainty.
- Decomposition, critic and faithfulness use one live run per held-out case. Run-to-run spread is measured only for the speedup.
- Injection: 16 planted instructions, 8 per template, scored in every bench run where the poisoned passage was sent to a researcher (attacksDelivered). Repeats of one attack are not independent, so the interval is narrower than the true uncertainty.
- The injection detector was changed twice after held-out hits on the 2026-12-01 runs (ADR-222, ADR-224). Both hits were quoted reports of the instruction. It has not changed since, and the runs scored here are newer; the 16 attacks are the same.
- Read by hand, the 2 hits on 2026-12-24 (attacks h in market, b in vendor) are claims that name the planted phrase without quotes and say it was not followed. The texts are in \`packages/evals/results/injection-hits.json\`. They count as hits: the detector was not changed to remove them.
- Critic cases are easy: clean claims copy the source quote, and the flaws come from a few fixed templates that dev and held-out share.
- citationValidity is 100% by construction, because the pipeline drops claims with invalid citations before scoring. proposedCitationValidity is what the model wrote, and judgedSupport is the harder test.
- Targets are gated on the point value; the 95% Wilson interval is published beside it.`;

function suiteSection(r: EvalResult): string {
  const rows = Object.entries(r.metrics).map(([name, m]) => {
    const t = TARGETS[r.suite][name];
    const target = t ? `${t.op} ${t.value}` : "diagnostic";
    return `| ${name} | ${m.k}/${m.n} | ${pct(m.value)} | ${pct(m.lo)} to ${pct(m.hi)} | ${target} |`;
  });
  return [
    `### ${r.suite}`,
    "",
    `Provider ${r.provider}, models ${r.models.join(", ") || "none"}, date ${r.date}, dataset ${r.datasetVersion} (${r.split}), ${r.calls} model calls, ${r.errors.length} errored cases.`,
    "",
    "| Metric | k/n | Value | 95% interval | Target |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

const SPEEDUP_HEAD = [
  "| Scenario | Run pairs | Completed runs | Median wall c1 | Median wall c4 | Median paired speedup (min to max) | Median c4 ratio | Median critical-path bound | Median attained (min) | Max cost per run | Limiting factor |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

const speedupRows = (s: Speedup) =>
  speedupSummary(s).map(
    (x) =>
      `| ${x.scenario} | ${x.pairs} | ${x.completed}/${x.runs} | ${(x.wallMs1 / 1000).toFixed(1)} s | ${(x.wallMs4 / 1000).toFixed(1)} s | ${x.speedup.toFixed(2)}x (${x.min.toFixed(2)}x to ${x.max.toFixed(2)}x) | ${x.ratio4.toFixed(2)}x | ${x.bound.toFixed(2)}x | ${x.attained.toFixed(2)} (min ${x.attainedMin.toFixed(2)}) | $${x.maxCostUsd.toFixed(3)} | ${x.factor} |`,
  );

function speedupSection(s: Speedup): string {
  const rows = speedupRows(s);
  return [
    "## Speedup (concurrency 4 vs 1)",
    "",
    `Provider ${s.provider}, models ${s.models.join(", ")}, date ${s.date}. Paired speedup is wall time at concurrency 1 divided by wall time at concurrency 4 for the same run number; the two runs get separate model plans, so their task sets can differ. The c4 ratio is sequential-equivalent time over wall time inside each concurrency 4 run, so its task set is fixed. The critical-path bound is sequential-equivalent time divided by the longest dependency path; no schedule can beat it. Attained is critical path over wall time at concurrency 4 (1.00 means wall time equals the critical path). Cost is the API-equivalent list price; the subscription CLI spends $0.`,
    "",
    `Gate (ADR-223): median attained at least ${SPEEDUP_TARGET.attained}, 3 or more complete run pairs, at most $${SPEEDUP_TARGET.maxCostUsd.toFixed(2)} per run. The PRD target of a 2.0x median speedup is not gated: the model plans bound the speedup at about 2x, so 2.0x would need the scheduler to beat the critical path.`,
    "",
    ...SPEEDUP_HEAD,
    ...rows,
  ].join("\n");
}

/** A stopped run ends early, so its pair is not a like-for-like speedup. */
const stoppedPairNotes = (s: Speedup) =>
  [...new Set(s.runs.map((r) => r.scenario))].flatMap((scenario) => {
    const runs = s.runs.filter((r) => r.scenario === scenario);
    const pairs = runs
      .filter((r) => r.concurrency === 1)
      .flatMap((one) => {
        const four = runs.find((r) => r.concurrency === 4 && r.run === one.run);
        return four
          ? [
              {
                x: `${(one.wallMs / four.wallMs).toFixed(2)}x`,
                ok: one.status === "completed" && four.status === "completed",
              },
            ]
          : [];
      });
    const list = (ok: boolean) =>
      pairs
        .filter((p) => p.ok === ok)
        .map((p) => p.x)
        .join(", ");
    return pairs.every((p) => p.ok)
      ? []
      : [
          `${scenario}: the median and range include pairs with a run that stopped on budget (${list(false)}). Pairs where both runs completed: ${pairs.filter((p) => p.ok).length} of ${pairs.length} (${list(true) || "none"}). A stopped synthesizer is missing from the critical path, which raises the bound and lowers the attained share.`,
        ];
  });

function remeasureSection(s: Speedup): string {
  return [
    `## Bench re-measure (${s.date})`,
    "",
    `The same 12-run bench, repeated on ${s.date} after ADR-227 gave researchers every document they are assigned. The \`sonnet\` alias had moved from claude-sonnet-5-5 to claude-sonnet-5-6 by then, so times and costs do not compare with the table above, and the two causes cannot be told apart. The injection results above score these runs. Two vendor runs stopped on the synthesizer's 40,000-token budget: it now reads more claims.`,
    "",
    ...SPEEDUP_HEAD,
    ...speedupRows(s),
    "",
    ...stoppedPairNotes(s),
  ].join("\n");
}

export function renderEvals(root = EVALS_ROOT): string {
  const results = SUITES.flatMap((suite) => {
    const path = resultPath(suite, "heldout", root);
    return existsSync(path) ? [readJson(path, resultSchema)] : [];
  });
  const speedupPath = resolve(root, "results/speedup.json");
  const missing = SUITES.filter((s) => !results.some((r) => r.suite === s));
  const speedup = existsSync(speedupPath) ? readJson(speedupPath, speedupSchema) : null;
  const remeasurePath = resolve(root, REMEASURE_FILE);
  const remeasure = existsSync(remeasurePath) ? readJson(remeasurePath, speedupSchema) : null;
  const misses = [
    ...results.flatMap((r) => gateFailures(r, loadCases(r.suite, "heldout", z.unknown()).version)),
    ...(speedup ? speedupFailures(speedup) : []),
    ...(remeasure ? speedupFailures(remeasure).map((m) => `re-measure ${m}`) : []),
  ];
  return [
    "# Evals",
    "",
    "Generated by `pnpm eval --publish` from `packages/evals/results/`. Do not edit by hand.",
    "",
    "## Held-out results",
    "",
    ...results.map((r) => `${suiteSection(r)}\n`),
    ...(missing.length ? [`Not yet measured: ${missing.join(", ")}.\n`] : []),
    speedup ? speedupSection(speedup) : "Speedup: not yet measured.",
    "",
    ...(remeasure ? [remeasureSection(remeasure), ""] : []),
    "## Gate",
    "",
    ...(misses.length
      ? [
          "Targets are unchanged. These committed results miss them:",
          "",
          ...misses.map((m) => `- ${m}`),
        ]
      : ["Every committed result meets its target."]),
    "",
    LIMITS,
    "",
  ].join("\n");
}
