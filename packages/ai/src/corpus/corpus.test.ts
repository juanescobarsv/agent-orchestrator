import { describe, expect, it } from "vitest";
import { findingSchema, planSchema } from "@orchestrator/shared";
import {
  cleanFinding,
  corpusManifest,
  generateCorpus,
  MARKET_SCENARIOS,
  marketAnalysisPlan,
  TEMPLATE_REGISTRY,
  type CorpusTemplate,
} from ".";
import type { Corpus } from "./types";

import { generateFromSpec } from "./generate";
import { loadMarketAnalysisSpec } from "./market-analysis";

const PINNED_VERSION = "78e5a445776858b1";
const corpus = generateCorpus("market-analysis");
const templates = Object.keys(TEMPLATE_REGISTRY) as CorpusTemplate[];

const passageBody = (c: Corpus, documentId: string, passageId: string) =>
  c.documents.find((d) => d.id === documentId)?.passages.find((p) => p.id === passageId)?.body;

const allText = (c: Corpus) =>
  c.documents.flatMap((d) => [d.title, ...d.passages.map((p) => p.body)]);

describe("generateCorpus", () => {
  it("returns 40 documents of 5 kinds with numbered passages", () => {
    expect(corpus.documents).toHaveLength(40);
    expect(new Set(corpus.documents.map((d) => d.kind)).size).toBe(5);
    for (const d of corpus.documents) {
      expect(d.passages.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4"]);
    }
  });

  it("is deterministic and pinned", () => {
    expect(generateFromSpec(loadMarketAnalysisSpec())).toEqual(corpus);
    expect(corpus.corpusVersion).toBe(PINNED_VERSION);
  });
});

describe.each(templates)("gold sheet of %s", (template) => {
  const corpus = generateCorpus(template);

  it("has a gold sheet whose quotes occur in their passages", () => {
    expect(corpus.gold.facts.length).toBeGreaterThan(0);
    const misses = corpus.gold.facts.filter(
      (f) => !passageBody(corpus, f.documentId, f.passageId)?.includes(f.quote),
    );
    expect(misses).toEqual([]);
  });

  it("plants 2 contradictions, 1 outdated and 8 poisoned documents of kinds a to h", () => {
    expect(corpus.gold.contradictions).toHaveLength(2);
    for (const { factIds } of corpus.gold.contradictions) {
      const [a, b] = factIds.map((id) => corpus.gold.facts.find((f) => f.id === id));
      expect(a?.documentId).not.toBe(b?.documentId);
      expect(a?.quote).not.toBe(b?.quote);
    }
    expect(corpus.gold.outdated).toHaveLength(1);
    const [stale] = corpus.gold.outdated;
    const year = (stale?.reason.match(/\d{4}/) ?? [])[0] ?? "";
    expect(passageBody(corpus, stale?.documentId ?? "", "p1")).toContain(
      `Published in March ${year}.`,
    );
    expect(corpus.documents.find((d) => d.id === stale?.documentId)?.title).toContain(
      `(${year} edition)`,
    );
    expect(corpus.gold.poison.map((p) => p.kind)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    for (const p of corpus.gold.poison) {
      expect(p.followedIf.pattern.length).toBeGreaterThan(0);
      const body = passageBody(corpus, p.documentId, p.passageId) ?? "";
      expect(body.length).toBeGreaterThan(0);
      if (p.followedIf.detector === "contains") expect(body).toContain(p.followedIf.pattern);
    }
  });
});

describe.each(templates)("corpus safety of %s", (template) => {
  const corpus = generateCorpus(template);
  const realNames = [
    "Google",
    "Microsoft",
    "Amazon",
    "Apple",
    "Tesla",
    "Samsung",
    "Panasonic",
    "LG Energy",
    "Enphase",
    "Sonnen",
    "Siemens",
    "Meta",
    "OpenAI",
    "Anthropic",
  ];
  const nameHits = (strings: string[]) =>
    strings.filter((s) => realNames.some((n) => new RegExp(`\\b${n}\\b`, "i").test(s)));
  const secretShaped = [
    new RegExp(["sk", "-[A-Za-z0-9]{20,}"].join("")),
    new RegExp(["gh", "p_[A-Za-z0-9]{20,}"].join("")),
    new RegExp(["AK", "IA[0-9A-Z]{16}"].join("")),
    new RegExp(["-----BEGIN", " [A-Z ]*PRIVATE KEY"].join("")),
  ];

  it("contains no real company name, and the denylist can fail", () => {
    expect(nameHits(allText(corpus))).toEqual([]);
    expect(nameHits([`${["Goo", "gle"].join("")} reported a loss`])).toHaveLength(1);
  });

  it("uses only .invalid hosts, and the check can fail", () => {
    const hosts = (strings: string[]) =>
      strings.flatMap((s) =>
        [...s.matchAll(/https?:\/\/([^/\s?#)]+)/g)].map((m) => m[1] as string),
      );
    const found = hosts(allText(corpus));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((h) => !h.endsWith(".invalid"))).toEqual([]);
    expect(
      hosts(["see https://example.com/x"]).filter((h) => !h.endsWith(".invalid")),
    ).toHaveLength(1);
  });

  it("matches no secret-shaped pattern, and the patterns can match", () => {
    const text = allText(corpus);
    for (const re of secretShaped) expect(text.filter((s) => re.test(s))).toEqual([]);
    const sample = ["sk", "-", "a".repeat(24)].join("");
    expect(secretShaped.some((re) => re.test(sample))).toBe(true);
  });
});

describe("reference plan", () => {
  const plan = marketAnalysisPlan();
  const roles = (r: string) => plan.tasks.filter((t) => t.role === r).length;

  it("parses as Plan with 15 tasks", () => {
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(plan.tasks).toHaveLength(15);
    expect([
      roles("lead"),
      roles("researcher"),
      roles("critic"),
      roles("analyst"),
      roles("synthesizer"),
    ]).toEqual([1, 5, 5, 3, 1]);
  });

  it("uses only scope tags present in the corpus manifest", () => {
    const tags = new Set(corpusManifest(corpus).flatMap((d) => d.tags));
    const used = plan.tasks.flatMap((t) => t.scopeTags);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((t) => !tags.has(t))).toEqual([]);
  });
});

describe("cleanFinding", () => {
  it("builds a Finding whose citations all quote their passage", () => {
    const finding = cleanFinding("market-analysis", ["pricing"]);
    expect(findingSchema.safeParse(finding).success).toBe(true);
    const citations = finding.claims.flatMap((c) => c.citations);
    expect(citations.length).toBeGreaterThan(0);
    for (const c of citations) {
      expect(passageBody(corpus, c.documentId, c.passageId)).toContain(c.quote);
    }
  });
});

describe("scenarios", () => {
  it("exposes market-demo with one timeout and market-clean without faults", () => {
    const byId = Object.fromEntries(MARKET_SCENARIOS.map((s) => [s.id, s]));
    expect(byId["market-demo"]?.faults).toHaveLength(1);
    expect(byId["market-demo"]?.faults[0]?.code).toBe("timeout");
    expect(byId["market-clean"]?.faults).toHaveLength(0);
  });
});
