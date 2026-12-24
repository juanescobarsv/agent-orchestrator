import type { AttemptTelemetry } from "@orchestrator/engine";

export function formatMs(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;
}

export const formatCount = (n: number) => n.toLocaleString("en-US");

export const formatUsd = (usd: string) => `$${Number(usd).toFixed(4)}`;

export type AttemptKind =
  "succeeded" | "retried" | "failed" | "abandoned" | "budget_stopped" | "running";

export type PatternKind = "solid" | "vstripe" | "hatch" | "dots" | "cross";

export const KIND_META: Record<
  AttemptKind,
  {
    icon: string;
    label: string;
    color: string;
    pattern: PatternKind;
    tone: "good" | "critical" | "warning" | "serious" | "accent";
  }
> = {
  succeeded: {
    icon: "✓",
    label: "Succeeded",
    color: "var(--color-good)",
    pattern: "solid",
    tone: "good",
  },
  retried: {
    icon: "↻",
    label: "Succeeded on a later attempt",
    color: "var(--color-good)",
    pattern: "vstripe",
    tone: "good",
  },
  failed: {
    icon: "✕",
    label: "Failed",
    color: "var(--color-critical)",
    pattern: "hatch",
    tone: "critical",
  },
  abandoned: {
    icon: "⌀",
    label: "Abandoned",
    color: "var(--color-warning)",
    pattern: "dots",
    tone: "warning",
  },
  budget_stopped: {
    icon: "■",
    label: "Budget stopped",
    color: "var(--color-serious)",
    pattern: "cross",
    tone: "serious",
  },
  running: {
    icon: "▶",
    label: "Running",
    color: "var(--accent)",
    pattern: "solid",
    tone: "accent",
  },
};

export function attemptKind(a: Pick<AttemptTelemetry, "status" | "attemptNo">): AttemptKind {
  if (a.status === "succeeded") return a.attemptNo > 1 ? "retried" : "succeeded";
  return a.status;
}

export const attemptLabel = (a: Pick<AttemptTelemetry, "taskKey" | "attemptNo">) =>
  `${a.taskKey} #${a.attemptNo}`;
