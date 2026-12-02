"use client";

import { Panel } from "@/components/ui/panel";
import { RunStatusPill } from "@/components/ui/status-pill";
import { DagView } from "./dag-view";
import { EventFeed } from "./event-feed";
import { RunControls } from "./run-controls";
import { TaskList } from "./task-list";
import { UsageTicker } from "./usage-ticker";
import { useLiveRun, type LiveOptions } from "./use-live-run";

export function LiveRun(props: LiveOptions & { readOnly?: boolean }) {
  const { snapshot, events, status, setStatus } = useLiveRun(props);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RunStatusPill status={status} />
        {props.readOnly ? null : <RunControls runId={props.runId} status={status} onStatus={setStatus} />}
      </div>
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
