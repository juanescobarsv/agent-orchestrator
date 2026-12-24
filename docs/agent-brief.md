# Agent brief

Read this instead of every doc. Then read only your task in `docs/plan.md` and the sections of `docs/architecture.md` it names.

Goal: a lead agent plans a DAG of subagent tasks. Workers run them in parallel on a Postgres queue with leases, checkpoints, token budgets, pause, human edit, resume and telemetry. Synthetic data. Public repo.

## Stack

TypeScript 5.9.3 strict, pnpm 12, Turborepo, Node 22. Next.js 16 App Router, React 19, Tailwind 4. Postgres 17, Drizzle, `pg`. Zod 4. Vitest 5, Playwright. Recharts on the telemetry route only.
Do not add: auth library, Redis, workflow framework, agent SDK, `api` provider, OpenTelemetry, `@xyflow/react`.

## Layout

- `packages/shared`: Zod contracts, `dag.ts`, `plan/validate.ts`, env, logger. No `node:` imports.
- `packages/engine`: schema, migrations, all SQL, `runWorker`, `queries/*`, `testing/*`.
- `packages/ai`: `llm` (fake, replay, claude-cli, recorder), `guard`, `agents`, `corpus`, `data/`, `recordings/`. No database.
- `packages/evals`: runner, datasets, suites, results.
- `apps/web`: routes, server actions, components. `apps/worker`: `main.ts`, CLIs, failure tests.

Apps import `engine` and `ai`. Both import `shared`. `engine` and `ai` never import each other.

## Rules

1. Every state change goes through an engine function that locks the run row first and writes its event in the same transaction. No SQL on engine tables outside `packages/engine`.
2. No model call inside a transaction. Commits are fenced by `status = running`, `lease_owner`, `attempt_no`, `lease_expires_at > now()`.
3. `events` and `checkpoints` are insert-only and ended `attempts` are immutable (triggers). Never work around a trigger.
4. Zod at every boundary: env, actions, routes, provider output, payloads read from the database, fixtures.
5. Documents, titles and upstream text are untrusted: only inside `wrapUntrusted` blocks. Agents have no tools.
6. Synthetic data only. No real company name. Fixture URLs end in `.invalid`. Build secret-shaped test strings at runtime.
7. Public repository and public demo: no secrets, personal e-mail addresses or private data in git; the demo stays read-only (PUBLIC_DEMO).
8. Never claim a framework or SDK that is not used. "Exactly-once" applies to persisted effects only.
9. Frozen after T01: every `package.json`, lockfile, `turbo.json`, tsconfig, ESLint and Vitest configs, `.env.example`, `shared/src/env.ts`. Frozen after T02: schema and migrations. Ask the orchestrator to serialize a change.
10. Touch only the files under "Owns". ADRs: only your reserved numbers (table in `docs/decisions.md`), 3 to 6 lines.
11. Tests: local Postgres through `DATABASE_URL_TEST`; shorten leases by config, no fake timers; no wall-clock assertion under 1.5 s; every new test must be able to fail.
12. UI: tokens only, Geist Mono for numerals and IDs, status as icon plus label, badges "Synthetic data" and "AI: <provider>", light and dark screenshots in `docs/screenshots`, axe 0 serious or critical.
13. Size: target 400 hand-written lines, stop at 450, push the passing subset and report the split. Verbatim copies, data and generated files do not count; list copies with their source in the PR (sources: ADR-021).
14. Conventional commits. One PR per task, title ends with the task ID. Report in at most 15 lines. Push WIP before your turn limit.

## Commands

```
pnpm install && docker compose up -d db
pnpm db:migrate && pnpm db:seed
pnpm dev            # web
pnpm worker         # one worker process
pnpm turbo run typecheck lint test --filter=<package>...   # per task
pnpm typecheck && pnpm lint && pnpm test && pnpm build     # per wave
pnpm test:e2e       # after T19
pnpm record --scenario <id> | pnpm eval --suite <name> --split dev | pnpm bench --scenario <id>   # live, local only
```

## Tasks

| ID  | Title                                                  | Wave | Deps                         |
| --- | ------------------------------------------------------ | ---- | ---------------------------- |
| T01 | Toolchain, env, shared contracts, CI Postgres          | F    | none                         |
| T02 | Schema, append-only triggers, DB runtime, test harness | F    | T01                          |
| T03 | Corpus generator, market-analysis template, seed       | F    | T02                          |
| T04 | UI primitives, app shell, health, run list             | F    | T03                          |
| T05 | DAG rules, plan validation, vendor-audit template      | 1    | T03                          |
| T06 | Queue: run creation, events, claim, leases             | 1    | T02                          |
| T07 | LLM layer and guards                                   | 1    | T01                          |
| T08 | Telemetry view                                         | 1    | T02, T04                     |
| T09 | Fenced commit, retries, budgets                        | 2    | T06                          |
| T10 | Agents I: executor, researcher, critic                 | 2    | T07, T03                     |
| T11 | Run detail: DAG view and start run                     | 2    | T04, T05, T06                |
| T12 | Handoff view, citations, report                        | 2    | T04, T07                     |
| T13 | Worker loop, planning as a task, worker process        | 3    | T09, T05, T07                |
| T14 | Agents II: lead, analyst, synthesizer                  | 3    | T10, T05                     |
| T15 | Pause, edit, resume, invalidation                      | 3    | T09, T05                     |
| T16 | Live run UI and deploy drain                           | 4    | T11, T13, T15                |
| T17 | Finding editor and diff                                | 4    | T12, T15                     |
| T18 | Process harness and failure-injection suites           | 4    | T13, T15                     |
| T19 | Recorded scenarios, seeded runs, e2e                   | 5    | T08, T12, T14, T16, T17, T18 |
| T20 | Eval kit, live evals, speedup                          | 5    | T14, T18                     |

F = foundation, sequential, merged before fan-out. After the DAG: H1 compose and `pnpm demo`, H2 accessibility, H3 Lighthouse, S1 ship, D1 docs.
