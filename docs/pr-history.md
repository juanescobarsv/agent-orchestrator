# Pull request history

This repository was rebuilt from a cleaned copy of its Git history. The original pull request pages live in a private archive, so this file keeps the written trail: one entry per merged pull request, in order, with the stated reason for the change.

Merged pull requests: 32. Dependabot updates are left out.

## #3 feat(foundation): toolchain, env, shared contracts, CI (T01) (2026-12-01)

Goal: finish the T01 foundation so later tasks build on a frozen toolchain, env schema and shared contracts.

## #4 feat(engine): schema, append-only triggers, DB runtime, test harness (T02) (2026-12-01)

Land the Postgres schema, append-only triggers, DB runtime and test harness so T03 and T06 can build on them (plan T02).

## #5 feat(ai): synthetic corpus generator, gold sheet, seed (T03) (2026-12-01)

Give every later task a deterministic synthetic market-analysis corpus, gold labels for evals and a seed for the documents tables (T03).

## #6 feat(web): UI primitives, app shell, health, run list (T04) (2026-12-01)

Ship the UI foundation for T04: primitives, app shell, health route and the run list, so wave 1 UI tasks build on it.

## #7 feat(engine): run creation, events, claim, leases (T06) (2026-12-01)

Deliver T06: create runs, append gap-free events, claim ready tasks under the per-run mutex (ADR-004), and reclaim expired leases.

## #8 feat(shared): DAG rules, plan validation, vendor-audit template (T05) (2026-12-01)

Land T05: DAG helpers, plan validation and the vendor-audit template, so planning (T13) and the DAG view (T11) have a shared contract.

## #9 feat(ai): LLM layer and guards (T07) (2026-12-01)

Goal: give agents one provider contract (fake, replay, claude-cli), wrappers for budget and faults, and the untrusted-content guards that T10, T12 and T13 build on.

## #10 feat(web): telemetry view (T08) (2026-12-01)

Ship the telemetry view for a run (T08): per-attempt waterfall, per-agent and run totals, wall time, sequential-equivalent time, ratio and critical-path bound.

## #11 feat(engine): fenced commit, retries, budgets (T09) (2026-12-01)

Implement T09: fenced commit, retries and budgets, plus the three items T09 inherits from the T06 and T07 reviews.

## #12 feat(web): run detail DAG view and start run (T11) (2026-12-01)

Goal: show a run as a layered task graph and start a run from the home page (T11).

## #13 feat(engine): pause, edit, resume, invalidation (T15) (2026-12-01)

Goal: let the owner pause a run, edit a finding, and resume so only the affected tasks re-run (T15).

## #14 feat(agents): executor, researcher, critic (T10) (2026-12-01)

Add the researcher and critic agents behind a `TaskExecutor` so workers can run the first two roles (T10).

## #15 feat(web): handoff view, citations, report (T12) (2026-12-01)

Show what each agent handed off, with every claim traceable to a cited passage, and the final report.

## #16 feat(worker): worker loop, planning task, process (T13) (2026-12-01)

Run plans to completion: a worker claims tasks, heartbeats, commits the plan as the first task, and drains on SIGTERM. Also closes the T09 and T05 review follow-ups before more commit callers exist.

## #17 feat(web): finding editor and diff (T17) (2026-12-01)

Let the owner edit a researcher Finding or an analyst Analysis on a paused run, see what changed, and see dependents go stale (T17).

## #18 feat(agents): lead, analyst, synthesizer (T14) (2026-12-01)

Add the lead, analyst and synthesizer agents so a full run can plan, analyse and report (T14).

## #19 feat(web): live run UI and deploy drain (T16) (2026-12-01)

Show a run live in the browser and let a deploy without a worker process finish runs (T16).

## #20 test(worker): process harness and failure injection (T18) (2026-12-01)

Prove the queue recovers from process death and provider faults with real worker processes on real Postgres (T18 items 1-7, 9).

## #21 feat(evals): eval kit, live evals, speedup (T20) (2026-12-01)

Goal: measure the AI features on held-out data and the parallel speedup, and fail CI when a committed score misses its target (T20, plus T18 item 8 `pnpm bench`).

## #22 test(e2e): recorded scenarios, seeded runs, e2e (T19) (2026-12-01)

Prove the product end to end: recorded scenarios replay without a model, seeded runs ship with the repo, and four e2e specs check the parallel run, pause-edit-resume, telemetry and live latency against a production build.

## #24 feat(web): accessibility and state sweep, Lighthouse (H2 H3) (2026-12-01)

Harden H2 and H3: prove 0 serious or critical axe issues on every page in both themes, designed states everywhere, and Lighthouse mobile Performance >= 90 and Accessibility >= 95 on a local production build.

## #25 feat(demo): compose, pnpm demo, reset demo (H1) (2026-12-01)

Goal: a fresh clone reaches a replayed run on screen in at most 4 commands with no `.env`, and the demo can be reset to its seeded state.

## #26 fix(engine): stabilise plan materialization test (flake) (2026-12-01)

Main CI went red once at 8156757 (run 46662619948) on a docs-only commit: `worker.test.ts` "materializes a plan in the commit" saw critic-1..5 ready instead of research-1..5. Goal: remove the race, no product change.

## #27 fix(deploy): link run list rows to run detail (S1) (2026-12-01)

Ship S1. The smoke test on the protected deploy showed no link from the run list to any run, so a cold open could not reach a recorded run.

## #28 docs(release): ship v1.0.0 (S2) (2026-12-01)

Ship v1.0.0 of agent-orchestrator.

## #29 docs: README, case study, evals, built-with-agents (D1) (2026-12-01)

Finish the Docs phase for v1.0.0: README per the factory template, case study, evals link.

## #30 docs(retro): project retro (R1) (2026-12-01)

Record the build retro for v1.0.0.

## #31 docs(readme): meet README standard (2026-12-02)

Bring the README to the factory README standard after an independent verification of v1.0.0.

## #32 feat(web): public demo mode guard and read-only pool (2026-12-02)

Make the app safe to expose publicly: PUBLIC_DEMO=1 turns on a read-only mode (PR 1 of 3).

## #33 feat(web): demo replay route, banner and hidden controls (2026-12-02)

PR 2 of 3 for public demo mode: show recorded runs only, say so, and never run a model.

## #34 feat(web): demo abuse limits, scrubbed errors and demo e2e (2026-12-02)

PR 3 of 3 for public demo mode: make the public routes cheap to abuse-proof and leak nothing.

## #35 docs(build-log): public demo mode shipped (2026-12-02)

Build-log entry for PRs #32 to #34.
