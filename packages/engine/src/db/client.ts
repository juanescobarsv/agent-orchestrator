import { eq } from "drizzle-orm";
import { createLogger } from "@orchestrator/shared";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { RunRejection } from "../errors";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbHandle = { db: Db; pool: Pool };

const log = createLogger();

/**
 * Gives the pool slot of a lost connection back. Drizzle sends `begin` before its try block, so a
 * connection that dies there is never released: the pool shrinks by one and `pool.end()` hangs.
 */
function releaseLost(client: PoolClient, error: Error): void {
  const release = client.release;
  // The borrower may still release it in its own cleanup, and pg-pool throws on a second release.
  client.release = () => undefined;
  try {
    release(error);
  } catch {
    // It was idle, so it had been released already and the pool removes it.
  }
}

export function createDb(
  url: string,
  opts: { max?: number; connectionTimeoutMillis?: number; readOnly?: boolean } = {},
): DbHandle {
  const pool = new Pool({
    connectionString: url,
    max: opts.max ?? 10,
    connectionTimeoutMillis: opts.connectionTimeoutMillis,
  });
  // pg emits "error" when Postgres drops a connection, and an unhandled one ends the process.
  // The pool replaces an idle client; a client in use also fails its query, which the caller sees.
  pool.on("error", (error) => log.warn("db_connection_lost", { code: String(error) }));
  pool.on("connect", (client) => client.on("error", (error) => releaseLost(client, error)));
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
