import type { RunListRow } from "@orchestrator/engine";
import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/data-table";
import { RunStatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/ui/states";

export function formatWallTime(startedAt: Date, endedAt: Date | null, now: Date): string {
  const seconds = Math.max(
    0,
    Math.round(((endedAt ?? now).getTime() - startedAt.getTime()) / 1000),
  );
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function formatCost(usd: string): string {
  return `$${Number(usd).toFixed(4)}`;
}

export function RunList({ runs, now }: { runs: readonly RunListRow[]; now: Date }) {
  if (runs.length === 0) {
    return (
      <EmptyState title="No runs yet" testId="runs-empty">
        Start a run on the synthetic market-analysis corpus. It will appear here with its status,
        tokens and cost.
      </EmptyState>
    );
  }
  const columns: Column<RunListRow>[] = [
    {
      key: "template",
      header: "Template",
      cell: (r) => (
        <Link href={`/runs/${r.id}`} className="text-accent underline">
          {r.template}
        </Link>
      ),
      rowHeader: true,
    },
    {
      key: "scenario",
      header: "Scenario",
      cell: (r) => <span className="font-mono">{r.scenarioId ?? "none"}</span>,
    },
    { key: "status", header: "Status", cell: (r) => <RunStatusPill status={r.status} /> },
    {
      key: "started",
      header: "Started",
      cell: (r) => (
        <span className="font-mono tabular-nums">
          {r.startedAt.toISOString().slice(0, 19).replace("T", " ")}
        </span>
      ),
    },
    {
      key: "wall",
      header: "Wall time",
      numeric: true,
      cell: (r) =>
        `${formatWallTime(r.startedAt, r.endedAt, now)}${r.provider === "replay" ? " (replay speed)" : ""}`,
    },
    {
      key: "tokens",
      header: "Tokens",
      numeric: true,
      cell: (r) => r.tokensUsed.toLocaleString("en-US"),
    },
    { key: "cost", header: "Cost", numeric: true, cell: (r) => formatCost(r.estCostUsd) },
  ];
  return (
    <DataTable
      columns={columns}
      rows={runs}
      rowKey={(r) => r.id}
      caption="Runs"
      rowProps={(r) => ({ "data-testid": `run-row-${r.id}` })}
      minWidth="720px"
    />
  );
}
