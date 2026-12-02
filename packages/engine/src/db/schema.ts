import {
  ATTEMPT_STATUSES,
  CHECKPOINT_KINDS,
  ERROR_CODES,
  EVENT_TYPES,
  ROLES,
  RUN_STATUSES,
  TASK_STATUSES,
} from "@orchestrator/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`"${column}" in (${values.map((v) => `'${v}'`).join(", ")})`);

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const cost = (name: string) => numeric(name, { precision: 12, scale: 6 }).notNull().default("0");

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    template: text("template").notNull(),
    scenarioId: text("scenario_id"),
    corpusVersion: text("corpus_version").notNull(),
    provider: text("provider").notNull(),
    status: text("status").notNull().default("planning"),
    tokenBudget: integer("token_budget").notNull(),
    tokensReserved: integer("tokens_reserved").notNull().default(0),
    tokensUsed: integer("tokens_used").notNull().default(0),
    estCostUsd: cost("est_cost_usd"),
    eventSeq: integer("event_seq").notNull().default(0),
    seeded: boolean("seeded").notNull().default(false),
    startedAt: ts("started_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
  },
  () => [check("runs_status_check", oneOf("status", RUN_STATUSES))],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    role: text("role").notNull(),
    spec: jsonb("spec").notNull(),
    status: text("status").notNull(),
    attemptNo: integer("attempt_no").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),
    tokenBudget: integer("token_budget").notNull(),
    runAfter: ts("run_after").notNull().defaultNow(),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: ts("lease_expires_at"),
    currentCheckpointId: uuid("current_checkpoint_id"),
  },
  (t) => [
    unique("tasks_run_key_unique").on(t.runId, t.key),
    unique("tasks_id_run_unique").on(t.id, t.runId),
    check("tasks_status_check", oneOf("status", TASK_STATUSES)),
    check("tasks_role_check", oneOf("role", ROLES)),
    index("tasks_due_idx").on(t.runId, t.status, t.runAfter),
  ],
);

export const taskDeps = pgTable(
  "task_deps",
  {
    runId: uuid("run_id").notNull(),
    taskId: uuid("task_id").notNull(),
    dependsOnTaskId: uuid("depends_on_task_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnTaskId] }),
    foreignKey({
      name: "task_deps_task_fk",
      columns: [t.taskId, t.runId],
      foreignColumns: [tasks.id, tasks.runId],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_deps_dep_fk",
      columns: [t.dependsOnTaskId, t.runId],
      foreignColumns: [tasks.id, tasks.runId],
    }).onDelete("cascade"),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").notNull(),
    runId: uuid("run_id").notNull(),
    attemptNo: integer("attempt_no").notNull(),
    workerId: text("worker_id").notNull(),
    status: text("status").notNull().default("running"),
    errorCode: text("error_code"),
    provider: text("provider"),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedTokens: integer("cached_tokens"),
    estCostUsd: numeric("est_cost_usd", { precision: 12, scale: 6 }),
    inputHash: text("input_hash"),
    startedAt: ts("started_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
  },
  (t) => [
    unique("attempts_task_attempt_unique").on(t.taskId, t.attemptNo),
    foreignKey({
      name: "attempts_task_fk",
      columns: [t.taskId, t.runId],
      foreignColumns: [tasks.id, tasks.runId],
    }).onDelete("cascade"),
    check("attempts_status_check", oneOf("status", ATTEMPT_STATUSES)),
    check("attempts_error_code_check", oneOf("error_code", ERROR_CODES)),
    index("attempts_run_idx").on(t.runId),
  ],
);

export const checkpoints = pgTable(
  "checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    kind: text("kind").notNull(),
    attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "cascade" }),
    author: text("author").notNull(),
    payload: jsonb("payload").notNull(),
    payloadHash: text("payload_hash").notNull(),
    inputHash: text("input_hash"),
    supersedesId: uuid("supersedes_id"),
  },
  (t) => [
    unique("checkpoints_task_version_unique").on(t.taskId, t.version),
    check("checkpoints_kind_check", oneOf("kind", CHECKPOINT_KINDS)),
  ],
);

export const events = pgTable(
  "events",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    taskId: uuid("task_id"),
    attemptId: uuid("attempt_id"),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.seq] }),
    check("events_type_check", oneOf("type", EVENT_TYPES)),
  ],
);

export const documents = pgTable(
  "documents",
  {
    corpusVersion: text("corpus_version").notNull(),
    id: text("id").notNull(),
    template: text("template").notNull(),
    title: text("title").notNull(),
    kind: text("kind").notNull(),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (t) => [primaryKey({ columns: [t.corpusVersion, t.id] })],
);

export const passages = pgTable(
  "passages",
  {
    corpusVersion: text("corpus_version").notNull(),
    documentId: text("document_id").notNull(),
    passageId: text("passage_id").notNull(),
    body: text("body").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.corpusVersion, t.documentId, t.passageId] }),
    foreignKey({
      name: "passages_document_fk",
      columns: [t.corpusVersion, t.documentId],
      foreignColumns: [documents.corpusVersion, documents.id],
    }).onDelete("cascade"),
  ],
);

export const dailyBudget = pgTable(
  "daily_budget",
  {
    day: date("day").notNull(),
    bucket: text("bucket").notNull(),
    calls: integer("calls").notNull().default(0),
    estCostUsd: cost("est_cost_usd"),
  },
  (t) => [primaryKey({ columns: [t.day, t.bucket] })],
);

export const demoRateLimit = pgTable(
  "demo_rate_limit",
  {
    ipHash: text("ip_hash").notNull(),
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    hits: integer("hits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.ipHash, t.bucket, t.windowStart] })],
);
