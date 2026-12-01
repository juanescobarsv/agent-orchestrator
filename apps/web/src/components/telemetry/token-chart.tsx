"use client";

import type { Telemetry } from "@orchestrator/engine";
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from "recharts";
import "./series.css";

const SERIES = [
  { key: "inputTokens", name: "Input", color: "var(--series-input)" },
  { key: "outputTokens", name: "Output", color: "var(--series-output)" },
  { key: "cachedTokens", name: "Cache read", color: "var(--series-cache)" },
] as const;

export function TokenChart({ perAgent }: { perAgent: Telemetry["perAgent"] }) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2" aria-label="Series legend">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: s.color }} />
            {s.name}
          </li>
        ))}
      </ul>
      <div
        role="img"
        data-testid="token-chart"
        aria-label="Tokens by agent role, split into input, output and cache read. Totals are in the table."
        style={{ height: perAgent.length * 32 + 44 }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={perAgent.map(({ role, ...usage }) => ({ agent: role, ...usage }))}
            layout="vertical"
            margin={{ top: 4, right: 16, bottom: 4, left: 0 }}
            accessibilityLayer={false}
          >
            <XAxis
              type="number"
              tick={{ fill: "var(--text-2)", fontSize: 11, fontFamily: "var(--font-mono)" }}
              stroke="var(--border-strong)"
            />
            <YAxis
              type="category"
              dataKey="agent"
              width={96}
              tick={{ fill: "var(--text-2)", fontSize: 11, fontFamily: "var(--font-mono)" }}
              stroke="var(--border-strong)"
            />
            {SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="tokens"
                fill={s.color}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
