import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  ROLES,
  analysisSchema,
  citationSchema,
  criticVerdictSchema,
  findingSchema,
  handoffSchemaFor,
  planSchema,
  reportSchema,
} from "./index";

const citation = { documentId: "doc-1", passageId: "p-1", quote: "synthetic quote" };
const claim = { id: "c1", text: "A claim", citations: [citation], provenance: "agent" };
const planTask = (key: string, role: string) => ({
  key,
  role,
  objective: "do the thing",
  scopeTags: ["pricing"],
  dependsOn: [],
  tokenBudget: 1000,
});

const cases: [string, z.ZodType, unknown, unknown][] = [
  ["Citation", citationSchema, citation, { ...citation, quote: "" }],
  [
    "Finding",
    findingSchema,
    { claims: [claim], dropped: [] },
    { claims: [{ ...claim, citations: [] }], dropped: [] },
  ],
  [
    "CriticVerdict",
    criticVerdictSchema,
    { verdicts: [{ claimId: "c1", verdict: "supported", rationale: "quote matches" }] },
    { verdicts: [{ claimId: "c1", verdict: "maybe", rationale: "x" }] },
  ],
  [
    "Analysis",
    analysisSchema,
    { kind: "comparison", rows: [{ text: "row", cites: [{ taskKey: "r1", claimId: "c1" }] }] },
    { kind: "comparison", rows: [{ text: "row", cites: [] }] },
  ],
  [
    "Report",
    reportSchema,
    {
      title: "T",
      summary: "S",
      sections: [{ heading: "H", body: "B", citations: [citation] }],
      openQuestions: [{ text: "Q", passages: [citation, citation] }],
    },
    { title: "T", summary: "S", sections: [] },
  ],
  [
    "Plan",
    planSchema,
    { source: "model", tasks: [planTask("plan", "lead"), planTask("r1", "researcher")] },
    { source: "model", tasks: [] },
  ],
];

describe.each(cases)("%s schema", (_name, schema, valid, invalid) => {
  it("accepts a valid fixture", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });
  it("rejects an invalid fixture", () => {
    expect(schema.safeParse(invalid).success).toBe(false);
  });
  it("rejects unknown keys", () => {
    expect(schema.safeParse({ ...(valid as object), extra: 1 }).success).toBe(false);
  });
});

describe("Plan", () => {
  it("accepts the plan task as a lead entry", () => {
    const plan = planSchema.parse({ source: "fallback", tasks: [planTask("plan", "lead")] });
    expect(plan.tasks[0]).toMatchObject({ key: "plan", role: "lead" });
  });
  it("rejects an unknown role", () => {
    expect(planSchema.safeParse({ source: "model", tasks: [planTask("x", "admin")] }).success).toBe(
      false,
    );
  });
});

describe("handoffSchemaFor", () => {
  it("covers all five roles with distinct schemas", () => {
    expect(ROLES).toHaveLength(5);
    const schemas = new Set(ROLES.map((role) => handoffSchemaFor(role)));
    expect(schemas.size).toBe(5);
  });
  it("routes each role to its schema", () => {
    expect(handoffSchemaFor("lead")).toBe(planSchema);
    expect(handoffSchemaFor("researcher")).toBe(findingSchema);
    expect(handoffSchemaFor("critic")).toBe(criticVerdictSchema);
    expect(handoffSchemaFor("analyst")).toBe(analysisSchema);
    expect(handoffSchemaFor("synthesizer")).toBe(reportSchema);
  });
});
