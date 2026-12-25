import { z } from "zod";
import { templateSchema, type Handoff } from "./handoffs";
import { ROLES, type ErrorCode } from "./status";

export const usageSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  model: z.string().min(1),
});
export type Usage = z.infer<typeof usageSchema>;

export const passageSchema = z.strictObject({
  documentId: z.string().min(1),
  passageId: z.string().min(1),
  body: z.string(),
});
export type Passage = z.infer<typeof passageSchema>;

export const taskInputSchema = z.strictObject({
  run: z.strictObject({
    id: z.string().min(1),
    template: templateSchema,
    corpusVersion: z.string().min(1),
    scenarioId: z.string().min(1),
  }),
  task: z.strictObject({
    key: z.string().min(1),
    role: z.enum(ROLES),
    spec: z.unknown(),
    tokenBudget: z.number().int().positive(),
    attemptNo: z.number().int().positive(),
  }),
  deps: z.array(
    z.strictObject({
      key: z.string().min(1),
      role: z.enum(ROLES),
      payload: z.unknown(),
      /** Critics only: the researcher whose claims the verdicts judge. */
      reviews: z.string().min(1).optional(),
    }),
  ),
  passages: z.array(passageSchema),
});
export type TaskInput = z.infer<typeof taskInputSchema>;

export type TaskOutput = { payload: Handoff; usage: Usage };

export type TaskExecutor = (input: TaskInput, signal: AbortSignal) => Promise<TaskOutput>;

export class ExecutorError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly usage: Usage | null = null,
    message: string = code,
    readonly injected: boolean = false,
  ) {
    super(message);
    this.name = "ExecutorError";
  }
}
