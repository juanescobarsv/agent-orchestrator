import type { AttemptTelemetry } from "@orchestrator/engine";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";
import { attemptKind, attemptLabel, formatCount, formatMs, formatUsd, KIND_META } from "./format";

const unknown = <span className="text-fg-3">usage unknown</span>;

function usage<T>(a: AttemptTelemetry, value: T | null, render: (v: T) => string) {
  if (value === null) return unknown;
  return render(value);
}

export function AttemptsTable({ rows }: { rows: readonly AttemptTelemetry[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState title="No attempts yet" testId="telemetry-empty">
        Attempts appear here once a worker claims a task in this run.
      </EmptyState>
    );
  }
  const columns: Column<AttemptTelemetry>[] = [
    {
      key: "task",
      header: "Task",
      rowHeader: true,
      cell: (a) => <span className="font-mono">{attemptLabel(a)}</span>,
    },
    { key: "role", header: "Role", cell: (a) => a.role },
    {
      key: "status",
      header: "Status",
      cell: (a) => {
        const meta = KIND_META[attemptKind(a)];
        return <StatusPill tone={meta.tone} icon={meta.icon} label={meta.label} />;
      },
    },
    {
      key: "note",
      header: "Note",
      cell: (a) => (
        <span className="text-fg-2">
          {a.injectedFault ? "injected fault" : null}
          {a.injectedFault && a.errorCode ? " · " : null}
          {a.errorCode ? <span className="font-mono">{a.errorCode}</span> : null}
        </span>
      ),
    },
    { key: "start", header: "Start", numeric: true, cell: (a) => formatMs(a.startOffsetMs) },
    {
      key: "duration",
      header: "Duration",
      numeric: true,
      cell: (a) => (a.durationMs === null ? "running" : formatMs(a.durationMs)),
    },
    { key: "in", header: "In", numeric: true, cell: (a) => usage(a, a.inputTokens, formatCount) },
    {
      key: "out",
      header: "Out",
      numeric: true,
      cell: (a) => usage(a, a.outputTokens, formatCount),
    },
    {
      key: "cached",
      header: "Cached",
      numeric: true,
      cell: (a) => usage(a, a.cachedTokens, formatCount),
    },
    { key: "cost", header: "Cost", numeric: true, cell: (a) => usage(a, a.costUsd, formatUsd) },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(a) => a.attemptId}
      caption="Attempts, one row per waterfall bar"
      rowProps={(a) => ({ "data-testid": `attempt-row-${a.attemptId}` })}
      minWidth="860px"
      dense
    />
  );
}
