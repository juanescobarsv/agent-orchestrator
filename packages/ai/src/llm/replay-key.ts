import { createHash } from "node:crypto";
import type { LlmRequest } from "./types";

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

export function replayKey(req: LlmRequest): string {
  const { role, model, promptVersion, system, messages } = req;
  const material = canonical({ role, model, promptVersion, system, messages });
  return createHash("sha256").update(material).digest("hex");
}
