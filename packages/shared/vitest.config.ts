import { defineConfig } from "vitest/config";

const core = { lines: 80, statements: 80, functions: 80, branches: 80 };

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/index.ts"],
      thresholds: {
        ...core,
        "src/{env,status,handoffs,dag}.ts": core,
        "src/plan/**": core,
      },
    },
  },
});
