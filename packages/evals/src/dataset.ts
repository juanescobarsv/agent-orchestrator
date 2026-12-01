import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

export const SPLITS = ["dev", "heldout"] as const;
export type Split = (typeof SPLITS)[number];
export const SUITES = ["decomposition", "critic", "faithfulness", "injection"] as const;
export type SuiteName = (typeof SUITES)[number];

export const EVALS_ROOT = resolve(import.meta.dirname, "..");
export const opened: string[] = [];

const fileSchema = z.strictObject({
  suite: z.enum(SUITES),
  version: z.string().regex(/^v\d+$/),
  split: z.enum(SPLITS),
  cases: z.array(z.unknown()).min(1),
});

export function loadCases<T>(
  suite: SuiteName,
  split: Split,
  schema: z.ZodType<T>,
  root = EVALS_ROOT,
) {
  const path = resolve(root, "datasets", suite, `${split}.json`);
  const file = fileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  if (file.suite !== suite || file.split !== split)
    throw new Error(`${path} holds ${file.suite}/${file.split}, not ${suite}/${split}`);
  opened.push(path);
  return { version: file.version, cases: z.array(schema).parse(file.cases) };
}
