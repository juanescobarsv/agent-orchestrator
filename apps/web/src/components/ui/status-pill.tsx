import type { AttemptStatus, RunStatus, TaskStatus } from "@orchestrator/shared";

export type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "accent";

const TONE_TEXT: Record<Tone, string> = {
  good: "text-good-fg",
  warning: "text-warning-fg",
  serious: "text-serious-fg",
  critical: "text-critical-fg",
  neutral: "text-fg-2",
  accent: "text-accent",
};

type Meta = { tone: Tone; icon: string; label: string };

const RUN_META: Record<RunStatus, Meta> = {
  planning: { tone: "accent", icon: "◇", label: "Planning" },
  running: { tone: "accent", icon: "▶", label: "Running" },
  pausing: { tone: "warning", icon: "…", label: "Pausing" },
  paused: { tone: "warning", icon: "❚❚", label: "Paused" },
  completed: { tone: "good", icon: "✓", label: "Completed" },
  failed: { tone: "critical", icon: "✕", label: "Failed" },
  budget_stopped: { tone: "serious", icon: "■", label: "Budget stopped" },
};

const TASK_META: Record<TaskStatus, Meta> = {
  blocked: { tone: "neutral", icon: "○", label: "Blocked" },
  ready: { tone: "neutral", icon: "◔", label: "Ready" },
  running: { tone: "accent", icon: "▶", label: "Running" },
  succeeded: { tone: "good", icon: "✓", label: "Succeeded" },
  failed: { tone: "critical", icon: "✕", label: "Failed" },
  stale: { tone: "warning", icon: "↻", label: "Stale" },
  skipped: { tone: "neutral", icon: "↷", label: "Skipped" },
  budget_stopped: { tone: "serious", icon: "■", label: "Budget stopped" },
};

const ATTEMPT_META: Record<AttemptStatus, Meta> = {
  running: { tone: "accent", icon: "▶", label: "Running" },
  succeeded: { tone: "good", icon: "✓", label: "Succeeded" },
  failed: { tone: "critical", icon: "✕", label: "Failed" },
  abandoned: { tone: "warning", icon: "⌀", label: "Abandoned" },
  budget_stopped: { tone: "serious", icon: "■", label: "Budget stopped" },
};

/** Status: an icon plus a text label, colored by tone. Never color alone. `boxed` adds a hairline tag. */
export function StatusPill({
  tone,
  icon,
  label,
  boxed = false,
}: {
  tone: Tone;
  icon: string;
  label: string;
  boxed?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${TONE_TEXT[tone]} ${
        boxed ? "rounded-tag border border-line px-1.5 py-px" : ""
      }`}
    >
      <span aria-hidden="true">{icon}</span>
      {label}
    </span>
  );
}

export function RunStatusPill({ status }: { status: RunStatus }) {
  return <StatusPill {...RUN_META[status]} />;
}

export function TaskStatusPill({ status }: { status: TaskStatus }) {
  return <StatusPill {...TASK_META[status]} />;
}

export function AttemptStatusPill({ status }: { status: AttemptStatus }) {
  return <StatusPill {...ATTEMPT_META[status]} />;
}

/** Neutral hairline tag for categories, models and sources (text only, no status meaning). */
export function Tag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center rounded-tag border border-line-strong px-1.5 py-px text-2xs whitespace-nowrap text-fg-2">
      {children}
    </span>
  );
}
