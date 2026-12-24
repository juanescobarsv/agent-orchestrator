import { describe, expect, it } from "vitest";
import { corpusOf, namedDocuments, selectPassages } from "../agents/inputs";
import { TEMPLATE_REGISTRY, type CorpusTemplate } from "../corpus";
import { loadRecordings, recordingDate, RECORDING_FILES } from "./recordings";
import { latestRecordingDate, mergeRecordings, type RecordingFile } from "./recording-files";

type Task = { key: string; role: string; objective: string; scopeTags: string[] };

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
];
const nameHits = (text: string) =>
  realNames.filter((n) => new RegExp(`\\b${n}\\b`, "i").test(text));
const secretShaped = [
  new RegExp(["sk", "-[A-Za-z0-9]{20,}"].join("")),
  new RegExp(["gh", "p_[A-Za-z0-9]{20,}"].join("")),
  new RegExp(["AK", "IA[0-9A-Z]{16}"].join("")),
  new RegExp(["-----BEGIN", " [A-Z ]*PRIVATE KEY"].join("")),
];
const hostsOf = (text: string) =>
  [...text.matchAll(/https?:\/\/([^/\s?#)"\\]+)/g)].map((m) => m[1] as string);

const file = (over: Partial<RecordingFile["meta"]>, key: string, text: string): RecordingFile => ({
  meta: {
    scenarioId: "s",
    edit: null,
    provider: "claude-cli",
    models: ["m"],
    date: "2026-01-01",
    ...over,
  },
  recordings: {
    [key]: {
      text,
      usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 },
      model: "m",
      latencyMs: 1,
    },
  },
});

describe("recording files", () => {
  it("cover the three recorded scenarios and both market edit branches", () => {
    expect(RECORDING_FILES.map((f) => `${f.meta.scenarioId}:${f.meta.edit}`).sort()).toEqual([
      "market-demo:drop-last-claim",
      "market-demo:null",
      "market-demo:qualify-first-claim",
      "vendor-budget-stop:null",
      "vendor-demo:null",
    ]);
  });

  it("name provider, model and date in every file", () => {
    for (const f of RECORDING_FILES) {
      expect(f.meta.provider).toBe("claude-cli");
      expect(f.meta.models.length).toBeGreaterThan(0);
      expect(f.meta.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.keys(f.recordings).length).toBeGreaterThan(0);
    }
    expect(recordingDate()).toBe(
      RECORDING_FILES.map((f) => f.meta.date)
        .sort()
        .at(-1),
    );
  });

  it("send every document a recorded plan assigns to its researcher", () => {
    let assigned = 0;
    const missed = RECORDING_FILES.filter((f) => f.meta.edit === null).flatMap((f) => {
      const template = Object.entries(TEMPLATE_REGISTRY).find(([, t]) =>
        t.scenarios.some((s) => s.id === f.meta.scenarioId),
      )?.[0] as CorpusTemplate;
      const { documents } = corpusOf(template);
      const plans = Object.values(f.recordings).flatMap(({ text }) => {
        const tasks = /^\s*(?:```json)?\s*(\{"tasks"[\s\S]*\})/.exec(text)?.[1];
        return tasks ? [JSON.parse(tasks) as { tasks: Task[] }] : [];
      });
      expect(plans.length, f.meta.scenarioId).toBeGreaterThan(0);
      return plans
        .flatMap((p) => p.tasks)
        .filter((t) => t.role === "researcher")
        .flatMap((t) => {
          const sent = selectPassages(template, t).passages.map((p) => p.passageId);
          const named = namedDocuments(
            t.objective,
            documents.map((d) => d.id),
          );
          assigned += named.size;
          return documents
            .filter((d) => named.has(d.id) && !d.passages.every((p) => sent.includes(p.id)))
            .map((d) => `${f.meta.scenarioId} ${t.key} ${d.id}`);
        });
    });
    expect(assigned).toBeGreaterThan(60);
    expect(missed).toEqual([]);
  });

  it("hold no secret-shaped string, no real company name and only .invalid hosts", () => {
    const text = RECORDING_FILES.flatMap((f) =>
      Object.values(f.recordings).map((r) => r.text),
    ).join("\n");
    for (const pattern of secretShaped) expect(text).not.toMatch(pattern);
    expect(nameHits(text)).toEqual([]);
    expect(hostsOf(text).filter((h) => !h.endsWith(".invalid"))).toEqual([]);
  });

  it("make the scans able to fail", () => {
    expect(nameHits(`${["Goo", "gle"].join("")} reported a loss`)).toHaveLength(1);
    expect(
      hostsOf("see https://example.com/x").filter((h) => !h.endsWith(".invalid")),
    ).toHaveLength(1);
    const planted = `${["sk", "-"].join("")}${"a".repeat(24)}`;
    expect(secretShaped.some((p) => p.test(planted))).toBe(true);
  });

  it("merge into one table and reject a key with two different responses", () => {
    expect(Object.keys(loadRecordings()).length).toBeGreaterThanOrEqual(
      Math.max(...RECORDING_FILES.map((f) => Object.keys(f.recordings).length)),
    );
    expect(() => mergeRecordings([file({}, "k", "a"), file({ edit: "x" }, "k", "b")])).toThrow(
      /differs/,
    );
    expect(mergeRecordings([file({}, "k", "a"), file({ edit: "x" }, "k", "a")])).toHaveProperty(
      "k",
    );
    expect(latestRecordingDate([])).toBeNull();
  });
});
