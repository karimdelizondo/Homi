# Homi

Shared household essentials, without one roommate doing all the work.

Homi is an ENTI 333 student prototype for 2–5 Calgary roommates. The approved first milestone is account access, private households, and shared inventory. All future orders must be simulated and all future payment demonstrations test-only.

## Current state

The M1 application code and Supabase migration are prepared. **The migration has not been applied by the agent.** Login connects to Supabase Auth; household and inventory features require the reviewed SQL setup below. Multi-user isolation and persistent CRUD are not yet verified.

An explicitly labeled **read-only fictional sample home** is available through “Explore sample home.” It is not an authenticated session, a saved household, or proof of database persistence.

## Setup

Follow [docs/SETUP.md](docs/SETUP.md) for Supabase configuration, migration review/application, Auth redirects, and manual acceptance checks.

Required configuration names:
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` — publishable or legacy **anon** key, never service-role/secret
- `DISABLE_LIVE_PURCHASING=true`

No service-role key, Gemini key, Stripe key, SerpApi key, or Crossmint key is required for M1.

## Development

This pnpm workspace contains:
- `artifacts/homi`: mobile-responsive React/TypeScript frontend.
- `artifacts/api-server`: Express API using verified Supabase user tokens.
- `lib/api-spec/openapi.yaml`: API contract; shared generated hooks and validators.
- `supabase/migrations/001_homi_m1.sql`: transactional database setup and RLS.
- `docs`: original PRD, provider decisions, build plan, and current setup instructions.

Use the managed frontend and API workflows in Replit Preview.

```sh
pnpm run typecheck
pnpm --filter @workspace/api-spec run codegen
node scripts/src/check-supabase.mjs
```

The read-only check reports status and schema availability; it never prints credentials or user records. It cannot inspect privileged structure, policies, or apply migrations.

## What M1 implements
- Supabase email/password account registration, verification handling, login, password recovery, and sign-out.
- Create a household; join with an expiring single-use invitation; see roommates.
- Add, edit, delete, and consume inventory; configure units, thresholds, categories, and manual low-stock flags.
- Stock summary and recorded inventory activity.
- Polling/refocus refresh for shared data, optimistic edit version checks, atomic stock/event operations, and idempotent consumption.
- Household RLS and restricted transactional write functions, pending application and authenticated validation.

## What is not implemented

Gemini agents, purchasing proposals, split calculation, payments, checkout, order history, persistent notifications, Cron, and configurable budget rules belong to later milestones. There are no real purchases or pooled roommate funds. Fictional sample activity is clearly distinguished from household activity.

## Course deliverables

See the [PRD](docs/PRD.md) and [build plan](docs/BUILD_PLAN.md). The documentation package specifies a December 2, 2026, 11:59 p.m. submission deadline, GitHub link, public article, video walkthrough, and presentation.

The team must choose a public repository license before publishing. The workspace scaffold's package metadata is not a team license decision.
