import { handoffSchemaFor, type Citation, type Role } from "@orchestrator/shared";

export const passageKey = (c: Pick<Citation, "documentId" | "passageId">): string =>
  `${c.documentId}/${c.passageId}`;

export function citationsOf(role: Role, payload: unknown): Citation[] {
  const parsed = handoffSchemaFor(role).safeParse(payload);
  if (!parsed.success) return [];
  const data = parsed.data;
  if (role === "researcher" && "claims" in data) return data.claims.flatMap((c) => c.citations);
  if (role === "synthesizer" && "sections" in data) {
    return [
      ...data.sections.flatMap((s) => s.citations),
      ...data.openQuestions.flatMap((q) => q.passages),
    ];
  }
  return [];
}
