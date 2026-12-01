import { ATTEMPT_STATUSES, RUN_STATUSES, TASK_STATUSES } from "@orchestrator/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataTable } from "./data-table";
import { Kbd } from "./kbd";
import { PageHeader } from "./page-header";
import { Panel } from "./panel";
import { Skeleton } from "./skeleton";
import { Stat, StatGroup } from "./stat";
import { buttonClass, EmptyState, ErrorState } from "./states";
import { AttemptStatusPill, RunStatusPill, StatusPill, TaskStatusPill } from "./status-pill";

afterEach(cleanup);

describe("Panel", () => {
  it("is a region named by its h2 title", () => {
    render(
      <Panel title="Recent runs" meta="2 shown">
        body
      </Panel>,
    );
    const region = screen.getByRole("region", { name: "Recent runs" });
    expect(within(region).getByRole("heading", { level: 2 })).toHaveTextContent("Recent runs");
    expect(region).toHaveTextContent("2 shown");
  });
});

describe("Stat", () => {
  it("renders label, mono value and unit in a description list", () => {
    render(
      <StatGroup label="Run stats">
        <Stat label="Tokens" value="1,200" unit="tok" testId="tokens" />
      </StatGroup>,
    );
    expect(screen.getByRole("term")).toHaveTextContent("Tokens");
    expect(screen.getByTestId("tokens")).toHaveTextContent("1,200");
    expect(screen.getByTestId("tokens").className).toContain("font-mono");
  });
});

describe("DataTable", () => {
  const rows = [
    { id: "a", name: "alpha", n: 1 },
    { id: "b", name: "beta", n: 2000 },
  ];
  it("renders a captioned table with row headers and mono numeric cells", () => {
    render(
      <DataTable
        caption="Things"
        rows={rows}
        rowKey={(r) => r.id}
        columns={[
          { key: "name", header: "Name", cell: (r) => r.name, rowHeader: true },
          { key: "n", header: "Count", cell: (r) => r.n, numeric: true },
        ]}
      />,
    );
    expect(screen.getByRole("table", { name: "Things" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("rowheader", { name: "alpha" })).toBeInTheDocument();
    expect(screen.getByText("2000").className).toContain("font-mono");
  });
});

describe("StatusPill", () => {
  const cases = [
    { name: "run", statuses: RUN_STATUSES, Pill: RunStatusPill },
    { name: "task", statuses: TASK_STATUSES, Pill: TaskStatusPill },
    { name: "attempt", statuses: ATTEMPT_STATUSES, Pill: AttemptStatusPill },
  ] as const;

  for (const { name, statuses, Pill } of cases) {
    it(`covers every ${name} status with a distinct label and an icon`, () => {
      expect(statuses.length).toBeGreaterThan(0);
      const labels = new Set<string>();
      for (const status of statuses) {
        const { container } = render(<Pill status={status as never} />);
        const icon = container.querySelector('[aria-hidden="true"]');
        expect(icon?.textContent).toBeTruthy();
        const label = container.textContent?.replace(icon?.textContent ?? "", "").trim();
        expect(label).toBeTruthy();
        labels.add(label!);
        cleanup();
      }
      expect(labels.size).toBe(statuses.length);
    });
  }

  it("keeps the icon decorative and the label as text", () => {
    render(<StatusPill tone="critical" icon="◆" label="Critical" />);
    expect(screen.getByText("◆")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("◆").parentElement).toHaveTextContent("Critical");
  });
});

describe("states and header", () => {
  it("empty state is a status, error state is an alert with an icon", () => {
    render(
      <>
        <EmptyState title="No runs yet" testId="e">
          Start one.
        </EmptyState>
        <ErrorState title="Could not load">Try again.</ErrorState>
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("No runs yet");
    expect(screen.getByRole("alert").querySelector('[aria-hidden="true"]')).toHaveTextContent("✕");
  });

  it("skeleton is a labelled status", () => {
    render(<Skeleton label="Loading runs" />);
    expect(screen.getByRole("status", { name: "Loading runs" })).toBeInTheDocument();
  });

  it("page header has one h1, kbd renders, buttons keep 44 px mobile targets", () => {
    const { container } = render(
      <>
        <PageHeader title="Runs" meta="2 shown" />
        <Kbd>G</Kbd>
      </>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(container.querySelector("kbd")).toHaveTextContent("G");
    expect(buttonClass("primary")).toContain("min-h-11");
  });
});

describe("tokens only", () => {
  const root = join(__dirname, "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : [p];
    });

  it("has no hex color literal in any component", () => {
    const sources = files(root).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.tsx"));
    expect(sources.length).toBeGreaterThan(5);
    const offenders = sources.filter((f) => /#[0-9a-fA-F]{3,8}\b/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
