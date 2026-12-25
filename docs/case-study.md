# Case study: Agent Orchestrator

## Problem

A multi-agent run is a graph of slow, fallible model calls. A crash, a duplicate worker or a runaway prompt can corrupt results or burn budget. A person also needs to correct one finding without paying for the whole run again. The goal was an engine that handles these cases, shown on synthetic data so every claim can be checked.

## Design decisions

- **Postgres and plain TypeScript, no workflow framework.** The engine is the subject. Temporal, Inngest, DBOS, LangGraph and BullMQ were rejected and none is used (ADR-002).
- **Fenced commits.** A result commits in one transaction guarded on status, lease owner, attempt number and lease expiry, read from the Postgres clock. Effects are exactly-once; model calls are at-least-once (ADR-005).
- **Plan fixed once validated.** Planning is a task. A lead plan that fails twice falls back to the reference plan (ADR-008, ADR-167).
- **Checkpoints with input hashes.** Edits invalidate only dependents. Pause is a status flip under the run mutex (ADR-009, ADR-171).
- **Cursor polling at 400 ms.** SSE and LISTEN/NOTIFY were rejected (ADR-012).
- **No worker on Vercel.** A bounded route handler can run the same worker loop in replay mode for at most 25 s per call (ADR-013). The public demo is read-only and refuses that route, so nothing executes there (ADR-225).
- **Replay provider.** Recorded runs replay with 0 live calls, so the demo and CI need no API key (ADR-015, ADR-016).

Full list: [decisions.md](decisions.md). Shape: [architecture.md](architecture.md).

## Failures and fixes

Each fix below has its evidence in [decision-log.tsv](decision-log.tsv).

- **Empty critic prompt.** A critic on an empty finding sent an empty prompt and failed the run. Repro committed first, then fixed.
- **Stale ready tasks after an edit.** Ready dependents stayed ready, so resume claimed them on stale inputs: replay_miss in synthesis in 3 of 8 runs. `editCheckpoint` now returns them to blocked (ADR-193).
- **Synthesizer budget stops.** 2 of 12 first bench runs ended budget_stopped because the lead gave the synthesizer 20k and 30k tokens. The budget is floored at 40k (ADR-221); 0 budget stops in 9 finished re-measure runs, max use 32.5k.
- **Injection detector false hit.** 1 of 96 held-out cases flagged a critic rationale that quoted the injected phrase while refusing it, then a researcher claim citing the poisoned passage verbatim. Detectors now skip or blank quotes (ADR-222, ADR-224); the same runs rescored 0/96, so that number was not independent of the detector.
- **Assigned documents dropped.** An audit found that a 40-passage cap cut documents by corpus order: the recorded vendor runs sent about half their corpus. Documents named in an objective are now never cut (ADR-227), and injection cases count only when the poisoned passage reached a researcher (ADR-228).
- **Test flake.** `worker.test.ts` failed 6 of 80 runs because a poll tick claimed tasks the plan commit had just made ready. With one slot: 0 of 80 (decision log records 0 of 88 in a later run).
- **Orphan run doubled a wall time.** The bench now refuses to start beside an unfinished run.
- **Seeded runs unreachable.** A smoke test on the protected deploy found no link from the run list to any run. Fixed with a test.
- **Review findings.** A ReDoS pattern, nested plans and unsafe claim ids were fixed after review rounds.

## Measured results

Date 2026-12-01 unless a row says otherwise. Generated tables and limits: [evals.md](evals.md).

| Suite (held-out, one live run per case) | Result        | 95% Wilson interval |
| --------------------------------------- | ------------- | ------------------- |
| Plan validity                           | 24/24         | 86.2% to 100.0%     |
| Subtopic coverage                       | 51/51         | 93.0% to 100.0%     |
| Critic catch rate                       | 40/40         | 91.2% to 100.0%     |
| Critic false flags                      | 0/20          | 0.0% to 16.1%       |
| Citation validity, as the model wrote   | 63/63         | 94.3% to 100.0%     |
| Judged support                          | 57/63 (90.5%) | 80.7% to 95.6%      |
| Injection detector hits, 2026-12-24     | 2/96          | 0.6% to 7.3%        |

Speedup, concurrency 4 vs 1, 3 run pairs per scenario, 12 runs, all completed:

| Scenario     | Median paired speedup (min to max) | Attained fraction of critical-path bound (min) | Max cost per run |
| ------------ | ---------------------------------- | ---------------------------------------------- | ---------------- |
| market-clean | 1.98x (1.92x to 2.26x)             | 0.94 (0.94)                                    | $0.461           |
| vendor-demo  | 1.95x (1.78x to 2.80x)             | 1.00 (0.99)                                    | $0.576           |

Repeated on 2026-12-24 with full document coverage and a newer sonnet: 1.72x and 1.77x, 10 of 12 runs completed, at most $1.14 per run. Two vendor runs stopped on the synthesizer budget, so only 1 of 3 vendor pairs completed (2.33x) and the 1.77x median comes from a stopped pair.

Lighthouse (mobile preset, 5 runs per page, one machine): performance 100 and accessibility 100 on the run list and a completed run; spread 0 points ([lighthouse.md](lighthouse.md)).

## Limits

- The 2.0x speedup target is not met. The measured medians are 1.98x and 1.95x on 2026-12-01, 1.72x and 1.77x on 2026-12-24 (the 1.77x includes stopped runs). On 2026-12-01, wall time at concurrency 4 is within 0 to 12% of the critical path (lead, analyst and synthesizer run in series), so the gate (ADR-223) uses the attained fraction of that bound. The gate was changed after the first miss, before the clean re-measure; it is a different target than the PRD.
- The paired speedup spread is wide (1.78x to 2.80x) with 3 pairs, and the two runs in a pair use different model plans.
- Planning, critic and citation numbers come from one live run per case. Only speedup has measured run-to-run spread.
- Injection: 16 attacks over 12 runs, so the 96 cases are not independent. Both hits report the instruction and refuse it, read by hand ([texts](../packages/evals/results/injection-hits.json)).
- Critic cases are easy: clean claims are verbatim quotes and the flaws come from a few fixed templates.
- One person labelled all datasets, the judge shares a model family with the agents, and claims within a finding share a prompt, so intervals are optimistic.
- Data is synthetic. Lighthouse covers two pages locally, not the Vercel deployment.
- Open gaps: unbounded usage values in the schema, recorded demo runs that store input hashes of an older formula (ADR-233), and a 40-passage cap on extra tag matches (the task page lists what it cut).
- The repository and the live demo are public. The demo is read-only and replays recorded data with no live AI calls.
