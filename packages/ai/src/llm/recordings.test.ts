import { describe, expect, it } from "vitest";
import { loadRecordings, recordingDate, RECORDING_FILES } from "./recordings";
import { latestRecordingDate, mergeRecordings, type RecordingFile } from "./recording-files";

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
