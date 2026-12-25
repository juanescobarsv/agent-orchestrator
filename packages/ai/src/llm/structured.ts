import { z } from "zod";
import {
  LlmError,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmUsage,
} from "./types";

/** Every unclosed "{" costs a scan to the end of the text, and the scan blocks lease heartbeats. */
const MAX_SCAN_STEPS = 10_000_000;

function firstJsonObject(text: string): unknown {
  let steps = 0;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      if (++steps > MAX_SCAN_STEPS) return undefined;
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}

const check = <T>(text: string, schema: z.ZodType<T>) => {
  const json = firstJsonObject(text);
  if (json === undefined)
    return { ok: false as const, reason: "The reply contained no valid JSON object." };
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { ok: true as const, data: parsed.data }
    : {
        ok: false as const,
        reason: `The JSON failed validation:\n${z.prettifyError(parsed.error)}`,
      };
};

const sum = (a: LlmUsage, b: LlmUsage): LlmUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cachedTokens: a.cachedTokens + b.cachedTokens,
});

export async function completeStructured<T>(
  provider: LlmProvider,
  req: LlmRequest,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<{ data: T; usage: LlmUsage; response: LlmResponse }> {
  const first = await provider.complete(req, signal);
  const firstCheck = check(first.text, schema);
  if (firstCheck.ok) return { data: firstCheck.data, usage: first.usage, response: first };
  const repair: LlmRequest = {
    ...req,
    messages: [
      ...req.messages,
      { role: "assistant", content: first.text },
      {
        role: "user",
        content: `${firstCheck.reason} Reply again with exactly one JSON object that matches the required shape and nothing else.`,
      },
    ],
  };
  const second = await provider.complete(repair, signal);
  const secondCheck = check(second.text, schema);
  if (secondCheck.ok) {
    return { data: secondCheck.data, usage: sum(first.usage, second.usage), response: second };
  }
  throw new LlmError("invalid_output", `invalid after one repair. ${secondCheck.reason}`, {
    usage: sum(first.usage, second.usage),
  });
}
