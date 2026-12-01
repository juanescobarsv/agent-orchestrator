import type { Telemetry, TelemetryTotals } from "@orchestrator/engine";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { Stat, StatGroup } from "@/components/ui/stat";
import { AttemptsTable } from "./attempts-table";
import { formatCount, formatMs, formatUsd } from "./format";
import { TokenChart } from "./token-chart";
import { Waterfall, WaterfallLegend } from "./waterfall";

type AgentRow = TelemetryTotals & { role: string };

const AGENT_COLUMNS: Column<AgentRow>[] = [
  { key: "role", header: "Agent", rowHeader: true, cell: (r) => r.role },
  { key: "n", header: "Attempts", numeric: true, cell: (r) => formatCount(r.attempts) },
  { key: "in", header: "In", numeric: true, cell: (r) => formatCount(r.inputTokens) },
  { key: "out", header: "Out", numeric: true, cell: (r) => formatCount(r.outputTokens) },
  { key: "cached", header: "Cached", numeric: true, cell: (r) => formatCount(r.cachedTokens) },
  { key: "cost", header: "Cost", numeric: true, cell: (r) => formatUsd(r.costUsd) },
];

export function TelemetryView({ telemetry }: { telemetry: Telemetry }) {
  const { totals, ratio } = telemetry;
  const agentRows: AgentRow[] = [...telemetry.perAgent, { role: "Run total", ...totals }];
  return (
    <>
      <StatGroup label="Run timing" columns={5}>
        <Stat
          label="Wall time"
          value={formatMs(telemetry.wallMs)}
          testId="stat-wall"
          note="paused time excluded"
        />
        <Stat
          label="Sequential-equivalent"
          value={formatMs(telemetry.sequentialMs)}
          testId="stat-sequential"
          note="sum of succeeded attempts"
        />
        <Stat
          label="Ratio"
          value={ratio === null ? "n/a" : ratio.toFixed(2)}
          unit={ratio === null ? undefined : "×"}
          testId="stat-ratio"
          note="sequential / wall"
        />
        <Stat
          label="Critical-path bound"
          value={formatMs(telemetry.criticalPathMs)}
          testId="stat-critical"
          note="longest dependency path"
        />
        <Stat
          label="Cost"
          value={formatUsd(totals.costUsd)}
          testId="stat-cost"
          note={`${formatCount(totals.inputTokens + totals.outputTokens)} tokens`}
        />
      </StatGroup>

      <Panel title="Attempt waterfall" meta={`${telemetry.attempts.length} attempts`}>
        {telemetry.attempts.length === 0 ? (
          <p className="text-sm text-fg-2">No attempts to chart yet.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <WaterfallLegend />
            <Waterfall rows={telemetry.attempts} />
          </div>
        )}
      </Panel>

      <Panel title="Attempts" flush>
        <AttemptsTable rows={telemetry.attempts} />
      </Panel>

      <Panel title="Tokens and cost by agent" flush={telemetry.perAgent.length === 0}>
        {telemetry.perAgent.length === 0 ? null : (
          <div className="flex flex-col gap-3">
            <div className="px-3 pt-3">
              <TokenChart perAgent={telemetry.perAgent} />
            </div>
            <DataTable
              columns={AGENT_COLUMNS}
              rows={agentRows}
              rowKey={(r) => r.role}
              caption="Per-agent and run totals"
              rowProps={(r) => ({ "data-testid": `agent-row-${r.role}` })}
            />
          </div>
        )}
      </Panel>
    </>
  );
}
