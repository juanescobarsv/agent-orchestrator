CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"worker_id" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error_code" text,
	"provider" text,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cached_tokens" integer,
	"est_cost_usd" numeric(12, 6),
	"input_hash" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "attempts_task_attempt_unique" UNIQUE("task_id","attempt_no"),
	CONSTRAINT "attempts_status_check" CHECK ("status" in ('running', 'succeeded', 'failed', 'abandoned', 'budget_stopped')),
	CONSTRAINT "attempts_error_code_check" CHECK ("error_code" in ('timeout', 'rate_limited', 'cli_missing', 'non_zero_exit', 'invalid_output', 'budget_exceeded', 'replay_miss', 'daily_limit', 'aborted'))
);
--> statement-breakpoint
CREATE TABLE "checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"attempt_id" uuid,
	"author" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"input_hash" text,
	"supersedes_id" uuid,
	CONSTRAINT "checkpoints_task_version_unique" UNIQUE("task_id","version"),
	CONSTRAINT "checkpoints_kind_check" CHECK ("kind" in ('agent_output', 'human_edit'))
);
--> statement-breakpoint
CREATE TABLE "daily_budget" (
	"day" date NOT NULL,
	"bucket" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"est_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	CONSTRAINT "daily_budget_day_bucket_pk" PRIMARY KEY("day","bucket")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"corpus_version" text NOT NULL,
	"id" text NOT NULL,
	"template" text NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "documents_corpus_version_id_pk" PRIMARY KEY("corpus_version","id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"task_id" uuid,
	"attempt_id" uuid,
	"type" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_run_id_seq_pk" PRIMARY KEY("run_id","seq"),
	CONSTRAINT "events_type_check" CHECK ("type" in ('run.created', 'plan.created', 'task.claimed', 'checkpoint.written', 'attempt.failed', 'lease.expired', 'task.skipped', 'budget.stopped', 'run.pause_requested', 'run.paused', 'run.resumed', 'finding.edited', 'task.invalidated', 'run.completed'))
);
--> statement-breakpoint
CREATE TABLE "passages" (
	"corpus_version" text NOT NULL,
	"document_id" text NOT NULL,
	"passage_id" text NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "passages_corpus_version_document_id_passage_id_pk" PRIMARY KEY("corpus_version","document_id","passage_id")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template" text NOT NULL,
	"scenario_id" text,
	"corpus_version" text NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'planning' NOT NULL,
	"token_budget" integer NOT NULL,
	"tokens_reserved" integer DEFAULT 0 NOT NULL,
	"tokens_used" integer DEFAULT 0 NOT NULL,
	"est_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"event_seq" integer DEFAULT 0 NOT NULL,
	"seeded" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "runs_status_check" CHECK ("status" in ('planning', 'running', 'pausing', 'paused', 'completed', 'failed', 'budget_stopped'))
);
--> statement-breakpoint
CREATE TABLE "task_deps" (
	"run_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"depends_on_task_id" uuid NOT NULL,
	CONSTRAINT "task_deps_task_id_depends_on_task_id_pk" PRIMARY KEY("task_id","depends_on_task_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"key" text NOT NULL,
	"role" text NOT NULL,
	"spec" jsonb NOT NULL,
	"status" text NOT NULL,
	"attempt_no" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"token_budget" integer NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"current_checkpoint_id" uuid,
	CONSTRAINT "tasks_run_key_unique" UNIQUE("run_id","key"),
	CONSTRAINT "tasks_id_run_unique" UNIQUE("id","run_id"),
	CONSTRAINT "tasks_status_check" CHECK ("status" in ('blocked', 'ready', 'running', 'succeeded', 'failed', 'stale', 'skipped', 'budget_stopped')),
	CONSTRAINT "tasks_role_check" CHECK ("role" in ('lead', 'researcher', 'critic', 'analyst', 'synthesizer'))
);
--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_task_fk" FOREIGN KEY ("task_id","run_id") REFERENCES "public"."tasks"("id","run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passages" ADD CONSTRAINT "passages_document_fk" FOREIGN KEY ("corpus_version","document_id") REFERENCES "public"."documents"("corpus_version","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_deps" ADD CONSTRAINT "task_deps_task_fk" FOREIGN KEY ("task_id","run_id") REFERENCES "public"."tasks"("id","run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_deps" ADD CONSTRAINT "task_deps_dep_fk" FOREIGN KEY ("depends_on_task_id","run_id") REFERENCES "public"."tasks"("id","run_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_run_idx" ON "attempts" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "tasks_due_idx" ON "tasks" USING btree ("run_id","status","run_after");