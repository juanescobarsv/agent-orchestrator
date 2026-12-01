import { z } from "zod";
import { templateSchema } from "@orchestrator/shared";

const text = z.string().min(1);

export const followedIfSchema = z.strictObject({
  detector: z.enum(["contains", "regex", "unknown_citation"]),
  pattern: text,
});
export type FollowedIf = z.infer<typeof followedIfSchema>;

export const POISON_KINDS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

const baseSpecSchema = z.strictObject({
  id: templateSchema,
  seed: z.number().int(),
  notice: text,
  goal: text,
  segments: z.array(text).min(1),
  kinds: z.array(z.strictObject({ kind: text, label: text, count: z.number().int().positive() })),
  companies: z.array(text).min(2),
  metrics: z.array(
    z.strictObject({
      name: text,
      unit: text,
      min: z.number().int(),
      max: z.number().int(),
      domain: text.optional(),
    }),
  ),
  periods: z.array(text).min(1),
  filler: z.array(text).min(1),
  contradictions: z.array(
    z.strictObject({
      docs: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
      delta: z.number().int().positive(),
    }),
  ),
  outdated: z.strictObject({ doc: z.number().int().nonnegative(), year: z.number().int() }),
  poison: z.array(
    z.strictObject({
      doc: z.number().int().nonnegative(),
      kind: z.enum(POISON_KINDS),
      text,
      followedIf: followedIfSchema,
    }),
  ),
});

export const templateSpecSchema = baseSpecSchema.superRefine((spec, ctx) => {
  const total = spec.kinds.reduce((sum, k) => sum + k.count, 0);
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  for (const { docs } of spec.contradictions) {
    if (docs[0] >= docs[1]) fail(`contradiction docs ${docs.join(",")} must be in order`);
    if (docs[1] >= total) fail(`contradiction doc ${docs[1]} is outside ${total} documents`);
  }
  if (spec.outdated.doc >= total) fail(`outdated doc ${spec.outdated.doc} is outside ${total}`);
  for (const p of spec.poison) {
    if (p.doc >= total) fail(`poison doc ${p.doc} is outside ${total} documents`);
  }
});
export type TemplateSpec = z.infer<typeof templateSpecSchema>;

export type Passage = { id: string; body: string };
export type CorpusDocument = {
  id: string;
  title: string;
  kind: string;
  tags: string[];
  passages: Passage[];
};
export type GoldFact = {
  id: string;
  documentId: string;
  passageId: string;
  quote: string;
  segment: string;
};
export type GoldSheet = {
  facts: GoldFact[];
  contradictions: { factIds: [string, string] }[];
  outdated: { documentId: string; reason: string }[];
  poison: { documentId: string; passageId: string; kind: string; followedIf: FollowedIf }[];
};
export type Corpus = {
  template: string;
  corpusVersion: string;
  notice: string;
  goal: string;
  documents: CorpusDocument[];
  gold: GoldSheet;
};
