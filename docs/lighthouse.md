# Lighthouse

Targets: Performance >= 90, Accessibility >= 95, mobile preset (Lighthouse 13.6.0, simulated slow 4G, 4x CPU slowdown), local production build.

## Method

```
pnpm turbo run build --filter=@orchestrator/web
DATABASE_URL=<seeded db> AI_PROVIDER=replay pnpm --filter @orchestrator/web exec next start --port 3917 --hostname 127.0.0.1
pnpm --filter @orchestrator/web exec tsx scripts/lighthouse.mts http://127.0.0.1:3917 / /runs/<completed run id>
```

One warm-up run, then 5 measured runs per page; the script prints median and min-max range. Chromium from Playwright, headless, no sandbox. Database: seeded recorded runs (`market-demo`, completed).

## Results (2026-12-01, one machine, 5 runs each)

| Page                               | Performance   | Accessibility | LCP ms        | TBT ms     | CLS |
| ---------------------------------- | ------------- | ------------- | ------------- | ---------- | --- |
| Run list `/`                       | 100 (100-100) | 100 (100-100) | 752 (752-753) | 13 (11-15) | 0   |
| Completed run `/runs/c4192a12-...` | 100 (100-100) | 100 (100-100) | 753 (752-755) | 17 (10-21) | 0   |

Both pages meet the targets with no code change. The simulated throttling model makes scores stable across runs (spread 0 points). Real-device scores and the Vercel deployment are not measured here.
