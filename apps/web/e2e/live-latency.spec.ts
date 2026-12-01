import type { Page } from "@playwright/test";
import { expect, test, withStack } from "./harness";
import {
  epochMs,
  eventAt,
  percentile,
  PROBE_SCRIPT,
  readProbe,
  rows,
  startScenario,
} from "./support/helpers";

const stack = withStack();

const RUN_LIMIT_MS = 25_000;
const MIN_EVENTS = 50;
const P95_LIMIT_MS = 1_000;

/** Runs a scenario to completion and returns the commit-to-DOM latency of every live event. */
async function liveLatencies(page: Page, scenarioId: string) {
  const runId = await startScenario(page, scenarioId);
  await expect(page.getByText(/Completed$/).first()).toBeVisible({ timeout: 90_000 });
  const probe = await readProbe(page);
  expect(probe.initialSeq, "the event feed never rendered").not.toBeNull();
  const committed = await rows<{ seq: number; at: number }>(
    stack.handle,
    `select seq::int as seq, ${epochMs("at")} as at from events where run_id = $1 order by seq`,
    [runId],
  );
  const live = committed.filter((e) => e.seq > (probe.initialSeq as number));
  const missing = live.filter((e) => !(e.seq in probe.seen)).map((e) => e.seq);
  expect(missing, "events committed but never shown").toEqual([]);
  return {
    runId,
    latencies: live.map((e) => (probe.seen[e.seq] as number) - e.at),
  };
}

test("events reach the DOM within a second at p95 and a replayed market-demo run ends within 25 s", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(PROBE_SCRIPT);

  const market = await liveLatencies(page, "market-demo");
  const started = await eventAt(stack.handle, market.runId, "run.created");
  const ended = await eventAt(stack.handle, market.runId, "run.completed");
  const elapsed = ended - started;
  expect(elapsed).toBeGreaterThan(0);
  expect(elapsed).toBeLessThanOrEqual(RUN_LIMIT_MS);

  const latencies = [...market.latencies];
  for (const scenario of ["vendor-demo", "market-demo"]) {
    if (latencies.length >= MIN_EVENTS) break;
    latencies.push(...(await liveLatencies(page, scenario)).latencies);
  }
  expect(latencies.length).toBeGreaterThanOrEqual(MIN_EVENTS);
  expect(Math.min(...latencies)).toBeGreaterThanOrEqual(-50);
  const p95 = percentile(latencies, 0.95);
  console.log(
    `live-latency: ${latencies.length} events, p95 ${p95.toFixed(0)} ms, max ${Math.max(...latencies).toFixed(0)} ms; market-demo ${elapsed.toFixed(0)} ms`,
  );
  expect(p95).toBeLessThanOrEqual(P95_LIMIT_MS);
});
