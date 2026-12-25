import { createDb, type DbHandle } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";

/** Neon suspends an idle database; the first connection waits for it to wake, which can take seconds. */
const CONNECT_TIMEOUT_MS = 10_000;

let handle: DbHandle | undefined;

function getHandle(): DbHandle {
  if (!handle) {
    const url = getEnv().DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    handle = createDb(url, {
      max: 10,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      readOnly: getEnv().PUBLIC_DEMO,
    });
  }
  return handle;
}

export const getDb = () => getHandle().db;
export const getPool = () => getHandle().pool;

export async function pingDb(): Promise<void> {
  await getHandle().pool.query("select 1");
}
