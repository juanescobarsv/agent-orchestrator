import type { RunSnapshot } from "@orchestrator/engine";
import Link from "next/link";
import { TaskStatusPill } from "@/components/ui/status-pill";
import { layoutDag, NODE_H, NODE_W } from "./dag-layout";

/** The graph shrinks to fit down to this width, then scrolls. */
const MIN_READABLE_W = 1000;

export function DagView({ snapshot }: { snapshot: RunSnapshot }) {
  const { run, tasks, edges } = snapshot;
  const layout = layoutDag(
    tasks.map((t) => ({
      key: t.key,
      dependsOn: edges.filter((e) => e.to === t.key).map((e) => e.from),
    })),
  );
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  return (
    <div className="overflow-x-auto" data-testid="dag-view">
      <svg
        role="group"
        aria-label={`Task graph, ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="h-auto max-w-full"
        style={{ minWidth: Math.min(MIN_READABLE_W, layout.width) }}
      >
        {layout.edges.map((e) => {
          const mid = (e.x1 + e.x2) / 2;
          return (
            <path
              key={`${e.from}-${e.to}`}
              d={`M${e.x1} ${e.y1} C${mid} ${e.y1} ${mid} ${e.y2} ${e.x2} ${e.y2}`}
              className="fill-none stroke-line-strong"
              strokeWidth={1}
              aria-hidden="true"
            />
          );
        })}
        {layout.nodes.map((n) => {
          const task = byKey.get(n.key);
          if (!task) return null;
          return (
            <Link
              key={n.key}
              href={`/runs/${run.id}/tasks/${encodeURIComponent(n.key)}`}
              className="outline-none [&:focus-visible>rect]:stroke-accent [&:focus-visible>rect]:stroke-2"
            >
              <rect
                x={n.x}
                y={n.y}
                width={NODE_W}
                height={NODE_H}
                rx={6}
                className="fill-surface stroke-line-strong"
                strokeWidth={1}
              />
              <foreignObject x={n.x} y={n.y} width={NODE_W} height={NODE_H}>
                <div className="flex h-full flex-col justify-center gap-1 px-3 text-xs">
                  <span className="truncate font-mono text-sm text-fg">{n.key}</span>
                  <span className="text-fg-2">{task.role}</span>
                  <TaskStatusPill status={task.status} />
                </div>
              </foreignObject>
            </Link>
          );
        })}
      </svg>
    </div>
  );
}
