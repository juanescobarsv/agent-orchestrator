import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import { z } from "zod";

const RUNS = 5;

const report = z.object({
  categories: z.object({
    performance: z.object({ score: z.number() }),
    accessibility: z.object({ score: z.number() }),
  }),
  audits: z.record(z.string(), z.object({ numericValue: z.number().optional() })),
});

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

function once(url: string) {
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "lighthouse",
      url,
      "--output=json",
      "--quiet",
      "--only-categories=performance,accessibility",
      "--chrome-flags=--headless=new --no-sandbox",
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, CHROME_PATH: chromium.executablePath() },
    },
  );
  if (result.status !== 0) throw new Error(`lighthouse failed for ${url}: ${result.stderr}`);
  const parsed = report.parse(JSON.parse(result.stdout));
  const metric = (id: string) => parsed.audits[id]?.numericValue ?? Number.NaN;
  return {
    performance: Math.round(parsed.categories.performance.score * 100),
    accessibility: Math.round(parsed.categories.accessibility.score * 100),
    lcp: metric("largest-contentful-paint"),
    tbt: metric("total-blocking-time"),
    cls: metric("cumulative-layout-shift"),
  };
}

const [base, ...paths] = process.argv.slice(2);
if (!base || paths.length === 0) {
  throw new Error("usage: lighthouse.mts <origin> <path>...");
}

for (const path of paths) {
  const url = new URL(path, base).toString();
  once(url);
  const samples = Array.from({ length: RUNS }, () => once(url));
  const col = (k: keyof (typeof samples)[number]) => samples.map((s) => s[k]);
  const spread = (xs: number[]) => `${Math.min(...xs)}-${Math.max(...xs)}`;
  console.log(
    JSON.stringify({
      path,
      runs: RUNS,
      warmups: 1,
      performance: { median: median(col("performance")), range: spread(col("performance")) },
      accessibility: { median: median(col("accessibility")), range: spread(col("accessibility")) },
      lcpMs: { median: Math.round(median(col("lcp"))), range: spread(col("lcp").map(Math.round)) },
      tbtMs: { median: Math.round(median(col("tbt"))), range: spread(col("tbt").map(Math.round)) },
      cls: {
        median: Number(median(col("cls")).toFixed(3)),
        range: spread(col("cls").map((x) => Number(x.toFixed(3)))),
      },
    }),
  );
}
