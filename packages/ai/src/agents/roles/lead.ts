import { z } from "zod";
import {
  ExecutorError,
  planTaskSchema,
  ROLES,
  validatePlan,
  type Handoff,
  type Plan,
  type PlanConstraints,
  type TaskInput,
} from "@orchestrator/shared";
import { corpusManifest, TEMPLATE_REGISTRY, type CorpusTemplate } from "../../corpus";
import { wrapUntrusted } from "../../guard";
import { CLAIM_ID, corpusOf } from "../inputs";
import { canonicalizeKeys } from "../plan-keys";
import type { RoleAgent } from "../execute";

export const LEAD_MIN_TASKS = 6;
export const LEAD_MAX_TASKS = 20;

/** The synthesizer reads every upstream claim, so its need grows with plan width (ADR-221). */
const synthesizerFloor = (reference: Plan) =>
  reference.tasks.find((t) => t.role === "synthesizer")?.tokenBudget ?? 0;

export const lead: RoleAgent = {
  model: "sonnet",
  maxOutputTokens: 4000,
  prepare(input: TaskInput, nonce: string) {
    if (input.task.key !== "plan")
      throw new ExecutorError("invalid_output", null, "only the task keyed plan may lead");
    const template = input.run.template as CorpusTemplate;
    const corpus = corpusOf(template);
    const manifest = corpusManifest(corpus);
    const reference = TEMPLATE_REGISTRY[template].plan();
    const constraints: PlanConstraints = {
      minTasks: LEAD_MIN_TASKS,
      maxTasks: LEAD_MAX_TASKS,
      roles: ROLES,
      scopeTags: [...new Set(manifest.flatMap((d) => d.tags))],
      runTokenBudget: reference.tasks.reduce((sum, t) => sum + t.tokenBudget, 0),
    };
    const schema = z
      .strictObject({
        tasks: z.array(
          planTaskSchema.extend({
            key: z.string().regex(CLAIM_ID),
            analysisKind: z.string().regex(CLAIM_ID).optional(),
          }),
        ),
      })
      .superRefine(({ tasks }, ctx) => {
        for (const i of validatePlan({ source: "model", tasks }, constraints))
          ctx.addIssue({ code: "custom", message: `${i.code}: ${i.message}` });
        const keysOf = (role: string) => tasks.filter((t) => t.role === role).map((t) => t.key);
        const upstream = [...keysOf("researcher"), ...keysOf("critic")];
        for (const t of tasks) {
          if (t.role === "synthesizer" && !upstream.every((k) => t.dependsOn.includes(k)))
            ctx.addIssue({
              code: "custom",
              message: `${t.key}: synthesizer must depend on every researcher and critic`,
            });
          if (t.role === "analyst" && !keysOf("researcher").some((k) => t.dependsOn.includes(k)))
            ctx.addIssue({
              code: "custom",
              message: `${t.key}: analyst must depend on at least one researcher`,
            });
          if (t.role === "lead" && t.key !== "plan")
            ctx.addIssue({
              code: "custom",
              message: `${t.key}: only the task keyed plan may be a lead`,
            });
        }
      });
    const docs = manifest.map(
      (d) =>
        `document ${d.id} tags=${d.tags.join(",")}\n${wrapUntrusted("title", d.id, d.title, nonce)}`,
    );
    const user = [
      `Goal:\n${wrapUntrusted("goal", "template", corpus.goal, nonce)}`,
      `Constraints:\n${JSON.stringify(constraints)}`,
      ...docs,
    ].join("\n\n");
    return {
      user,
      schema,
      finalize: (data: unknown): Handoff => ({
        source: "model",
        tasks: canonicalizeKeys((data as Plan).tasks).map((t) =>
          t.role === "synthesizer"
            ? { ...t, tokenBudget: Math.max(t.tokenBudget, synthesizerFloor(reference)) }
            : t,
        ),
      }),
      fallback: (): Handoff => reference,
    };
  },
};
