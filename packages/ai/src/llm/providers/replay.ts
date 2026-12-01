import { LlmError, type LlmProvider, type LlmResponse } from "../types";
import { replayKey } from "../replay-key";

export type Recording = Omit<LlmResponse, "provider">;
export type Recordings = Readonly<Record<string, Recording>>;

export interface ReplayConfig {
  recordings: Recordings;
  speed?: number;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

export function createReplayProvider(config: ReplayConfig): LlmProvider {
  const speed = config.speed ?? 0;
  return {
    name: "replay",
    live: false,
    async complete(req, signal) {
      const key = replayKey(req);
      const hit = config.recordings[key];
      if (!hit) throw new LlmError("replay_miss", `no recording for ${req.role} key ${key}`);
      const wait = hit.latencyMs * speed;
      if (wait > 0) await sleep(wait, signal);
      if (signal?.aborted) throw new LlmError("aborted");
      return { ...hit, provider: "replay" };
    },
  };
}
