# Agent Orchestrator (scaffold; README written in the build stage)

## Quick start

Needs Node 22.12+, pnpm and Docker. No `.env` and no API key.

```
git clone <this repo> && cd agent-orchestrator
pnpm install
pnpm demo
```

Open http://127.0.0.1:3000 and click a seeded run: it was recorded once and replays with 0 live model calls. Set `PG_PORT` or `DEMO_PORT` if 5432 or 3000 is taken. "Reset demo" on the run list deletes runs you started and keeps the seeded ones.

To run everything in containers instead of `pnpm demo`: `docker compose --profile app up --build`.
