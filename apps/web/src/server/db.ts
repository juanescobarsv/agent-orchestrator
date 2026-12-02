import { createDb, type DbHandle } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";

let handle: DbHandle | undefined;

function getHandle(): DbHandle {
  if (!handle) {
    const url = getEnv().DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    handle = createDb(url, {
      max: 10,
      connectionTimeoutMillis: 3000,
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
