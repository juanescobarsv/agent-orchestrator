import { z } from "zod";
import { claimRefSchema, ExecutorError, type Handoff, type TaskInput } from "@orchestrator/shared";
import { wrapUntrusted } from "../../guard";
import { CLAIM_ID, renderClaim, safeText, taskSpecSchema, usableClaims } from "../inputs";
import type { RoleAgent } from "../execute";

const specSchema = taskSpecSchema.extend({ analysisKind: z.string().regex(CLAIM_ID).optional() });

export const analyst: RoleAgent = {
  model: "sonnet",
  maxOutputTokens: 3000,
  prepare(input: TaskInput, nonce: string) {
    const parsed = specSchema.safeParse(input.task.spec);
    if (!parsed.success) throw new ExecutorError("invalid_output", null, "invalid analyst spec");
    const spec = parsed.data;
    const claims = usableClaims(input.deps);
    if (claims.length === 0)
      throw new ExecutorError("invalid_output", null, "analyst has no usable claims");
    const known = new Set(claims.map((u) => `${u.taskKey}\u0000${u.claim.id}`));
    const schema = z.strictObject({
      rows: z
        .array(z.strictObject({ text: z.string().min(1), cites: z.array(claimRefSchema).min(1) }))
        .superRefine((rows, ctx) => {
          for (const ref of rows.flatMap((r) => r.cites)) {
            if (!known.has(`${ref.taskKey}\u0000${ref.claimId}`))
              ctx.addIssue({
                code: "custom",
                message: `row cites unknown claim ${ref.taskKey}/${ref.claimId}; cite only listed claims`,
              });
          }
        }),
    });
    const user = [
      `Analysis kind: ${spec.analysisKind ?? "general"}`,
      `Objective:\n${wrapUntrusted("objective", "task", spec.objective, nonce)}`,
      ...claims.map((u) => renderClaim(u, nonce)),
    ].join("\n\n");
    return {
      user,
      schema,
      finalize(data: unknown): Handoff {
        const { rows } = data as z.infer<typeof schema>;
        const clean = rows.flatMap((r) => {
          const text = safeText(r.text);
          return text ? [{ ...r, text }] : [];
        });
        return { kind: spec.analysisKind ?? "general", rows: clean };
      },
    };
  },
};
