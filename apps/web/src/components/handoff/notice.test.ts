import { TEMPLATE_REGISTRY } from "@orchestrator/ai";
import { describe, expect, it } from "vitest";
import { FALLBACK_NOTICE, templateNotice } from "./notice";

const templates = Object.keys(TEMPLATE_REGISTRY);

describe("templateNotice", () => {
  it("has at least one template to check", () => {
    expect(templates.length).toBeGreaterThan(0);
  });

  it.each(templates)("uses the spec notice for %s", (template) => {
    const notice = templateNotice(template);
    expect(notice).not.toBe(FALLBACK_NOTICE);
    expect(notice).toBe(
      (TEMPLATE_REGISTRY as Record<string, { spec: () => { notice: string } }>)[template]?.spec()
        .notice,
    );
  });

  it("falls back for a template that is not registered", () => {
    expect(templateNotice("unknown-template")).toBe(FALLBACK_NOTICE);
  });

  it("falls back when the spec fails to load", () => {
    const failing = {
      broken: {
        spec: () => {
          throw new Error("spec failed");
        },
      },
    };
    expect(templateNotice("broken", failing)).toBe(FALLBACK_NOTICE);
  });

  it("names the fallback as synthetic data", () => {
    expect(FALLBACK_NOTICE).toMatch(/^Synthetic data\. Every name/);
  });
});
