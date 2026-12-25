// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ctx: null as unknown,
  editCheckpoint: vi.fn(),
  RunRejection: class RunRejection extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock("@orchestrator/engine", () => ({
  editCheckpoint: state.editCheckpoint,
  getEditContext: async () => state.ctx,
  RunRejection: state.RunRejection,
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { editCheckpointAction } from "./edit";

const RUN = "11111111-1111-4111-8111-111111111111";
const cite = { documentId: "d1", passageId: "p1", quote: "q" };
const finding = {
  claims: [{ id: "c1", text: "One", citations: [cite], provenance: "agent" }],
  dropped: [],
};
const ctx = (over: Record<string, unknown> = {}, run: Record<string, unknown> = {}) => ({
  run: { status: "paused", provider: "fake", template: "market-analysis", ...run },
  task: { role: "researcher", status: "succeeded", hasCheckpoint: true },
  editsInRun: 0,
  history: [{ version: 1, kind: "agent_output", author: "researcher", payload: finding, at: null }],
  ...over,
});
const send = (extra: Record<string, unknown>) =>
  editCheckpointAction({ runId: RUN, taskKey: "research-1", baseVersion: 1, ...extra });

beforeEach(() => {
  state.ctx = ctx();
  state.editCheckpoint.mockReset();
  state.editCheckpoint.mockResolvedValue({
    checkpointId: "x",
    version: 2,
    invalidated: ["critic-1"],
  });
});

describe("editCheckpointAction", () => {
  it("rejects a malformed, oversize or author-carrying request before any query", async () => {
    const valid = { runId: RUN, taskKey: "a", baseVersion: 1, payloadJson: "{}" };
    for (const bad of [
      { ...valid, runId: "nope" },
      { ...valid, payloadJson: undefined },
      { ...valid, curatedId: "x" },
      { ...valid, payloadJson: "x".repeat(100_001) },
      { ...valid, author: "someone" },
      { ...valid, baseVersion: undefined },
      { ...valid, baseVersion: 0 },
    ]) {
      expect(await editCheckpointAction(bad)).toMatchObject({ ok: false, code: "invalid_input" });
    }
    expect(state.editCheckpoint).not.toHaveBeenCalled();
  });

  it("returns not_found for an unknown run or task", async () => {
    state.ctx = null;
    expect(await send({ payloadJson: "{}" })).toMatchObject({ ok: false, code: "not_found" });
    expect(state.editCheckpoint).not.toHaveBeenCalled();
  });

  it("always writes as owner and passes the parsed payload", async () => {
    const out = await send({ payloadJson: JSON.stringify(finding), baseVersion: 3 });
    expect(out).toEqual({ ok: true, version: 2, invalidated: ["critic-1"] });
    expect(state.editCheckpoint).toHaveBeenCalledWith(
      {},
      { runId: RUN, taskKey: "research-1", baseVersion: 3, payload: finding, author: "owner" },
    );
  });

  it("reports invalid JSON without calling the engine", async () => {
    expect(await send({ payloadJson: "{not json" })).toMatchObject({
      ok: false,
      code: "invalid_payload",
    });
    expect(state.editCheckpoint).not.toHaveBeenCalled();
  });

  it("maps engine rejections to typed messages and rethrows other errors", async () => {
    state.editCheckpoint.mockRejectedValueOnce(
      new state.RunRejection("invalid_status", "run is running"),
    );
    const out = await send({ payloadJson: "{}" });
    expect(out).toMatchObject({ ok: false, code: "invalid_status" });
    expect(out.ok ? "" : out.message).toContain("paused");
    state.editCheckpoint.mockRejectedValueOnce(new state.RunRejection("conflict", "stale"));
    const conflict = await send({ payloadJson: "{}" });
    expect(conflict).toMatchObject({ ok: false, code: "conflict" });
    expect(conflict.ok ? "" : conflict.message).toContain("reload the page");
    state.editCheckpoint.mockRejectedValueOnce(new Error("db down"));
    await expect(send({ payloadJson: "{}" })).rejects.toThrow("db down");
  });

  describe("replay provider", () => {
    beforeEach(() => {
      state.ctx = ctx({}, { provider: "replay" });
    });

    it("refuses free text", async () => {
      expect(await send({ payloadJson: "{}" })).toMatchObject({
        ok: false,
        code: "free_text_disabled",
      });
      expect(state.editCheckpoint).not.toHaveBeenCalled();
    });

    it("applies a curated edit to the stored payload", async () => {
      const out = await send({ curatedId: "qualify-first-claim" });
      expect(out.ok).toBe(true);
      const call = state.editCheckpoint.mock.calls[0]?.[1] as { payload: typeof finding };
      expect(call.payload.claims[0]?.text).toBe("Preliminary estimate: One");
    });

    it("asks the engine to enforce one edit per run and reports a lost race", async () => {
      state.editCheckpoint.mockRejectedValueOnce(new state.RunRejection("edit_limit", "1 used"));
      expect(await send({ curatedId: "qualify-first-claim" })).toMatchObject({
        ok: false,
        code: "edit_limit",
        message: expect.stringContaining("already used its one curated edit"),
      });
      expect(state.editCheckpoint.mock.calls[0]?.[1]).toMatchObject({ maxHumanEdits: 1 });
    });

    it("refuses an unknown curated edit and a second curated edit in the run", async () => {
      expect(await send({ curatedId: "nope" })).toMatchObject({ code: "unknown_curated_edit" });
      state.ctx = ctx({ editsInRun: 1 }, { provider: "replay" });
      expect(await send({ curatedId: "qualify-first-claim" })).toMatchObject({
        code: "curated_edit_used",
      });
      expect(state.editCheckpoint).not.toHaveBeenCalled();
    });

    it("offers none for vendor-audit", async () => {
      state.ctx = ctx({}, { provider: "replay", template: "vendor-audit" });
      expect(await send({ curatedId: "qualify-first-claim" })).toMatchObject({
        code: "unknown_curated_edit",
      });
    });
  });
});
