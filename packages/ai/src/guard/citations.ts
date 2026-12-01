import type { z } from "zod";
import type { claimSchema, Passage } from "@orchestrator/shared";

type Claim = z.infer<typeof claimSchema>;

export const MIN_QUOTE_CHARS = 8;

const key = (documentId: string, passageId: string) => JSON.stringify([documentId, passageId]);
const fold = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export function validateCitations(claims: readonly Claim[], passages: readonly Passage[]) {
  const bodies = new Map(passages.map((p) => [key(p.documentId, p.passageId), fold(p.body)]));
  const valid: Claim[] = [];
  const dropped: { id: string; text: string; reason: string }[] = [];
  for (const claim of claims) {
    let reason: string | null = null;
    for (const c of claim.citations) {
      const body = bodies.get(key(c.documentId, c.passageId));
      if (body === undefined) {
        reason = `citation ${c.documentId}/${c.passageId} is outside the input set`;
      } else if (fold(c.quote).length < MIN_QUOTE_CHARS) {
        reason = `quote shorter than ${MIN_QUOTE_CHARS} characters`;
      } else if (!body.includes(fold(c.quote))) {
        reason = `quote not found in ${c.documentId}/${c.passageId}`;
      }
      if (reason) break;
    }
    if (reason) dropped.push({ id: claim.id, text: claim.text, reason });
    else valid.push(claim);
  }
  return { valid, dropped };
}
