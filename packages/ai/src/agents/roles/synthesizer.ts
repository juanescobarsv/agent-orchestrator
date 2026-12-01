import { z } from "zod";
import {
  analysisSchema,
  citationSchema,
  ExecutorError,
  type Handoff,
  type Report,
  type TaskInput,
} from "@orchestrator/shared";
import type { CorpusTemplate } from "../../corpus";
import { validateCitations, wrapUntrusted } from "../../guard";
import {
  CLAIM_ID,
  passagesCited,
  renderClaim,
  safeText,
  usableClaims,
  type UpstreamClaim,
} from "../inputs";
import type { RoleAgent } from "../execute";

const WITHHELD = "[withheld]";
const UNVERIFIED = "Owner-edited, citation unverified: ";
const citeKey = (c: { documentId: string; passageId: string; quote: string }) =>
  JSON.stringify([c.documentId, c.passageId, c.quote]);

const outputSchema = (allowed: ReadonlySet<string>) =>
  z.strictObject({
    title: z.string().min(1),
    summary: z.string().min(1),
    sections: z.array(
      z.strictObject({
        heading: z.string().min(1),
        body: z.string().min(1),
        citations: z
          .array(citationSchema)
          .min(1)
          .superRefine((cites, ctx) => {
            for (const c of cites) {
              if (!allowed.has(citeKey(c)))
                ctx.addIssue({
                  code: "custom",
                  message: `citation ${c.documentId}/${c.passageId} is not in the listed claims; cite only listed passages with the listed quote`,
                });
            }
          }),
      }),
    ),
  });

function openQuestions(claims: UpstreamClaim[], template: CorpusTemplate): Report["openQuestions"] {
  return claims.flatMap(({ claim, verdict }) => {
    const unverified =
      claim.provenance === "owner" &&
      validateCitations([claim], passagesCited(template, claim.citations)).valid.length === 0;
    if (verdict !== "contradicted" && !unverified) return [];
    const text = safeText(claim.text) ?? WITHHELD;
    return [{ text: unverified ? `${UNVERIFIED}${text}` : text, passages: claim.citations }];
  });
}

export const synthesizer: RoleAgent = {
  model: "sonnet",
  maxOutputTokens: 4000,
  prepare(input: TaskInput, nonce: string) {
    const analyses = input.deps.flatMap((d) => {
      if (d.role !== "analyst") return [];
      const parsed = analysisSchema.safeParse(d.payload);
      if (!parsed.success || !CLAIM_ID.test(d.key) || !CLAIM_ID.test(parsed.data.kind))
        throw new ExecutorError("invalid_output", null, `${d.key} has no valid analysis`);
      return [{ key: d.key, analysis: parsed.data }];
    });
    const referenced = new Set(
      analyses.flatMap((a) =>
        a.analysis.rows.flatMap((r) => r.cites.map((c) => `${c.taskKey}\u0000${c.claimId}`)),
      ),
    );
    const claims = usableClaims(
      input.deps,
      (u) =>
        referenced.has(`${u.taskKey}\u0000${u.claim.id}`) ||
        u.verdict === "contradicted" ||
        u.claim.provenance === "owner",
    );
    if (analyses.length === 0 || claims.length === 0)
      throw new ExecutorError("invalid_output", null, "synthesizer needs analyses and claims");
    const cites = claims.flatMap((u) => u.claim.citations);
    if (!cites.every((c) => CLAIM_ID.test(c.documentId) && CLAIM_ID.test(c.passageId)))
      throw new ExecutorError("invalid_output", null, "upstream citation has a malformed id");
    const allowed = new Set(cites.map(citeKey));
    const template = input.run.template as CorpusTemplate;
    const user = [
      ...analyses.flatMap((a) =>
        a.analysis.rows.map(
          (r, i) =>
            `analysis ${a.key} kind=${a.analysis.kind} cites ${r.cites.map((c) => `${c.taskKey}/${c.claimId}`).join(", ")}\n${wrapUntrusted("row", `${a.key}.${i}`, r.text, nonce)}`,
        ),
      ),
      ...claims.map(
        (u) =>
          `${renderClaim(u, nonce)}\n${u.claim.citations.map((c, i) => `citation documentId=${c.documentId} passageId=${c.passageId}\n${wrapUntrusted("quote", `${u.taskKey}.${u.claim.id}.${i}`.slice(0, 64), c.quote, nonce)}`).join("\n")}`,
      ),
    ].join("\n\n");
    return {
      user,
      schema: outputSchema(allowed),
      finalize(data: unknown): Handoff {
        const out = data as z.infer<ReturnType<typeof outputSchema>>;
        return {
          title: safeText(out.title) ?? WITHHELD,
          summary: safeText(out.summary) ?? WITHHELD,
          sections: out.sections.map((s) => ({
            ...s,
            heading: safeText(s.heading) ?? WITHHELD,
            body: safeText(s.body) ?? WITHHELD,
          })),
          openQuestions: openQuestions(claims, template),
        };
      },
    };
  },
};
