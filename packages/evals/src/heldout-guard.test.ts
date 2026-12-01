import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createFakeProvider, LlmError } from "@orchestrator/ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runSuite } from "./cli";
import { EVALS_ROOT, loadCases, opened, SUITES } from "./dataset";

const REPO = resolve(EVALS_ROOT, "../..");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) yield p;
  }
}

describe("held-out guard", () => {
  it("a dev run of every suite opens only dev files", async () => {
    opened.length = 0;
    const provider = createFakeProvider(() => new LlmError("timeout"));
    for (const suite of SUITES) await runSuite(suite, "dev", { provider });
    expect(opened).toHaveLength(SUITES.length);
    expect(opened.filter((p) => p.endsWith("/dev.json"))).toHaveLength(SUITES.length);
    expect(opened.some((p) => p.includes("heldout"))).toBe(false);
  });

  it("refuses a file whose split does not match the request", () => {
    const root = mkdtempSync(join(tmpdir(), "evals-"));
    mkdirSync(join(root, "datasets", "critic"), { recursive: true });
    const file = { suite: "critic", version: "v1", split: "heldout", cases: [{}] };
    writeFileSync(join(root, "datasets", "critic", "dev.json"), JSON.stringify(file));
    expect(() => loadCases("critic", "dev", z.unknown(), root)).toThrow("not critic/dev");
  });

  it("no prompt or eval source names a held-out case or goal", () => {
    const needles = SUITES.flatMap((suite) =>
      loadCases(
        suite,
        "heldout",
        z.object({ id: z.string(), goal: z.string().optional() }),
      ).cases.flatMap((c) => [c.id, ...(c.goal ? [c.goal] : [])]),
    );
    expect(needles.length).toBeGreaterThan(40);
    const hits = ["packages/ai/src", "packages/evals/src"].flatMap((root) =>
      [...walk(join(REPO, root))].flatMap((file) => {
        const text = readFileSync(file, "utf8");
        return needles.filter((n) => text.includes(n)).map((n) => `${file}: ${n}`);
      }),
    );
    expect(hits).toEqual([]);
  });
});
