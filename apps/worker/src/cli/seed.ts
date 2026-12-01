import { generateCorpus, TEMPLATE_REGISTRY, type CorpusTemplate } from "@orchestrator/ai";
import { applySeededRuns, createDb, seedCorpus } from "@orchestrator/engine";
import { SEED_SQL_PATH } from "../seed-path";

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const { db, pool } = createDb(url, { max: 2 });
  try {
    for (const template of Object.keys(TEMPLATE_REGISTRY) as CorpusTemplate[]) {
      const corpus = generateCorpus(template);
      const inserted = await seedCorpus(db, corpus);
      console.log(
        `${template} ${corpus.corpusVersion}: inserted ${inserted.documents} documents, ${inserted.passages} passages`,
      );
    }
    await applySeededRuns(pool, SEED_SQL_PATH);
    console.log("seeded recorded runs applied");
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
