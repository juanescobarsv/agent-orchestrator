# Demo script (GIF and 60-second walkthrough)

Status: `docs/demo.gif` is built from the committed screenshots (`pnpm demo:gif`); a real screen recording is not made. A headless run cannot capture the app. Record on a production build in replay mode with `pnpm demo`.

## GIF (10 s at most, 3 MB at most)

1. Open the run list at http://127.0.0.1:3000.
2. Click the seeded `market-demo` run.
3. Show the task DAG with parallel researchers and the event feed.

## Walkthrough (60 s)

1. Run list and a seeded run (10 s).
2. Live DAG, event feed and usage ticker (15 s).
3. Pause, edit a finding, resume; only dependents rerun (20 s).
4. Telemetry page and handoff report (15 s).

Save as `docs/demo.gif` and `docs/walkthrough.webm`, then replace the pending notes in the README.
