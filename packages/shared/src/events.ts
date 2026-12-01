import { z } from "zod";
import { EVENT_TYPES } from "./status";

export const eventSchema = z.strictObject({
  runId: z.uuid(),
  seq: z.number().int().positive(),
  taskId: z.uuid().nullable(),
  attemptId: z.uuid().nullable(),
  type: z.enum(EVENT_TYPES),
  payload: z.record(z.string(), z.unknown()),
  at: z.coerce.date(),
});
export type RunEvent = z.infer<typeof eventSchema>;
