"use client";

import type { LiveEvent, RunSnapshot } from "@orchestrator/engine";
import { useEffect, useMemo, useState } from "react";
import { buttonClass } from "@/components/ui/states";
import { RunStatusPill } from "@/components/ui/status-pill";
import { replaySchedule, REPLAY_MS, snapshotAt } from "./replay";
import { RunPanels } from "./run-panels";

/** Plays a finished run back from its stored events. Client only: no request, no model call. */
export function ReplayRun({
  snapshot,
  events,
  durationMs = REPLAY_MS,
}: {
  snapshot: RunSnapshot;
  events: readonly LiveEvent[];
  durationMs?: number;
}) {
  const [shown, setShown] = useState(1);
  const { offsets, speed } = useMemo(
    () => replaySchedule(events, durationMs),
    [events, durationMs],
  );
  const done = shown >= events.length;

  useEffect(() => {
    if (done) return;
    const wait = (offsets[shown] ?? 0) - (offsets[shown - 1] ?? 0);
    const timer = setTimeout(() => setShown((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [shown, done, offsets]);

  const visible = useMemo(() => events.slice(0, shown), [events, shown]);
  const current = useMemo(() => snapshotAt(snapshot, visible), [snapshot, visible]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RunStatusPill status={current.run.status} />
        <p className="text-xs text-fg-2" data-testid="replay-note">
          {done ? "Replay finished." : "Replaying recorded events"}{" "}
          {done ? null : `at ${speed.toFixed(1)}x the recorded speed. `}
          No model runs.
        </p>
        <button
          type="button"
          className={buttonClass("secondary")}
          onClick={() => setShown(done ? 1 : events.length)}
        >
          {done ? "Replay again" : "Skip to end"}
        </button>
      </div>
      <RunPanels snapshot={current} events={visible} />
    </>
  );
}
