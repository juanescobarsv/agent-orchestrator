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
| T10 | feat/t10-agents-i | | in progress |
| T11 | feat/t11-run-detail | #12 | merged |
| T12 | feat/t12-handoff-report | | in progress |
| T13 | feat/t13-worker-loop | | in progress |
| T14 | | | todo |
| T15 | feat/t15-pause-resume | #13 | open |
| T16 | | | todo |
| T17 | | | todo |
| T18 | | | todo |
| T19 | | | todo |
| T20 | | | todo |

- T07 fix round 3: sanitizeMarkdown strips whole `!` runs before `[` and throws when 20 passes do not converge.
