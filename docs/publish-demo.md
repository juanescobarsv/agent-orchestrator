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

## 2. Vercel environment (Production only)

```sh
vercel env add PUBLIC_DEMO production        # value: 1
vercel env add DATABASE_URL production       # value: the demo_ro pooled connection string
vercel env add AI_PROVIDER production        # value: replay (already set)
vercel env add ENGINE_DRIVER production      # value: request (already set)
```

Do not set any provider key. `claude-cli` is refused on Vercel and in demo mode.

## 3. Deploy and check

```sh
vercel deploy --prod
curl -s -X POST https://<domain>/api/demo/reset        # expect 403 {"error":"demo_read_only"}
curl -s https://<domain>/api/health                    # expect 200
```

## 4. Owner decision, after review

This step contradicts the PRIVACY rule in CLAUDE.md, so only the owner decides it and updates that rule first. No agent runs it. Turn off Deployment Protection and change repository visibility yourself. Keep Deployment Protection on until step 3 passes.
