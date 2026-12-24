"use client";

import { RunStatusPill } from "@/components/ui/status-pill";
import { RunControls } from "./run-controls";
import { RunPanels } from "./run-panels";
import { useLiveRun, type LiveOptions } from "./use-live-run";

export function LiveRun(props: LiveOptions & { readOnly?: boolean }) {
  const { snapshot, events, status, setStatus } = useLiveRun(props);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RunStatusPill status={status} />
        {props.readOnly ? null : (
          <RunControls runId={props.runId} status={status} onStatus={setStatus} />
        )}
      </div>
      <RunPanels snapshot={snapshot} events={events} />
    </>
  );
}
