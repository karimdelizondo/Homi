# Homi

### Shared essentials, planned together.

**Homi helps roommates keep track of household essentials, coordinate purchase proposals, and share costs transparently.**

Student project for **ENTI 333 L01 · Fall 2026**

**University of Calgary** · Instructor: **Dr. Mohammad Keyhani**

> Homi is a course prototype for students and people in shared accommodation. It brings household inventory, replenishment planning, purchase approvals, and contribution status into one shared workflow—without automatically ordering products.

## The problem Homi addresses

In a shared home, everyday essentials can run out before anyone notices. Roommates may not know what is already in stock, who is handling a restock, or how an approved purchase is divided. Homi gives a household a shared view of its shelf and a clear process for discussing and tracking replenishment.

**Value proposition:** one household workspace for stock visibility, human-reviewed purchase proposals, and cost allocation. Homi supports coordination; it does not guarantee product availability, retailer prices, or fulfillment.

## How it works

1. **Set up a household shelf.** Add essentials manually or review optional starter-pack suggestions. Suggested targets are not claimed to be current stock.
2. **Watch household needs.** Review low-stock information and, where enough recorded consumption history exists, an explainable replenishment estimate.
3. **Find and propose.** Search product listings or use the Purchasing Agent’s illustrative catalogue, then prepare a purchase proposal for household review.
4. **Review together.** A household admin approves or rejects proposals. Purchase shares and contribution status are visible in the existing workflow.
5. **Record the outcome carefully.** Homi can record a simulated purchase after its safeguards pass. This is a Homi record—not a retailer order.

## What you can explore

| Area | Current experience |
| --- | --- |
| **Household & shelf** | Household membership and roles, shared inventory, stock activity, optional starter packs, and household-scoped views. Admins can remove a regular member; removal is blocked while that member has an unpaid share of an approved purchase and preserves household history. |
| **Overview & planning** | A household monthly spending limit and current-month purchase spending are shown separately from contributions or funds. Predictive replenishment uses recorded consumption history; with insufficient history, Homi says so rather than inventing a forecast. |
| **Purchasing Agent** | Gemini-assisted household recommendations and proposal preparation, plus an illustrative sample catalogue. Product search can return third-party shopping listings. An unambiguous listing amount can prefill a proposal price; listing prices and availability are not independently verified. |
| **Approval & contributions** | Household review, per-person purchase allocations, and Stripe-hosted **Test Mode** contribution flow when configured. Every positive share must be confirmed in Test Mode before an admin can record the simulated purchase. |
| **Checkout demonstration** | A local Crossmint-style mock shows the demonstration flow without contacting Crossmint. Real Agent Checkouts remain disabled behind additional execution gates. |
| **Personal experience** | Three appearance themes, optional dark appearance, sound preferences off by default, responsive layouts, and accessible interaction states. |

### What Homi does not claim

- No live retailer orders, automatic purchasing, pooled household funds, or live payment processing.
- No verified unit-price/customer-rating comparison service or comprehensive AI household budget optimizer.
- No guarantee that third-party search results represent a retailer’s final price, stock, or fulfillment.
- A local checkout demonstration is not a live Crossmint checkout. Stripe Test Mode contributions do not fund a retailer purchase.

See [Crossmint status and safety notes](docs/crossmint-agent-checkouts-pilot.md) and [Stripe Test Mode contribution notes](docs/M4_STRIPE_TEST_CONTRIBUTIONS.md) for implementation boundaries.

## Technology

**React · TypeScript · Vite · Express · Supabase · PostgreSQL · Gemini · SerpAPI · Stripe Test Mode**

### Architecture

```mermaid
flowchart LR
    Browser["Homi browser app<br/>React · TypeScript · Vite"]
    API["Homi API<br/>Express · TypeScript"]
    Supabase["Supabase<br/>Auth · PostgreSQL · RLS · guarded functions"]
    Gemini["Gemini<br/>AI-assisted recommendations"]
    SerpAPI["SerpAPI<br/>shopping search results"]
    Stripe["Stripe Checkout<br/>Test Mode contributions"]
    Crossmint["Crossmint Agent Checkouts<br/>real execution disabled"]
    Mock["Local checkout mock<br/>browser demonstration only"]
    Tooling["GitHub + Replit<br/>source and development tooling"]

    Browser <-->|"authenticated app requests"| API
    Browser -->|"sign-in"| Supabase
    API <-->|"household-scoped queries and guarded RPCs"| Supabase
    API -->|"recommendation requests"| Gemini
    API -->|"shopping search"| SerpAPI
    Browser -->|"Test Mode contribution flow"| Stripe
    Stripe -->|"verified Test Mode events"| API
    Browser -->|"local mock state; no provider request"| Mock
    API -.->|"adapter exists; execution gates stay closed"| Crossmint
    Tooling -.->|"source, builds, and preview workflows—not runtime providers"| Browser
```

Supabase row-level security and guarded database functions—not hidden interface controls—are part of the access boundary. Database migrations are manual and are not applied by app startup or build.

## Repository map

| Location | Contents |
| --- | --- |
| `artifacts/homi/` | Homi web application |
| `artifacts/api-server/` | Express API, provider adapters, and API tests |
| `lib/api-spec/` | OpenAPI contract and generated API packages |
| `lib/db/`, `lib/api-zod/`, `lib/api-client-react/` | Shared database types, request validation, and frontend API client |
| `supabase/migrations/` | SQL migrations for manual review and application |
| `supabase/manual/` | Manual SQL guidance, including Development-only setup |
| `docs/` | Product, setup, implementation, and safety documentation |

## Run and verify

Use Node.js and pnpm versions compatible with the workspace. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/homi exec tsx --test test/*.test.ts
pnpm --filter @workspace/api-server exec tsx --test test/*.test.ts test/*.test.mjs
```

Build the API and web app with their package scripts:

```sh
pnpm --filter @workspace/api-server run build
PORT=18567 BASE_PATH=/ pnpm --filter @workspace/homi run build
```

The mockup sandbox also needs explicit preview build settings; see [setup and verification](docs/SETUP.md) for all commands and the root-build caveat.

**Previously verified at `83248b6cea66f5bea2b8d547548b68cae2c98737`:** 108 frontend tests and 141 API tests passed; typecheck and all three package builds passed. These are local/mock checks, not live provider, retailer, or end-to-end database validation. The source-map/large-chunk warnings noted in the build report were warnings, not build failures.

### Safe configuration

Follow [the setup guide](docs/SETUP.md) for prerequisites, environment variable names, and Original-versus-Development selection. Use Replit Secrets or a private local environment for credentials. **Never commit secret values or `.env` files.** Keep service-role keys server-side, Crossmint execution disabled, and use only Stripe Test Mode for contribution testing. Do not apply a migration merely because its SQL file exists.

## Documentation

- [Setup, configuration, database notes, and checks](docs/SETUP.md)
- [Crossmint implementation status and safety checklist](docs/crossmint-agent-checkouts-pilot.md)
- [Stripe Test Mode contributions](docs/M4_STRIPE_TEST_CONTRIBUTIONS.md)
- [Development-only migration sequence](supabase/manual/development/README.md)
- [Product requirements](docs/PRD.md)

Some milestone reports in `docs/` are historical evidence. Their descriptions of database state or acceptance status may be dated; verify the intended Supabase project before relying on them.

## Course submission

This repository documents Homi’s purpose, features, and technical components for **ENTI 333 L01, Fall 2026**. The course repository URL is submitted through D2L; app deployment is optional.

## License

Homi-authored project material is provided under the [MIT License](LICENSE). Third-party dependencies, logos, and other assets remain subject to their respective licenses and ownership. The license file alone does not establish ownership of every brand asset.
