import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { replayKey } from "./replay-key";
import type { Recording } from "./providers/replay";
import type { LlmProvider } from "./types";

export interface Recorder extends LlmProvider {
  flush(): Promise<void>;
}

export function createRecorder(
  inner: LlmProvider,
  options: { enabled: boolean; file: string },
): Recorder {
  const recorded: Record<string, Recording> = {};
  return {
    name: inner.name,
    live: inner.live,
    async complete(req, signal) {
      const res = await inner.complete(req, signal);
      if (options.enabled) {
        recorded[replayKey(req)] = {
          text: res.text,
          usage: res.usage,
          model: res.model,
          latencyMs: res.latencyMs,
        };
      }
      return res;
    },
    async flush() {
      if (!options.enabled) return;
      const sorted = Object.fromEntries(
        Object.entries(recorded).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
      await mkdir(dirname(options.file), { recursive: true });
      await writeFile(options.file, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
    },
  };
}
