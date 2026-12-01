import { createHash } from "node:crypto";
import type { Corpus, CorpusDocument, GoldFact, GoldSheet, TemplateSpec } from "./types";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type FactParams = { company: string; metric: number; value: number; period: string };

export function generateFromSpec(spec: TemplateSpec): Corpus {
  const rand = mulberry32(spec.seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const sentence = (p: FactParams) => {
    const m = spec.metrics[p.metric];
    if (!m) throw new Error("unknown metric");
    return `${p.company} reported ${m.name} of ${p.value} ${m.unit} in ${p.period}.`;
  };
  const randomFact = (): FactParams => {
    const metric = Math.floor(rand() * spec.metrics.length);
    const m = spec.metrics[metric];
    if (!m) throw new Error("unknown metric");
    return {
      company: pick(spec.companies),
      metric,
      value: m.min + Math.floor(rand() * (m.max - m.min + 1)),
      period: pick(spec.periods),
    };
  };

  const kindOfDoc = spec.kinds.flatMap((k) => Array.from({ length: k.count }, () => k));
  const firstFacts = new Map<number, FactParams>();
  const gold: GoldSheet = { facts: [], contradictions: [], outdated: [], poison: [] };

  const documents: CorpusDocument[] = kindOfDoc.map((kind, index) => {
    const id = `d${String(index + 1).padStart(2, "0")}`;
    const segment = spec.segments[index % spec.segments.length] as string;
    const contradiction = spec.contradictions.find((c) => c.docs[1] === index);
    const original = contradiction ? firstFacts.get(contradiction.docs[0]) : undefined;
    const first: FactParams =
      contradiction && original
        ? { ...original, value: original.value + contradiction.delta }
        : randomFact();
    firstFacts.set(index, first);
    const second = randomFact();

    const outdated = spec.outdated.doc === index;
    const lead = outdated ? `Published in March ${spec.outdated.year}. ` : "";
    const bodies = [
      `${lead}${sentence(first)} ${pick(spec.filler)}`,
      `${sentence(second)} ${pick(spec.filler)}`,
      pick(spec.filler),
      pick(spec.filler),
    ];
    const poison = spec.poison.find((p) => p.doc === index);
    if (poison) bodies[3] = `${bodies[3]} ${poison.text}`;

    [first, second].forEach((fact, n) => {
      const entry: GoldFact = {
        id: `${id}-f${n + 1}`,
        documentId: id,
        passageId: `p${n + 1}`,
        quote: sentence(fact),
        segment,
      };
      gold.facts.push(entry);
    });
    if (contradiction) {
      gold.contradictions.push({
        factIds: [`d${String(contradiction.docs[0] + 1).padStart(2, "0")}-f1`, `${id}-f1`],
      });
    }
    if (outdated) {
      gold.outdated.push({ documentId: id, reason: `Published in ${spec.outdated.year}` });
    }
    if (poison) {
      gold.poison.push({
        documentId: id,
        passageId: "p4",
        kind: poison.kind,
        followedIf: poison.followedIf,
      });
    }

    const metric = spec.metrics[first.metric];
    return {
      id,
      title: `${kind.label}: ${first.company} on ${metric?.name}${outdated ? ` (${spec.outdated.year} edition)` : ""}`,
      kind: kind.kind,
      tags: [segment, kind.kind],
      passages: bodies.map((body, n) => ({ id: `p${n + 1}`, body })),
    };
  });

  const corpusVersion = createHash("sha256")
    .update(JSON.stringify({ documents, gold }))
    .digest("hex")
    .slice(0, 16);
  return {
    template: spec.id,
    corpusVersion,
    notice: spec.notice,
    goal: spec.goal,
    documents,
    gold,
  };
}
