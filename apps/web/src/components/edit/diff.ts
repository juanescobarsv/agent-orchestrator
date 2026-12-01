export type FieldChange = { path: string; before: string | null; after: string | null };

const isContainer = (v: unknown): v is Record<string, unknown> | unknown[] =>
  typeof v === "object" && v !== null;

const show = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));

export function diffPayloads(before: unknown, after: unknown, path = ""): FieldChange[] {
  if (isContainer(before) && isContainer(after) && Array.isArray(before) === Array.isArray(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap((k) =>
      diffPayloads(
        (before as Record<string, unknown>)[k],
        (after as Record<string, unknown>)[k],
        path ? `${path}.${k}` : k,
      ),
    );
  }
  const a = show(before);
  const b = show(after);
  return a === b ? [] : [{ path, before: a, after: b }];
}
