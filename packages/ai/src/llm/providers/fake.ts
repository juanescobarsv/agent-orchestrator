import { LlmError, type LlmProvider, type LlmRequest, type LlmResponse } from "../types";

export type FakeItem = string | Partial<LlmResponse> | LlmError;

export interface FakeProvider extends LlmProvider {
  readonly name: "fake";
  readonly requests: LlmRequest[];
}

export function createFakeProvider(
  script: FakeItem[] | ((req: LlmRequest) => FakeItem),
): FakeProvider {
  const queue = Array.isArray(script) ? [...script] : null;
  const requests: LlmRequest[] = [];
  return {
    name: "fake",
    live: false,
    requests,
    async complete(req) {
      requests.push(req);
      const item = queue ? queue.shift() : (script as (r: LlmRequest) => FakeItem)(req);
      if (item === undefined) throw new Error(`fake script exhausted at call ${requests.length}`);
      if (item instanceof LlmError) throw item;
      const partial = typeof item === "string" ? { text: item } : item;
      return {
        text: "",
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        model: req.model,
        latencyMs: 0,
        ...partial,
        provider: "fake",
      };
    },
  };
}
