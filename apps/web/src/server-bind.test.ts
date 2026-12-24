// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const pkg = z
  .object({ scripts: z.record(z.string(), z.string()) })
  .parse(
    JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")),
  );

describe("local bind", () => {
  it.each(["dev", "start"])("%s binds 127.0.0.1 only", (name) => {
    expect(pkg.scripts[name]).toMatch(/--hostname 127\.0\.0\.1(\s|$)/);
  });
});
