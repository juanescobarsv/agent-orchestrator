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
function allPassages(template: CorpusTemplate, keep: (tags: string[]) => boolean): Passage[] {
  return corpusOf(template)
    .documents.filter((d) => keep(d.tags))
    .flatMap((d) =>
      d.passages.map((p) => ({
        documentId: d.id,
        passageId: p.id,
        body: p.body.slice(0, PASSAGE_CAP_CHARS),
      })),
    );
}

export const passagesForScope = (template: CorpusTemplate, scopeTags: string[]): Passage[] =>
  allPassages(template, (tags) => tags.some((t) => scopeTags.includes(t))).slice(0, MAX_PASSAGES);

export function passagesCited(
  template: CorpusTemplate,
  cites: readonly { documentId: string; passageId: string }[],
): Passage[] {
  const wanted = new Set(cites.map((c) => JSON.stringify([c.documentId, c.passageId])));
  return allPassages(template, () => true).filter((p) =>
    wanted.has(JSON.stringify([p.documentId, p.passageId])),
  );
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
        used: false,
        verdicts: new Map(parsed.data.verdicts.map((v) => [v.claimId, v.verdict])),
      };
    });
  return findings.flatMap((f) => {
    const ids = f.claims.map((c) => c.id);
    const critic = verdictSets.find(
      (v) => !v.used && v.verdicts.size === ids.length && ids.every((id) => v.verdicts.has(id)),
    );
    if (critic) critic.used = true;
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
