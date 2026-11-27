# Homi

**Shared household essentials, without one roommate doing all the work.**

Homi is a student-built household inventory and purchasing-coordination prototype for **ENTI 333 L01, Fall 2026** at the **University of Calgary**, taught by **Dr. Mohammad Keyhani**. It helps roommates track shared essentials, coordinate approved purchase proposals, and see what may need replenishing. It does not automatically buy products.

## Features

- **Households and shared shelf:** Supabase email authentication, household membership and roles, invitations, inventory, stock activity, and household-scoped access controls.
- **Starter packs:** optional, editable suggestions for common shared essentials. Suggested targets are not recorded as on-hand stock.
- **Predictive replenishment:** deterministic estimates based on recorded consumption history, with insufficient-history and out-of-stock states. Forecasts are estimates, not measured guarantees or automatic orders.
- **Purchasing Agent:** Gemini-assisted suggestions and product search results. Search listings, provider prices, availability, and retailer compatibility are not independently verified.
- **Proposal and purchase flow:** household approval controls are preserved. “Simulated purchase” records are demonstrations, not retailer orders.
- **Stripe contributions:** Stripe-hosted **Test Mode** contributions only. They do not pool funds, place an order, or represent live payments.
- **Crossmint checkout:** a server-side adapter, guarded routes, readiness UI, and a local mock demonstration exist. The local demonstration does not call Crossmint. Real retailer execution remains unavailable/disabled behind independent safety gates; no live merchant checkout is part of this project demo.
- **Appearance and accessibility:** Homi’s three colour themes, responsive layouts, and accessible interaction states.

## Important limitations

- Crossmint Agent Checkouts is **not demonstrated against a live merchant** here. A configured API key or installed schema alone does not establish retailer compatibility or safe cart-only behaviour. Keep `CROSSMINT_AGENT_CHECKOUTS_ENABLED` unset/false and retain the hard-coded execution gates.
- Stripe is configured for test-only contribution flows; live charging is not part of the application.
- The app’s sample/demo route has a known API-schema mismatch and may fail to load. It is not a substitute for signing in to an isolated test household.
- Third-party search data can contain unverified prices or availability. No accuracy or retailer fulfillment is promised.
- Supabase schema changes are manual SQL files; running the app or building it does not apply migrations. The contents of any live database must be verified in that Supabase project.
- The repository documents a prototype, not a commercially ready purchasing service. It does not provide pooled household funds, automatic ordering, payment authorization for Crossmint, or production retailer fulfillment.

## Repository layout

| Path | Purpose |
| --- | --- |
| `artifacts/homi/` | React, TypeScript, and Vite web application |
| `artifacts/api-server/` | Express API, authentication-bound household routes, provider adapters, and tests |
| `lib/api-spec/` | OpenAPI contract and generated client/schema packages |
| `lib/db/`, `lib/api-zod/`, `lib/api-client-react/` | Shared database types, validation, and frontend API client |
| `supabase/migrations/` | Manually reviewed Supabase schema migrations |
| `supabase/manual/` | Manual SQL fixes and Development-only setup guidance |
| `docs/` | Product, implementation, setup, and safety documentation |
| `scripts/` | Read-only checks and development verification scripts |

## Getting started

Use Node.js and pnpm versions compatible with the workspace, install dependencies with `pnpm install --frozen-lockfile`, then follow [the setup guide](docs/SETUP.md). Replit Preview uses the configured Homi and API workflows.

Configuration is supplied through Replit Secrets or the local environment. **Never commit secret values or a `.env` file.** The setup guide lists the required variable names and explains the Original-versus-Development selection. A publishable Supabase key may be exposed to the browser by design; service-role keys must remain server-side.

## Checks

The repository has no single root test script. Run the existing checks from the workspace root:

```sh
pnpm run typecheck
pnpm --filter @workspace/homi exec tsx --test test/*.test.ts
pnpm --filter @workspace/api-server exec tsx --test test/*.test.ts test/*.test.mjs
```

Build instructions and the workspace build caveat are in [the setup guide](docs/SETUP.md). Tests use mocks and fixtures; they do not prove live provider or database behaviour.

## Project documentation

- [Setup and verification](docs/SETUP.md)
- [Crossmint safety status and pilot checklist](docs/crossmint-agent-checkouts-pilot.md)
- [Homi Development migration sequence](supabase/manual/development/README.md)
- [Product requirements](docs/PRD.md)

Older milestone reports in `docs/` are retained as historical implementation evidence; their status statements should be read with their dates and not assumed to describe current database state.

## Course repository

The ENTI 333 course outline asks for a professional repository with a README, an open-source license, and clear documentation of the app, features, and technical components. The repository URL must be submitted through D2L. App deployment is optional. This repository is prepared for that documentation deliverable; check its GitHub visibility and safety status before sharing the URL.

## License

Homi-authored project material is provided under the [MIT License](LICENSE). Third-party dependencies, logos, and other assets remain subject to their respective licenses and ownership. The listed contributor copyright line does not independently establish ownership of every brand asset.
