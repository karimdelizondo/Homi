# Homi — Replit Build Plan

**Status:** M2 Gemini guidance and its 20-request/day quota are verified. SerpApi product discovery remains limited to provider listings; Calgary-specific stock, delivery, and local checkout prices are unverified. M3 has implementation for member proposals, admin approval/rejection, integer-cent CAD allocations, and simulated-only purchase history. The development migration is applied and all seven installation/security checks returned true. The owner manually verified proposal creation, admin approval, four-roommate CAD splits, and simulated history; application-level authorization and duplicate-prevention checks remain unverified. No real ordering, payments, or paid APIs are enabled. Core M1 manual/security, concurrency, and creation-retry checks passed. By owner choice, invitation expiry and five-member capacity are deferred and untested; see `docs/M1_ACCEPTANCE_RESULTS.md`. **Target course submission: 2026-12-02 at 11:59 p.m.**

## M0 — Replit import and plan (first session)
- [ ] Upload `replit.md` at root, `docs/` at root, and root `README.md`.
- [ ] Replit Agent Plan Mode: read PRD and decisions, propose scaffold, API routing, schema/RLS and ordered milestones, **without coding**.
- [ ] Confirm budget/quota and Gemini model; decide team roles, default splits, and approver.
- [ ] Approve smallest first build: login → household → inventory.

**Acceptance:** Plan reviewed by group; no paid service or real checkout enabled.

## M1 — Login, households and inventory (P0)
Implementation note: frontend/API and migration have been authored. The owner subsequently verified shared inventory persistence using two separate accounts. Historical missing-table probe results are not the current acceptance status; the agent has not inspected privileged deployed schema. See `docs/M1_ACCEPTANCE_RESULTS.md` and `docs/SETUP.md`.

- [x] Scaffold React/TypeScript/Tailwind + secure backend (workspace typecheck and working UI/API verified).
- [x] Connect Supabase Auth using safe session handling (real sign-in/sign-out, protected redirects and visible account-switch isolation verified).
- [ ] Propose/apply Supabase SQL migrations; enable and test RLS.
- [ ] Create/join households, 4 fictional demo roommates, private inventory.
- [ ] Add/update consumption count, low-stock threshold and history.
- [ ] Test unauthorized household access, persistence and empty states.
- [x] User manual test: 12 → 4 rolls persisted across refresh and another account; Overview low-stock count and actor-attributed activity matched.

**Acceptance:** Two authenticated demo users access their own shared household; outsider is denied; inventory updates persist.

## M2 — Gemini inventory guidance (P0)
- [x] Configure Gemini server-side key via Replit Secrets (never source).
- [x] Select verified free-tier Gemini 3.5 Flash-Lite; no paid-model fallback.
- [x] Build database-enforced project-wide 20-request/day limit (migration applied and installation checks passed).
- [x] Add threshold explanations and stock-based replenishment guidance.
- [x] Show recommendations in Overview and Shelf.
- [x] Apply quota migration; verify live Gemini response and one-unit daily decrement.
- [x] Verify rollback-only quota boundary: 19 available calls accepted, two later attempts rejected, maximum count 20.
- [x] Verify the corrected snapshot-aware remaining-quota check; all four booleans passed.

**Acceptance:** `Run inventory check` produces an authenticated Gemini explanation and evidence-based quantity/timing when available; shared quota is capped at 20/day. Purchasing, payments, and finance flows remain disabled.

## M3 — Product discovery, purchasing and expense splitting (P0)
- [x] Apply the SerpApi monthly-budget migration and verify all three installation/access results.
- [x] Run two individually owner-approved standard Google Shopping searches and final quantity-fix verification. No further provider calls were made for the geographic correction.
- [x] Add manual, membership-checked Shelf searches, city/province and optional postal localization, official store-coverage status, and explicit package/currency labels. Homi caps usage at 100 searches per UTC month.
- [ ] Verify product-specific Calgary pickup/delivery and local CAD price before enabling local price ranking. SerpApi does not provide that evidence; current offers remain unranked and clearly labeled. Do not declare location-aware discovery complete until a retailer/availability source is approved and verified.
- [x] Connect Gemini low-stock recommendations to the same manual product-search dialog.
- [ ] Seed mock offers, including CAD item prices, taxes/delivery/unknown fees.
- [ ] Compare normalized delivered totals and show quote source/date.
- [x] Calculate exact equal CAD splits in integer cents; remainder cents follow deterministic household join order. No payment collection or transfers.
- [x] Proposal screen, member-submitted estimates, administrator approval or rejection.
- [x] Record an approved proposal through an idempotent simulated-only receipt path; never real checkout.
- [x] Apply migration 007 in development Supabase; all seven installation and security checks returned true.
- [x] Owner manually verified proposal creation, administrator approval, four-roommate CAD splits, simulated history, and no real transactions.
- [ ] Verify application-level access restrictions, proposal/decision/order retry behavior, outsider reads, and unchanged inventory in `docs/M3_PURCHASING_IMPLEMENTATION.md`.
- [x] Offline API-server suite: 16 tests passed on 2026-11-16; authenticated security and idempotency checks are not covered by that result.
- [ ] Add delivery confirmation and order-item lifecycle, if still needed for the course demo; simulated history does not claim delivery or change inventory.
- [ ] Show previous purchases and `Buy Again` creating a fresh proposal.
- [ ] Audit which actions were AI suggestions vs validated backend actions.

**Acceptance:** End-to-end demo of sponges/toilet paper: low stock → offer → $24 split → approval → simulated order → history; repeated clicks do not duplicate.

## M4 — Notifications and scheduling (P0/P1)
- [x] Apply `supabase/migrations/008_m4_notifications.sql` in development; table, RLS/grants, RPC, triggers, and Realtime publication checks passed.
- [ ] Verify low-stock, purchase-proposal, purchase-decision, and simulated-purchase notifications persist for the intended recipients, with unread counts and read actions.
- [ ] Verify repeated events do not duplicate notifications and other household members cannot read them.
- [x] Notification API, bell UI, trigger definitions, and polling/Realtime client code are in place; authenticated event and recipient-isolation behavior remains unverified.
- [ ] Enable Supabase Cron for daily inventory scanning, or demonstrate manual fallback if blocked by plan.
- [ ] Make scheduled execution idempotent; do not have cron submit purchases.

**Acceptance:** Connected roommates see safe in-app alerts; repeated scheduled checks do not create duplicate proposals.

## M5 — Optional third-party demonstrations (only if stable)
- [ ] Stripe Sandbox test checkout **only**, webhook signature verification, test payment status.
- [ ] Crossmint **research-only / optional spike**: confirm Canada, eligibility, approved budget, safe test environment. Feature flag `DISABLE_LIVE_PURCHASING=true` remains true for school demo.

**Acceptance:** Each optional integration is explicitly labeled live/test/mock; missing providers do not prevent P0 demonstration. If test environment cannot be verified, skip Crossmint coding.

## M6 — Polish, validation and submission
- [ ] Test success and failure flows; roles; security; duplicate prevention; accessibility and mobile layout.
- [ ] Demo fixture/reset instruction for 4 roommates.
- [ ] GitHub repo with readable README, architecture details, license decision, screenshots, no secrets.
- [ ] Competitive analysis and target roommate interviews (retain consent and aggregate findings).
- [ ] Public article 1,000–3,000 words with process, AI prompts, interface screenshots, narrated ≤3-minute walkthrough.
- [ ] Presentation demo and explanation of real AI vs simulated commerce.
- [ ] Verify D2L contains all four requested links/files.

**Acceptance:** A teammate can rerun the complete demo from docs without relying on the original builder.

## Progress log
| Date | Milestone | Actual work | Tests executed & results | Limitations | Approval |
|---|---|---|---|---|---|
| 2026-11-13 | Documentation | PRD and upload package prepared | Documents reviewed for consistency; no app tests | Not uploaded to Replit or built | Awaiting team/Replit review |
| 2026-11-13 | M1 first build | Auth, household/inventory UI/API, migration and setup instructions prepared | Workspace typecheck passed; frontend/API started; desktop login and mobile read-only demo rendered without browser errors; Supabase Auth settings reached | SQL not applied; signed-in persistence and RLS not verified; no end-to-end tests run | M1 authorized; acceptance pending setup and checks |
| 2026-11-13 | M1 runtime repair | Fixed Promise returned by navigation effect; hardened subscription/listener/timer cleanup | Four source regression tests and workspace typecheck passed; browser harness reproduced before fix and passed after fix; public demo/refresh and signed-out redirects passed | Verified test session unavailable; disposable signup blocked by Supabase email rate limit; signed-in CRUD and isolation acceptance still pending. See `docs/M1_RUNTIME_CLEANUP_FIX.md` | M1 not accepted; M2 remains blocked |
| 2026-11-13 | M1 acceptance | Recorded owner manual test and ran 20 live anonymous/invalid-session access probes | User verified shared 4-roll quantity, one low-stock item and James-attributed 8-roll reduction; all 20 agent probes denied access as expected | Signed-in outsider API/RLS/writes and remaining checklist still unverified; see `docs/M1_ACCEPTANCE_RESULTS.md` | M2 conditionally authorized only after M1 acceptance; purchases/payments disabled |
| 2026-11-13 | M1 authenticated security attempt | Consumed securely supplied test credentials without logging values | Outsider verified sign-in HTTP 200 and local sign-out HTTP 204; member sign-in returned HTTP 400 | No household probes or inventory mutations performed; working member session required. Redacted results in `docs/M1_SECURITY_RESULTS.json` | M1 not accepted; M2 not started |
| 2026-11-13 | M1 security retry | Retried after owner replaced member test credentials | Member sign-in still HTTP 400; outsider verified sign-in HTTP 200 and local sign-out HTTP 204 | Paused repeated login attempts; no household probes or inventory changes | M1 not accepted; purchases/payments disabled |
| 2026-11-13 | M1 authenticated isolation | Completed target-specific API, direct Data API/RPC/table and integrity tests after password correction | All 33 recorded outcomes passed; member positive controls, outsider denial, unchanged existing inventory, fixture removal/history and session cleanup verified | Other unchecked M1 acceptance cases remain open; machine-readable evidence in `docs/M1_SECURITY_RESULTS.json` | Security gate passed; purchases/payments remain disabled |
| 2026-11-13 | M1 signed-in browser regression | Exercised real member navigation, refreshes, Edit cancellation, sign-out and outsider account switch | Three cycles across all four pages plus refreshes passed; zero console warnings/errors/pageerrors; no previous household data after account switch | Invitation and inventory edge-case checklist remains partially unverified; no browser writes performed | Runtime/auth navigation regression passed; M1 remains open |
| 2026-11-15 | M3 product retrieval | Ran two individually approved standard Google Shopping requests through Homi for Calgary | Both returned HTTP 200 and six offers; the second corrected a sheet-count issue | Later review found that a “12 Pack” title and bare `$` do not prove rolls or CAD. No inventory changes, purchases, or payments | Provider retrieval works; geographic price ranking was not verified |
| 2026-11-16 | M3 local coverage correction | Added official Calgary retailer coverage, status labels, location inputs and strict package/currency handling | Thirteen offline tests and workspace typecheck pass; saved Food Basics offer is excluded from Calgary local comparison; no new SerpApi search | Local stores are confirmed, but product stock, pickup/delivery, local price and currency are not; no local offer can yet be ranked | Location-aware discovery remains incomplete; retailer-specific verification source is needed |
| 2026-11-16 | M3 free API review | Checked official Walmart, Google, Canadian Tire and Best Buy developer documentation and Canadian price APIs | No free official source met the Calgary household-essential and local stock/price criteria; no API credentials or live product requests used | Walmart OPD is subscription-based and Canada support was not established; other sources were seller-owned, category-limited or lacked local fulfillment | Keep local price ranking disabled until a supported Canadian retailer-data source is approved |
| 2026-11-16 | M3 purchase proposal and simulation implementation | Added household proposal review, administrator decisions, exact-cent allocation, and simulated receipt/history paths | API codegen and end-to-end checks pending; migration includes read-only installation/security results | Development Supabase migration and signed-in acceptance tests have not been run; no household data, retailer, or payment service was touched | Apply migration 007 in development, then complete disposable-household checks |
| 2026-11-16 | M3 purchasing schema installation | Owner applied migration 007 and shared the seven installation/security checks | All seven reported true, including table installation, RLS, blocked direct writes, and authenticated RPC grants | Signed-in API flow, exact live allocations, and duplicate simulation behavior are not yet confirmed | Test proposal → admin decision → split → simulated receipt in a disposable household |
| 2026-11-16 | M3 user acceptance | Owner manually tested proposal creation, admin approval, four-roommate CAD splits, and simulated purchase history | Owner reported the workflow works and confirmed no real payments or retailer orders occurred | Application-level role/outsider access, duplicate retries, and inventory non-mutation were not tested or claimed | Complete only the remaining documented security and retry checks |
| 2026-11-16 | M3 offline test suite | Ran the local API-server test suite | 16 tests passed, including expense-split integrity checks and saved product-search filtering/localization | Authenticated Supabase security and duplicate-retry behavior were not exercised | Keep those authenticated checks marked unverified |
