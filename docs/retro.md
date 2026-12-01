# Retro: agent-orchestrator v1.0.0

Date: 2026-12-01. Sources: docs/build-log.md, docs/decision-log.tsv (52 decision rows; "row N" or "line N" counts the header as line 1), docs/evals.md.

## What worked

- Held-out evals with Wilson intervals and a gate. The speedup miss was published, not bypassed (decision rows 27-28).
- Diagnosis before engine change. Critical-path check (c4 wall within 0-12% of the bound) ruled out polling and provider throughput, so no scheduler change was made (row 30).
- Repro commit before each fix on the eval and engine bugs (c6bc664, 0873837, 05d8a4e, 6e27763; rows 26, 32, 45, 31).
- Bench guard refuses to start beside an unfinished run (row 36).
- Clean 12/12 re-measure under `caffeinate -ims`: market attained 0.94, vendor 1.00, max $0.58 per run (decision-log line 44, build-log line 41).
- Demo checked in a clean clone with no .env: 3 commands to a seeded run (H1).

## What cost time

- T07 sanitizer: fix rounds 1 to 4; gate blocked after round 3, one narrow fix merged (rows 10, 13, 16, 17).
- T20 measurement: three rounds. First re-measure aborted on a stale @orchestrator/ai dist (row 34). Bench hit the 1 h background limit (row 35). An orphan run doubled one c1 wall time (row 36). Live-run allowance of about 20 was exceeded (row 37).
- Merge conflict on docs/build-log.md at PR #19, twice. GitHub ignored merge=union (row 23).
- Flakes: worker.test 6 of 80 runs failed before the fix (row 50). db-harness 57P01 needed a pool fix (row 24).
- Size: T05 582 lines and T07 over the 450 cap with exceptions; T20 at 1,427 counted lines (rows 9, 11, 29).
- Protected-deploy smoke found the run list had no link to run detail. Needed PR #27 and a redeploy (rows 52-53).

## Factory edits proposed (low risk, text only)

1. Ship step: on the protected deploy, open every list row's detail page before tagging. This would have caught the S1 defect.
2. Eval step: before a live measurement, confirm no unfinished run exists and rebuild shared dists first. Start with a fresh DB and record the daily-guard count.
3. Long jobs: run under `caffeinate` and split any run that can exceed the 1 h background limit.
4. Ship checklist: list which env vars the worker runtime needs for CLI-backed providers (row 25, cli_missing without PATH/HOME).

Higher-risk factory changes are logged in registry/ideas.md, not applied here.

## Open at ship (see registry/ideas.md, agent-orchestrator section)

usageSchema upper bound, worker claim retry, passage cap drop, per-DB daily guard, required e2e check (owner action), and the 2.0x speedup target (not reachable by the DAG bound).
