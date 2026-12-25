# Build log

## Phase 1 Plan

Architect wrote architecture.md, plan.md (20 tasks: T01-T04 foundation, then 5 waves of 4,4,3,3,2), decisions.md (28 ADRs), agent-brief.md.

## Branch ledger

| Task | Branch                              | PR  | Status |
| ---- | ----------------------------------- | --- | ------ |
| T01  | feat/t01-toolchain-shared-contracts | #3  | merged |
| T02  | feat/t02-schema-db-runtime          | #4  | merged |
| T03  | feat/t03-corpus-seed                | #5  | merged |
| T04  | feat/t04-ui-shell                   | #6  | merged |
| T05  | feat/t05-dag-rules                  | #8  | merged |
| T06  | feat/t06-queue                      | #7  | merged |
| T07  | feat/t07-llm-layer                  | #9  | merged |
| T08  | feat/t08-telemetry                  | #10 | merged |
| T09  | feat/t09-fenced-commit              | #11 | merged |
| T10  | feat/t10-agents-i                   | #14 | merged |
| T11  | feat/t11-run-detail                 | #12 | merged |
| T12  | feat/t12-handoff-report             | #15 | merged |
| T13  | feat/t13-worker-loop                | #16 | merged |
| T14  | feat/t14-agents-ii                  | #18 | merged |
| T15  | feat/t15-pause-resume               | #13 | merged |
| T16  | feat/t16-live-ui                    | #19 | merged |
| T17  | feat/t17-finding-editor             | #17 | merged |
| T18  | feat/t18-process-harness            | #20 | merged |
| T19  | feat/t19-scenarios-e2e              | #22 | merged |
| T20  | feat/t20-eval-kit                   | #21 | merged |

- T07 fix round 3: sanitizeMarkdown strips whole `!` runs before `[` and throws when 20 passes do not converge.
- T10 fix round 1: researcher claim ids must match `/^[A-Za-z0-9_.:-]{1,64}$/` and be unique (bad replies get the single repair, then `invalid_output`); the critic throws `ExecutorError` on a malformed upstream id; the objective is wrapped as untrusted; passage and MAX_PASSAGES caps have tests; canary scope recorded in ADR-146.
- T13: worker loop, plan commit, daily guard, worker process. Fixed commit usage validation; added mutation guards for fence, run lock and skip scope. Process executor wiring waits on T10 (#14).
- T18: process harness (crash worker, spawner), checkInvariants, scenario runner, SIGKILL / kill-all (50 per template) / poison task / pause-drain / provider-fault suites. Bench CLI (item 8) not in this PR (size cap).
- T16: live run UI (cursor poll, event feed, usage ticker, pause/resume), request-driver drain route, `getLiveRun` query. Report link added to the run page.
- T14: lead, analyst, synthesizer agents; lead fallback to the reference plan; per-role prompt versions with a hash snapshot; synthesis now depends on researchers and critics (ADR-166 to ADR-168).
- T17: finding editor, curated edits (market-analysis research-1), diff from version history, `getEditContext` read query, e2e on the edit flow.
- T20: eval kit (datasets v1 with dev and held-out splits, split guard, Wilson intervals, gate, generated `docs/evals.md`), sonnet judge, `pnpm bench` (T18 item 8). Live held-out, one run each: decomposition 24/24 valid, coverage 51/51; critic catch 40/40, false flags 0/20; citation validity 63/63, judged support 57/63; injection 1/96 detector hits (a critic rationale quoting the injected phrase while refusing it), 0 leaks, 0 invalid citations, 0 remote images. Speedup, 3 pairs per template: market-clean median 1.91x (1.56 to 2.37, bound 1.99x), vendor-demo 1.54x (1.46 to 2.13, bound 2.22x); 2 of 12 runs budget_stopped (lead gave the synthesizer 20k and 30k tokens). Gate red on those misses; task stays open. Fixed: critic on an empty finding sent an empty prompt and failed the run. Size 1,427 counted lines, over the 450 cap.
- T20 round 2: speedup diagnosed as critical-path bound (c4 wall within 0-12% of the critical path, claim latency 0.02-0.03 s, FIFO simulation matches wall within 1.5 s). ADR-221 floors the synthesizer budget at 40k (0 budget stops in 9 finished re-measure runs, max use 32.5k). ADR-222: the injection detector skips a quoted report of the phrase (rescored 0/96). ADR-223 gates speedup on attained fraction of the critical-path bound >= 0.85 (re-measure, market c4: 0.91, 1.00, 0.90). The bench refuses to start beside an unfinished run. Speedup gate still red on the committed runs: the clean 12-run re-measure did not finish (provider timeouts, 1 h limit).
- T19: record CLI and five recordings (market-demo, vendor-demo, vendor-budget-stop, two market edit branches), seeded runs in `recorded-runs.sql`, per-spec e2e stack, four specs (run-parallel, pause-edit-resume, telemetry, live-latency), "Recorded <date>" badge, required-by-owner e2e CI job. The e2e run found an engine bug (ready dependents stayed ready after an edit); fixed with a failing test first (ADR-193). Size exception: recordings, seed SQL and spec harness exceed the 450-line cap; recordings and SQL are generated data.
- T20 round 3: merged main (T19), kept canonical task keys plus the synthesizer floor in lead `finalize`. `pnpm record` replayed the three seeded scenarios with 0 live calls; seed SQL regenerated. Clean 12-run bench under `caffeinate -ims`: 12/12 completed, c4 attained market-clean 0.94 (min 0.94), vendor-demo 1.00 (min 0.99); paired speedup 1.98x (1.92 to 2.26) and 1.95x (1.78 to 2.80), below the ungated 2.0x PRD figure; max cost $0.58 per run. Injection: 1/96 raw hit was a verbatim citation quote of the poisoned passage; ADR-224 blanks quotes for the instruction detectors, rescored 0/96.
- H1: compose `app` profile (setup, web, worker), `pnpm demo` (`scripts/demo.mjs`), Reset demo (engine `resetDemo`, `POST /api/demo/reset`, button on the run list). Verified in a `git clone` with no `.env`: 3 commands in all (clone, `pnpm install`, `pnpm demo`) reach a seeded replayed run at 200 with the worker up; the compose profile builds and serves web at 200. ADRs 201-205. Root `package.json` `demo` script edited (frozen file) as the task requires.
- Flake fix: main CI went red once on worker.test.ts (materializes a plan: critics ready, not researchers). Cause: with concurrency 4 a poll tick during the plan attempt claims the researchers the commit just made ready, and the stub finishes them before the assertion. Test now uses one slot. Repro 6 of 80 runs, 0 of 80 after; engine suite 8 runs under load, 0 failures.
- H2 and H3: axe sweep (8 pages, light and dark), empty and error states in e2e, loading states for report and task pages, OG image, report notice fallback, Lighthouse medians in `docs/lighthouse.md` (ADR-206 to ADR-208).
- S1: Vercel project (root `apps/web`, Deployment Protection ON for all deployments), Neon migrated and seeded (3 seeded runs, 2 corpora), `ENGINE_DRIVER=request`, `AI_PROVIDER=replay`. Smoke through the protected URL found the run list had no link to any run (seeded runs unreachable from the UI); fixed in this PR with a test. `FOR UPDATE SKIP LOCKED` through the Neon pooler checked: returns rows. Reset demo route returns 404 on Vercel.
- S2: prod redeployed from main 6126399 at https://agent-orchestrator-fawn.vercel.app (protection ON). Anonymous verify-private PASS (redirect to Vercel login). Authenticated smoke via vercel curl: run list has run links, run detail and report return 200. Tagged v1.0.0, release on the private repo.
- D1: README per the factory template, architecture diagram, case study, demo script. Demo GIF and walkthrough not recorded (no headless capture); marked pending in the README. Repo description and topics set; visibility untouched.
- Public demo mode (2026-12-02), resumed after Docker returned. PR #32 guard (`proxy.ts`, deny by default, read-only pool, ADR-225, `docs/publish-demo.md`), PR #33 replay route `/api/replay`, banner, controls hidden, no-network test, PR #34 body cap, per-IP counter table (migration 0002, own write role), scrubbed errors, `PUBLIC_DEMO=1` e2e (ADR-226). Gates were local (Actions billing-blocked): typecheck, lint, build, unit suite, e2e (26, then 29 with the demo spec). code-reviewer on every PR, security-reviewer on #32 (no bypass; matcher tightened). Reviewer-found bug fixed: replay redirect used the bound host, now relative. Flake: `bench.test.ts` smoke test hits its 5 s timeout under full parallel load, passes alone; worker suite also failed once when Docker restarted the db container. Not verified: the Neon roles and pooler behaviour on the real Neon database, the deployed behaviour, and the GitHub Actions run. Nothing deployed; the owner runs `docs/publish-demo.md`.
- Audit fixes (2026-12-24): assigned documents are never cut from a researcher's input (ADR-227); demo runs re-recorded with full coverage and real latencies; injection scoring counts only delivered attacks and the bench was re-run (ADR-228); "Replay run" plays the stored events over time and run pages say what their timings mean; `pnpm format:check` added to CI.
- Hardening (2026-12-24): loopback host check for the whole local app, a page limit for the public demo, response headers, keyed client hashes, stricter input bounds, model links shown as text, pinned GitHub Actions, and 13 dependency updates (Dependabot #5). ADRs 230-232. Not done: `maxOutputTokens` is still not passed to the CLI and a live call that fails without reporting usage still counts 0 tokens; the attempt cap and the daily call limit bound both.
- Code review fixes (2026-12-24): the worker stores the input hash the audit recomputes, survives a lost database connection and a failed claim, and an edit based on an older version is refused. ADRs 233-235. The recorded demo runs were not touched, so they still hold hashes of the old formula.
- Flake fix (2026-12-24): tests no longer depend on machine speed or on when the minute turns. The bench smoke test checks the peak number of tasks in flight (1 and 4) instead of a wall-time ratio; rate limit, replay, lease, backoff and process-kill tests got a fake clock or a condition to wait for. 12 of 12 runs under CPU load. The live-latency and run-parallel e2e limits stay timed on purpose: they check a speed requirement.
- Cold database (2026-12-24): production logs show the error page on `/` and on a task page after the 3 s connect timeout, most likely while Neon was waking a suspended database. The web pool now waits up to 10 s. `db.test.ts` puts a proxy that stays silent for 4.5 s in front of Postgres; it failed before the change. The rate limit pool keeps 2 s because it falls back to memory. Not verified on a suspended Neon database.
