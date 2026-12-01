import type { RunSnapshot, TaskNode } from "@orchestrator/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DagView } from "./dag-view";
import { TaskList } from "./task-list";

afterEach(cleanup);

const task = (key: string, over: Partial<TaskNode> = {}): TaskNode => ({
  key,
  role: "researcher",
  status: "succeeded",
  attemptNo: 1,
  maxAttempts: 3,
  tokenBudget: 1000,
  tokensUsed: 400,
  ...over,
});

const snapshot: RunSnapshot = {
  run: {
    id: "11111111-1111-4111-8111-111111111111",
    template: "market-analysis",
    scenarioId: null,
    provider: "fake",
    status: "running",
    tokenBudget: 10_000,
    tokensUsed: 800,
    planSource: null,
  },
  tasks: [
    task("plan", { role: "lead" }),
    task("r1", { status: "stale" }),
    task("r2", { status: "skipped" }),
    task("r3", { status: "budget_stopped" }),
  ],
  edges: [
    { from: "plan", to: "r1" },
    { from: "plan", to: "r2" },
    { from: "plan", to: "r3" },
  ],
};

describe("DagView", () => {
  it("renders one focusable link per task to its detail route", () => {
    render(<DagView snapshot={snapshot} />);
    const links = within(screen.getByTestId("dag-view")).getAllByRole("link");
    expect(links).toHaveLength(snapshot.tasks.length);
    expect(links[1]?.getAttribute("href")).toBe(`/runs/${snapshot.run.id}/tasks/r1`);
  });

  it("encodes task keys in the href", () => {
    const odd = { ...snapshot, tasks: [task("a/b?c#d")], edges: [] };
    render(<DagView snapshot={odd} />);
    const href = within(screen.getByTestId("dag-view")).getByRole("link").getAttribute("href");
    expect(href).toBe(`/runs/${snapshot.run.id}/tasks/${encodeURIComponent("a/b?c#d")}`);
  });

  it("labels stale, skipped and budget_stopped tasks", () => {
    render(<DagView snapshot={snapshot} />);
    const dag = within(screen.getByTestId("dag-view"));
    for (const label of ["Stale", "Skipped", "Budget stopped"]) {
      expect(dag.getByText(label)).toBeTruthy();
    }
  });
});

describe("TaskList", () => {
  it("lists tasks in dependency order with attempts and tokens", () => {
    render(<TaskList snapshot={snapshot} />);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[0]?.textContent).toContain("plan");
    expect(items[1]?.textContent).toContain("attempt 1/3");
    expect(items[1]?.textContent).toContain("400 / 1,000 tokens");
    expect(items[1]?.textContent).toContain("after plan");
  });

  it("orders by dependencies, not by input order", () => {
    const chain: RunSnapshot = {
      ...snapshot,
      tasks: [task("r2"), task("r1"), task("plan", { role: "lead" })],
      edges: [
        { from: "plan", to: "r1" },
        { from: "r1", to: "r2" },
      ],
    };
    render(<TaskList snapshot={chain} />);
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("a")?.textContent)).toEqual(["plan", "r1", "r2"]);
  });

  it("encodes task keys in the href", () => {
    render(<TaskList snapshot={{ ...snapshot, tasks: [task("a/b?c#d")], edges: [] }} />);
    const href = within(screen.getByRole("list")).getByRole("link").getAttribute("href");
    expect(href).toBe(`/runs/${snapshot.run.id}/tasks/${encodeURIComponent("a/b?c#d")}`);
  });
});
