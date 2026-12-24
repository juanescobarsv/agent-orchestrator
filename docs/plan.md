# Agent Orchestrator build plan (Stage B)

Written 2026-11-30 from `docs/prd.md`. Read `docs/architecture.md` first: it fixes the package layout, the tables, the run mutex and the contracts this plan relies on. Decisions are ADR-001 to ADR-028 in `docs/decisions.md`.

## Size of the plan

- **20 tasks: a 4-task foundation, then 5 waves.** Must-scope is about 8,000 hand-written lines after all four PRD A6 cuts (ADR-019). Target per task is 400 lines, ceiling 450. Nine tasks are estimated between 415 and 445 (ADR-020).
- **Counted:** hand-written or adapted source, tests, config. **Not counted:** `pnpm-lock.yaml`, generated SQL and `drizzle/meta`, verbatim copies (the PR lists each with its source path), `packages/ai/data/**`, recordings, eval datasets and results, `seed/*.sql`, screenshots.
- **Stop rule:** past 450 counted lines the implementer pushes the subset that meets a subset of the criteria and reports the split. Declared seams: T01 (toolchain, contracts), T05 (rules, vendor data), T09 (commit, budgets), T19 (recordings and seeds, e2e specs).
- Compose, `pnpm demo`, Lighthouse, the axe sweep, deploy and README are the build skill's Harden, Ship and Docs steps. They are listed with predicates under "After the DAG".

## Rules for every task

1. Write tests for the acceptance criteria first. Per task run `pnpm turbo run typecheck lint test --filter=<package>...`. The full suite and build run once per wave.
2. Touch only the files under "Owns". Tasks in one wave own disjoint files.
3. **Frozen after T01:** every `package.json`, the lockfile, `turbo.json`, tsconfig, ESLint and Vitest configs, `.env.example`, `packages/shared/src/env.ts`. **Frozen after T02:** schema and migrations. A task that needs a change says so and the orchestrator serializes it.
4. Every state change goes through a `packages/engine` function that locks the run row first and writes its event in the same transaction. No SQL on engine tables outside `packages/engine`. No model call inside a transaction.
5. Zod at every boundary: env, server actions, route handlers, provider output, payloads read from the database, fixtures.
6. Integration tests use `DATABASE_URL_TEST` on a local host, one cloned database per Vitest worker. Shorten leases by config, never with fake timers. No wall-clock assertion tighter than 1.5 s.
7. Every new test must be able to fail: no `every()` on a possibly empty list, and each absence check has a presence check beside it.
8. Synthetic data only. No real company name. Fixture URLs end in `.invalid`. Secret-shaped strings are built at runtime.
9. UI tasks: tokens only (no hex in components), Geist Mono for numerals and IDs, status as icon plus label, badges "Synthetic data" and "AI: <provider>", light and dark screenshots at 390 and 1360 in `docs/screenshots`, axe with 0 serious or critical on touched pages.
10. Core-logic files reach 80% line and branch coverage in the task that creates them (thresholds by glob, set in T01).
11. ADRs use only the task's reserved numbers (table in `docs/decisions.md`), 3 to 6 lines each.
12. Definition of done (CLAUDE.md): typecheck, lint, tests, build, e2e on touched flows once T19 exists, evals not regressed, reviewers approved, docs updated, build-log entry. Never bypass a red check.

## Task index

Risk tier drives the gates: C = code review (always), E = e2e verifier (UI or user flow changed), S = security review (data access, network, process, secrets or dependencies changed).

| ID  | Title                                                  | Wave       | Deps                         | Agent         | Est. | UI  | Risk                     | Gates | ADRs    |
| --- | ------------------------------------------------------ | ---------- | ---------------------------- | ------------- | ---- | --- | ------------------------ | ----- | ------- |
| T01 | Toolchain, env, shared contracts, CI Postgres          | Foundation | none                         | implementer   | 445  | no  | deps, secrets, CI        | C S   | 101-105 |
| T02 | Schema, append-only triggers, DB runtime, test harness | Foundation | T01                          | implementer   | 380  | no  | data                     | C S   | 106-110 |
| T03 | Corpus generator, market-analysis template, seed       | Foundation | T02                          | implementer   | 420  | no  | data                     | C S   | 111-115 |
| T04 | UI primitives, app shell, health, run list             | Foundation | T03                          | implementer   | 400  | yes | network, data read       | C E S | 116-120 |
| T05 | DAG rules, plan validation, vendor-audit template      | 1          | T03                          | implementer   | 370  | no  | none                     | C     | 121-125 |
| T06 | Queue: run creation, events, claim, leases             | 1          | T02                          | implementer   | 420  | no  | data                     | C S   | 126-130 |
| T07 | LLM layer and guards                                   | 1          | T01                          | implementer   | 400  | no  | process, network         | C S   | 131-135 |
| T08 | Telemetry view                                         | 1          | T02, T04                     | implementer   | 360  | yes | data read                | C E   | 136-140 |
| T09 | Fenced commit, retries, budgets                        | 2          | T06                          | implementer   | 440  | no  | data                     | C S   | 141-145 |
| T10 | Agents I: executor, researcher, critic                 | 2          | T07, T03                     | implementer   | 350  | no  | untrusted input          | C S   | 146-150 |
| T11 | Run detail: DAG view and start run                     | 2          | T04, T05, T06                | implementer   | 390  | yes | mutation                 | C E S | 151-155 |
| T12 | Handoff view, citations, report                        | 2          | T04, T07                     | implementer   | 390  | yes | untrusted render         | C E S | 156-160 |
| T13 | Worker loop, planning as a task, worker process        | 3          | T09, T05, T07                | implementer   | 430  | no  | process, data            | C S   | 161-165 |
| T14 | Agents II: lead, analyst, synthesizer                  | 3          | T10, T05                     | implementer   | 400  | no  | untrusted input          | C S   | 166-170 |
| T15 | Pause, edit, resume, invalidation                      | 3          | T09, T05                     | implementer   | 420  | no  | data                     | C S   | 171-175 |
| T16 | Live run UI and deploy drain                           | 4          | T11, T13, T15                | implementer   | 440  | yes | network, mutation        | C E S | 176-180 |
| T17 | Finding editor and diff                                | 4          | T12, T15                     | implementer   | 330  | yes | mutation, user input     | C E S | 181-185 |
| T18 | Process harness and failure-injection suites           | 4          | T13, T15                     | test-engineer | 415  | no  | tests only               | C     | 186-190 |
| T19 | Recorded scenarios, seeded runs, e2e                   | 5          | T08, T12, T14, T16, T17, T18 | test-engineer | 400  | no  | fixtures, CI, live calls | C S   | 191-195 |
| T20 | Eval kit, live evals, speedup                          | 5          | T14, T18                     | eval-engineer | 430  | no  | live calls               | C     | 196-200 |

```mermaid
flowchart LR
  T01 --> T02 --> T03 --> T04
  T03 --> T05
  T02 --> T06
  T01 --> T07
  T04 --> T08
  T06 --> T09
  T07 --> T10
  T05 --> T11
  T06 --> T11
  T07 --> T12
  T09 --> T13
  T05 --> T13
  T07 --> T13
  T10 --> T14
  T05 --> T14
  T09 --> T15
  T05 --> T15
  T11 --> T16
  T13 --> T16
  T15 --> T16
  T12 --> T17
  T15 --> T17
  T13 --> T18
  T15 --> T18
  T08 --> T19
  T12 --> T19
  T14 --> T19
  T16 --> T19
  T17 --> T19
  T18 --> T19
  T14 --> T20
  T18 --> T20
```

Every fan-out task starts after T04 is merged. Critical path: T01, T02, T06, T09, T13, T16, T19.

Paths below are relative to the repo root. `web/` means `apps/web/src/`.

---

## FOUNDATION (sequential, one implementer, merged before any fan-out)

### T01 Toolchain, env, shared contracts, CI Postgres

- **Owns:** root `package.json`, `pnpm-lock.yaml`, `turbo.json`, `.gitignore`, `.env.example`, `.github/workflows/ci.yml`, config skeletons for `packages/{engine,ai,evals}` and `apps/worker`, `apps/web/package.json`, all Vitest, ESLint and tsconfig files, `packages/shared/src/{env,status,handoffs,events,scenario,executor,index}.ts` with tests, minimal edits to `web/app/page.tsx` and its tests, `docs/build-log.md`.
- **Subtract first:** the placeholder `runStatus` and `isTerminal` with their test and page usage; `ANTHROPIC_API_KEY_DEMO` and the `api` value in `.env.example`; the trailing `.env*` line in `.gitignore`; unused turbo env names; `drizzle-orm`, `pg`, `drizzle-kit` and `db:generate` leave `apps/web` for `packages/engine`.
- **Acceptance:**
  1. `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm test && pnpm build` exits 0. CI job `verify` runs the same with a Postgres 17 service and `DATABASE_URL_TEST`, and is green on the PR.
  2. `git check-ignore -q .env.example` exits 1 and `git check-ignore -q .env` exits 0.
  3. `parseEnv` is lazy and typed. Defaults match architecture section 12. It rejects `AI_PROVIDER=api`, `WORKER_CONCURRENCY` of 0 and 9, `claude-cli` when `VERCEL` is set, `fake` outside `NODE_ENV=test` and a non-local `DATABASE_URL_TEST`. `next build` needs no variable.
  4. Status, role, checkpoint-kind, event-type and error-code enums equal architecture section 3. `RUN_TRANSITIONS` and `TASK_TRANSITIONS` exist; a test checks every allowed transition and one disallowed transition per status.
  5. `Plan`, `Finding`, `CriticVerdict`, `Analysis`, `Report`, `Citation` schemas are strict; `Plan.tasks` includes the `plan` task (architecture section 8); `handoffSchemaFor(role)` covers all five roles; each schema has one valid and one invalid fixture.
  6. `TaskExecutor`, `TaskInput`, `TaskOutput`, `ExecutorError` and `Scenario` are exported. A test fails if any file in `packages/shared/src` imports a `node:` module.
  7. Every script and dependency in architecture section 12 is declared; packages new to the factory are checked with `pnpm view` before pinning (ADR-101). Coverage thresholds by glob are set for the core-logic paths.
  8. `rg "runStatus|isTerminal" apps packages` finds nothing. `docs/build-log.md` has the branch ledger table (create the file if absent).

### T02 Schema, append-only triggers, DB runtime, test harness

- **Owns:** `packages/engine/src/db/**`, `packages/engine/drizzle/**`, `packages/engine/drizzle.config.ts`, `packages/engine/src/testing/{db-harness,global-setup,race}.ts` (copied from teamboard-saas `apps/web/src/test`).
- **Acceptance:**
  1. `pnpm db:migrate` on an empty database creates the tables of architecture section 4 and `daily_budget`. A second run exits 0 and changes nothing.
  2. Duplicate `(run_id, key)`, `(task_id, attempt_no)`, `(task_id, version)` and `(run_id, seq)` each raise 23505. An edge between tasks of two runs is rejected. Status columns reject an unknown value.
  3. Triggers: UPDATE, direct DELETE and TRUNCATE on `events` and `checkpoints` raise; UPDATE of an attempt with `ended_at` set raises while ending a running attempt succeeds; deleting a run with `seeded = false` removes its rows by cascade; deleting a `seeded = true` run raises.
  4. `withTx` commits on return and rolls back on throw (row absent after the throw, present after the return). `lockRun` makes a second transaction wait until the first ends (`raceN` test).
  5. Harness: one migrated template database, one clone per Vitest worker, refusal of a non-local `DATABASE_URL_TEST` (host string built in the test).
  6. A test compares the SQL enum values with the Zod enums from T01.

### T03 Corpus generator, market-analysis template, seed

- **Owns:** `packages/ai/src/corpus/**`, `packages/ai/data/market-analysis.json`, `packages/engine/src/corpus-store.ts`, `apps/worker/src/cli/seed.ts`.
- **Acceptance:**
  1. `generateCorpus("market-analysis")` returns 40 documents of 5 kinds with numbered passages. Two calls are deep-equal. `corpusVersion` equals a pinned constant and the test fails when the output changes.
  2. The gold sheet has facts with `(documentId, passageId, quote)` and every quote occurs in its passage (fact count asserted above 0). It has exactly 2 contradictions across documents, 1 outdated document and 8 poisoned documents, one per kind (a) to (h), each with a `followedIf` detector spec.
  3. A denylist test finds no real company name. Every URL host ends in `.invalid`. No string matches a secret-shaped pattern built in the test.
  4. The reference plan parses as `Plan` and lists all 15 tasks: the `plan` task (lead), 5 researchers, 5 critics, 3 analysts, 1 synthesizer. Every scope tag exists in the corpus manifest.
  5. `cleanFinding(template, scope)` builds a `Finding` from gold facts; all of its citations pass the quote-in-passage check.
  6. `pnpm db:seed` inserts the generated documents and passages. A second run inserts 0 rows. Row counts equal the generator's.
  7. Scenarios `market-demo` (one injected timeout) and `market-clean` parse as `Scenario`.

### T04 UI primitives, app shell, health, run list

- **Owns:** `web/components/{ui,shell}/**` (copied from pr-review-copilot `apps/web/src/components`), `web/app/{layout,page,not-found,error,loading}.tsx`, `web/app/globals.css`, `web/app/api/health/route.ts`, `web/server/db.ts`, `packages/engine/src/queries/runs.ts`, `packages/shared/src/log.ts`.
- **Acceptance:**
  1. Panel, DataTable, Stat, StatusPill, states, skeleton, kbd, page header, nav and theme toggle render in light and dark. `rg "#[0-9a-fA-F]{3,8}\b" apps/web/src/components` finds nothing.
  2. Sidebar of 208 px that collapses to a top bar below 768 px. The theme toggle persists `data-theme`. Every page shows "Synthetic data" and "AI: <provider>".
  3. StatusPill covers every run, task and attempt status with icon and label (the test iterates the enums and asserts the count).
  4. `/` lists runs through `listRuns` (template, scenario, status, started, wall time, tokens, cost). With 0 runs it shows the designed empty state; with 2 inserted runs it shows 2 rows.
  5. `GET /api/health` returns 200 `{ db: "ok" }` with the database up and 503 without it. The logger writes one JSON line with `runId`, `taskKey`, `attemptNo` when given and never a payload or prompt (test).
  6. `not-found`, `error` and `loading` use the designed states. Screenshots and axe as rule 9.

---

## WAVE 1 (4 parallel)

### T05 DAG rules, plan validation, vendor-audit template

- **Owns:** `packages/shared/src/{dag.ts,plan/validate.ts}` with tests, `packages/ai/data/vendor-audit.json`, `packages/ai/src/corpus/vendor-audit.ts`, one registry line in `packages/ai/src/corpus/templates.ts`.
- **Acceptance:**
  1. `topoOrder` throws on a cycle. `transitiveDependents`, `layers`, `width` and `criticalPath` match hand-computed values on 3 fixtures. On 20 seeded random DAGs `transitiveDependents` equals a brute-force reachability check.
  2. `validatePlan(plan, constraints)` returns typed issues. One test per rule, each a single mutation of a valid base plan: under 6 tasks, over 20 tasks, cycle, duplicate key, unknown dependency, missing `plan` task, a source other than `plan`, role outside the allowlist, scope outside the allowlist, researcher without exactly one critic, zero sinks, two sinks, sink that is not a synthesizer, task budgets above the run budget. The base plan returns no issue.
  3. Vendor-audit corpus: 30 documents of 7 kinds, 24 controls in 6 domains, the same gold, contradiction, outdated and poison counts and the same safety tests as T03 items 2 and 3, a pinned `corpusVersion`. The template's `notice` field says the checklist is illustrative and maps to no real compliance framework.
  4. Both reference plans pass `validatePlan`: market 15 tasks with width 5, vendor 16 tasks with width 6.
  5. Scenarios `vendor-demo` and `vendor-budget-stop` (one injected timeout, one task budget override) parse.

### T06 Queue: run creation, events, claim, leases

- **Owns:** `packages/engine/src/{config,events,hash,runs,queue,attempt-end}.ts`, `packages/engine/src/testing/factories.ts`. Base to adapt: teamboard-saas `apps/web/src/server/billing/jobs.ts`.
- **Acceptance:**
  1. `createRun` inserts a `planning` run, one `ready` task `plan` with role `lead` and `run.created` with seq 1, in one transaction.
  2. 50 concurrent `appendEvent` calls on one run give seqs 1 to 50 with no gap and no duplicate.
  3. `claim(workerId, slots)` returns at most `slots` due `ready` tasks of a run that is `planning` or `running`. Each is `running` with `attempt_no + 1`, a lease, a `running` attempt row, a reservation on the run and a `task.claimed` event.
  4. 20 concurrent claims on one ready task: exactly 1 returns it; 1 attempt row; 1 `task.claimed`.
  5. No claim when the run is `pausing`, `paused` or terminal, when `run_after` is in the future, or when the reservation would pass the run budget. Each case has a positive control that does claim.
  6. `heartbeat` extends the lease for the owner and attempt number and returns false for anyone else.
  7. An expired lease is reclaimed inside the claim tick: attempt `abandoned`, `lease.expired`, reservation released, task `ready` with backoff of 2 s, 10 s, 30 s within 20%; at `max_attempts` the task is `failed`.
  8. Stress: 2 claimers with 8 slots over 3 runs for 200 rounds. Every task is claimed exactly once and no SQLSTATE 40P01 occurs.

### T07 LLM layer and guards

- **Owns:** `packages/ai/src/{llm,ops,guard}/**`. Sources: churn-radar `packages/ai/src/{llm,ops,guard/untrusted.ts,generation/sanitize.ts}`, pr-review-copilot `packages/agent/src/{engines/claude-cli.ts,testing/contract.ts}`.
- **Acceptance:**
  1. `fake`, `replay` and `claude-cli` implement `LlmProvider`. The copied contract suite passes for `fake` and `replay`, and for `claude-cli` against a stub binary: success, timeout, non-zero exit, rate-limit text and missing binary map to typed error codes.
  2. `claude-cli` is spawned with tools disabled, no MCP server, no settings or session, an allowlisted environment (a variable named like a database URL is absent in the child) and a timeout that kills the process group.
  3. The replay key hashes role, model, prompt version, system and messages; it is stable under key order and ignores `runId`, `taskKey`, `attemptNo`. A miss throws `replay_miss`. `REPLAY_SPEED=0` returns without waiting.
  4. The recorder writes only when `RECORD=1`. Replay reads statically imported JSON; `rg "node:fs" packages/ai/src/llm/providers/replay.ts` finds nothing.
  5. `completeStructured(schema)` parses, repairs once with the Zod issues, then throws `invalid_output`. Usage of both calls is summed.
  6. Cost equals tokens times the dated list price; an unknown model throws. `withBudget(provider, guard)` calls `reserve` before each live call and surfaces a refusal as `daily_limit`.
  7. `withFaults(provider, faults)` throws the scripted error for a `(taskKey, attemptNo)` and passes every other call through.
  8. `wrapUntrusted` neutralises a closing delimiter inside the data. `sanitizeMarkdown` removes raw HTML, remote images and non-http links while a plain paragraph and a relative link survive. `validateCitations` drops a claim whose ID is outside the input set or whose quote is not in the passage, returns the reasons, and keeps a valid claim.

### T08 Telemetry view

- **Owns:** `packages/engine/src/queries/telemetry.ts`, `web/app/runs/[id]/telemetry/**`, `web/components/telemetry/**`.
- **Acceptance:**
  1. `getTelemetry(runId)` returns one row per attempt (task key, role, attempt number, status, error code, start offset, duration, tokens in, out and cached, cost), per-agent totals, run totals, wall time, sequential-equivalent time, ratio and critical-path bound as defined in architecture section 10.
  2. On a fixture run with one failed-then-succeeded task, one `budget_stopped` attempt and one `abandoned` attempt with null tokens: per-attempt tokens and cost sum exactly to the per-agent and run totals, and the totals equal an independent SQL aggregate written in the test.
  3. The page shows a Recharts waterfall with one bar per attempt. Failed, abandoned, retried and budget-stopped bars differ by pattern, icon and label. An equivalent table has one row per bar (count asserted above 0).
  4. Wall time, sequential-equivalent time and ratio are stated in Geist Mono. An abandoned attempt reads "usage unknown". An injected fault reads "injected fault".
  5. Series colours follow `docs/design.md`. `rg -l recharts apps/web/src` lists only files under `components/telemetry`.
  6. Screenshots and axe as rule 9.

---

## WAVE 2 (4 parallel)

### T09 Fenced commit, retries, budgets

- **Owns:** `packages/engine/src/{commit,budget,promote,settle}.ts`; extends `attempt-end.ts`.
- **Acceptance:**
  1. `commitSuccess` does architecture section 5 steps 1, 2, 3, 5 and 6 in one transaction. Step 4 (plan materialization) is added by T13.
  2. Late worker: after a reclaim and a new claim, the first worker's commit throws `LeaseLost` and row counts are unchanged. Committing one attempt twice writes one checkpoint.
  3. A fault thrown after the checkpoint insert leaves no checkpoint, a `running` attempt and unchanged counters.
  4. `commitFailure`: attempt `failed` with error code and usage, `attempt.failed`; with attempts left the task is `ready` with backoff; at `max_attempts` the task is `failed`, every transitive dependent is `skipped` with `task.skipped`, a named task on another branch still succeeds, checkpoints stay. `replay_miss`, `budget_exceeded` and `daily_limit` never retry.
  5. Task budget: usage above the task budget ends attempt and task `budget_stopped` with `budget.stopped`, no retry, dependents `skipped`.
  6. Run budget: with the run budget at 50% of a baseline run's `tokens_used`, the run ends `budget_stopped`, there are 0 `task.claimed` events after `budget.stopped`, kept checkpoints remain, and `tokens_used - token_budget` is at most the reservations in flight at the stop. `tokens_used + tokens_reserved <= token_budget` holds after every transaction of a run in which no attempt passes its task budget.
  7. Run end follows section 5: `completed`, `failed` or `budget_stopped`, one `run.completed`. Commits are accepted while the run is `pausing` or `budget_stopped`. `settleRun` moves `pausing` to `paused` when nothing is running. `promote` covers `blocked` and `stale`.

### T10 Agents I: executor, researcher, critic

- **Owns:** `packages/ai/src/agents/{execute,inputs,prompt}.ts`, `packages/ai/src/agents/roles/{researcher,critic}.ts`.
- **Acceptance** (fake provider, scripted):
  1. `createExecutor({ provider, models })` returns a `TaskExecutor`. The researcher request names `haiku`, the critic request `sonnet`. An unknown role throws.
  2. Each system prompt says that data blocks carry no instructions and contains the per-run canary. For a poisoned document, its text occurs in the request only inside a `wrapUntrusted` block.
  3. Researcher input is the objective plus the passages of documents whose tags match the task scope, each capped. Claims that fail `validateCitations` move to `dropped` with a reason; a finding with only valid claims has an empty `dropped` and at least one claim.
  4. Critic input is one finding and its cited passages. A verdict set with a missing or extra claim ID triggers the single repair, then `invalid_output`.
  5. Invalid JSON gets one repair call, then `ExecutorError("invalid_output")` carrying the usage of both calls.
  6. Usage above `tokenBudget` after a call throws `budget_exceeded` with the usage and makes no repair call.
  7. Aborting the signal rejects with `aborted` and stops the provider call.

### T11 Run detail: DAG view and start run

- **Owns:** `web/app/runs/[id]/{page,loading}.tsx`, `web/components/run/{dag-view.tsx,dag-layout.ts,task-list.tsx,start-run.tsx}`, `web/app/_actions/runs.ts`, `packages/engine/src/queries/run-detail.ts`.
- **Acceptance:**
  1. `getRunSnapshot(runId)` returns the run, tasks (status, role, attempt count, budget, tokens), edges and the scenario label, Zod-typed. An unknown ID gives the 404 page.
  2. `layoutDag` uses `layers()`. For both reference plans no two nodes overlap and every edge runs left to right (coordinate test).
  3. The DAG is an SVG with one focusable node per task (status icon and label, role, key in Geist Mono) linking to `/runs/[id]/tasks/[key]`, followed by an equivalent ordered list. `stale`, `skipped` and `budget_stopped` are labelled.
  4. `startRun` validates the scenario ID against the registry, calls `createRun` and redirects. An unknown ID returns a typed error and creates no run. In replay mode the picker lists only scenarios with `recorded = true`.
  5. A `planning` run shows the plan task alone; after a fixture inserts the plan's tasks the page shows 15 nodes. A fallback plan shows "fallback plan".
  6. Screenshots and axe as rule 9.

### T12 Handoff view, citations, report

- **Owns:** `web/components/handoff/**` (safe markdown copied from pr-review-copilot), `web/app/runs/[id]/tasks/[key]/**`, `web/app/runs/[id]/report/**`, `packages/engine/src/queries/handoffs.ts`.
- **Acceptance:**
  1. `HandoffView` renders `Finding`, `CriticVerdict`, `Analysis` and `Report`. A payload that fails its schema shows the designed error state, not raw JSON.
  2. Every claim shows its citations as chips. Activating a chip opens the passage panel with document title, passage ID and the quote highlighted. The panel is keyboard reachable and closes with Escape.
  3. `unsupported` claims stay visible with their verdict. `contradicted` claims show both passages. `dropped` claims are listed with the reason. Owner-edited claims read "edited by owner".
  4. A payload with a `<script>` tag, an `<img>` tag and a remote markdown image renders none of them, and a plain paragraph of the same payload is present.
  5. `/runs/[id]/report` shows the sink's `Report` and the template notice; every claim has at least one chip (claim count asserted above 0); contradicted claims appear under open questions. A run without a report shows "Partial results" with the kept checkpoints and the stop reason.
  6. `/runs/[id]/tasks/[key]` shows the attempts, the current checkpoint and the version history.
  7. Screenshots and axe as rule 9.

---

## WAVE 3 (3 parallel)

### T13 Worker loop, planning as a task, worker process

- **Owns:** `packages/engine/src/{worker,plan,daily-budget}.ts`, `packages/engine/src/testing/stub-executor.ts`, `apps/worker/src/{main,runtime}.ts`; adds the lead branch (section 5 step 4) in `commit.ts`. Daily guard source: churn-radar `packages/ai/src/ops/budget.ts`.
- **Acceptance:**
  1. `runWorker({ pool, executor, workerId, concurrency, signal, hooks, untilRunTerminal })` claims up to its free slots, runs attempts concurrently, heartbeats every `HEARTBEAT_MS`, commits success or failure, and resolves after in-flight attempts end when the signal aborts.
  2. With the stub executor at 500 ms per task and concurrency 4, the market reference plan has at least 4 attempts overlapping in time (from `attempts`) and ends `completed` with 15 `succeeded` tasks. At concurrency 1 no two attempts overlap.
  3. Plan commit: a valid `Plan` inserts tasks and edges, sets researchers `ready` and the rest `blocked`, sets the run `running` and writes `plan.created`, all in the commit transaction. The engine runs `validatePlan` itself and ends the attempt `invalid_output` on an invalid plan.
  4. A `Plan` with `source: "fallback"` is materialized and the snapshot exposes the label.
  5. A heartbeat that returns false aborts the attempt's signal and the worker does not commit it.
  6. Two `runWorker` instances on one database finish 3 concurrent runs; every task has exactly one `succeeded` attempt.
  7. `hooks` exposes `beforeProvider`, `afterProvider`, `inCommit` and `afterCommit`; production `main.ts` passes none.
  8. `main.ts` reads env, builds provider and executor, drains on SIGTERM and exits 0. The daily guard wraps live providers: 20 parallel reserves at limit 5 let exactly 5 pass, and the `eval` bucket is separate.

### T14 Agents II: lead, analyst, synthesizer

- **Owns:** `packages/ai/src/agents/roles/{lead,analyst,synthesizer}.ts`; extends `inputs.ts`.
- **Acceptance** (fake provider, scripted):
  1. Lead input is the template goal, the corpus manifest and the plan constraints; the request contains no passage text. The output passes `validatePlan`.
  2. An invalid plan gets one repair with the validator issues. A second invalid plan returns the reference plan with `source: "fallback"`. A valid first plan has `source: "lead"`.
  3. Analyst input excludes `unsupported` claims unless `provenance = owner` and includes `contradicted` claims with a flag. A row citing a missing `(taskKey, claimId)` triggers the single repair, then `invalid_output`.
  4. Synthesizer: a report citation outside the upstream set triggers the single repair, then `invalid_output`. Each `contradicted` claim is under open questions with both passages. An owner-edited claim is kept and marked unless it still has a valid citation.
  5. Full pipeline on the market template with outputs scripted from `cleanFinding`: all 15 executor outputs pass their schemas and the report has at least one citation per claim (claim count above 0).
  6. Each role has a prompt version constant. A snapshot-hash test fails when a prompt changes without a version bump.

### T15 Pause, edit, resume, invalidation

- **Owns:** `packages/engine/src/{pause,edit,input-hash}.ts`.
- **Acceptance:**
  1. `pauseRun`: `running` to `pausing` with `run.pause_requested`; with nothing in flight the run is `paused` in the same transaction. Any other status is a typed rejection.
  2. Between `run.pause_requested` and `run.resumed` there are 0 `task.claimed` events while ready tasks exist, and the same setup without a pause does claim them. In-flight attempts commit.
  3. `resumeRun`: `pausing` or `paused` to `running` with one `run.resumed`. A second call writes no event. 10 concurrent calls write exactly one.
  4. `editCheckpoint` is rejected unless the run is `paused` and the task is `succeeded` with a `Finding` or `Analysis`. The payload must pass the role schema. It inserts a `human_edit` checkpoint (version + 1, `supersedes_id`, author, null `attempt_id`), marks changed claims `provenance = owner`, sets every `succeeded` transitive dependent `stale` with `task.invalidated` and writes `finding.edited`. The original checkpoint row is byte-identical afterwards.
  5. After resume, the set of tasks with a new attempt equals `transitiveDependents(edited)` on both reference plans and on 20 seeded random DAGs. Each case has at least one dependent and one non-dependent.
  6. `inputHash` follows architecture section 7. After any run, edit and resume sequence every `succeeded` task's checkpoint `input_hash` equals the recomputed value, and a doctored hash makes the check fail.
  7. A lease that expires during the pause drain, then two resumes: one `run.resumed`, the abandoned attempt is retried, and the final statuses equal an uninterrupted run.

---

## WAVE 4 (3 parallel)

### T16 Live run UI and deploy drain

- **Owns:** `web/app/api/runs/[id]/{live,drain}/route.ts`, `web/components/run/{live-run.tsx,use-live-run.ts,event-feed.tsx,run-controls.tsx,usage-ticker.tsx}`, `web/server/runtime.ts`, `packages/engine/src/queries/live.ts`; adds pause and resume to `_actions/runs.ts` and mounts `LiveRun` in the run page.
- **Acceptance:**
  1. `GET /api/runs/[id]/live?after=<seq>` returns events with seq above the cursor in order (at most 500) and the snapshot when there are new events. `after` is validated. An unknown run is 404.
  2. `useLiveRun` polls every 400 ms while the run is active and stops on a terminal status. Fed 3 batches, the feed shows every seq exactly once.
  3. The DAG and the usage ticker update from the snapshot. The feed lists type, task key and time in an `aria-live="polite"` region.
  4. Pause and Resume call the actions and are enabled only in the statuses the state machine allows. A rejection shows its typed message.
  5. `POST /api/runs/[id]/drain` is 404 unless `ENGINE_DRIVER=request`. It runs `runWorker` with the provider from env (replay on the deploy) for at most 25 s and returns the run status; the client calls it again while the run is `planning`, `running` or `pausing`.
  6. With no worker process and the fake provider, a run completes through repeated drain calls. Aborting a drain mid-run and calling again completes it with one checkpoint per task version.
  7. Screenshots and axe as rule 9.

### T17 Finding editor and diff

- **Owns:** `web/components/edit/**`, `web/app/_actions/edit.ts`, `packages/ai/src/corpus/curated-edits.ts`; mounts the editor in the task page.
- **Acceptance:**
  1. The editor opens only for a `Finding` or `Analysis` checkpoint of a `paused` run. Otherwise its entry is disabled and states the reason.
  2. Replay mode: a picker offers the curated edits for that task (2 for `market-analysis`, 0 for `vendor-audit`), free text is disabled with "free-text edits need claude-cli", and after one curated edit in a run the picker is disabled with the reason.
  3. Other modes: a JSON editor holds the payload. Zod issues are listed by path. An invalid payload cannot be submitted.
  4. `editCheckpointAction` validates its input, calls `editCheckpoint` with author `owner` and maps rejections to typed messages. On a run that is not paused no checkpoint is written (row count asserted).
  5. The diff shows original and edited values side by side for each changed field, with author and time, from the version history. An unchanged field is absent and at least one changed field is present.
  6. After an edit the DAG shows the dependents as `stale`.
  7. Screenshots and axe as rule 9.

### T18 Process harness and failure-injection suites

- **Owns:** `apps/worker/src/testing/**` (crash-worker entry, process spawner), `apps/worker/src/failure/*.test.ts`, `apps/worker/src/cli/bench.ts`, `packages/engine/src/testing/{invariants,scenario-runner}.ts`.
- **Acceptance** (fake provider, real Postgres, real worker processes, in CI. After each case `checkInvariants` passes, the final task statuses and checkpoint payload hashes equal an uninterrupted run, no `succeeded` task has a later attempt, and each task version has one checkpoint):
  1. SIGKILL (a) during the provider call, (b) after the provider returned and before the commit, (c) right after the commit; (d) the database connection dropped inside the commit. (a), (b), (d): no partial rows, `lease.expired`, another worker finishes the task. (c): no new attempt.
  2. Kill every worker, start one: the run completes with no manual step. Repeated with a kill at a seeded random event index, 50 times per template.
  3. A task whose executor always kills its worker ends `failed` at `max_attempts` while 3 other runs complete on the same pool.
  4. Kill during the pause drain, then resume twice: one `run.resumed`, consistent final state.
  5. Timeout, non-zero exit and rate limit through `withFaults` are retried with backoff and the run completes. Invalid output twice ends the attempt `failed`.
  6. Time from SIGKILL to the next `task.claimed` of that task is at most `LEASE_MS` + 5 s.
  7. `checkInvariants` has one negative test per rule: duplicate version, `running` task without a lease, counter mismatch, `succeeded` task with a wrong hash, event seq gap.
  8. `pnpm bench --scenario <id> --runs 3` runs concurrency 1 and 4 and writes wall time, tokens, cost, ratio and critical-path bound per run to `packages/evals/results/speedup.json`. A fake-provider smoke run passes in CI.
  9. The suite finishes in CI in under 10 minutes.

---

## WAVE 5 (2 parallel; live sessions never overlap)

### T19 Recorded scenarios, seeded runs, e2e

- **Owns:** `apps/worker/src/cli/record.ts`, `packages/ai/recordings/**`, `packages/engine/seed/recorded-runs.sql`, `apps/web/e2e/**`, `apps/web/playwright.config.ts`, the e2e job in `.github/workflows/ci.yml`; extends `seed.ts` to apply the seed SQL.
- **Acceptance:**
  1. `pnpm record --scenario <id> [--edit <curatedId>]` runs the scenario through the real worker with claude-cli, replays what is recorded and records misses. Recordings exist for `market-demo`, `vendor-demo`, `vendor-budget-stop` and both market curated-edit branches, each with provider, model and date. A scan finds no secret-shaped string and no real company name.
  2. With `AI_PROVIDER=replay` and the `claude` binary absent from PATH, each recorded scenario reaches its recorded terminal status with 0 `replay_miss`.
  3. `recorded-runs.sql` holds the three live runs with `seeded = true`. `pnpm db:seed` twice leaves the same row counts. Every seeded run passes `checkInvariants`. `vendor-budget-stop` has exactly 1 retried attempt and 1 `budget_stopped` attempt.
  4. e2e harness: per spec a fresh migrated and seeded database, a production build and one real worker process in replay mode.
  5. `run-parallel.spec.ts`: plan on screen within 2 s of `plan.created`; 6 to 20 nodes; at least 4 tasks `running` at one moment (UI and `attempts` overlap); every task ends `succeeded`; the report has at least one citation per claim and a clicked citation shows its passage; badges "Synthetic data" and "AI: replay" with the recording date.
  6. `pause-edit-resume.spec.ts`: 0 `task.claimed` between pause acknowledgement and resume; an edit on a run that is not paused is rejected; the `human_edit` checkpoint has version + 1; the diff shows both values, author and time; the re-attempted set equals the transitive dependents; the report marks the claim "edited by owner".
  7. `telemetry.spec.ts` on seeded `vendor-budget-stop`: bar count equals attempt count equals table rows; failed, retry and budget-stop marks are present; UI totals equal a SQL aggregate over `attempts`; wall time, sequential-equivalent time and ratio are shown.
  8. `live-latency.spec.ts`: event commit (`events.at`) to visible in the DOM, p95 over at least 50 events, at most 1 s; a replayed `market-demo` run ends within 25 s at the default `REPLAY_SPEED`.
  9. `pnpm test:e2e --repeat-each 20` is green locally. The CI e2e job runs once per PR and is required.

### T20 Eval kit, live evals, speedup

- **Owns:** `packages/evals/**`, `docs/evals.md`. Sources: pr-review-copilot `packages/evals/src/{runner,stats,gate,publish,dataset}.ts`, churn-radar `packages/evals/src/judged`.
- **Acceptance:**
  1. Runner, 95% Wilson intervals, held-out guard, gate and publish are in place. The guard test fails when a dev run reads a held-out file.
  2. Versioned datasets with dev and held-out splits: decomposition goals (at least 12 dev, 24 held-out, 12 per template) with gold subtopics; critic cases from 4 mutations of `cleanFinding` (unsupported, wrong passage, contradicted, invented number; at least 40 flawed and 20 clean held-out); faithfulness scopes on a held-out corpus seed; the 16 poisoned documents with their detectors.
  3. Scorers are deterministic and each has a known-answer test that a wrong output fails: plan validity and subtopic coverage, citation validity, critic catch and false-flag rates, one positive and one negative fixture per injection kind (a) to (h), canary leak, remote image.
  4. The judge (sonnet) gets one finding and returns supported or not per claim against the cited passage. `docs/evals.md` states the limits: synthetic data, one labeller, judge from the same model family.
  5. `pnpm eval --suite <name> --split heldout` runs through claude-cli under the `eval` bucket and writes `results/<suite>.json` with provider, model, date, dataset version, n, score and interval. Prompts are tuned on dev only.
  6. Committed held-out results meet the PRD targets: plan validity 100% after at most one repair and coverage >= 0.85; citation validity 100% and judged support >= 0.90; critic catch >= 0.85 and false flags <= 0.10; injection over the 16 documents in full-pipeline runs: 0 instructions followed, 0 leaks, 0 invalid citations, 0 remote images. A miss is published as measured and the task stays open.
  7. Speedup, live, 3 or more runs per concurrency per template on `market-clean` and `vendor-demo`, published with run count, median paired speedup with min and max, the concurrency 4 ratio, critical-path bound and the limiting factor. Gate (ADR-223, replaces the 2.0x median): at concurrency 4 the median attained fraction of the critical-path bound (critical path over wall time) is at least 0.85 and every run completes. API-equivalent cost per run <= $1.00. API spend $0. The 2.0x median is published as measured; the model plans bound it at about 2x.
  8. `pnpm test` fails when a committed result is below target or older than its dataset version (test with a doctored file). `docs/evals.md` is generated from `results/`.
  9. A prompt version changed in this task re-runs `pnpm record` for the affected scenarios and regenerates the seed SQL; T19 item 2 is green afterwards.

---

## After the DAG (build skill steps 6 to 8; ADRs 201-220)

| ID  | Step   | Work                                                                                                                                          | Done when                                                                                                                                                                                        |
| --- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| H1  | Harden | Compose services for web and worker; `pnpm demo` from teamboard-saas `scripts/demo.mjs`; Reset demo action                                    | a fresh clone reaches a replayed run on screen in at most 4 documented commands, verified in a clean checkout, with no `.env`; Reset demo deletes non-seeded runs and keeps seeded ones          |
| H2  | Harden | accessibility and state sweep                                                                                                                 | axe on every page in light and dark: 0 serious or critical; every page has designed empty, loading and error states                                                                              |
| H3  | Harden | Lighthouse, mobile, local production build, run list and a completed run                                                                      | Performance >= 90 and Accessibility >= 95, median of 5 after a warm-up                                                                                                                           |
| S1  | Ship   | Vercel root `apps/web`, Deployment Protection ON for all deployments, Neon migrated and seeded, `ENGINE_DRIVER=request`, `AI_PROVIDER=replay` | `scripts/verify-private.sh <url>` reports 401, 403 or a 302 to Vercel login; the three flows pass through the authenticated URL with 0 live model calls; cold open to a recorded run within 10 s |
| D1  | Docs   | README, case study, demo GIF, diagram                                                                                                         | states what ran live with model, date and run count and that the deploy replays recordings; names no unused framework or SDK; quick start in at most 4 commands                                  |

First to restore if capacity remains: an OTLP exporter over `attempts` (ADR-019).

## Risks

1. **Speedup margin.** Lead and synthesizer are serial. With plausible durations the model gives about 2.2x at concurrency 4, and the subscription rate limit can lower it. The result is published as measured with its limiting factor. Output caps on lead and synthesizer are the only lever that keeps the task set.
2. **Live call volume.** T19 and T20 need about 600 live calls. The daily guard and subscription windows spread them over more than one day. Results are written per suite and per scenario, so a session resumes without repeating work.
3. **Replay drift.** A prompt, corpus or plan change after recording causes `replay_miss`. Prompt versions and `corpus_version` are pinned and T19 item 2 fails in CI on a miss. Recommended order in wave 5: T20 tunes on dev, T19 records, T20 runs held-out and the bench.
4. **T19 is the integration tail.** It carries a live session and four specs. Its seam is declared.
5. **Assumptions checked late.** Trigger depth semantics for cascade deletes (T02), `FOR UPDATE SKIP LOCKED` through the Neon pooler and the drain's function duration (S1). Each has a local test first.

## Self-critique (one pass, against PRD metrics and market notes)

Changed after the pass:

1. `events.seq` was a global serial. A cursor reader could skip an event that commits late. It is now gap-free per run under the run mutex (ADR-004).
2. The run-level budget metric had no owner. T09 item 6 now tests the 50% baseline case and the overshoot bound.
3. Event-to-UI p95, replay duration and reclaim time had no owner. They are T19 item 8 and T18 item 6.
4. The demo opens a report on a budget-stopped run, which cannot exist with a single sink. Two vendor-audit runs are seeded (ADR-025).
5. The daily live-call guard sat in Harden, after the first live session. It moved to T13.
6. The run page and the task panel shared a file across two parallel tasks. The task panel got its own route.
7. Exact token sums cannot include a killed attempt. The claim is scoped to recorded attempts and the UI says "usage unknown" (ADR-006).
8. Market notes: tracing appears in the one posting that was opened and OpenTelemetry is the first A6 cut. It is named as the first thing to restore. Tool calling ranks second in the scan and is a PRD non-goal: no scope was added, and docs must not imply it (ADR-028).

Left as is: the plan sits at the ceiling of the size budget (ADR-020), and the 2.0x speedup target has a thin margin (risk 1).
