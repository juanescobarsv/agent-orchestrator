"use client";

import type { AttemptTelemetry } from "@orchestrator/engine";
import { Bar, BarChart, Cell, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { attemptKind, attemptLabel, formatMs, KIND_META, type AttemptKind } from "./format";

const ROW_PX = 28;
const LABEL_WIDTH = 290;

const PATTERN_KINDS = ["retried", "failed", "abandoned", "budget_stopped"] as const;

function KindPattern({ kind, id }: { kind: AttemptKind; id: string }) {
  const { pattern, color } = KIND_META[kind];
  return (
    <pattern
      id={id}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform={pattern === "hatch" ? "rotate(45)" : undefined}
    >
      <rect width="6" height="6" fill="var(--surface)" />
      {pattern === "vstripe" || pattern === "hatch" ? (
        <rect width="3" height="6" fill={color} />
      ) : null}
      {pattern === "dots" ? <circle cx="3" cy="3" r="1.6" fill={color} /> : null}
      {pattern === "cross" ? <path d="M0 0L6 6M6 0L0 6" stroke={color} strokeWidth="1.4" /> : null}
    </pattern>
  );
}

function fillFor(kind: AttemptKind, prefix: string): string {
  return KIND_META[kind].pattern === "solid" ? KIND_META[kind].color : `url(#${prefix}-${kind})`;
}

export function Waterfall({ rows }: { rows: readonly AttemptTelemetry[] }) {
  const end = Math.max(1, ...rows.map((r) => r.startOffsetMs + (r.durationMs ?? 0)));
  const minBar = end / 150;
  const data = rows.map((r) => ({
    label: attemptLabel(r),
    kind: attemptKind(r),
    offset: r.startOffsetMs,
    duration: Math.max(r.durationMs ?? 0, minBar),
  }));
  const kindByLabel = new Map(data.map((d) => [d.label, d.kind]));

  return (
    <div className="overflow-x-auto">
      <div
        role="img"
        data-testid="waterfall"
        aria-label={`Waterfall of ${rows.length} attempts over ${formatMs(end)}. The table below lists the same attempts.`}
        style={{ height: rows.length * ROW_PX + 44, minWidth: 560 }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={data}
            layout="vertical"
            barCategoryGap={4}
            margin={{ top: 4, right: 16, bottom: 4, left: 0 }}
            accessibilityLayer={false}
          >
            <defs>
              {PATTERN_KINDS.map((k) => (
                <KindPattern key={k} kind={k} id={`wf-${k}`} />
              ))}
            </defs>
            <XAxis
              type="number"
              domain={[0, end]}
              tickFormatter={(v: number) => formatMs(v)}
              tick={{ fill: "var(--text-2)", fontSize: 11, fontFamily: "var(--font-mono)" }}
              stroke="var(--border-strong)"
            />
            <YAxis
              type="category"
              dataKey="label"
              width={LABEL_WIDTH}
              interval={0}
              stroke="var(--border-strong)"
              tick={({ x, y, payload }) => {
                const kind = kindByLabel.get(String(payload.value)) ?? "running";
                return (
                  <text
                    x={x}
                    y={y}
                    dy={4}
                    textAnchor="end"
                    fontSize={11}
                    fill="var(--text-2)"
                    fontFamily="var(--font-mono)"
                  >
                    {`${KIND_META[kind].icon} ${String(payload.value)} · ${KIND_META[kind].label}`}
                  </text>
                );
              }}
            />
            <Bar dataKey="offset" stackId="t" fill="transparent" isAnimationActive={false} />
            <Bar
              className="wf-duration"
              dataKey="duration"
              stackId="t"
              isAnimationActive={false}
              stroke="var(--border-strong)"
            >
              {data.map((d) => (
                <Cell key={d.label} fill={fillFor(d.kind, "wf")} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function WaterfallLegend() {
  const kinds = (Object.keys(KIND_META) as AttemptKind[]).filter((k) => k !== "running");
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2" aria-label="Bar legend">
      {kinds.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <svg width="16" height="10" aria-hidden="true">
            <defs>
              <KindPattern kind={k} id={`lg-${k}`} />
            </defs>
            <rect width="16" height="10" fill={fillFor(k, "lg")} stroke="var(--border-strong)" />
          </svg>
          <span aria-hidden="true">{KIND_META[k].icon}</span>
          {KIND_META[k].label}
        </li>
      ))}
    </ul>
  );
}
