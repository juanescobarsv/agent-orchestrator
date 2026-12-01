import {
  criticVerdictSchema,
  ExecutorError,
  findingSchema,
  type Handoff,
  type TaskInput,
} from "@orchestrator/shared";
import type { CorpusTemplate } from "../../corpus";
import { wrapUntrusted } from "../../guard";
import { CLAIM_ID, passagesCited, renderPassage, safeText } from "../inputs";
import type { RoleAgent } from "../execute";

export const critic: RoleAgent = {
  model: "sonnet",
  maxOutputTokens: 2000,
  prepare(input: TaskInput, nonce: string) {
    const dep = input.deps.find((d) => d.role === "researcher");
    const parsed = findingSchema.safeParse(dep?.payload);
    if (!parsed.success)
      throw new ExecutorError("invalid_output", null, "critic needs one valid researcher finding");
    const { claims } = parsed.data;
    const ids = claims.map((c) => c.id);
    if (!ids.every((id) => CLAIM_ID.test(id)))
      throw new ExecutorError(
        "invalid_output",
        null,
        "researcher finding has a malformed claim id",
      );
    const passages = passagesCited(
      input.run.template as CorpusTemplate,
      claims.flatMap((c) => c.citations),
    );
    const schema = criticVerdictSchema.superRefine((v, ctx) => {
      const got = v.verdicts.map((x) => x.claimId);
      const missing = ids.filter((id) => !got.includes(id));
      const extra = got.filter((id, i) => !ids.includes(id) || got.indexOf(id) !== i);
      if (missing.length || extra.length) {
        ctx.addIssue({
          code: "custom",
          message: `expected exactly one verdict per claim ID. Missing: [${missing.join(", ")}]. Extra or repeated: [${extra.join(", ")}].`,
        });
      }
    });
    const user = [
      ...claims.map(
        (c) =>
          `claim id=${c.id} cites ${c.citations.map((x) => `${x.documentId}.${x.passageId}`).join(", ")}\n${wrapUntrusted("claim", c.id, c.text, nonce)}`,
      ),
      ...passages.map((p) => renderPassage(p, nonce)),
    ].join("\n\n");
    return {
      user,
      schema,
      ...(claims.length === 0 ? { empty: { verdicts: [] } } : {}),
      finalize(data: unknown): Handoff {
        const { verdicts } = data as {
          verdicts: {
            claimId: string;
            verdict: "supported" | "unsupported" | "contradicted";
            rationale: string;
          }[];
        };
        return {
          verdicts: verdicts.map((v) => ({
            ...v,
            rationale: safeText(v.rationale) || "rationale withheld",
          })),
        };
      },
    };
  },
};
