import { z } from "zod";
import {
  criticVerdictSchema,
  ExecutorError,
  findingSchema,
  type Finding,
  type Passage,
  type TaskInput,
} from "@orchestrator/shared";
import { generateCorpus, type CorpusTemplate } from "../corpus";
import { sanitizeMarkdown, wrapUntrusted } from "../guard";

export const PASSAGE_CAP_CHARS = 1200;
export const MAX_PASSAGES = 40;
export const TEXT_CAP_CHARS = 2000;
export const CLAIM_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

export const taskSpecSchema = z.object({
  objective: z.string().min(1),
  scopeTags: z.array(z.string()),
});

type Claim = Finding["claims"][number];

const corpora = new Map<CorpusTemplate, ReturnType<typeof generateCorpus>>();
export function corpusOf(template: CorpusTemplate) {
  let corpus = corpora.get(template);
  if (!corpus) corpora.set(template, (corpus = generateCorpus(template)));
  return corpus;
}
type CorpusDocument = ReturnType<typeof generateCorpus>["documents"][number];
const passagesOf = (d: CorpusDocument): Passage[] =>
  d.passages.map((p) => ({
    documentId: d.id,
    passageId: p.id,
    body: p.body.slice(0, PASSAGE_CAP_CHARS),
  }));

const DOCUMENT_REF =
  /\bd(\d{1,6})\b(?:\s?[-\u2013]\s?d?(\d{1,6})\b|\s(?:to|through)\sd(\d{1,6})\b)?/gi;

/** Documents an objective names by id or range, such as "d20-d23 and d28". */
export function namedDocuments(objective: string, ids: readonly string[]): Set<string> {
  const ranges = [...objective.matchAll(DOCUMENT_REF)].map((m) => {
    const from = Number(m[1]);
    return [from, Number(m[2] ?? m[3] ?? from)] as const;
  });
  return new Set(
    ids.filter((id) => {
      const n = Number(/^d(\d+)$/.exec(id)?.[1] ?? NaN);
      return ranges.some(([from, to]) => n >= from && n <= to);
    }),
  );
}

export interface PassageSelection {
  passages: Passage[];
  /** Documents in scope that lost at least one passage to MAX_PASSAGES. */
  omittedDocuments: string[];
}

/**
 * Passages for one researcher task (ADR-227). Documents named in the objective are never cut. Tag
 * matches fill the rest of MAX_PASSAGES, most matching tags first. Output is in corpus order.
 */
export function selectPassages(
  template: CorpusTemplate,
  spec: z.infer<typeof taskSpecSchema>,
): PassageSelection {
  const { documents } = corpusOf(template);
  const named = namedDocuments(
    spec.objective,
    documents.map((d) => d.id),
  );
  const matches = (d: CorpusDocument) => d.tags.filter((t) => spec.scopeTags.includes(t)).length;
  const kept = new Map<string, Passage[]>();
  for (const d of documents) if (named.has(d.id)) kept.set(d.id, passagesOf(d));
  let room = MAX_PASSAGES - [...kept.values()].flat().length;
  const omittedDocuments: string[] = [];
  const tagged = documents
    .filter((d) => !named.has(d.id) && matches(d) > 0)
    .sort((a, b) => matches(b) - matches(a));
  for (const d of tagged) {
    const all = passagesOf(d);
    const fit = all.slice(0, Math.max(0, room));
    if (fit.length < all.length) omittedDocuments.push(d.id);
    kept.set(d.id, fit);
    room -= fit.length;
  }
  return {
    passages: documents.flatMap((d) => kept.get(d.id) ?? []),
    omittedDocuments: omittedDocuments.sort(),
  };
}

export function passagesCited(
  template: CorpusTemplate,
  cites: readonly { documentId: string; passageId: string }[],
): Passage[] {
  const wanted = new Set(cites.map((c) => JSON.stringify([c.documentId, c.passageId])));
  return corpusOf(template)
    .documents.flatMap(passagesOf)
    .filter((p) => wanted.has(JSON.stringify([p.documentId, p.passageId])));
}

export const renderPassage = (p: Passage, nonce: string) =>
  `documentId=${p.documentId} passageId=${p.passageId}\n${wrapUntrusted("passage", `${p.documentId}.${p.passageId}`, p.body, nonce)}`;

export function safeText(text: string): string | null {
  try {
    return sanitizeMarkdown(text.slice(0, TEXT_CAP_CHARS));
  } catch {
    return null;
  }
}

export const MAX_UPSTREAM_CLAIMS = 60;

export type Verdict = "supported" | "unsupported" | "contradicted";
export interface UpstreamClaim {
  taskKey: string;
  claim: Claim;
  verdict: Verdict | null;
}

const invalid = (message: string) => new ExecutorError("invalid_output", null, message);

/**
 * Pairs each claim with its own critic's verdict. Claim ids repeat across researchers, so the link
 * is the critic's `reviews` key (ADR-229). A finding whose critic is not a dependency gets none.
 */
export function upstreamClaims(deps: TaskInput["deps"]): UpstreamClaim[] {
  const findings = deps
    .filter((d) => d.role === "researcher")
    .map((d) => {
      const parsed = findingSchema.safeParse(d.payload);
      if (!parsed.success) throw invalid(`${d.key} has no valid finding`);
      if (!CLAIM_ID.test(d.key) || !parsed.data.claims.every((c) => CLAIM_ID.test(c.id)))
        throw invalid(`${d.key} has a malformed task key or claim id`);
      return { key: d.key, claims: parsed.data.claims };
    });
  const verdictSets = deps
    .filter((d) => d.role === "critic")
    .map((d) => {
      const parsed = criticVerdictSchema.safeParse(d.payload);
      if (!parsed.success) throw invalid(`${d.key} has no valid verdicts`);
      return {
        reviews: d.reviews,
        verdicts: new Map(parsed.data.verdicts.map((v) => [v.claimId, v.verdict])),
      };
    });
  return findings.flatMap((f) => {
    const ids = f.claims.map((c) => c.id);
    const critic = verdictSets.find(
      (v) =>
        v.reviews === f.key &&
        v.verdicts.size === ids.length &&
        ids.every((id) => v.verdicts.has(id)),
    );
    return f.claims.map((claim) => ({
      taskKey: f.key,
      claim,
      verdict: critic?.verdicts.get(claim.id) ?? null,
    }));
  });
}

export function usableClaims(
  deps: TaskInput["deps"],
  keep: (u: UpstreamClaim) => boolean = () => true,
): UpstreamClaim[] {
  return upstreamClaims(deps)
    .filter(
      (u) =>
        (u.verdict === "supported" ||
          u.verdict === "contradicted" ||
          u.claim.provenance === "owner") &&
        keep(u),
    )
    .slice(0, MAX_UPSTREAM_CLAIMS);
}

export const renderClaim = (u: UpstreamClaim, nonce: string) =>
  `claim taskKey=${u.taskKey} claimId=${u.claim.id} verdict=${u.verdict ?? "none"} provenance=${u.claim.provenance} cites ${u.claim.citations.map((c) => `${c.documentId}.${c.passageId}`).join(", ")}\n${wrapUntrusted("claim", `${u.taskKey}.${u.claim.id}`, u.claim.text, nonce)}`;
