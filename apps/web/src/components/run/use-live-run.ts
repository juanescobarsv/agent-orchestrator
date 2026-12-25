"use client";

import type { LiveEvent, LiveRun, RunSnapshot } from "@orchestrator/engine";
import type { RunStatus } from "@orchestrator/shared";
import { useCallback, useEffect, useRef, useState } from "react";

export const POLL_MS = 400;
const TERMINAL: readonly RunStatus[] = ["completed", "failed", "budget_stopped"];
export const MAX_DRAIN_FAILURES = 4;
const DRAINING: readonly RunStatus[] = ["planning", "running", "pausing"];

export type LiveFetcher = (runId: string, after: number, signal: AbortSignal) => Promise<LiveRun>;
export type Drainer = (runId: string, signal: AbortSignal) => Promise<RunStatus>;

export const fetchLive: LiveFetcher = async (runId, after, signal) => {
  const res = await fetch(`/api/runs/${runId}/live?after=${after}`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`live ${res.status}`);
  return (await res.json()) as LiveRun;
};

export const postDrain: Drainer = async (runId, signal) => {
  const res = await fetch(`/api/runs/${runId}/drain`, { method: "POST", signal });
  if (!res.ok) throw new Error(`drain ${res.status}`);
  const body = (await res.json()) as { status: RunStatus | null };
  if (!body.status) throw new Error("drain returned no status");
  return body.status;
};

export type LiveOptions = {
  runId: string;
  snapshot: RunSnapshot;
  events: readonly LiveEvent[];
  drive?: boolean;
  intervalMs?: number;
  fetcher?: LiveFetcher;
  drainer?: Drainer;
};

export function useLiveRun(opts: LiveOptions) {
  const {
    runId,
    drive = false,
    intervalMs = POLL_MS,
    fetcher = fetchLive,
    drainer = postDrain,
  } = opts;
  const [snapshot, setSnapshot] = useState(opts.snapshot);
  const [events, setEvents] = useState<readonly LiveEvent[]>(opts.events);
  const after = useRef(opts.events.at(-1)?.seq ?? 0);
  const status = snapshot.run.status;
  const terminal = TERMINAL.includes(status);
  const draining = DRAINING.includes(status);

  const setStatus = useCallback(
    // A Pause or drain response can arrive after the poller saw the run end; the end is final.
    (next: RunStatus) =>
      setSnapshot((s) =>
        TERMINAL.includes(s.run.status) ? s : { ...s, run: { ...s.run, status: next } },
      ),
    [],
  );

  useEffect(() => {
    if (terminal) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const live = await fetcher(runId, after.current, stop.signal);
        const fresh = live.events.filter((e) => e.seq > after.current);
        if (fresh.length > 0) {
          after.current = fresh[fresh.length - 1]?.seq ?? after.current;
          setEvents((prev) => [...prev, ...fresh]);
        }
        if (live.snapshot) {
          setSnapshot(live.snapshot);
          if (TERMINAL.includes(live.snapshot.run.status)) return;
        }
      } catch {
        if (stop.signal.aborted) return;
      }
      timer = setTimeout(tick, intervalMs);
    };
    timer = setTimeout(tick, intervalMs);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [runId, terminal, intervalMs, fetcher]);

  useEffect(() => {
    if (!drive || !draining) return;
    const stop = new AbortController();
    void (async () => {
      let next: RunStatus | undefined = "running";
      let failures = 0;
      while (!stop.signal.aborted && next && DRAINING.includes(next)) {
        try {
          next = await drainer(runId, stop.signal);
          failures = 0;
        } catch {
          if (stop.signal.aborted || ++failures >= MAX_DRAIN_FAILURES) return;
          await new Promise((r) => setTimeout(r, intervalMs * 2 ** failures));
          continue;
        }
        // A terminal status stops the poller, so only the poller sets it, together with the last events.
        if (!stop.signal.aborted && !TERMINAL.includes(next)) setStatus(next);
      }
    })();
    return () => stop.abort();
  }, [runId, drive, draining, drainer, setStatus, intervalMs]);

  return { snapshot, events, status, setStatus };
}
