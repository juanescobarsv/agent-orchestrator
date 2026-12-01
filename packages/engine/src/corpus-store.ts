import { documents, passages } from "./db/schema";
import { withTx, type Db } from "./db/client";

export type CorpusInput = {
  template: string;
  corpusVersion: string;
  documents: {
    id: string;
    title: string;
    kind: string;
    tags: string[];
    passages: { id: string; body: string }[];
  }[];
};

export async function seedCorpus(
  db: Db,
  corpus: CorpusInput,
): Promise<{ documents: number; passages: number }> {
  const { corpusVersion, template } = corpus;
  return withTx(db, async (tx) => {
    const docs = await tx
      .insert(documents)
      .values(
        corpus.documents.map((d) => ({
          corpusVersion,
          id: d.id,
          template,
          title: d.title,
          kind: d.kind,
          tags: d.tags,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: documents.id });
    const psgs = await tx
      .insert(passages)
      .values(
        corpus.documents.flatMap((d) =>
          d.passages.map((p) => ({
            corpusVersion,
            documentId: d.id,
            passageId: p.id,
            body: p.body,
          })),
        ),
      )
      .onConflictDoNothing()
      .returning({ id: passages.passageId });
    return { documents: docs.length, passages: psgs.length };
  });
}
