# Homi setup and verification

This guide describes the current workspace. It does not apply database SQL,
change provider settings, or enable purchases.

## Requirements

- Node.js and pnpm. The workspace has been developed with Node.js 24 and pnpm
  10; use the versions configured by your Replit workspace when available.
- Access to a Supabase project and its Auth configuration for authenticated
  features.
- Replit Secrets for provider credentials. Never paste secret values into chat,
  source files, README files, or a committed `.env` file.

## Supabase target selection

The normal shared app configuration uses:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` (a publishable key or legacy anon key; never a
  service-role/secret key)

For Development, the server uses `HOMI_DEV_SUPABASE_URL` and
`HOMI_DEV_SUPABASE_PUBLISHABLE_KEY` only when both
`HOMI_USE_DEVELOPMENT_BACKEND=true` and `NODE_ENV=development` are set. The
Development project must be distinct from the Original project. Do not set this
flag globally in the shared Original Homi workflow. Confirm the running
frontend and API target through the app's configuration/readiness views before
using a Development household.

The optional `HOMI_DEV_SUPABASE_SECRET_KEY` and
`HOMI_ORIGINAL_SUPABASE_SECRET_KEY` are server-only credentials for narrowly
scoped server operations. Never expose them in browser configuration. Supabase
RLS and guarded database functions remain the authorization boundary.

Authentication redirect URLs must match the exact Replit Preview origin and
application base path. Configure them in Supabase Auth only for the project
being tested; do not use broad wildcard redirects.

## Optional provider configuration

Only configure providers needed for the feature being demonstrated:

Use the following names and placeholders only as a configuration reference.
The angle-bracket values are not credentials and must not be copied as if they
were working values:

```dotenv
# Normal app target: use the intended Supabase project.
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<publishable-key>

# Optional server-side provider credentials; configure in Replit Secrets.
GEMINI_API_KEY=<set-in-Replit-Secrets>
SERPAPI_API_KEY=<set-in-Replit-Secrets>

# Optional Development-only Stripe Test Mode configuration.
HOMI_DEV_STRIPE_SECRET_KEY=<test-mode-secret-in-Replit-Secrets>
HOMI_DEV_STRIPE_WEBHOOK_SECRET=<test-webhook-secret-in-Replit-Secrets>
HOMI_DEV_TEST_CHECKOUT_ENABLED=false

# Crossmint stays disabled; the local checkout demonstration is mocked.
CROSSMINT_API_KEY=<server-side-key-in-Replit-Secrets>
CROSSMINT_AGENT_CHECKOUTS_ENABLED=false
```

For a separate Development API process, set
`NODE_ENV=development`, `HOMI_USE_DEVELOPMENT_BACKEND=true`,
`HOMI_DEV_SUPABASE_URL=https://<development-project-ref>.supabase.co`, and
`HOMI_DEV_SUPABASE_PUBLISHABLE_KEY=<development-publishable-key>` **only on
that process**. Do not set the selection flag globally in the shared Original
Homi workflow. Use `HOMI_DEV_SUPABASE_SECRET_KEY` or
`HOMI_ORIGINAL_SUPABASE_SECRET_KEY` only when a reviewed server operation
requires them; they are server-only.

`GEMINI_API_KEY` is used for server-side AI requests.
`SERPAPI_API_KEY` enables product search; search prices and availability are
not verified retailer quotes. Stripe variables above are for Development Test
Mode only; do not use live-mode keys. Leave the test-checkout flag false unless
you are intentionally testing a configured Stripe Test Mode flow.
`CROSSMINT_API_KEY` is server-side only.
Keep `CROSSMINT_AGENT_CHECKOUTS_ENABLED` unset or false: the code also has
hard-coded execution-safety gates, and Homi does not have a production-ready
retailer checkout.

Never add credentials to Vite/browser-prefixed variables. The repository
ignores `.env` files and `attached_assets/`; review `git status` before any
commit. This repository does not include a `.env.example`; configure actual
secrets through Replit Secrets, not a committed environment file.

## Database setup

Supabase migrations are SQL files for manual review and application. This
repository does not run them automatically during app startup or build, and
publishing the app would not apply them.

For the Development-only Purchasing Agent and Crossmint schema sequence, read
[`supabase/manual/development/README.md`](../supabase/manual/development/README.md).
That guide intentionally excludes migration 018 automation. Verify schema
readiness against the target Supabase project before expecting a route to work.
Do not apply Development instructions to Original Homi. Migration
`020_purchase_contribution_simulation_gate.sql` is a separate safeguard and
should be applied only as explicitly reviewed for the intended database.

Historical SQL, audit files, and test reports in `docs/` are retained as
project evidence; their contents may describe a prior database state. A file
being present does not mean it has been applied to any Supabase project.

Household-admin member removal additionally requires manual review and
application of `supabase/migrations/021_household_member_removal.sql` to the
intended database. The migration removes only a regular member's household
membership, preserves the account and shared history, and blocks removal while
an approved-purchase share is unpaid. It is not run automatically by app
startup or build. Verify the migration's preflight and the target project
before relying on the feature; do not infer database state from the source
file.

## Install, run, test, and build

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/homi exec tsx --test test/*.test.ts
pnpm --filter @workspace/api-server exec tsx --test test/*.test.ts test/*.test.mjs
```

The API and frontend are normally started through the existing Replit workflows.
Do not start a second workflow with Development environment variables unless
the process is isolated from the shared Original workflow.

Build commands verified for the individual packages:

```sh
pnpm --filter @workspace/api-server run build
PORT=18567 BASE_PATH=/ pnpm --filter @workspace/homi run build
PORT=8081 BASE_PATH=/__mockup pnpm --filter @workspace/mockup-sandbox run build
```

The root command `pnpm run build` runs workspace builds without supplying every
artifact's required `PORT`/`BASE_PATH`; it can fail when the mockup-sandbox
build is included. Build the relevant package with its required environment
instead. The frontend build may emit source-map or large-chunk warnings; those
are not, by themselves, build failures.

Tests use local fixtures and mocked provider responses. Passing tests, type
checks, and builds do not verify live Supabase policies, external API
availability, retailer compatibility, or production payment behaviour.

## Manual checks

For an authenticated demo, use test accounts and an isolated household in the
intended Supabase project. Check household membership and role-specific actions,
inventory persistence, purchase approvals, and simulation disclosures. Avoid
real household data.

For Crossmint, the local demonstration is mocked and makes no Crossmint
requests. Do not interpret it as a live checkout. See the
[Crossmint safety checklist](crossmint-agent-checkouts-pilot.md) for gates and
limitations.

The `/demo` route has a known sample/API-schema mismatch and may return an
error; use the authenticated app for the current end-to-end student
demonstration.
