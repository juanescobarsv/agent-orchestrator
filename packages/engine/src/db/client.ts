import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { RunRejection } from "../errors";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbHandle = { db: Db; pool: Pool };

export function createDb(
  url: string,
  opts: { max?: number; connectionTimeoutMillis?: number; readOnly?: boolean } = {},
): DbHandle {
  const pool = new Pool({
    connectionString: url,
    max: opts.max ?? 10,
    connectionTimeoutMillis: opts.connectionTimeoutMillis,
  });
  if (opts.readOnly) {
    // A session setting, not a startup option: the Neon pooler rejects startup options.
    pool.on("connect", (client) => {
      client.query("set default_transaction_read_only = on").catch(() => void client.end());
    });
  }
  return { db: drizzle(pool, { schema }), pool };
}

export function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}

export async function lockRun(tx: Tx, runId: string) {
  const [run] = await tx.select().from(schema.runs).where(eq(schema.runs.id, runId)).for("update");
  if (!run) throw new RunRejection("not_found", `run ${runId} not found`);
  return run;
}
