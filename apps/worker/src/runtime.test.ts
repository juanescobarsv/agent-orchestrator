import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@orchestrator/shared";
import type { Db } from "@orchestrator/engine";
import { buildProvider, drainOn } from "./runtime";

const db = {} as Db;
const env = (source: Record<string, string>) => parseEnv({ NODE_ENV: "test", ...source });

describe("buildProvider", () => {
  it("builds the replay and claude-cli providers under the daily guard", () => {
    expect(buildProvider(env({ AI_PROVIDER: "replay" }), db)).toMatchObject({
      name: "replay",
      live: false,
    });
    expect(buildProvider(env({ AI_PROVIDER: "claude-cli" }), db)).toMatchObject({
      name: "claude-cli",
      live: true,
    });
  });

  it("refuses the fake provider in the worker process", () => {
    expect(() => buildProvider(env({ AI_PROVIDER: "fake" }), db)).toThrow(/fake/);
  });
});

describe("drainOn", () => {
  it.each(["SIGTERM", "SIGINT"])("aborts the controller on %s", (name) => {
    const source = new EventEmitter();
    const controller = new AbortController();
    drainOn(source, controller);
    expect(controller.signal.aborted).toBe(false);
    source.emit(name);
    expect(controller.signal.aborted).toBe(true);
  });
});
