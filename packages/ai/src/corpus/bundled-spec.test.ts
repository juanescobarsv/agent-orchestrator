import { describe, expect, it, vi } from "vitest";

vi.mock("node:fs", () => ({
  readFileSync: () => {
    throw new Error("fs unavailable in a bundled runtime");
  },
}));

describe("template specs without filesystem access", () => {
  it("loads the market-analysis spec", async () => {
    const { loadMarketAnalysisSpec } = await import("./market-analysis");
    expect(loadMarketAnalysisSpec().notice).toBeTruthy();
  });

  it("loads the vendor-audit spec", async () => {
    const { loadVendorAuditSpec } = await import("./vendor-audit");
    expect(loadVendorAuditSpec().notice).toBeTruthy();
  });
});
