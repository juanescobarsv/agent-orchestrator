// @vitest-environment node
import { marketAnalysisPlan, vendorAuditPlan } from "@orchestrator/ai";
import { describe, expect, it } from "vitest";
import { layoutDag, NODE_H, NODE_W } from "./dag-layout";

const plans = { "market-analysis": marketAnalysisPlan(), "vendor-audit": vendorAuditPlan() };

describe.each(Object.entries(plans))("layoutDag %s", (_name, plan) => {
  const layout = layoutDag(plan.tasks);

  it("places every task", () => {
    expect(layout.nodes).toHaveLength(plan.tasks.length);
    expect(plan.tasks.length).toBeGreaterThan(5);
  });

  it("overlaps no two nodes", () => {
    for (const a of layout.nodes) {
      for (const b of layout.nodes) {
        if (a.key === b.key) continue;
        const apart =
          a.x + NODE_W <= b.x || b.x + NODE_W <= a.x || a.y + NODE_H <= b.y || b.y + NODE_H <= a.y;
        expect(apart, `${a.key} vs ${b.key}`).toBe(true);
      }
    }
  });

  it("runs every edge left to right", () => {
    const deps = plan.tasks.reduce((n, t) => n + t.dependsOn.length, 0);
    expect(layout.edges).toHaveLength(deps);
    for (const e of layout.edges) expect(e.x2).toBeGreaterThan(e.x1);
  });

  it("fits the canvas", () => {
    for (const n of layout.nodes) {
      expect(n.x + NODE_W).toBeLessThanOrEqual(layout.width);
      expect(n.y + NODE_H).toBeLessThanOrEqual(layout.height);
    }
  });
});
