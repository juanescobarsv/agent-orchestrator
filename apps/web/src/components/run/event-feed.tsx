import type { LiveEvent } from "@orchestrator/engine";
import { EmptyState } from "@/components/ui/states";

export function EventFeed({ events }: { events: readonly LiveEvent[] }) {
  if (events.length === 0) return <EmptyState title="No events yet" />;
  return (
    <ol
      aria-live="polite"
      aria-relevant="additions"
      aria-label="Run events"
      className="divide-y divide-line"
    >
      {events.map((e) => (
        <li key={e.seq} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 text-sm">
          <span className="font-mono text-xs text-fg-2">#{e.seq}</span>
          <span className="font-mono">{e.type}</span>
          {e.taskKey ? <span className="font-mono text-fg-2">{e.taskKey}</span> : null}
          <time dateTime={e.at} className="font-mono text-xs text-fg-2">
            {e.at.slice(11, 19)}
          </time>
        </li>
      ))}
    </ol>
  );
}
