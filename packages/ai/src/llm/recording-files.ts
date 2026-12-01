import { z } from "zod";
import type { Recordings } from "./providers/replay";

const recordingSchema = z.strictObject({
  text: z.string(),
  usage: z.strictObject({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
  }),
  model: z.string().min(1),
  latencyMs: z.number().nonnegative(),
});

export const recordingFileSchema = z.strictObject({
  meta: z.strictObject({
    scenarioId: z.string().min(1),
    edit: z.string().min(1).nullable(),
    provider: z.literal("claude-cli"),
    models: z.array(z.string().min(1)).min(1),
    date: z.iso.date(),
  }),
  recordings: z.record(z.string(), recordingSchema),
});
export type RecordingFile = z.infer<typeof recordingFileSchema>;

/** Merges parsed files; a key present in two files must hold the same response. */
export function mergeRecordings(files: readonly RecordingFile[]): Recordings {
  const merged: Record<string, Recordings[string]> = {};
  for (const file of files) {
    for (const [key, value] of Object.entries(file.recordings)) {
      const seen = merged[key];
      if (seen && JSON.stringify(seen) !== JSON.stringify(value)) {
        throw new Error(`recording ${key} differs between files`);
      }
      merged[key] = value;
    }
  }
  return merged;
}

export const latestRecordingDate = (files: readonly RecordingFile[]): string | null =>
  files
    .map((f) => f.meta.date)
    .sort()
    .at(-1) ?? null;
