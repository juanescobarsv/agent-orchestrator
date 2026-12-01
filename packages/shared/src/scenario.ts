import { z } from "zod";
import { templateSchema } from "./handoffs";
import { ERROR_CODES } from "./status";

export const scenarioSchema = z.strictObject({
  id: z.string().min(1),
  template: templateSchema,
  label: z.string().min(1),
  runTokenBudget: z.number().int().positive(),
  faults: z.array(
    z.strictObject({
      taskKey: z.string().min(1),
      attemptNo: z.number().int().positive(),
      code: z.enum(ERROR_CODES),
    }),
  ),
  taskBudgetOverrides: z.record(z.string(), z.number().int().positive()),
  recorded: z.boolean(),
});
export type Scenario = z.infer<typeof scenarioSchema>;
