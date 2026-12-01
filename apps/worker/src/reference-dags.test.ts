import { marketAnalysisPlan, vendorAuditPlan } from "@orchestrator/ai";
import type { Plan } from "@orchestrator/shared";
import { describe, expect, it } from "vitest";
import fixture from "../../../packages/engine/src/testing/reference-dags.json";

const dag = (plan: Plan) =>
  plan.tasks
    .filter((t) => t.key !== "plan")
    .map((t) => ({
      key: t.key,
      role: t.role,
      dependsOn: t.dependsOn.filter((d) => d !== "plan"),
    }));

describe("engine reference DAG fixture", () => {
  it("matches the reference plans", () => {
    expect(fixture["market-analysis"]).toEqual(dag(marketAnalysisPlan()));
    expect(fixture["vendor-audit"]).toEqual(dag(vendorAuditPlan()));
  });
});
