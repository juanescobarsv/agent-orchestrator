import { z } from "zod";
import type { Passage } from "@orchestrator/shared";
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

const corpora = new Map<CorpusTemplate, ReturnType<typeof generateCorpus>>();
function allPassages(template: CorpusTemplate, keep: (tags: string[]) => boolean): Passage[] {
  let corpus = corpora.get(template);
  if (!corpus) corpora.set(template, (corpus = generateCorpus(template)));
  return corpus.documents
    .filter((d) => keep(d.tags))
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
