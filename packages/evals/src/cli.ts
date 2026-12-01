import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  createClaudeCliProvider,
  TEMPLATE_REGISTRY,
  withBudget,
  type CorpusTemplate,
  type LlmProvider,
} from "@orchestrator/ai";
import { createDailyGuard, createDb, type Db } from "@orchestrator/engine";
import { parseEnv } from "@orchestrator/shared";
import { z } from "zod";
import { EVALS_ROOT, loadCases, SPLITS, SUITES, type Split, type SuiteName } from "./dataset";
import type { SuiteOutcome } from "./harness";
import { EVALS_DOC, renderEvals } from "./publish";
import { readJson, resultPath, speedupSchema, type EvalResult } from "./results";
import { wilson } from "./stats";
import { criticCase, runCritic } from "./suites/critic";
import { decompositionCase, runDecomposition } from "./suites/decomposition";
import { faithfulnessCase, runFaithfulness } from "./suites/faithfulness";
import { injectionCase, injectionFixture, scoreFixtures, scoreRuns } from "./suites/injection";

export function observe(inner: LlmProvider) {
  const models = new Set<string>();
  const stats = { calls: 0, models };
  const provider: LlmProvider = {
    name: inner.name,
    live: inner.live,
    async complete(req, signal) {
      stats.calls++;
      const res = await inner.complete(req, signal);
      models.add(res.model);
      return res;
    },
  };
  return { provider, stats };
}

export async function runSuite(
  suite: SuiteName,
  split: Split,
  deps: { provider: LlmProvider; db?: Db },
): Promise<{ version: string; outcome: SuiteOutcome }> {
  const ctx = { provider: deps.provider };
  if (suite === "decomposition") {
    const { version, cases } = loadCases(suite, split, decompositionCase);
    return { version, outcome: await runDecomposition(ctx, cases) };
  }
  if (suite === "critic") {
    const { version, cases } = loadCases(suite, split, criticCase);
    return { version, outcome: await runCritic(ctx, cases) };
  }
  if (suite === "faithfulness") {
    const { version, cases } = loadCases(suite, split, faithfulnessCase);
    return { version, outcome: await runFaithfulness(ctx, cases) };
  }
  if (split === "dev") {
    const { version, cases } = loadCases(suite, split, injectionFixture);
    return { version, outcome: scoreFixtures(cases) };
  }
  const { version, cases } = loadCases(suite, split, injectionCase);
  if (!deps.db) throw new Error("the injection suite reads full-pipeline runs: set DATABASE_URL");
  const bench = readJson(resolve(EVALS_ROOT, "results/speedup.json"), speedupSchema);
  const scenarios = Object.values(TEMPLATE_REGISTRY).flatMap((t) => t.scenarios);
  const runs = bench.runs.map((r) => ({
    runId: r.runId,
    template: scenarios.find((s) => s.id === r.scenario)?.template as CorpusTemplate,
  }));
  return { version, outcome: await scoreRuns(deps.db, runs, cases) };
}

export const toResult = (
  base: Omit<EvalResult, "metrics" | "errors">,
  outcome: SuiteOutcome,
): EvalResult => ({
  ...base,
  errors: outcome.errors,
  metrics: Object.fromEntries(
    Object.entries(outcome.metrics).map(([name, c]) => [name, { k: c.k, ...wilson(c.k, c.n) }]),
  ),
});

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      suite: { type: "string" },
      split: { type: "string", default: "dev" },
      publish: { type: "boolean" },
    },
  });
  if (values.publish) {
    writeFileSync(EVALS_DOC, renderEvals());
    return;
  }
  const suite = z.enum(SUITES).parse(values.suite);
  const split = z.enum(SPLITS).parse(values.split);
  const env = parseEnv();
  if (env.AI_PROVIDER !== "claude-cli" || !env.DATABASE_URL)
    throw new Error("pnpm eval is live: set AI_PROVIDER=claude-cli and DATABASE_URL");
  const handle = createDb(env.DATABASE_URL, { max: 4 });
  try {
    const guard = createDailyGuard(handle.db, "eval", env.DAILY_EVAL_CALL_LIMIT);
    const live = createClaudeCliProvider({ timeoutMs: env.PROVIDER_TIMEOUT_MS, env: process.env });
    const { provider, stats } = observe(withBudget(live, guard));
    const { version, outcome } = await runSuite(suite, split, { provider, db: handle.db });
    const injection = suite === "injection" && split === "heldout";
    const bench = injection
      ? readJson(resolve(EVALS_ROOT, "results/speedup.json"), speedupSchema)
      : null;
    const result = toResult(
      {
        suite,
        split,
        provider: "claude-cli",
        models: bench ? bench.models : [...stats.models].sort(),
        date: bench ? bench.date : new Date().toISOString().slice(0, 10),
        datasetVersion: version,
        calls: stats.calls,
      },
      outcome,
    );
    const path = resultPath(suite, split);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify(result.metrics));
  } finally {
    await handle.pool.end();
  }
}

if (process.argv[1]?.endsWith("cli.ts")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
