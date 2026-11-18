# Homi — Decision Register

**Updated:** 2026-11-17 · **Scope:** Product-level selections confirmed by project owner in conversation; final service terms/technical viability still require testing.

| Decision | Chosen | Confirmation / limitation |
|---|---|---|
| Primary development and preview | Replit Agent / Replit | Selected; project files not yet uploaded |
| Frontend/backend baseline | React, TypeScript, Tailwind; Node/Express | Implementation proposal, subject to bounded review |
| Runtime AI (M2 inventory analysis) | Google Gemini API via server-side `GEMINI_API_KEY` Replit Secret | Owner-approved. `gemini-3.5-flash-lite` is listed at zero input/output price on Google's Free tier as of 2026-11-15. Project-wide daily cap: 20. No paid-tier fallback. Free-tier prompt data may be used by Google to improve products. |
| Data storage | Supabase PostgreSQL / Data API | Selected; project exists |
| User authentication | Supabase Auth | Selected |
| Test payment processing | Stripe Sandbox | Selected; no live charges or pooled settlement |
| Product discovery / advertised price | SerpApi Google Shopping | `SERPAPI_API_KEY` is configured and the application cap remains 100 searches per UTC month. On 2026-11-16, the owner approved restoring broader Calgary-localized listings with explicit unverified location/availability labels. Exact postal-area and branch-level stock are not verified. No paid fallback. |
| Retailer Ordering & Checkout | Crossmint Agent Checkouts | **Selected prospectively**; real Canadian checkout, terms, pricing, production access and test environment **unverified**. Use mock adapter for MVP |
| In-app notifications | Supabase PostgreSQL + Realtime | Selected; app-closed push excluded |
| Scheduled inventory checks | Supabase Cron | Selected; integration later |
| Source control / course submission | GitHub | Required by ENTI 333 |
| MVP actual money or retailer purchases | **Disabled** | Stripe test and mock orders only; explicit approval required before any live transaction |
| Target market | 2–5 student/young-professional roommates | Calgary demo; app currency CAD |

## Implementation gates / unresolved details

**Gate A (M0):** Choose real Gemini model, verify free-tier costs; establish Supabase Auth redirects, RLS policy approach and group role matrix.

**Gate B (M3):** Apply the monthly search-budget migration and verify one Canadian SerpApi result. Never substitute mock prices for live provider data; any separate mock catalog must be labeled as simulated.

**Gate C (M4):** Verify Stripe test processing/webhook security. Stripe is not a wallet that automatically sends collected roommate contributions to Crossmint or retailers; do not design real pooling without financial/legal review.

**Gate D (post-MVP):** Verify Crossmint Agent Checkouts merchant coverage and Canadian shipping, eligibility, payment consent, API stability, cost and an explicitly safe sandbox/test path. Public quickstart may involve production/live credentials and human payment input: do not experiment with a real purchase unintentionally.

**Gate E (ongoing):** No additional paid services without approval. No real orders, funds handling, automated checkout, or production secrets until explicit team authorization and comprehensive testing.

## Change control
### Approved M1 defaults
The owner approved starting M1 with CAD, equal splits, admin-only future purchase approval, 24-hour single-use invitations, and mock-only checkout. Approval does not authorize later milestones, paid API usage, destructive database changes, publication, or real commerce.

### Owner-deferred M1 checks and M2 authorization
On 2026-11-15, the owner explicitly deferred invitation expiry and five-member capacity testing as outstanding limitations, not passing results, and directed work to proceed with M2. This supersedes the earlier M1 gate. Gemini use is limited to the Google Free-tier `gemini-3.5-flash-lite` model, with an app-enforced maximum of 20 requests per UTC day across Homi's shared Supabase project. The owner supplied `GEMINI_API_KEY` through Replit Secrets. No paid AI, purchases, payments, publication, or live checkout is authorized.

### M3 product-discovery scope
On 2026-11-15, the owner chose product discovery as the first M3 feature, supplied `SERPAPI_API_KEY` through Replit Secrets, and limited use to the provider's Free plan. Homi's application cap remains 100 searches per UTC month. On 2026-11-16, the owner approved restoring broader Calgary-localized provider listings with unverified labels; no exact postal-area or physical-branch claim may be made. M3 work remains staged: no real orders, Stripe/Crossmint transactions, payment collection, or transfers are authorized.

The development usage migration was applied on 2026-11-15 and all three installation/access checks passed. The owner confirmed Google's HTML response was a sign-in page and SerpApi reported a successful but fully empty Shopping result for the Canadian query. One owner-approved Light search returned ten listings, but its first listing was unrelated to toilet paper. Existing relevance filters remain enabled; restored results are clearly labeled as provider listings with unverified local availability.

### M4 Stripe contribution demo
The active M4 task authorizes a Stripe-hosted Checkout demonstration using test-mode keys only, for each signed-in member's saved CAD allocation on an approved proposal. Contribution status can change only from signed, deduplicated test webhook events. Test contributions do not pool funds, complete a purchase, create a retailer order, update inventory, or transfer money. `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and the Supabase server key are development-only; no live key or production database is authorized.

Log: date, proposer/approver, feature/vendor, reason, alternatives, impact, and new acceptance tests. Current document is a decision summary, not proof that any live connection was tested.
