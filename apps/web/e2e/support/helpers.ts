import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import type { DbHandle } from "@orchestrator/engine";
import { ROOT } from "./process";

/** The newest meta.date across the recording files, read from disk rather than from the code under test. */
export function newestRecordingDate(): string {
  const dir = resolve(ROOT, "packages/ai/recordings");
  const dates = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map(
      (f) =>
        (JSON.parse(readFileSync(resolve(dir, f), "utf8")) as { meta: { date: string } }).meta.date,
    );
  return dates.sort().at(-1) as string;
}

/** Starts a recorded scenario from the picker on the home page and returns the new run id. */
export async function startScenario(page: Page, scenarioId: string): Promise<string> {
  await page.goto("/");
  await page.getByLabel("Scenario").selectOption(scenarioId);
  await page.getByRole("button", { name: "Start run" }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/);
  return page.url().split("/").at(-1) as string;
}

export async function rows<T>(
  handle: DbHandle,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await handle.pool.query(text, params)).rows as T[];
}

export const epochMs = (column: string) => `(extract(epoch from ${column}) * 1000)::float8`;

export async function eventAt(handle: DbHandle, runId: string, type: string): Promise<number> {
  const [row] = await rows<{ at: number }>(
    handle,
    `select ${epochMs("at")} as at from events where run_id = $1 and type = $2 order by seq limit 1`,
    [runId, type],
  );
  if (!row) throw new Error(`no ${type} event for run ${runId}`);
  return row.at;
}

export const percentile = (values: readonly number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number;
};

/**
 * Installs a MutationObserver before any page script runs. It stamps the browser time at which
 * each event row first appears, the first time the plan has more than one node, and the most
 * task rows seen running at once. Rows present when the feed first renders came with the page, not live, and are skipped.
 */
export const PROBE_SCRIPT = `
  (() => {
    const probe = { seen: {}, initialSeq: null, planShownAt: null, maxRunning: 0 };
    window.__probe = probe;
    const scan = () => {
      const now = Date.now();
      if (probe.planShownAt === null && document.querySelectorAll('[data-testid="dag-view"] a').length > 1) {
        probe.planShownAt = now;
      }
      let running = 0;
      document.querySelectorAll('ol[aria-label="Tasks in dependency order"] > li').forEach((li) => {
        if (/Running/.test(li.textContent || "")) running++;
      });
      probe.maxRunning = Math.max(probe.maxRunning, running);
      const rows = document.querySelectorAll('ol[aria-label="Run events"] > li');
      rows.forEach((li) => {
        const seq = Number.parseInt((li.firstElementChild?.textContent || "").slice(1), 10);
        if (Number.isFinite(seq) && !(seq in probe.seen)) probe.seen[seq] = now;
      });
      if (probe.initialSeq === null && rows.length > 0) {
        probe.initialSeq = Math.max(...Object.keys(probe.seen).map(Number));
      }
    };
    new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
  })();
`;

export type Probe = {
  seen: Record<string, number>;
  initialSeq: number | null;
  planShownAt: number | null;
  maxRunning: number;
};

export const readProbe = (page: Page): Promise<Probe> =>
  page.evaluate(() => (window as unknown as { __probe: Probe }).__probe);
