import { z } from "zod";
import {
  claimSchema,
  ExecutorError,
  type Finding,
  type Handoff,
  type TaskInput,
} from "@orchestrator/shared";
import type { CorpusTemplate } from "../../corpus";
import { validateCitations, wrapUntrusted } from "../../guard";
import { CLAIM_ID, renderPassage, safeText, selectPassages, taskSpecSchema } from "../inputs";
import type { RoleAgent } from "../execute";

const outputSchema = z.strictObject({
  claims: z
    .array(claimSchema.omit({ provenance: true }).extend({ id: z.string().regex(CLAIM_ID) }))
    .refine((claims) => new Set(claims.map((c) => c.id)).size === claims.length, {
      message: "claim ids must be unique",
    }),
});

export const researcher: RoleAgent = {
  model: "haiku",
  maxOutputTokens: 2000,
  prepare(input: TaskInput, nonce: string) {
    const parsed = taskSpecSchema.safeParse(input.task.spec);
    if (!parsed.success) throw new ExecutorError("invalid_output", null, "invalid researcher spec");
    const spec = parsed.data;
    const { passages, omittedDocuments } = selectPassages(
      input.run.template as CorpusTemplate,
      spec,
    );
    const user = [
      `Objective:\n${wrapUntrusted("objective", "task", spec.objective, nonce)}`,
      ...passages.map((p) => renderPassage(p, nonce)),
    ];
    return {
      user: user.join("\n\n"),
      schema: outputSchema,
      finalize(data: unknown): Handoff {
        const { claims } = data as z.infer<typeof outputSchema>;
        const clean = [];
        const dropped: Finding["dropped"] = [];
        for (const c of claims) {
          const text = safeText(c.text);
          if (text) clean.push({ ...c, text, provenance: "agent" as const });
          else
            dropped.push({
              id: c.id,
              text: c.text.slice(0, 200),
              reason: "text failed sanitization",
            });
        }
        const checked = validateCitations(clean, passages);
        return {
          claims: checked.valid,
          dropped: [...checked.dropped, ...dropped],
          ...(omittedDocuments.length ? { omittedDocuments } : {}),
        };
      },
    };
  },
};
