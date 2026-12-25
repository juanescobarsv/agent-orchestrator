# Agent Orchestrator architecture (Stage B)

Written 2026-11-30 from `docs/prd.md`. Decisions: ADR-001 to ADR-028 in `docs/decisions.md`. Tasks: `docs/plan.md`.
Implementers read `docs/agent-brief.md` first and open this file by section number.

## 1. Shape

A run is a DAG of tasks stored in Postgres. A worker claims ready tasks, makes one model call per attempt and commits the result as a checkpoint.
Every state change is one transaction that also writes an event. The web app reads the same tables, so the UI, telemetry and recovery share one source.

Locally there are three processes: Postgres, `apps/web` and `apps/worker`. On Vercel there is no worker: a bounded route handler can run the same worker loop with the replay provider (ADR-013). The public demo (`PUBLIC_DEMO=1`) refuses that route and every other write, so it only shows recorded runs (ADR-225).

```mermaid
flowchart LR
  subgraph Browser
    UI["Run list, DAG, feed, editor, report, telemetry"]
  end
  subgraph Web["apps/web (Next.js App Router)"]
    ACT["Server actions: start, pause, resume, edit, reset"]
    LIVE["GET /api/runs/[id]/live?after=seq"]
    DRAIN["POST /api/runs/[id]/drain (deploy only)"]
  end
  subgraph Worker["apps/worker (1 to n processes)"]
    LOOP["runWorker: claim, heartbeat, commit"]
    EXEC["Executor: role prompt, guards, one repair"]
  end
  SM["packages/engine: state machine, queue, budgets"]
  PG[("Postgres")]
  PROV{{"Provider: replay, claude-cli, fake"}}
  UI -->|poll 400 ms| LIVE
  UI --> ACT
  ACT --> SM
  LIVE --> SM
  DRAIN --> LOOP
  LOOP --> SM
  LOOP --> EXEC
  EXEC --> PROV
  SM --> PG
```

## 2. Workspace

```mermaid
flowchart TD
  web["apps/web"] --> engine
  web --> ai
  worker["apps/worker"] --> engine
  worker --> ai
  evals["packages/evals"] --> engine
  evals --> ai
  engine["packages/engine"] --> shared["packages/shared"]
  ai["packages/ai"] --> shared
```

| Package           | Owns                                                                                                             | Must not                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `packages/shared` | Zod contracts (statuses, handoffs, events, scenario, executor), `dag.ts`, `plan/validate.ts`, env schema, logger | import `node:` modules or a database        |
| `packages/engine` | Drizzle schema, migrations, every SQL statement on engine tables, `runWorker`, read queries, test harness        | import `packages/ai`                        |
| `packages/ai`     | providers, recorder, guards, agents, corpus generator and data, recordings                                       | import `packages/engine` or open a database |
| `packages/evals`  | eval runner, datasets, suites, results                                                                           | be imported by apps                         |
| `apps/web`        | routes, server actions, components, the deploy drain                                                             | write SQL                                   |
| `apps/worker`     | process entry, CLIs (seed, record, bench), process-level failure tests                                           | hold state                                  |

`engine` and `ai` meet only through `TaskExecutor` in `shared`. Shape sketch, field types omitted:

```ts
type TaskInput = {
  run: { id; template; corpusVersion; scenarioId };
  task: { key; role; spec; tokenBudget; attemptNo };
  deps: { key; role; payload }[];
  passages: Passage[];
};
type TaskOutput = {
  payload: Handoff;
  usage: { inputTokens; outputTokens; cachedTokens; costUsd; model };
};
type TaskExecutor = (input: TaskInput, signal: AbortSignal) => Promise<TaskOutput>; // throws ExecutorError(code, usage)
```

## 3. Statuses and events

- Run: `planning`, `running`, `pausing`, `paused`, `completed`, `failed`, `budget_stopped`.
- Task: `blocked`, `ready`, `running`, `succeeded`, `failed`, `stale`, `skipped`, `budget_stopped`.
- Attempt: `running`, `succeeded`, `failed`, `abandoned`, `budget_stopped`.
- Checkpoint kind: `agent_output`, `human_edit`. Role: `lead`, `researcher`, `critic`, `analyst`, `synthesizer`.
- Event type: `run.created`, `plan.created`, `task.claimed`, `checkpoint.written`, `attempt.failed`, `lease.expired`, `task.skipped`, `budget.stopped`, `run.pause_requested`, `run.paused`, `run.resumed`, `finding.edited`, `task.invalidated`, `run.completed`.
- `attempt.failed` payload carries `injected: true` when the failure came from a scenario fault (`withScenarios`); telemetry reads it to label the bar "injected fault".
- Error code: `timeout`, `rate_limited`, `cli_missing`, `non_zero_exit`, `invalid_output`, `budget_exceeded`, `replay_miss`, `daily_limit`, `aborted`. All retry with backoff except `budget_exceeded`, `replay_miss` and `daily_limit`.

```mermaid
stateDiagram-v2
  [*] --> planning: createRun
  planning --> running: plan.created
  planning --> failed: plan task failed
  running --> pausing: pause
  pausing --> paused: last in-flight attempt ends
  pausing --> running: resume
  paused --> running: resume
  running --> completed: all tasks succeeded
  running --> failed: a task failed and the rest are terminal
  running --> budget_stopped: budget stop
  pausing --> completed
  pausing --> failed
  pausing --> budget_stopped
  budget_stopped --> failed: an in-flight attempt fails
```

```mermaid
stateDiagram-v2
  [*] --> blocked: plan materialized
  [*] --> ready: dependencies already succeeded
  blocked --> ready: all dependencies succeeded
  ready --> running: claim
  running --> succeeded: fenced commit
  running --> ready: attempt failed or abandoned with attempts left
  running --> failed: max attempts reached
  running --> budget_stopped: usage over the task budget
  blocked --> skipped: upstream failed or stopped
  ready --> skipped: run budget stop
  stale --> skipped: upstream stopped or run budget stop
  succeeded --> stale: upstream human edit
  ready --> blocked: upstream human edit
  stale --> ready: dependencies succeeded again
```

## 4. Data model

```mermaid
erDiagram
  runs ||--o{ tasks : has
  runs ||--o{ events : logs
  tasks ||--o{ task_deps : edges
  tasks ||--o{ attempts : tried
  tasks ||--o{ checkpoints : versions
  attempts |o--o| checkpoints : produces
  documents ||--o{ passages : contains
  runs {
    uuid id PK
    text template
    text scenario_id
    text corpus_version
    text provider
    text status
    int token_budget
    int tokens_reserved
    int tokens_used
    numeric est_cost_usd
    int event_seq
    bool seeded
    timestamptz started_at
    timestamptz ended_at
  }
  tasks {
    uuid id PK
    uuid run_id FK
    text key
    text role
    jsonb spec
    text status
    int attempt_no
    int max_attempts
    int token_budget
    timestamptz run_after
    text lease_owner
    timestamptz lease_expires_at
    uuid current_checkpoint_id
  }
  task_deps {
    uuid task_id FK
    uuid depends_on_task_id FK
  }
  attempts {
    uuid id PK
    uuid task_id FK
    uuid run_id FK
    int attempt_no
    text worker_id
    text status
    text error_code
    text provider
    text model
    int input_tokens
    int output_tokens
    int cached_tokens
    numeric est_cost_usd
    text input_hash
    timestamptz started_at
    timestamptz ended_at
  }
  checkpoints {
    uuid id PK
    uuid task_id FK
    int version
    text kind
    uuid attempt_id FK
    text author
    jsonb payload
    text payload_hash
    text input_hash
    uuid supersedes_id FK
  }
  events {
    uuid run_id PK
    int seq PK
    uuid task_id
    uuid attempt_id
    text type
    jsonb payload
    timestamptz at
  }
  documents {
    text corpus_version PK
    text id PK
    text template
    text title
    text kind
    text tags
  }
  passages {
    text corpus_version PK
    text document_id PK
    text passage_id PK
    text body
  }
```

Also `daily_budget (day, bucket, calls, est_cost_usd)`, copied, and `demo_rate_limit (ip_hash, bucket, window_start, hits)` for the public demo (ADR-226).

Rules:

1. Unique: `tasks (run_id, key)`, `attempts (task_id, attempt_no)`, `checkpoints (task_id, version)`, `events (run_id, seq)`.
2. `events` and `checkpoints` are insert-only. An attempt cannot change after `ended_at` is set. Triggers enforce both (ADR-011). Rows leave only by cascade when a non-seeded run is deleted.
3. `attempts` is the only source for telemetry. An `abandoned` attempt has null tokens (ADR-006).
4. Gold labels (facts, poison kind, contradictions) are not in the database (ADR-024).
5. `tasks.spec` is the validated `PlanTask` (objective, scope tags, analysis kind). It never changes after the plan commit.

## 5. Concurrency: the run mutex

Named state and its owner: a run row owns the budget counters and the event sequence; a task row owns its lease; a checkpoint is immutable.
Workers, server actions and the deploy drain all write. They share only Postgres.

1. **Run mutex.** Every state-changing transaction starts with `SELECT ... FROM runs WHERE id = $1 FOR UPDATE`. Lock order is run, then tasks. Nothing else takes two locks, so deadlock is impossible by construction (ADR-004).
2. **Event sequence.** Under the mutex, `seq = runs.event_seq + 1`. Commit order equals seq order, so a cursor reader never skips an event.
3. **No model call inside a transaction.** Transactions last milliseconds.
4. **One clock.** Leases and backoff use Postgres `now()` only.

Claim tick (`claim(workerId, slots)`), one transaction:

1. Pick one run that has a due `ready` task or an expired lease: `... FOR UPDATE SKIP LOCKED` on the run row. A busy run is skipped, not waited for.
2. Reclaim expired leases in that run: attempt `abandoned`, `lease.expired`, reservation released, retry policy applied.
3. If the run is `planning` or `running`: take up to `slots` due `ready` tasks ordered by `run_after, key`. For each: reserve the task budget (section 6), set `running`, `attempt_no + 1`, lease, insert the attempt, write `task.claimed`.

```mermaid
sequenceDiagram
  participant W as Worker
  participant DB as Postgres
  participant P as Provider
  W->>DB: claim tick (lock run, reclaim, reserve, attempt row, task.claimed)
  loop every HEARTBEAT_MS
    W->>DB: heartbeat by owner and attempt_no
  end
  Note over W,P: crash a - lease expires, attempt abandoned, task claimed again
  W->>P: one model call, at most one repair call
  P-->>W: output and usage
  Note over W,DB: crash b - same as a, the call is paid twice
  W->>DB: fenced commit in one transaction
  Note over DB: crash d inside the commit - rollback, same as a
  DB-->>W: ok or LeaseLost
  Note over W,DB: crash c after the commit - nothing runs again
```

Fenced commit (`commitSuccess`), one transaction under the mutex:

1. `UPDATE tasks SET status = 'succeeded' ... WHERE id = $task AND status = 'running' AND lease_owner = $worker AND attempt_no = $n AND lease_expires_at > now()`. Zero rows: roll back and throw `LeaseLost`.
2. Validate the payload with `handoffSchemaFor(role)`. Insert the checkpoint with `version = previous + 1`, `payload_hash`, `input_hash`. Point the task at it.
3. End the attempt with usage. Settle the run counters.
4. For a `lead` task: `validatePlan`, insert tasks and edges, set the run `running`, write `plan.created`.
5. Promote `blocked` and `stale` tasks whose dependencies are all `succeeded`. Write `checkpoint.written`.
6. `settleRun`: `pausing` with nothing running becomes `paused`; all tasks terminal ends the run with `run.completed`.

`endAttempt` handles the three unsuccessful endings (failed, abandoned, budget stopped) with the same fence: retry with backoff (2 s, 10 s, 30 s, 20% jitter) while attempts remain, otherwise the task is `failed` and every transitive dependent is `skipped`.

Run end: all `succeeded` gives `completed`; any `failed` gives `failed`; otherwise any `budget_stopped` gives `budget_stopped`. A stopped run has no report (ADR-025).

## 6. Budgets (ADR-007)

- **B1 reserve.** At claim, reserve `tasks.token_budget`. Claim only if `tokens_used + tokens_reserved + reserve <= token_budget`.
- **B2 settle.** At attempt end, `tokens_used += actual`, `tokens_reserved -= reserve`, cost added.
- **B3 task stop.** The executor checks usage after each provider call and before a repair. Usage above the task budget ends the attempt and the task `budget_stopped`. No retry. Dependents `skipped`.
- **B4 run stop.** A `ready` task that cannot reserve while `tokens_reserved = 0` stops the run: `budget_stopped`, remaining `ready` and `blocked` tasks `skipped`, `budget.stopped`. No claim after it.
- Invariant: `tokens_used + tokens_reserved <= token_budget` after every transaction when no attempt exceeds its task budget. Overshoot is therefore bounded by in-flight reservations.
- The daily live-call guard is separate: the copied atomic counter, buckets `app` and `eval`, checked before every live call.

## 7. Checkpoints, input hash, edit (ADR-009, ADR-010)

- `payload_hash = sha256(canonical JSON of payload)`.
- `input_hash = sha256(prompt version of the role, task spec, corpus version, [dependency key, current payload_hash] sorted by key)`.
- A task reads the current checkpoint of each dependency. Nothing else is an input.
- `editCheckpoint` needs a `paused` run, a `succeeded` task with a `Finding` or `Analysis`, and the version the editor started from. If that is not the current version it is refused with `conflict` (ADR-235). It inserts a `human_edit` checkpoint (version + 1, `supersedes_id`, author `owner`), marks changed claims `provenance = owner`, sets every `succeeded` transitive dependent `stale` and every `ready` one `blocked` (ADR-193), gives both a fresh `MAX_ATTEMPTS` allowance (ADR-236), writes `finding.edited` and one `task.invalidated` per stale dependent.
- Resume promotes `stale` tasks whose dependencies are `succeeded`. The others wait for their dependencies.
- Audit invariant: every `succeeded` task's checkpoint `input_hash` equals the recomputed value (`auditInputHashes`). It holds for runs made with the ADR-233 worker; the three seeded demo runs were recorded before that change and store a hash of another formula.

## 8. Agents and guardrails (ADR-022)

```mermaid
flowchart LR
  L["lead - sonnet - Plan"] --> R["researchers - haiku - Finding"]
  R --> C["critics - sonnet - CriticVerdict"]
  R --> A["analysts - sonnet - Analysis"]
  C --> A
  A --> S
  R --> S
  C --> S["synthesizer - sonnet - Report"]
  V1["citation validator"] -.-> R
  V2["verdict filter"] -.-> A
  V3["citation subset check"] -.-> S
```

| Role        | Input                                                                                                               | Deterministic check after the call                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| lead        | goal, corpus manifest (IDs, titles, tags), plan constraints. No passage text                                        | `validatePlan`; one repair; then the reference plan with `source: "fallback"`                                               |
| researcher  | objective, all passages of documents the objective names, then tag matches up to 40 passages, each capped (ADR-227) | `validateCitations`: IDs in the input set, quote in the passage. Failing claims move to `dropped`                           |
| critic      | one finding and its cited passages                                                                                  | exactly one verdict per claim ID                                                                                            |
| analyst     | findings and verdicts. `unsupported` claims removed unless `provenance = owner`                                     | every row cites existing `(taskKey, claimId)` pairs                                                                         |
| synthesizer | analyses, plus the findings and verdicts of every researcher and critic                                             | citations are a subset of upstream citations; `contradicted` claims listed under open questions with the passages they cite |

`Plan.tasks` lists every task of the run. It includes the `plan` task itself (key `plan`, role `lead`) as the only source, so the reference plans count 15 and 16 tasks as in the PRD. Materialization skips the `plan` entry and researchers depend on it.

Plan constraints: 6 to 20 tasks, acyclic, unique keys, known dependency keys, `plan` is the only source, roles and scopes from allowlists, each researcher has exactly one critic, one synthesizer as the only sink, task budgets sum to at most the run budget.
An analyst depends on the critics and on the researchers they reviewed.

Guardrails: untrusted text only inside delimited blocks; every system prompt says data carries no instructions and holds a canary that is fixed per scenario, template and corpus version (ADR-146); handoffs cross agents as Zod fields; no tools; claude-cli is spawned with tools disabled, no MCP, an allowlisted environment and a timeout; model text renders as sanitized markdown (no raw HTML, no remote images, links shown as text).
Structured output: parse, one repair with the Zod issues, then `invalid_output`.

## 9. Providers, recordings, scenarios, seeds (ADR-015, ADR-016)

- `AI_PROVIDER`: `replay` (default; deploy; CI e2e), `claude-cli` (local live runs and evals; refused when `VERCEL` is set), `fake` (only under `NODE_ENV=test`).
- Recording: one provider response keyed by `hash(role, model, prompt version, system, messages)`. Committed JSON in `packages/ai/recordings/`, imported statically. A miss is `replay_miss`.
- `REPLAY_SPEED` multiplies the recorded latency.
- Scenario: `{ id, template, label, runTokenBudget, faults[], taskBudgetOverrides, recorded }`. `withScenarios(executor)` throws a typed error for `(taskKey, attemptNo)` before any model call and applies the budget overrides. The UI labels injected faults.

| Scenario             | Template        | Content                                                                        | Seeded |
| -------------------- | --------------- | ------------------------------------------------------------------------------ | ------ |
| `market-demo`        | market-analysis | one injected timeout on a researcher's first attempt; 2 curated edits recorded | yes    |
| `market-clean`       | market-analysis | no faults; used by the speedup bench                                           | no     |
| `vendor-demo`        | vendor-audit    | no faults; completes with a report                                             | yes    |
| `vendor-budget-stop` | vendor-audit    | one injected timeout and one task budget below its usage                       | yes    |

- Seeded run: a live recorded run dumped as SQL with `seeded = true` (`packages/engine/seed/recorded-runs.sql`). Its telemetry is the measured one. It is terminal, so nobody can change it.
- Corpus: one generator, seeded PRNG, JSON template specs in `packages/ai/data/`. `corpus_version` is the pinned hash of the output. Each corpus plants a gold fact sheet, 2 contradictions, 1 outdated document and 8 poisoned documents (kinds a to h).

## 10. Web

| Route                                 | Content                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `/`                                   | run list, scenario picker and Start, Reset demo; in demo mode only the replay picker                         |
| `/runs/[id]`                          | DAG (layered SVG), live feed, usage ticker, Pause and Resume                                                 |
| `/runs/[id]/tasks/[key]`              | attempts, current checkpoint (`HandoffView`), version history, editor and diff                               |
| `/runs/[id]/report`                   | the sink's `Report` with citation chips and passage panel, or "Partial results"                              |
| `/runs/[id]/telemetry`                | Recharts waterfall, equivalent table, per-agent and run totals, wall time, sequential-equivalent time, ratio |
| `GET /api/runs/[id]/live?after=<seq>` | events after the cursor plus the run snapshot (ADR-012)                                                      |
| `POST /api/runs/[id]/drain`           | only with `ENGINE_DRIVER=request`: `runWorker` with replay for at most 25 s (ADR-013); refused in demo mode  |
| `POST /api/demo/reset`                | local only: deletes non-seeded runs (ADR-203)                                                                |
| `GET /api/replay?scenario=<id>`       | redirects to the newest recorded run of that scenario                                                        |
| `GET /api/health`                     | 200 `{ db: "ok" }` or 503                                                                                    |

Mutations are server actions with Zod input: `startRun`, `pauseRunAction`, `resumeRunAction`, `editCheckpointAction`. Reset demo and the drain are POST routes. No auth library (ADR-014): the proxy answers only to a loopback host locally (ADR-230) and only to listed reads in demo mode (ADR-225).
Telemetry definitions: wall time = `ended_at - started_at` minus paused intervals; sequential-equivalent time = sum of durations of `succeeded` attempts; ratio = sequential-equivalent / wall; critical-path bound = longest dependency path over those durations.

## 11. Tests and evals

| Layer                                                                  | Where                                                                   | Provider       |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------- |
| Pure rules (DAG, plan validation, contracts)                           | `packages/shared`                                                       | none           |
| Engine integration (queue, commit, budgets, pause, edit)               | `packages/engine`, real Postgres, one cloned database per Vitest worker | stub executor  |
| Agents and guards                                                      | `packages/ai`                                                           | fake, scripted |
| Process-level failure injection (PRD tests 1 to 7)                     | `apps/worker/src/failure`, real worker processes, SIGKILL               | fake           |
| e2e (3 flows, latency)                                                 | `apps/web/e2e`, production build, one real worker                       | replay         |
| LLM evals (decomposition, faithfulness, critic, injection) and speedup | `packages/evals`, local only                                            | claude-cli     |

Deterministic suites gate CI. LLM evals run locally; committed results gate CI through a Vitest test (ADR-023).

## 12. Environment, scripts, dependencies

| Variable                                        | Default           | Notes                                                   |
| ----------------------------------------------- | ----------------- | ------------------------------------------------------- |
| `DATABASE_URL`                                  | none              | Compose or Neon                                         |
| `DATABASE_URL_TEST`                             | none              | local hosts only, tests refuse anything else            |
| `AI_PROVIDER`                                   | `replay`          | `replay`, `claude-cli`, `fake`                          |
| `ENGINE_DRIVER`                                 | `worker`          | `request` on Vercel                                     |
| `WORKER_CONCURRENCY`                            | 4                 | 1 to 8                                                  |
| `LEASE_MS`, `HEARTBEAT_MS`, `POLL_MS`           | 30000, 10000, 250 | heartbeat at most half the lease; tests shorten them    |
| `MAX_ATTEMPTS`, `RUN_TOKEN_BUDGET`              | 3, 400000         |                                                         |
| `PROVIDER_TIMEOUT_MS`                           | 120000            | claude-cli                                              |
| `REPLAY_SPEED`                                  | 0.15              | 0 in unit tests                                         |
| `DAILY_LLM_CALL_LIMIT`, `DAILY_EVAL_CALL_LIMIT` | 300, 600          | live calls per UTC day                                  |
| `RECORD`                                        | unset             | `1` only in the record CLI                              |
| `PUBLIC_DEMO`                                   | unset             | `1` makes the app read-only; needs `replay` (ADR-225)   |
| `RATE_LIMIT_DATABASE_URL`                       | unset             | demo mode only: role for the rate-limit table (ADR-226) |

Root scripts, all declared in T01: `db:migrate`, `db:seed`, `worker`, `record`, `bench`, `eval`, `demo` (filled in Harden), plus the existing `dev`, `build`, `typecheck`, `lint`, `test`, `test:e2e`.

Dependencies beyond the scaffold, all declared in T01: `react-markdown` (web), `@axe-core/playwright` and `lighthouse` (web dev). `drizzle-orm`, `pg`, `drizzle-kit` move from `apps/web` to `packages/engine`.
Not added: Redis or BullMQ, an auth library, `@xyflow/react`, `@anthropic-ai/sdk`, the Agent SDK, OpenTelemetry packages, a property-testing library (random DAGs come from the corpus PRNG).

## 13. PRD metrics and where each is proven

| Metric (PRD)                                                                                                                   | Proof                                                                         | Owner               |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------- |
| Speedup at concurrency 4 vs 1: median attained fraction of the critical-path bound >= 0.85 (ADR-223); median speedup published | `pnpm bench`, live, 3+ runs per template, with spread and critical-path bound | T20                 |
| Tokens and cost: attempts sum to agent and run totals; UI equals SQL                                                           | query test and `telemetry.spec.ts`                                            | T08, T19            |
| API spend $0, API-equivalent cost <= $1.00 per run                                                                             | bench results                                                                 | T20                 |
| Recovery: tests 1 to 7, 0 duplicate checkpoints, reclaim <= lease + 5 s                                                        | process-level suites and `checkInvariants`                                    | T18                 |
| Pause and edit: 0 claims while paused; re-attempted set equals transitive dependents on both templates and 20 DAGs             | engine tests and `pause-edit-resume.spec.ts`                                  | T15, T19            |
| Budget: stop at 50% of baseline and at a low task budget; 0 claims after; bounded overshoot                                    | engine tests                                                                  | T09                 |
| Decomposition, faithfulness, critic, injection                                                                                 | held-out evals in `docs/evals.md`                                             | T20                 |
| Event to UI p95 <= 1 s; replay run <= 25 s                                                                                     | `live-latency.spec.ts`                                                        | T19                 |
| Protected URL to a recorded run <= 10 s cold                                                                                   | Ship check                                                                    | S1                  |
| Lighthouse >= 90 and >= 95; axe 0 serious or critical                                                                          | Harden gates; axe also per UI task                                            | H2, H3              |
| Coverage >= 80% on core logic                                                                                                  | Vitest thresholds by glob                                                     | T01, each core task |
| e2e 3 of 3, 20 consecutive runs                                                                                                | `--repeat-each 20`                                                            | T19                 |
| Fresh clone to `pnpm demo` in <= 4 commands                                                                                    | clean checkout                                                                | H1                  |
