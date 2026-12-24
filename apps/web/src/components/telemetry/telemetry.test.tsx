import type { AttemptTelemetry, Telemetry } from "@orchestrator/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { attemptKind, formatMs, KIND_META } from "./format";
import { TelemetryView } from "./telemetry-view";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const attempt = (over: Partial<AttemptTelemetry>): AttemptTelemetry => ({
  attemptId: "a1",
  taskKey: "r1",
  role: "researcher",
  attemptNo: 1,
  status: "succeeded",
  errorCode: null,
  injectedFault: false,
  startOffsetMs: 0,
  durationMs: 2000,
  inputTokens: 1000,
  outputTokens: 200,
  cachedTokens: 50,
  costUsd: "0.004000",
  ...over,
});

const attemptsFixture: AttemptTelemetry[] = [
  attempt({ attemptId: "a1", status: "failed", errorCode: "timeout", injectedFault: true }),
  attempt({ attemptId: "a2", attemptNo: 2, startOffsetMs: 3000 }),
  attempt({
    attemptId: "a3",
    taskKey: "r2",
    status: "abandoned",
    inputTokens: null,
    outputTokens: null,
    cachedTokens: null,
    costUsd: null,
  }),
  attempt({
    attemptId: "a4",
    taskKey: "s1",
    role: "synthesizer",
    status: "budget_stopped",
    errorCode: "budget_exceeded",
  }),
];

const totals = {
  attempts: 4,
  inputTokens: 3000,
  outputTokens: 600,
  cachedTokens: 150,
  costUsd: "0.012000",
};
const telemetry: Telemetry = {
  runId: "run-1",
  attempts: attemptsFixture,
  perAgent: [
    { role: "researcher", ...totals, attempts: 3 },
    { role: "synthesizer", ...totals, attempts: 1 },
  ],
  totals,
  wallMs: 12_000,
  sequentialMs: 14_000,
  ratio: 14 / 12,
  criticalPathMs: 9_000,
};

describe("TelemetryView", () => {
  it("renders one table row per attempt with distinct status labels", () => {
    render(<TelemetryView telemetry={telemetry} />);
    const rows = screen.getAllByTestId(/^attempt-row-/);
    expect(rows).toHaveLength(attemptsFixture.length);
    expect(rows.length).toBeGreaterThan(0);
    expect(screen.getByTestId("attempt-row-a1")).toHaveTextContent("Failed");
    expect(screen.getByTestId("attempt-row-a2")).toHaveTextContent("Succeeded on a later attempt");
    expect(screen.getByTestId("attempt-row-a3")).toHaveTextContent("Abandoned");
    expect(screen.getByTestId("attempt-row-a4")).toHaveTextContent("Budget stopped");
  });

  it("states an abandoned attempt as usage unknown and labels the injected fault", () => {
    render(<TelemetryView telemetry={telemetry} />);
    const abandoned = screen.getByTestId("attempt-row-a3");
    expect(within(abandoned).getAllByText("usage unknown")).toHaveLength(4);
    expect(screen.getByTestId("attempt-row-a1")).toHaveTextContent("injected fault");
    expect(screen.getByTestId("attempt-row-a4")).not.toHaveTextContent("injected fault");
    expect(screen.getByTestId("attempt-row-a1")).not.toHaveTextContent("usage unknown");
  });

  it("shows wall time, sequential-equivalent time and ratio in the mono face", () => {
    render(<TelemetryView telemetry={telemetry} />);
    for (const [id, text] of [
      ["stat-wall", "12.0s"],
      ["stat-sequential", "14.0s"],
      ["stat-ratio", "1.17"],
      ["stat-critical", "9.0s"],
    ] as const) {
      expect(screen.getByTestId(id)).toHaveTextContent(text);
      expect(screen.getByTestId(id).className).toContain("font-mono");
    }
  });

  it("lists per-agent rows and the run total", () => {
    render(<TelemetryView telemetry={telemetry} />);
    expect(screen.getByTestId("agent-row-researcher")).toHaveTextContent("$0.0120");
    expect(screen.getByTestId("agent-row-Run total")).toHaveTextContent("3,000");
  });

  it("shows the designed empty state with no attempts", () => {
    render(<TelemetryView telemetry={{ ...telemetry, attempts: [], perAgent: [], ratio: null }} />);
    expect(screen.getByTestId("telemetry-empty")).toHaveTextContent("No attempts yet");
    expect(screen.getByTestId("stat-ratio")).toHaveTextContent("n/a");
  });
});

describe("attempt kinds", () => {
  it("gives every kind a distinct icon, label and pattern", () => {
    const metas = Object.values(KIND_META);
    expect(new Set(metas.map((m) => m.icon)).size).toBe(metas.length);
    expect(new Set(metas.map((m) => m.label)).size).toBe(metas.length);
    const patterned = metas.filter((m) => m.pattern !== "solid");
    expect(new Set(patterned.map((m) => m.pattern)).size).toBe(patterned.length);
  });

  it("marks a later succeeded attempt as retried", () => {
    expect(attemptKind({ status: "succeeded", attemptNo: 2 })).toBe("retried");
    expect(attemptKind({ status: "succeeded", attemptNo: 1 })).toBe("succeeded");
    expect(formatMs(65_000)).toBe("1m 05s");
  });
});
