import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { hashJson } from "../hash";

export type InvariantRule =
  | "duplicate_version"
  | "running_without_lease"
  | "counter_mismatch"
  | "wrong_hash"
  | "event_seq_gap"
  | "attempt_after_success";

export type Violation = { rule: InvariantRule; detail: string };

async function rows<T extends Record<string, unknown>>(db: Db, query: ReturnType<typeof sql>) {
  return (await db.execute<T>(query)).rows;
}

export async function checkInvariants(db: Db, runId: string): Promise<Violation[]> {
  const found: Violation[] = [];
  const add = (rule: InvariantRule, items: string[]) =>
    found.push(...items.map((detail) => ({ rule, detail })));

  add(
    "duplicate_version",
    (
      await rows<{ key: string; version: number }>(
        db,
        sql`select t.key, c.version from checkpoints c join tasks t on t.id = c.task_id
            where t.run_id = ${runId} group by t.key, c.version having count(*) > 1`,
      )
    ).map((r) => `${r.key} v${r.version}`),
  );
  add(
    "running_without_lease",
    (
      await rows<{ key: string }>(
        db,
        sql`select key from tasks where run_id = ${runId} and status = 'running'
            and (lease_owner is null or lease_expires_at is null)`,
      )
    ).map((r) => r.key),
  );
  add(
    "counter_mismatch",
    (
      await rows<{ used: number; summed: number; reserved: number; running: number }>(
        db,
        sql`select r.tokens_used::int as used, r.tokens_reserved::int as reserved,
              coalesce((select sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)) from attempts where run_id = r.id), 0)::int as summed,
              coalesce((select sum(token_budget) from tasks where run_id = r.id and status = 'running'), 0)::int as running
            from runs r where r.id = ${runId}`,
      )
    )
      .filter((r) => r.used !== r.summed || r.reserved !== r.running)
      .map((r) => `used ${r.used}/${r.summed}, reserved ${r.reserved}/${r.running}`),
  );
  const succeeded = await rows<{ key: string; payload: unknown; hash: string }>(
    db,
    sql`select t.key, c.payload, c.payload_hash as hash from tasks t
        join checkpoints c on c.id = t.current_checkpoint_id
        where t.run_id = ${runId} and t.status = 'succeeded'`,
  );
  add(
    "wrong_hash",
    succeeded.filter((r) => hashJson(r.payload) !== r.hash).map((r) => r.key),
  );
  add(
    "event_seq_gap",
    (
      await rows<{ seq: number; n: number; max: number }>(
        db,
        sql`select r.event_seq::int as seq, count(e.seq)::int as n, coalesce(max(e.seq), 0)::int as max
            from runs r left join events e on e.run_id = r.id where r.id = ${runId} group by r.id`,
      )
    )
      .filter((r) => r.n !== r.max || r.max !== r.seq)
      .map((r) => `event_seq ${r.seq}, ${r.n} events, max ${r.max}`),
  );
  add(
    "attempt_after_success",
    (
      await rows<{ key: string }>(
        db,
        sql`select t.key from tasks t
            join checkpoints c on c.id = t.current_checkpoint_id
            join attempts ca on ca.id = c.attempt_id
            where t.run_id = ${runId} and t.status = 'succeeded'
              and exists (select 1 from attempts a where a.task_id = t.id and a.attempt_no > ca.attempt_no)`,
      )
    ).map((r) => r.key),
  );
  return found;
}
