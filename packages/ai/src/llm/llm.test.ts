import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  LlmError,
  createFakeProvider,
  createRecorder,
  createReplayProvider,
  replayKey,
  completeStructured,
  withBudget,
  withFaults,
  type LlmRequest,
} from ".";
import { costUsd } from "../ops";

const req = (over: Partial<LlmRequest> = {}): LlmRequest => ({
  role: "critic",
  model: "sonnet",
  promptVersion: "v1",
  system: "sys",
  messages: [{ role: "user", content: "a" }],
  maxOutputTokens: 100,
  ...over,
});
const usage = (n: number) => ({ inputTokens: n, outputTokens: n, cachedTokens: n });

describe("replayKey", () => {
  it("ignores run identity fields and message key order", () => {
    const base = replayKey(req());
    expect(replayKey(req({ runId: "r", taskKey: "t", attemptNo: 3 }))).toBe(base);
    const reordered = { content: "a", role: "user" } as LlmRequest["messages"][number];
    expect(replayKey(req({ messages: [reordered] }))).toBe(base);
  });

  it("changes with each hashed field", () => {
    const base = replayKey(req());
    for (const over of [
      { role: "lead" },
      { model: "haiku" },
      { promptVersion: "v2" },
      { system: "other" },
      { messages: [{ role: "user", content: "b" }] },
    ] as Partial<LlmRequest>[]) {
      expect(replayKey(req(over))).not.toBe(base);
    }
  });
});

describe("replay provider", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const recordings = {
    [replayKey(req())]: { text: "t", usage: usage(1), model: "sonnet", latencyMs: 60_000 },
  };

  it("returns without waiting at speed 0 and throws replay_miss on a miss", async () => {
    const p = createReplayProvider({ recordings, speed: 0 });
    // The clock is stopped, so any wait would hang here.
    expect((await p.complete(req())).text).toBe("t");
    expect(vi.getTimerCount()).toBe(0);
    await expect(p.complete(req({ system: "x" }))).rejects.toMatchObject({ code: "replay_miss" });
  }, 5000);

  it("waits for latency times speed", async () => {
    const slow = {
      [replayKey(req())]: { text: "t", usage: usage(1), model: "sonnet", latencyMs: 400 },
    };
    const done = vi.fn();
    const call = createReplayProvider({ recordings: slow, speed: 0.5 }).complete(req()).then(done);
    await vi.advanceTimersByTimeAsync(199);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();
    await call;
  }, 5000);
});

describe("recorder", () => {
  it("writes only when enabled", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rec-"));
    const off = join(dir, "off.json");
    const on = join(dir, "on.json");
    for (const [enabled, file] of [
      [false, off],
      [true, on],
    ] as const) {
      const rec = createRecorder(createFakeProvider(["hi"]), { enabled, file });
      await rec.complete(req());
      await rec.flush();
    }
    await expect(readFile(off)).rejects.toThrow();
    expect(Object.keys(JSON.parse(await readFile(on, "utf8")))).toEqual([replayKey(req())]);
  });
});

describe("completeStructured", () => {
  const schema = z.strictObject({ n: z.number() });

  it("repairs once with the Zod issues and sums usage", async () => {
    const fake = createFakeProvider([
      { text: '{"n":"x"}', usage: usage(1) },
      { text: 'ok {"n":2}', usage: usage(10) },
    ]);
    const out = await completeStructured(fake, req(), schema);
    expect(out.data).toEqual({ n: 2 });
    expect(out.usage).toEqual(usage(11));
    expect(fake.requests[1]?.messages.at(-1)?.content).toContain("n");
  });

  it("gives up on a reply of unclosed braces instead of blocking the event loop", async () => {
    const fake = createFakeProvider(["{".repeat(200_000), "{".repeat(200_000)]);
    await expect(completeStructured(fake, req(), schema)).rejects.toMatchObject({
      code: "invalid_output",
    });
  }, 5000);

  it("still finds the object after unclosed and invalid braces", async () => {
    const fake = createFakeProvider([`${"{ ".repeat(200)}{not json} {"n":2}`]);
    expect((await completeStructured(fake, req(), schema)).data).toEqual({ n: 2 });
  });

  it("throws invalid_output after one repair", async () => {
    const fake = createFakeProvider(["nope", "still nope"]);
    await expect(completeStructured(fake, req(), schema)).rejects.toMatchObject({
      code: "invalid_output",
      usage: { inputTokens: 0 },
    });
    expect(fake.requests).toHaveLength(2);
  });
});

describe("costUsd", () => {
  it("is tokens times the list price and throws for unknown models", () => {
    expect(
      costUsd("haiku", {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cachedTokens: 1_000_000,
      }),
    ).toBeCloseTo(6.1);
    expect(
      costUsd("claude-sonnet-x", { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 }),
    ).toBeCloseTo(3);
    expect(() => costUsd("mystery", usage(1))).toThrow();
  });
});

describe("withBudget", () => {
  const liveFake = { ...createFakeProvider(["x", "y"]), live: true };

  it("reserves before each live call and maps a refusal to daily_limit", async () => {
    let reserved = 0;
    const p = withBudget(liveFake, { reserve: async () => ++reserved <= 1 });
    await p.complete(req());
    await expect(p.complete(req())).rejects.toMatchObject({ code: "daily_limit" });
    expect(reserved).toBe(2);
    expect(liveFake.requests).toHaveLength(1);
  });

  it("does not reserve for non-live providers", async () => {
    let reserved = 0;
    await withBudget(createFakeProvider(["x"]), {
      reserve: async () => (reserved++, false),
    }).complete(req());
    expect(reserved).toBe(0);
  });
});

describe("withFaults", () => {
  it("throws the scripted error for the matching call only", async () => {
    const fake = createFakeProvider(() => "ok");
    const p = withFaults(fake, [{ taskKey: "r1", attemptNo: 1, code: "timeout" }]);
    const err = await p.complete(req({ taskKey: "r1", attemptNo: 1 })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("timeout");
    expect((await p.complete(req({ taskKey: "r1", attemptNo: 2 }))).text).toBe("ok");
    expect((await p.complete(req({ taskKey: "r2", attemptNo: 1 }))).text).toBe("ok");
    expect(fake.requests).toHaveLength(2);
  });
});
