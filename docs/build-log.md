# Build log

## Phase 1 Plan
Architect wrote architecture.md, plan.md (20 tasks: T01-T04 foundation, then 5 waves of 4,4,3,3,2), decisions.md (28 ADRs), agent-brief.md.

## Branch ledger

| Task | Branch | PR | Status |
|---|---|---|---|
| T01 | feat/t01-toolchain-shared-contracts | #3 | merged |
| T02 | feat/t02-schema-db-runtime | #4 | merged |
| T03 | feat/t03-corpus-seed | #5 | merged |
| T04 | feat/t04-ui-shell | #6 | merged |
| T05 | feat/t05-dag-rules | #8 | merged |
| T06 | feat/t06-queue | #7 | merged |
| T07 | feat/t07-llm-layer | #9 | merged |
| T08 | feat/t08-telemetry | #10 | merged |
| T09 | feat/t09-fenced-commit | #11 | merged |
| T10 | feat/t10-agents-i | #14 | merged |
| T11 | feat/t11-run-detail | #12 | merged |
| T12 | feat/t12-handoff-report | #15 | merged |
| T13 | feat/t13-worker-loop | #16 | merged |
| T14 | feat/t14-agents-ii | #18 | merged |
| T15 | feat/t15-pause-resume | #13 | merged |
| T16 | feat/t16-live-ui | #19 | merged |
| T17 | feat/t17-finding-editor | #17 | merged |
| T18 | feat/t18-process-harness | #20 | merged |
| T19 | feat/t19-scenarios-e2e | | in progress |
| T20 | feat/t20-eval-kit | | in progress |

- T07 fix round 3: sanitizeMarkdown strips whole `!` runs before `[` and throws when 20 passes do not converge.
- T10 fix round 1: researcher claim ids must match `/^[A-Za-z0-9_.:-]{1,64}$/` and be unique (bad replies get the single repair, then `invalid_output`); the critic throws `ExecutorError` on a malformed upstream id; the objective is wrapped as untrusted; passage and MAX_PASSAGES caps have tests; canary scope recorded in ADR-146.
- T13: worker loop, plan commit, daily guard, worker process. Fixed commit usage validation; added mutation guards for fence, run lock and skip scope. Process executor wiring waits on T10 (#14).
- T18: process harness (crash worker, spawner), checkInvariants, scenario runner, SIGKILL / kill-all (50 per template) / poison task / pause-drain / provider-fault suites. Bench CLI (item 8) not in this PR (size cap).
- T16: live run UI (cursor poll, event feed, usage ticker, pause/resume), request-driver drain route, `getLiveRun` query. Report link added to the run page.
- T14: lead, analyst, synthesizer agents; lead fallback to the reference plan; per-role prompt versions with a hash snapshot; synthesis now depends on researchers and critics (ADR-166 to ADR-168).
- T17: finding editor, curated edits (market-analysis research-1), diff from version history, `getEditContext` read query, e2e on the edit flow.
- T19: record CLI and five recordings (market-demo, vendor-demo, vendor-budget-stop, two market edit branches), seeded runs in `recorded-runs.sql`, per-spec e2e stack, four specs (run-parallel, pause-edit-resume, telemetry, live-latency), "Recorded <date>" badge, required-by-owner e2e CI job. The e2e run found an engine bug (ready dependents stayed ready after an edit); fixed with a failing test first (ADR-193). Size exception: recordings, seed SQL and spec harness exceed the 450-line cap; recordings and SQL are generated data.
