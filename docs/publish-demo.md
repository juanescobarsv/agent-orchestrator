# Publishing the public demo

The agent never touches Vercel, Neon or repository visibility. Run these yourself, in order, after reviewing the PRs.

## 1. Read-only database role (Neon SQL editor, as the owner role)

```sql
create role demo_ro login password '<generate a long random password>';
alter role demo_ro set default_transaction_read_only = on;
grant connect on database neondb to demo_ro;
grant usage on schema public to demo_ro;
grant select on all tables in schema public to demo_ro;
alter default privileges in schema public grant select on tables to demo_ro;
```

Replace `neondb` with the database name. The role has no INSERT, UPDATE, DELETE, DDL or sequence rights, and every session starts read-only even if the app setting were missing.

### Rate-limit role (optional, recommended)

The per-IP counter needs writes, so it uses a second role that can write only its own table. Run after the migration `0002_demo_rate_limit` is applied (`pnpm db:migrate` against Neon, owner role):

```sql
create role demo_rl login password '<generate a long random password>';
grant connect on database neondb to demo_rl;
grant usage on schema public to demo_rl;
grant select, insert, update, delete on demo_rate_limit to demo_rl;
```

Without it the limit falls back to a per-instance memory counter.

### Firewall rule (recommended)

The page limit (300 requests per minute per client) is counted in each instance's memory. For one limit across instances, add a rate limit rule in the Vercel firewall for all paths, and set a spend limit on the account.

## 2. Vercel environment (Production only)

```sh
vercel env add PUBLIC_DEMO production        # value: 1
vercel env add DATABASE_URL production       # value: the demo_ro pooled connection string
vercel env add AI_PROVIDER production        # value: replay (already set)
vercel env add ENGINE_DRIVER production      # value: request (already set)
```

```sh
vercel env add RATE_LIMIT_DATABASE_URL production   # value: the demo_rl pooled connection string
```

Do not set any provider key. `claude-cli` is refused on Vercel and in demo mode.

## 3. Deploy and check

```sh
vercel deploy --prod
curl -s -X POST https://<domain>/api/demo/reset        # expect 403 {"error":"demo_read_only"}
curl -s https://<domain>/api/health                    # expect 200
```

### Updating the recorded runs

`pnpm db:seed` with the owner connection string adds the recorded runs from `packages/engine/seed/recorded-runs.sql`. It never deletes, so older seeded runs stay in the list; seeding a fresh Neon branch or database gives a clean one. Seed before deploying code that describes the timings of recorded runs.

## 4. Owner decision, after review

Done: the repository is public and Deployment Protection is off. The demo at https://agent-orchestrator-fawn.vercel.app is public and read-only. If you redo it, keep Deployment Protection on until step 3 passes.
