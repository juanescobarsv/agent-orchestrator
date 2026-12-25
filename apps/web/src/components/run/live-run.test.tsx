import type { LiveEvent, LiveRun as LiveBatch, RunSnapshot } from "@orchestrator/engine";
import type { RunStatus } from "@orchestrator/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/_actions/runs", () => ({ pauseRunAction: vi.fn(), resumeRunAction: vi.fn() }));

import { pauseRunAction } from "@/app/_actions/runs";
import { LiveRun } from "./live-run";
import { MAX_DRAIN_FAILURES } from "./use-live-run";
import { RunControls } from "./run-controls";

afterEach(cleanup);

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const snap = (status: RunStatus, tokensUsed = 0): RunSnapshot => ({
  run: {
    id: RUN_ID,
    template: "market-analysis",
    scenarioId: null,
    provider: "replay",
    status,
    tokenBudget: 10_000,
    tokensUsed,
    planSource: null,
  },
  tasks: [
    {
      key: "plan",
      role: "lead",
      status: "running",
      attemptNo: 1,
      maxAttempts: 3,
      tokenBudget: 1000,
      tokensUsed,
    },
  ],
  edges: [],
});
const ev = (seq: number, taskKey: string | null = "plan"): LiveEvent => ({
  seq,
  type: "task.claimed",
  taskKey,
  at: `2026-01-01T00:00:0${seq}.000Z`,
});

describe("LiveRun", () => {
  it("shows every seq once across batches, updates the ticker and stops on a terminal status", async () => {
    const batches: LiveBatch[] = [
      { events: [ev(2), ev(3)], snapshot: snap("running", 500) },
      { events: [ev(3), ev(4)], snapshot: snap("running", 900) },
      { events: [ev(5)], snapshot: snap("completed", 1200) },
    ];
    const afters: number[] = [];
    const fetcher = vi.fn(async (_id: string, after: number) => {
      afters.push(after);
      return batches.shift() ?? { events: [], snapshot: null };
    });
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[ev(1)]}
        intervalMs={10}
        fetcher={fetcher}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("usage-ticker")).toHaveTextContent("1,200 / 10,000"),
    );
    const feed = screen.getByRole("list", { name: "Run events" });
    expect(feed).toHaveAttribute("aria-live", "polite");
    expect(
      within(feed)
        .getAllByRole("listitem")
        .map((li) => li.textContent?.match(/#(\d+)/)?.[1]),
    ).toEqual(["1", "2", "3", "4", "5"]);
    expect(within(feed).getAllByRole("listitem")[0]).toHaveTextContent("task.claimed");
    expect(within(feed).getAllByRole("listitem")[0]).toHaveTextContent("plan");
    expect(afters).toEqual([1, 3, 4]);
    await act(() => new Promise((r) => setTimeout(r, 80)));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("drives the run through repeated drain calls while it is active", async () => {
    const statuses: RunStatus[] = ["running", "running", "completed"];
    const drainer = vi.fn(async () => statuses.shift() as RunStatus);
    const fetcher = vi.fn(async () => ({ events: [], snapshot: null }));
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("planning")}
        events={[]}
        drive
        intervalMs={10}
        fetcher={fetcher}
        drainer={drainer}
      />,
    );
    await waitFor(() => expect(drainer).toHaveBeenCalledTimes(3));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(drainer).toHaveBeenCalledTimes(3);
  });

  it("shows the last events when the drain answers before the poller has them", async () => {
    let drained = false;
    const drainer = vi.fn(async () => {
      drained = true;
      return "completed" as RunStatus;
    });
    const done = snap("completed", 1200);
    done.tasks = done.tasks.map((task) => ({ ...task, status: "succeeded" as const }));
    const last: LiveBatch = {
      events: [ev(2), { ...ev(3, null), type: "run.completed" }],
      snapshot: done,
    };
    const fetcher = vi.fn(async () => (drained ? last : { events: [], snapshot: null }));
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[ev(1)]}
        drive
        intervalMs={20}
        fetcher={fetcher}
        drainer={drainer}
      />,
    );
    const feed = screen.getByRole("list", { name: "Run events" });
    await waitFor(() => expect(feed).toHaveTextContent("run.completed"));
    expect(screen.getByTestId("usage-ticker")).toHaveTextContent("1,200 / 10,000");
    expect(drainer).toHaveBeenCalledTimes(1);
    const polls = fetcher.mock.calls.length;
    await act(() => new Promise((r) => setTimeout(r, 80)));
    expect(fetcher).toHaveBeenCalledTimes(polls);
  });

  it("keeps the final status when a Pause response arrives after the run ended", async () => {
    let answerPause: (result: { status: "pausing" }) => void = () => {};
    vi.mocked(pauseRunAction).mockReturnValueOnce(new Promise((r) => (answerPause = r)));
    let ended = false;
    const last: LiveBatch = { events: [ev(2)], snapshot: snap("completed", 1200) };
    const fetcher = vi.fn(async () => (ended ? last : { events: [], snapshot: null }));
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[ev(1)]}
        intervalMs={10}
        fetcher={fetcher}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(pauseRunAction).toHaveBeenCalledWith(RUN_ID));
    ended = true;
    await waitFor(() =>
      expect(screen.getByTestId("usage-ticker")).toHaveTextContent("1,200 / 10,000"),
    );
    const polls = fetcher.mock.calls.length;
    await act(async () => answerPause({ status: "pausing" }));
    await act(() => new Promise((r) => setTimeout(r, 80)));
    expect(fetcher).toHaveBeenCalledTimes(polls);
    // Resume is enabled only for a pausing or paused run.
    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
  });

  it("retries a failed drain with backoff and gives up after the bound", async () => {
    const outcomes: (RunStatus | Error)[] = [
      new Error("drain 500"),
      new Error("drain 500"),
      "completed",
    ];
    const drainer = vi.fn(async () => {
      const o = outcomes.shift();
      if (o instanceof Error) throw o;
      return o as RunStatus;
    });
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[]}
        drive
        intervalMs={5}
        fetcher={async () => ({ events: [], snapshot: null })}
        drainer={drainer}
      />,
    );
    await waitFor(() => expect(drainer).toHaveBeenCalledTimes(3), { timeout: 3000 });

    cleanup();
    const failing = vi.fn(async () => {
      throw new Error("drain 500");
    });
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[]}
        drive
        intervalMs={5}
        fetcher={async () => ({ events: [], snapshot: null })}
        drainer={failing}
      />,
    );
    await waitFor(() => expect(failing).toHaveBeenCalledTimes(MAX_DRAIN_FAILURES), {
      timeout: 3000,
    });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(failing).toHaveBeenCalledTimes(MAX_DRAIN_FAILURES);
  }, 10_000);

  it("does not drain when the request driver is off", async () => {
    const drainer = vi.fn();
    render(
      <LiveRun
        runId={RUN_ID}
        snapshot={snap("running")}
        events={[]}
        intervalMs={10}
        fetcher={async () => ({ events: [], snapshot: null })}
        drainer={drainer}
      />,
    );
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(drainer).not.toHaveBeenCalled();
  });
});

describe("RunControls", () => {
  const enabled = (status: RunStatus) => {
    render(<RunControls runId={RUN_ID} status={status} onStatus={() => {}} />);
    const out = {
      pause: !screen.getByRole("button", { name: "Pause" }).hasAttribute("disabled"),
      resume: !screen.getByRole("button", { name: "Resume" }).hasAttribute("disabled"),
    };
    cleanup();
    return out;
  };

  it("enables pause only for running and resume only for pausing or paused", () => {
    expect(enabled("running")).toEqual({ pause: true, resume: false });
    expect(enabled("pausing")).toEqual({ pause: false, resume: true });
    expect(enabled("paused")).toEqual({ pause: false, resume: true });
    for (const s of ["planning", "completed", "failed", "budget_stopped"] as const) {
      expect(enabled(s)).toEqual({ pause: false, resume: false });
    }
  });

  it("calls the action and reports the new status", async () => {
    const onStatus = vi.fn();
    const pause = vi.fn(async () => ({ status: "paused" as const }));
    render(<RunControls runId={RUN_ID} status="running" onStatus={onStatus} pause={pause} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(onStatus).toHaveBeenCalledWith("paused"));
    expect(pause).toHaveBeenCalledWith(RUN_ID);
  });

  it("shows the typed message of a rejection", async () => {
    const resume = vi.fn(async () => ({
      error: "The run is not in a state that allows this action.",
    }));
    render(<RunControls runId={RUN_ID} status="paused" onStatus={() => {}} resume={resume} />);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not in a state that allows");
  });
});

describe("LiveRun read-only", () => {
  const props = { runId: RUN_ID, snapshot: snap("completed"), events: [ev(1)], drive: false };
  it("hides pause and resume controls only when readOnly", () => {
    const { unmount } = render(<LiveRun {...props} readOnly />);
    expect(screen.queryByRole("button", { name: /pause|resume/i })).toBeNull();
    unmount();
    render(<LiveRun {...{ ...props, snapshot: snap("running") }} />);
    expect(screen.getByRole("button", { name: /pause/i })).toBeTruthy();
  });
});
