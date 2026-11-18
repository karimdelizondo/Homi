# Homi — Product Requirements Document

**Version:** 1.0 · **Date:** 2026-11-13 · **Status:** M2 Gemini guidance and quota verified; M3 Calgary-localized SerpApi listings are available with exact postal-area availability clearly unverified · **Course:** ENTI 333 L01, University of Calgary, Fall 2026

> **Product promise:** Shared household essentials without one roommate becoming the designated buyer, bookkeeper, and reminder system.
>
> **Safety/scope:** Stripe Checkout is authorized only for a clearly labeled Test Mode contribution demonstration tied to an approved Homi proposal. Test contributions do not pool funds, complete purchases, trigger transfers, place retailer orders, or change inventory. Live payments, Stripe Connect, Crossmint transactions, and retailer orders remain disabled and require separate approval.

## 1. Overview and product opportunity

Homi is a mobile-responsive web app that enables a household of **2–5 roommates** to maintain a common inventory of recurring essentials (toilet paper, soap, detergent, trash bags, cleaning supplies), identify shortages, propose replenishment, split costs fairly, and follow each transaction from recommendation to order history. Three role-specialized AI agents—**Inventory, Purchasing, and Finance**—assist the workflow, while the backend enforces all authorization and financial rules. The aspiration is automated replenishment with approval/budget guardrails; the classroom deliverable is an honest, working end-to-end prototype.

### The problem
- Shared essentials run out unexpectedly because no one owns inventory oversight.
- One roommate disproportionately shops, pays upfront, or chases reimbursements.
- Generic shopping lists do not combine inventory signals with cost allocation and purchase approval.
- Households cannot easily recall *what* they bought last time, *where*, or *who paid*.

### Target users and use case
Primary: Canadian university students and young professionals sharing an apartment/house (2–5 people). Initial launch scenario: four fictional Calgary roommates managing low-cost consumables in CAD. Secondary: couples and families, **not MVP targets**. The prototype does **not** manage rent, utilities, splitting every personal purchase, grocery subscriptions, or institutional procurement.

### Proposed differentiation (hypothesis, not a proven uniqueness claim)
Homi couples **shared consumable inventory + projected restock timing + multi-person contribution transparency + AI-assisted product selection + a documented reorder trail** in one workflow. The team must validate this by interviewing potential users and comparing existing products; do not claim no competitor exists without evidence.

### Success measures for classroom demo
1. Four fictional roommates can create/join one household, manage essentials, and see durable records.
2. Low stock generates one replenishment request and an explainable recommended purchase.
3. Household members see the proposed **total delivered cost** and fair cost allocation in CAD.
4. Approval and spending limits control whether a test/simulated checkout can proceed.
5. A mock order completes, appears in history, and generates an in-app notification; the same purchase cannot occur twice on duplicate clicks/events.
6. A deliberately failing scenario (overspend, denied approval, unavailable offer, or failed test payment) safely blocks ordering.
7. At least one real server-side Gemini response is demonstrated; AI errors degrade gracefully instead of breaking the app.
8. The team can reproduce the demo from README instructions and substantiate what's real versus simulated.

## 2. User roles and access

- **Household admin:** creates a household, invites members, chooses default split policy and spending caps, approves membership changes.
- **Household member:** views household items and transactions, updates inventory, proposes purchases, votes on approvals, and sees **their own** payment obligations.
- Households have 2–5 roommates in the initial experience. Invitations should be single-use or time-limited; prevent arbitrary access by guessing an ID.
- Users may only access households to which they belong. Admin rights are checked on the server; data access uses Supabase Row Level Security (RLS).

## 3. Functional requirements (priority and acceptance criteria)

**P0 = required demo; P1 = desirable if time; P2 = future commercial concept.**

| ID | Requirement | Priority | Acceptance test |
|---|---|---|---|
| F01 | Supabase Auth sign up/sign in/sign out; household creation and invitation/join | P0 | Two separate test users join the same demo household; outsider cannot read it |
| F02 | Inventory CRUD: item, count/unit, low-stock threshold, last updated, source | P0 | Member changes count and refresh preserves result |
| F03 | Manual `running low` flag and recorded consumption/restock events | P0 | Flag or threshold creates at most one active restock request per item |
| F04 | Explainable restock timing, with no false certainty | P0 | Show threshold and heuristic, or `insufficient history` when needed |
| F05 | Gemini Inventory Agent suggests restock; user can trigger via `Run inventory check` | P0 | Structured suggestion with reasoning is saved; app handles Gemini failure |
| F06 | Purchasing Agent proposes SKU/product, retailer, quantity, current/illustrative price, source link, delivered total estimate | P0 | User sees priced option plus source/time and can approve/reject |
| F07 | SerpApi shopping search behind a server adapter; preserve provider-supplied prices, quantities, availability, retailers, and links without inventing missing fields | P1 | At least one real result is shown when quota/access permits and labeled non-binding; any later mock fallback is visibly labeled simulated |
| F08 | Household split rules: default equal; adjustable percentages totaling 100% | P0 | $24.00 among 4 equals $6.00 each; rounding totals exactly match total |
| F09 | Approval workflow and household/admin spending caps | P0 | Over-cap, missing approval, or stale price is blocked |
| F10 | Stripe Test Mode contribution demonstration for a member's saved CAD allocation | P1 | Server-calculated amount, signed/deduplicated webhook status, and clear Test Mode labels; no live charge, transfer, retailer order, or inventory change |
| F11 | Mock retailer checkout through a provider-neutral ordering adapter | P0 | Simulated order has receipt-like ID and immutable audit trail; no real retailer called |
| F12 | Crossmint Agent Checkouts integration behind `DISABLE_LIVE_PURCHASING=true` | P2 (research/optional demo spike) | Only tested after feasibility, cost, and permission review; no live purchase in course MVP |
| F13 | In-app notifications backed by Supabase PostgreSQL and Realtime | P0 | A member sees approval, low-stock, order-state updates while connected and after refresh |
| F14 | Supabase Cron recurring inventory scan | P1 | Scheduled task works idempotently; manual button is a fallback for demo |
| F15 | Purchase history and `Buy Again` from a saved product/merchant link | P0 history / P1 reorder | Historical item reopens a **new** current-price proposal, never blindly reuses an old price |
| F16 | Households can configure product preferences, spending caps and approval rules | P1 | Rules persisted and used by validation |
| F17 | Agent decision log, error/status messages, and manual fallback | P0 | Explain which suggestions came from AI and which actions were deterministic |

### Main screens
1. Landing / login / registration (Supabase Auth).
2. Household onboarding (create/join, demo household, member list).
3. Dashboard (stock health, actions pending, suggested purchases, balance summary).
4. Inventory (items, quantities, low-stock alerts, manual update).
5. Purchase proposals (compared offers, displayed total, approval/deny).
6. Finances (contribution allocations, **test** payment statuses, household budget).
7. Purchase history / Buy Again (past products and exact URLs where available; fresh quote required).
8. In-app notification center.
9. Settings (members, caps, split method, preferences).

### Key user stories
- **As a roommate**, I mark sponges as low, so everyone knows they need replacing.
- **As a roommate**, I see *why* Homi recommended a particular product and the most recent quoted price.
- **As a household admin**, I configure a spending cap and prevent orders that exceed it.
- **As a roommate**, I see exactly how my portion of a purchase was calculated.
- **As a household**, we can see prior purchases and start a fresh `Buy Again` proposal without accidental repurchasing.

## 4. Detailed reference workflow

**Scenario:** A four-person Calgary household has one kitchen sponge remaining. A previous purchase is saved in Homi.

1. A roommate manually updates remaining stock or Supabase Cron invokes the daily inventory scan.
2. Backend reads the item, threshold, last purchase history, and available consumption data. Inventory Agent suggests restock; backend creates a deduplicated request.
3. Purchasing Agent can consider the saved retailer/product URL and optionally retrieve current results via SerpApi. Backend normalizes offers and computes delivered cost using known item, shipping, taxes, fees, and quantities. If fees are unknown, display `estimate / final checkout total unverified`.
4. Purchasing Agent creates a **purchase proposal** with item, quantity, merchant, product URL, quote timestamp, and explicit approval status. Do not claim inventory or a Google Shopping price guarantees stock.
5. Finance Agent explains the proposed split; **server calculates exact CAD cents**. Example: $24.00 total, 4 equal members, $6.00 each.
6. Household authorization is checked independently: membership, budget, per-order cap, fresh quote, approval requirements, missing/failed test contributions, and duplicate request.
7. Approved P0 flow calls **MockOrderAdapter**; the separately approved Stripe Test Mode demonstration records a member's saved allocation through a verified webhook. Neither flow charges a real card, transfers funds, or orders real goods.
8. Backend logs a `simulated` order, links item and split allocations, and generates Supabase in-app notifications.
9. When the household **confirms** delivery, inventory can be incremented and purchase history updated; merely placing an order never automatically marks it delivered.
10. `Buy Again` reads the prior item and product link from Supabase, **re-fetches current availability/price**, creates a new proposal, and repeats approval; never initiates a payment from an old receipt.

### State machines (authoritative backend)
- Proposal: `draft → awaiting_approval → approved | rejected | expired → order_pending → ordered_simulated | failed | cancelled`.
- Contribution: `unpaid → pending_test → paid_test | failed_test | cancelled_test`. **Test and live payments are never conflated**.
- Order: `created_simulated → shipped_simulated → delivered_confirmed` (or `failed/cancelled`).
- Provider adapter can have richer statuses, but map them to clear internal statuses and record external IDs when present.

## 5. Three-agent design

Homi's **three agents are logical, narrowly scoped Gemini workflows**, not necessarily three independently trained models or three billed accounts. Replit Agent is the *developer tool*—not one of the runtime Homi agents.

| Agent | Inputs | AI assists with | Backend alone decides/executes |
|---|---|---|---|
| Inventory | Stock records, thresholds, manually entered history | Explains projected depletion and suggests restock | Actual counts, event writes, deduplication, permissions |
| Purchasing | Restock request, saved item, SerpApi/mocked offers, preferences | Compares product suitability and explains choice | Actual quoted totals, merchant allowlist, proposal creation, approval gate, checkout adapter invocation |
| Finance | Household split policy, order proposal and budget | Explains cost breakdown and flags exceptions | Integer-cent split/rounding, payment state from Stripe-signed events, caps, authorization |

**Tool boundary:** Gemini outputs are structured data proposals validated with schemas; no AI agent receives a general-purpose unrestricted payment tool. All outgoing provider API calls originate server-side after deterministic checks. Prompt-injection text in merchant listings, names, and descriptions must be treated as untrusted data, not instructions.

**Degradation:** If Gemini unavailable/quota exceeded, use simple threshold rules and deterministic price ranking, label the fallback, and allow a safe manual purchase proposal. If SerpApi unavailable, use seeded mock offers (clearly labeled). If Crossmint unavailable, use only MockOrderAdapter.

## 6. Final selected technology stack

| Concern | Selected technology | MVP usage | Status/qualification |
|---|---|---|---|
| AI-assisted development & hosting | **Replit / Replit Agent** | Code, test, preview; deploy if affordable | Selected, not yet imported |
| Frontend | **React + TypeScript + Tailwind CSS** | Mobile-first SPA | Proposed technical baseline, not a purchased API |
| Backend | **Node.js + Express + TypeScript** | Authenticated API, orchestration, server-only secrets | Proposed baseline; Replit Agent can recommend bounded alternatives |
| Gemini runtime AI | **Google Gemini API** | Three restricted agent roles | Selected; model/version/limits TBD |
| Primary database | **Supabase PostgreSQL / Data API** | All household, inventory, ledger, order and audit records | Selected; project already created |
| Authentication | **Supabase Auth** | Login/session and user IDs | Selected |
| Roommate contributions | **Stripe Sandbox / test mode** | Demonstrate payment flow; no real charges | Selected for testing only; not a pooled-funds solution |
| Product discovery | **SerpApi** | Optional live Google Shopping results, cached/mock fallback | Selected; Canadian retailer accuracy and quota to test |
| Retailer order/checkout | **Crossmint Agent Checkouts** | `MockOrderAdapter` for course MVP; future adapter design | Selected prospectively; Canadian retailer coverage, pricing, access and test safety **unverified** |
| Notifications | **Supabase PostgreSQL + Realtime** | Persistent in-app alerts for connected users | Selected; no closed-app mobile push by default |
| Automated scheduling | **Supabase Cron** | Recurring scans / database or Edge Function trigger | Selected; configure after backend is stable |
| Version control | **GitHub** | Public documented repo unless exception approved | Course requirement |

### Design constraints for third-party APIs
- All API credentials stored as **Replit Secrets** / appropriate Supabase project secrets; never in PRD, source, screenshots, chat messages, or client JS.
- Always test user account access before exposing household data; verify RLS at database level.
- SerpApi provides shopping search data, **not retailer ordering or guaranteed Calgary prices/stock**.
- Crossmint product/checkout flows may require human payment input, saved merchant sessions, partner eligibility, or live merchant access. Do not promise completely autonomous checkout. Its current public quickstart uses an evolving API; investigate actual supported Canadian merchant URLs and available safe test-mode before implementing. Homi must have a mock adapter regardless.
- Stripe test-mode contributions do **not** create a purchasing wallet usable by Crossmint. Pooling and spending contributions would require a separately approved legal, payment, and settlement architecture. Not part of MVP.
- Supabase Realtime is **in-app live state updates**, not guaranteed mobile/desktop push when app is closed.
- Supabase Cron schedules work; the actual computation and security checks are performed by a function/backend.
- Build no paid services and process no real money or real orders without prior explicit approval from the project owner/team.

## 7. Backend contracts and proposed data model

**Database is Supabase only.** Use `auth.users` as authentication source; create a public `profiles` table only for app-facing display fields. Implement migrations with reviewed RLS and least-privilege policies. Proposed tables:

| Table | Core fields / purpose |
|---|---|
| `profiles` | `id` = auth user ID; display name |
| `households` | id, name, admin/owner ID, CAD default, split policy, limit |
| `household_members` | household ID, user ID, role, joined at |
| `inventory_items` | household ID, normalized item, quantity/unit, low threshold, estimated usage, last updated |
| `inventory_events` | household ID, item, delta, event type, actor, timestamp |
| `product_preferences` | household ID, item type, preferred brand/size, retailer constraints |
| `saved_products` | household ID, normalized product, retailer, last known URL/SKU, last purchase |
| `restock_requests` | household/item, reason, state, deduplication key |
| `product_offers` | request ID, merchant, URL, product ID, last advertised price, fees known/unknown, checked at, source |
| `purchase_proposals` | household/request, offer, quantity, total_cents, currency, status, cap, approved_at, quote_expiry |
| `purchase_approvals` | proposal ID, approver member ID, decision, timestamp |
| `expense_allocations` | proposal ID, roommate ID, amount_cents, allocation method |
| `payment_attempts` | allocation ID, provider (mock/Stripe test), status, test reference, idempotency key |
| `orders` and `order_items` | proposal ID, adapter (mock/Crossmint), state, provider ref, CAD totals, purchase/delivery timestamps |
| `notifications` | recipient user ID, household ID, type, message, target link, read_at, event key |
| `agent_runs` and `audit_events` | agent role, input/output summaries (redacted), outcome, actor/action, timestamps |

**Required database constraints:** foreign keys; unique household membership; cent amounts nonnegative; one active restock request per item where feasible; approvals bound to proposal version; immutable timestamps for final transaction records; no cross-household joins through unscoped queries. Use idempotency keys for order and payment requests; test race conditions.

**Suggested endpoints (illustrative, refine in Plan Mode):**
`GET/POST /api/households`, `POST /api/households/join`, `GET/POST/PATCH /api/inventory`, `POST /api/inventory/:id/consume`, `POST /api/inventory/check`, `GET/POST /api/restocks`, `POST /api/purchase-proposals`, `POST /api/proposals/:id/approve`, `POST /api/proposals/:id/reject`, `POST /api/orders/:id/confirm-delivery`, `GET /api/notifications`, `POST /api/notifications/:id/read`, `GET /api/purchase-history`, `POST /api/history/:id/buy-again`.

Every route requires a validated Supabase session and scoped household membership except registration/invitation endpoints. Webhooks (if activated) require signed verification and replay protection. Rate-limit sensitive operations.

### Secrets/configuration (names only; never put values in files)
`GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` or legacy `SUPABASE_SERVICE_ROLE_KEY` (development API server only, webhook RPC), `STRIPE_SECRET_KEY` (test key only), `STRIPE_WEBHOOK_SECRET` (development test endpoint only), `SERPAPI_API_KEY`, `CROSSMINT_API_KEY` (NOT for live checkout until separate approval), `DISABLE_LIVE_PURCHASING=true`. Homi uses Stripe-hosted Checkout, so no browser Stripe key is required.

## 8. Acceptance tests and safety requirements

**Non-negotiable tests:**
1. Unauthorized user cannot list another household's inventory, payment allocations or notifications (both frontend and direct database/API access).
2. Four equal contributions for CAD $24.00 produce exactly 4 × 600 cents; uneven amounts use deterministic cents rounding with exact sum.
3. Reject zero/negative or stale totals; show unknown taxes/delivery costs as estimates.
4. A purchase cannot proceed without valid role, approvals, a current quote, available configured budget, and required test payments.
5. Duplicate webhook, button double-click, and simultaneous Cron checks do not create duplicate orders or charges.
6. Stripe webhook success is verified cryptographically; front-end redirect alone is not proof of payment.
7. Failed Gemini/SerpApi/Crossmint requests yield clear user-facing fallback and logged failure, no false `ordered` status.
8. Saved product URL is normalized/validated; do not let AI pick arbitrary internal/network URLs (SSRF prevention), and keep URLs as untrusted retailer content.
9. Reorder history never automatically reuses last price or executes without new authorization.
10. All demo/test payments and orders are visibly labeled **SIMULATED** or **TEST MODE**.

**Privacy:** minimal personally identifying data; no card numbers or passwords stored in Homi; no API secrets in repository; avoid sending unnecessary names/addresses to Gemini. Users control notification preferences. Canadian privacy obligations and real-money regulatory questions require evaluation before commercialization.

## 9. Explicit MVP exclusions and deferred decisions

- **Not in MVP:** real retailer purchases, unattended live agent payment, custody/pooling of roommate money, merchant contracts, native iOS/Android app, closed-app push/SMS, price or stock guarantees, computer vision inventory, enterprise-level inventory analytics.
- **Deferred / verify before integrating:** SerpApi Canadian data quality and refresh budget; Crossmint permitted retailers in Calgary, eligible developer access, stable API, pricing and staging/test environment; whether any future real-money roommate settlement is legally and operationally viable; native push provider if future app requires it. Stripe Test Mode contributions are a non-settling demo only, not evidence that real funds flows are supported.
- **Replit Agent must not resolve these by inventing unsupported API features** or silently creating accounts/activating billing.
- **M1 limitation accepted by owner (2026-11-15):** invitation-expiry and five-member-capacity tests remain untested; these are explicitly deferred, not marked as passed.
- **M2 AI constraint:** Gemini `gemini-3.5-flash-lite` only, Google Free tier, server-side `GEMINI_API_KEY`, 20 calls/day across Homi. Google Free-tier prompts may be used to improve Google's products; send only minimal inventory signals. Paid fallback is disabled.

## 10. Milestones, evidence, and course submission

See `docs/BUILD_PLAN.md` for acceptance tests and the narrow vertical slices. Work toward the **2026-12-02, 11:59 p.m. course deliverable deadline** (per uploaded course outline). Keep the core demo stable before adding optional integrations.

Course-quality evidence to collect throughout development:
- GitHub repository with documented setup, README, license decision, architecture/feature notes and commits.
- Market/user validation: a few conversations with real target roommates, a competitor matrix, and an explicit assessment of originality claims.
- Final presentation demonstrating working app and explaining what AI does and does not do.
- Public **1,000–3,000-word article/blog post** including the course, team members, problem/business case, tools, AI development process with example prompts, app UI screenshots, a **narrated app walkthrough ideally ≤3 minutes**, and lessons learned.
- D2L submission links: GitHub, public blog article, direct video link, presentation slides/link.

## 11. Definition of done

Homi is ready for the ENTI 333 demo when: all P0 acceptance tests work for 4 fictional roommates; at least one genuinely live Gemini integration is exercised; an approval-gated test/simulated order appears in persistent history and notifications; a blocked scenario is demonstrated; there are no exposed secrets, real charges, or unauthorized household reads; the full flow can be repeated from the README; the limitations are transparently documented; and course deliverables are available.

## 12. Reference docs (verify versions before implementation)

- Supabase Cron: https://supabase.com/docs/guides/cron
- Supabase scheduled functions: https://supabase.com/docs/guides/functions/schedule-functions
- Supabase Realtime: https://supabase.com/docs/guides/realtime
- Supabase Auth: https://supabase.com/docs/guides/auth
- Stripe test mode: https://docs.stripe.com/testing
- SerpApi Google Shopping API: https://serpapi.com/google-shopping-api
- Crossmint Agentic Checkout: https://www.crossmint.com/products/agentic-checkout
- Crossmint Agent Checkouts quickstart (evolving implementation, verify): https://github.com/Crossmint/agent-checkout-quickstart

---
**Ownership:** This is the team's implementation baseline. Change scope or vendors only after explicit team approval and a dated entry in `docs/DECISIONS.md`.
