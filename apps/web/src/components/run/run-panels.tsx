import type { LiveEvent, RunSnapshot } from "@orchestrator/engine";
import { Panel } from "@/components/ui/panel";
import { DagView } from "./dag-view";
import { EventFeed } from "./event-feed";
import { TaskList } from "./task-list";
import { UsageTicker } from "./usage-ticker";

export function RunPanels({
  snapshot,
  events,
}: {
  snapshot: RunSnapshot;
  events: readonly LiveEvent[];
}) {
  return (
    <>
      <Panel
        title="Task graph"
        meta={<UsageTicker used={snapshot.run.tokensUsed} budget={snapshot.run.tokenBudget} />}
      >
        <DagView snapshot={snapshot} />
      </Panel>
      <Panel title="Tasks" flush>
        <TaskList snapshot={snapshot} />
      </Panel>
      <Panel title="Events" flush>
        <EventFeed events={events} />
      </Panel>
    </>
  );
}
