import { z } from "zod";
import { ROLES, type Role } from "./status";

const text = z.string().min(1);

export const TEMPLATES = ["market-analysis", "vendor-audit"] as const;
export const templateSchema = z.enum(TEMPLATES);
export type Template = z.infer<typeof templateSchema>;

export const citationSchema = z.strictObject({
  documentId: text,
  passageId: text,
  quote: text,
});
export type Citation = z.infer<typeof citationSchema>;

export const claimSchema = z.strictObject({
  id: text,
  text,
  citations: z.array(citationSchema).min(1),
  provenance: z.enum(["agent", "owner"]),
});

export const findingSchema = z.strictObject({
  claims: z.array(claimSchema),
  dropped: z.array(z.strictObject({ id: text, text, reason: text })),
  /** In-scope documents the researcher did not receive in full, because of the passage cap. */
  omittedDocuments: z.array(text).optional(),
});
export type Finding = z.infer<typeof findingSchema>;

export const criticVerdictSchema = z.strictObject({
  verdicts: z.array(
    z.strictObject({
      claimId: text,
      verdict: z.enum(["supported", "unsupported", "contradicted"]),
      rationale: text,
    }),
  ),
});
export type CriticVerdict = z.infer<typeof criticVerdictSchema>;

export const claimRefSchema = z.strictObject({ taskKey: text, claimId: text });

export const analysisSchema = z.strictObject({
  kind: text,
  rows: z.array(z.strictObject({ text, cites: z.array(claimRefSchema).min(1) })),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const reportSchema = z.strictObject({
  title: text,
  summary: text,
  sections: z.array(
    z.strictObject({ heading: text, body: text, citations: z.array(citationSchema) }),
  ),
  openQuestions: z.array(z.strictObject({ text, passages: z.array(citationSchema) })),
});
export type Report = z.infer<typeof reportSchema>;

export const planTaskSchema = z.strictObject({
  key: text,
  role: z.enum(ROLES),
  objective: text,
  scopeTags: z.array(text),
  analysisKind: text.optional(),
  dependsOn: z.array(text),
  tokenBudget: z.number().int().positive(),
});
export type PlanTask = z.infer<typeof planTaskSchema>;

export const planSchema = z.strictObject({
  source: z.enum(["model", "fallback"]),
  tasks: z.array(planTaskSchema).min(1),
});
export type Plan = z.infer<typeof planSchema>;

const handoffSchemas = {
  lead: planSchema,
  researcher: findingSchema,
  critic: criticVerdictSchema,
  analyst: analysisSchema,
  synthesizer: reportSchema,
} as const satisfies Record<Role, z.ZodType>;

export const handoffSchemaFor = <R extends Role>(role: R): (typeof handoffSchemas)[R] =>
  handoffSchemas[role];

export type Handoff = Plan | Finding | CriticVerdict | Analysis | Report;
