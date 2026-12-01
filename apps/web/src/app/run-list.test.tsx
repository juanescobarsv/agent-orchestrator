import type { RunListRow } from "@orchestrator/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { formatCost, formatWallTime, RunList } from "./run-list";

afterEach(cleanup);

const now = new Date("2030-01-02T00:10:00Z");
const row = (over: Partial<RunListRow>): RunListRow => ({
  id: "run-1",
  template: "market-analysis",
  scenarioId: "market-demo",
  provider: "replay",
  status: "completed",
  tokensUsed: 12345,
  estCostUsd: "0.012300",
  startedAt: new Date("2030-01-02T00:00:00Z"),
  endedAt: new Date("2030-01-02T00:01:30Z"),
  ...over,
});

describe("RunList", () => {
  it("shows the designed empty state with 0 runs", () => {
    render(<RunList runs={[]} now={now} />);
    expect(screen.getByTestId("runs-empty")).toHaveTextContent("No runs yet");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("links each run to its detail page", () => {
    render(
      <RunList
        runs={[row({}), row({ id: "run-2", template: "vendor-audit" })]}
        now={new Date("2026-01-01T00:00:00Z")}
      />,
    );
    expect(within(screen.getByTestId("run-row-run-1")).getByRole("link")).toHaveAttribute(
      "href",
      "/runs/run-1",
    );
    expect(within(screen.getByTestId("run-row-run-2")).getByRole("link")).toHaveAttribute(
      "href",
      "/runs/run-2",
    );
  });

  it("shows one row per run with the listed columns", () => {
    render(
      <RunList
        runs={[row({}), row({ id: "run-2", scenarioId: null, status: "running", endedAt: null })]}
        now={now}
      />,
    );
    const table = screen.getByRole("table", { name: "Runs" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByTestId("run-row-run-1")).toHaveTextContent("market-demo");
    expect(screen.getByTestId("run-row-run-1")).toHaveTextContent("Completed");
    expect(screen.getByTestId("run-row-run-1")).toHaveTextContent("1m 30s");
    expect(screen.getByTestId("run-row-run-1")).toHaveTextContent("12,345");
    expect(screen.getByTestId("run-row-run-1")).toHaveTextContent("$0.0123");
    expect(screen.getByTestId("run-row-run-2")).toHaveTextContent("Running");
    expect(screen.getByTestId("run-row-run-2")).toHaveTextContent("10m 00s");
  });
});

describe("formatters", () => {
  it("formats wall time and cost", () => {
    expect(formatWallTime(new Date(0), new Date(45_000), now)).toBe("45s");
    expect(formatCost("1.5")).toBe("$1.5000");
  });
});
