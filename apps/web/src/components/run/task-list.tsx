import type { RunSnapshot } from "@orchestrator/engine";
import { topoOrder } from "@orchestrator/shared";
import Link from "next/link";
import { TaskStatusPill } from "@/components/ui/status-pill";

export function TaskList({ snapshot }: { snapshot: RunSnapshot }) {
  const { run, tasks, edges } = snapshot;
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const order = topoOrder(
    tasks.map((t) => ({
      key: t.key,
      dependsOn: edges.filter((e) => e.to === t.key).map((e) => e.from),
    })),
  );
  return (
    <ol aria-label="Tasks in dependency order" className="divide-y divide-line">
      {order.map((key) => {
        const t = byKey.get(key);
        if (!t) return null;
        const needs = edges.filter((e) => e.to === key).map((e) => e.from);
        return (
          <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
            <Link
              href={`/runs/${run.id}/tasks/${encodeURIComponent(key)}`}
              className="font-mono text-accent underline"
            >
              {key}
            </Link>
            <span className="text-fg-2">{t.role}</span>
            <TaskStatusPill status={t.status} />
            <span className="font-mono text-xs text-fg-2">
              attempt {t.attemptNo}/{t.maxAttempts}
            </span>
            <span className="font-mono text-xs text-fg-2">
              {t.tokensUsed.toLocaleString("en-US")} / {t.tokenBudget.toLocaleString("en-US")}{" "}
              tokens
            </span>
            {needs.length ? (
              <span className="text-xs text-fg-2">
                after <span className="font-mono">{needs.join(", ")}</span>
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
