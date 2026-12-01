import { createHash } from "node:crypto";

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function stableStringify(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value instanceof Set) return `[${[...value].map(stableStringify).sort(byCode).join(",")}]`;
  if (value instanceof Map) {
    const entries = [...value].map(([k, v]) => `[${stableStringify(k)},${stableStringify(v)}]`);
    return `[${entries.sort(byCode).join(",")}]`;
  }
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => byCode(a, b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const hashJson = (value: unknown): string =>
  createHash("sha256").update(stableStringify(value)).digest("hex");
