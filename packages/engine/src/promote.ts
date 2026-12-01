import { sql } from "drizzle-orm";
import type { Tx } from "./db/client";

export async function promote(tx: Tx, runId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ key: string }>(sql`
    update tasks t set status = 'ready', run_after = now()
    where t.run_id = ${runId} and t.status in ('blocked', 'stale')
      and not exists (
        select 1 from task_deps d join tasks dep on dep.id = d.depends_on_task_id
        where d.task_id = t.id and dep.status <> 'succeeded')
    returning t.key`);
  return rows.map((row) => row.key).sort();
}
