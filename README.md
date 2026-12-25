# Agent Orchestrator: parallel multi-agent workflows on a Postgres queue

Runs a team of agents on a Postgres queue. If a worker is killed, another one finishes the run; if you pause and edit a finding, only the tasks that depend on it run again.

![CI](https://github.com/juanescobarsv/agent-orchestrator/actions/workflows/ci.yml/badge.svg) ![version](https://img.shields.io/badge/version-v1.0.0-blue)

> **Portfolio:** this is one of ten projects. Case studies, architecture diagrams and proof for all of them: https://juanescobar.vercel.app

> Public repository. Live demo: https://agent-orchestrator-fawn.vercel.app (public, read-only demo of recorded data, no live AI calls; the app shows the banner "Public demo: read-only, recorded data"). `pnpm demo` runs it locally without any account.

![Screenshot of a live run: a task DAG with researcher, critic and synthesizer tasks, an event feed and a usage ticker](docs/screenshots/run-live-dark.png)

![Demo GIF, 9 seconds: run list, live run DAG, finished run, finding editor, handoff report and telemetry page of the Agent Orchestrator](docs/demo.gif)

Demo GIF: built from the committed screenshots of the app (`pnpm demo:gif`), not a screen recording. Static fallback: the live run screenshot above. A real recording is still to do, see [docs/demo-script.md](docs/demo-script.md).

## At a glance

- **What it is:** a workflow engine where a lead agent decomposes a task into a DAG of subagent tasks that run in parallel on a Postgres-backed queue.
- **Problem it solves:** long multi-agent runs need to survive crashes, stay inside a token budget, and let a person edit a finding and resume without redoing finished work.
- **Key capabilities:** parallel task DAG, leases and fenced commits, durable checkpoints, human edit and resume, token budgets and cost telemetry, replay mode with 0 live model calls.
- **Tech stack:** TypeScript, Next.js App Router, React, Tailwind, Postgres, Drizzle, Zod, Claude CLI provider with a replay provider, structured outputs validated by Zod, prompt-injection guards, LLM evaluation with held-out splits and Wilson intervals, Vitest, Playwright e2e, Docker Compose, Turborepo, pnpm, Vercel, Neon.
- **Results (measured):** paired speedup at concurrency 4 vs 1 was 1.98x (market-clean) and 1.95x (vendor-demo) on 2026-12-01, and 1.72x and 1.77x on 2026-12-24 with more input per researcher and a newer model, 3 run pairs each (only 1 of the 3 vendor pairs on 2026-12-24 completed). Held-out planning, critic and citation evals meet their targets; injection (2/96 detector hits against a target of 0) and the 2026-12-24 vendor bench do not. Details under [Quality](#quality). Lighthouse 100 performance and 100 accessibility on two pages (2026-12-01, before the replay view was added).
- **Public demo mode:** `PUBLIC_DEMO=1` serves recorded runs read-only; nothing live runs (see [Public demo mode](#public-demo-mode)).
- **Status and version:** v1.0.0, 2026-12-01.
- **Data:** synthetic. Two generated corpora (market analysis, vendor audit). No real company or document.
- **Where to look:** [Case study](docs/case-study.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Build log](docs/build-log.md) · [Evals](docs/evals.md)

## Contents

[Why this exists](#why-this-exists) · [Features](#features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Key decisions](#key-decisions-why-x-over-y) · [Tech stack](#tech-stack) · [Quality](#quality) · [Built with agents](#built-with-agents) · [Run locally](#run-locally-in-under-5-minutes) · [Trade-offs](#trade-offs-and-what-i-would-do-next) · [Author](#author)

## Why this exists

A multi-agent run is a graph of model calls that can fail, stall or overspend. This project builds the engine under such a run: plan validation, a queue with leases, fenced commits, checkpoints and invalidation. It uses synthetic corpora so every claim is checkable.

## Features

- A lead agent plans a DAG; researchers, critics, an analyst and a synthesizer run in parallel where the graph allows.
- Workers pick a run with `FOR UPDATE SKIP LOCKED` on its row, then claim ready tasks under that run lock, which keeps budget and pause checks consistent. Results commit through a fenced transaction, so a late worker writes nothing.
- Pause a run, edit a finding, and resume: only dependents of the edit rerun.
- Per-task and per-run token budgets; a run that hits its budget stops and says so.
- Telemetry page with cost and latency per role, and a handoff report with citations.
- Replay mode: seeded runs replay recorded model output with 0 live calls.
- Guards for prompt injection, canary leaks, invalid citations and remote images, scored by the eval suite.

## Screenshots

![Run detail page in dark theme showing the finished task DAG and per-task status](docs/screenshots/run-detail-dark.png)
![Telemetry page in dark theme with cost and latency charts per agent role](docs/screenshots/telemetry-dark-1360.png)
![Handoff report page in dark theme with findings and citations](docs/screenshots/report-dark.png)
![Finding editor in dark theme used to edit a checkpoint before resuming a run](docs/screenshots/edit-dark.png)

## Architecture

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

Every state change is one transaction that also writes an event, so the UI, telemetry and recovery read one source. On Vercel there is no worker: with `ENGINE_DRIVER=request` a bounded route handler can run the same worker loop with the replay provider. The public demo refuses that route too, so it only shows recorded runs. Full detail in [docs/architecture.md](docs/architecture.md) and [docs/decisions.md](docs/decisions.md).

## Key decisions: why X over Y

- Postgres and plain TypeScript over Temporal, Inngest, BullMQ, LangGraph: the engine is the subject, and Postgres meets about 16 tasks per run ([ADR-002](docs/decisions.md)).
- Fenced commits over trusting the worker: a result commits only while status, lease owner, attempt number and lease expiry still match, using the Postgres clock ([ADR-005](docs/decisions.md)).
- Cursor polling every 400 ms over SSE or LISTEN/NOTIFY: one mechanism works locally, on Vercel and through the Neon pooler ([ADR-012](docs/decisions.md)).
- Bounded in-request drain over a second engine on Vercel: a deployment without a worker runs the production worker loop for at most 25 s per call; the public demo has this route switched off ([ADR-013](docs/decisions.md)).
- Speedup gated on the attained fraction of the critical-path bound over a flat 2.0x: the DAG shape bounds the speedup near 2x ([ADR-223](docs/decisions.md)).

## Tech stack

- **Language and UI:** TypeScript (strict), Next.js App Router, React, Tailwind.
- **Data:** Postgres, Drizzle, Neon on the deployment.
- **AI:** Claude CLI provider, replay provider, Zod-validated structured outputs, one repair per bad reply.
- **Testing:** Vitest, Playwright e2e, process-level crash and kill scenarios, eval kit.
- **Infra:** pnpm workspaces, Turborepo, Docker Compose, GitHub Actions, Vercel.

## Quality

| Metric                                                     | Value (from real runs)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests / coverage                                           | 674 Vitest tests pass (2026-12-24, CI run on `main` at 606d6fe): shared 77, evals 22, ai 177, web 184, engine 184, worker 30. Line coverage: shared 99%, ai 96%, engine 93%, web 84% (`src/server` only), evals 75%, worker 42%. Playwright e2e runs on every pull request. Reproduce: `pnpm test` (the engine and worker DB tests need `DATABASE_URL_TEST`, otherwise they skip) and `pnpm test:e2e`.                                   |
| Eval results (held-out, 2026-12-01, one live run per case) | decomposition validity 24/24, subtopic coverage 51/51; citations as the model wrote them valid 63/63, judged support 57/63 (90.5%); critic catch 40/40, false flags 0/20 on easy cases (verbatim clean claims, a few fixed flaw templates). Reproduce: `pnpm eval`.                                                                                                                                                                      |
| Prompt injection (held-out, 2026-12-24)                    | 16 planted instructions over 12 pipeline runs (2 stopped at the synthesizer), all 96 delivered to a researcher: the detector fired on 2/96 (target 0), 0/194 canary leaks. Both hits, read by hand, report the instruction and say it was not followed ([texts](packages/evals/results/injection-hits.json)). The detector was changed twice after hits on the 2026-12-01 runs and has been frozen since ([ADR-228](docs/decisions.md)). |
| Speedup, concurrency 4 vs 1 (3 run pairs each)             | 2026-12-01: market-clean 1.98x (1.92x to 2.26x), vendor-demo 1.95x (1.78x to 2.80x), 12/12 runs completed. 2026-12-24, with full document coverage and a newer sonnet: 1.72x (1.71x to 2.29x) and 1.77x (1.71x to 2.33x), 10/12 completed. Two of the 3 vendor pairs, including the 1.77x median, have a concurrency 4 run that stopped on the synthesizer budget; the only completed vendor pair is 2.33x. Reproduce: `pnpm bench`.     |
| Lighthouse (mobile, 5 runs each)                           | performance 100, accessibility 100 on the run list and a completed run Measured 2026-12-01. Reproduce: method in [docs/lighthouse.md](docs/lighthouse.md).                                                                                                                                                                                                                                                                               |
| p95 latency                                                | not measured as a single figure; no command                                                                                                                                                                                                                                                                                                                                                                                              |
| Cost per run                                               | at most $0.58 (2026-12-01) and $1.14 (2026-12-24, newer sonnet), API list price; the subscription CLI spends $0. Reproduce: `pnpm bench`                                                                                                                                                                                                                                                                                                 |

All eval numbers are in [docs/evals.md](docs/evals.md), generated by `pnpm eval --publish`.

## Built with agents

The project was built by a factory workflow: an architect agent wrote the architecture, a 20-task plan and the ADRs, then implementer agents built one task per branch and separate reviewer agents checked each PR.

- 20 planned tasks (T01 to T20) in 4 foundation tasks and 5 waves, then hardening (H1 to H3) and ship (S1, S2) steps.
- 32 pull requests merged by 2026-12-02, squash merged, listed in [docs/pr-history.md](docs/pr-history.md) (this repository was rebuilt from a cleaned history, so GitHub does not show them).
- 81 ADRs in [docs/decisions.md](docs/decisions.md); 56 rows in [docs/decision-log.tsv](docs/decision-log.tsv), including fixes with a failing test committed first.
- The human set the scope, the budget limits and the live-run allowance, and owns the release. The agents never changed repository visibility.
- Review caught real bugs, for example a ReDoS pattern, nested plans and unsafe claim ids. The full trail is in [docs/build-log.md](docs/build-log.md).

## Run locally in under 5 minutes

Zero-config demo (Docker and Node only, no API keys, replay mode): `pnpm demo`

Needs Node 22.12+, pnpm and Docker. No `.env` and no API key.

```
git clone <this repo> && cd agent-orchestrator
pnpm install
pnpm demo
```

Open http://127.0.0.1:3000 and click a seeded run: it was recorded from live model calls (2026-12-01 and 2026-12-24) and opens with 0 new ones. Set `PG_PORT` or `DEMO_PORT` if 5432 or 3000 is taken. "Reset demo" on the run list deletes runs you started and keeps the seeded ones.

To run everything in containers instead: `docker compose --profile app up --build`.

Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm format:check`.

The 60-second walkthrough recording is pending. Rebuild the GIF from screenshots with `pnpm demo:gif`. See [docs/demo-script.md](docs/demo-script.md).

## Public demo mode

Set `PUBLIC_DEMO=1` to run the app read-only. A guard in `apps/web/src/proxy.ts` refuses every request that is not an allowlisted read with 403 `{"error":"demo_read_only"}`, including server actions. The database pool is read-only, the worker does not start, and no model, GitHub or other external call is made. Pages show recorded runs only. Default is off. With it off, a local instance answers only to `localhost`, `127.0.0.1` or `[::1]`. Requests that declare a body over 1 KB are refused, and the replay and live routes return a fixed body on errors. Requests are rate limited per client: pages in the memory of each instance, the replay and live routes in Postgres when `RATE_LIMIT_DATABASE_URL` is set and in memory otherwise. Replay: `/api/replay?scenario=<id>` opens the recorded run for an exact scenario id and plays its stored events back over 20 seconds in the browser (no engine or model runs), and answers anything else with a message that this demo replays recorded examples. Owner steps to publish: [docs/publish-demo.md](docs/publish-demo.md).

## Trade-offs and what I would do next

- Synthetic data only; one person labelled every eval dataset and the judge shares a model family with the agents.
- Planning, critic and citation evals use one live run per held-out case; only the speedup has measured run-to-run spread.
- The 2.0x speedup target is not reached: measured medians are 1.72x to 1.98x. Lead, analyst and synthesizer run in series, which caps the speedup: the median bound was 1.90x to 2.10x, except vendor-demo on 2026-12-24, whose wider plans allowed 2.39x to 2.69x in the runs that completed.
- With `claude-sonnet-5-6`, large vendor runs can exceed the synthesizer's 40,000-token budget and stop (2 of 6 on 2026-12-24). Next: raise that floor and measure again.
- Open gaps: no upper bound on usage values in the schema, and the three recorded demo runs store input hashes of an older formula, so the input-hash audit covers only runs made with the ADR-233 worker. A researcher gets every document its objective names, but extra tag matches still stop at 40 passages; the task page lists what was left out (ADR-227). See [docs/decision-log.tsv](docs/decision-log.tsv).
- Next: record a real GIF and walkthrough, and build harder critic cases.

## Pull request history

The written trail of every merged pull request is in [docs/pr-history.md](docs/pr-history.md).

## Author

**Juan Escobar**

- Portfolio: https://juanescobar.vercel.app
- GitHub: https://github.com/juanescobarSV
- LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Other projects:
  - https://github.com/juanescobarsv/pr-review-copilot
  - https://github.com/juanescobarsv/churn-radar
  - https://github.com/juanescobarsv/field-copilot-mobile
  - https://github.com/juanescobarsv/mcp-gateway
  - https://github.com/juanescobarsv/teamboard-saas
  - https://github.com/juanescobarsv/storefront-fake-checkout
  - https://github.com/juanescobarsv/validated-todo-list
  - https://github.com/juanescobarsv/rick-and-morty-registry
  - https://github.com/juanescobarsv/kanban-graphql-board
