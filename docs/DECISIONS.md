# Homi — Decision Register

**Updated:** 2026-11-13 · **Scope:** Product-level selections confirmed by project owner in conversation; final service terms/technical viability still require testing.

| Decision | Chosen | Confirmation / limitation |
|---|---|---|
| Primary development and preview | Replit Agent / Replit | Selected; project files not yet uploaded |
| Frontend/backend baseline | React, TypeScript, Tailwind; Node/Express | Implementation proposal, subject to bounded review |
| Runtime AI (3 logical roles) | Google Gemini API | Selected; exact model TBD |
| Data storage | Supabase PostgreSQL / Data API | Selected; project exists |
| User authentication | Supabase Auth | Selected |
| Test payment processing | Stripe Sandbox | Selected; no live charges or pooled settlement |
| Product discovery / advertised price | SerpApi | Selected; Canadian retailer price/availability needs testing |
| Retailer Ordering & Checkout | Crossmint Agent Checkouts | **Selected prospectively**; real Canadian checkout, terms, pricing, production access and test environment **unverified**. Use mock adapter for MVP |
| In-app notifications | Supabase PostgreSQL + Realtime | Selected; app-closed push excluded |
| Scheduled inventory checks | Supabase Cron | Selected; integration later |
| Source control / course submission | GitHub | Required by ENTI 333 |
| MVP actual money or retailer purchases | **Disabled** | Stripe test and mock orders only; explicit approval required before any live transaction |
| Target market | 2–5 student/young-professional roommates | Calgary demo; app currency CAD |

## Implementation gates / unresolved details

**Gate A (M0):** Choose real Gemini model, verify free-tier costs; establish Supabase Auth redirects, RLS policy approach and group role matrix.

**Gate B (M2/M3):** Test SerpApi Canadian merchant results and fees/availability disclaimer; use deterministic fallback mock catalogue for classroom demo.

**Gate C (M4):** Verify Stripe test processing/webhook security. Stripe is not a wallet that automatically sends collected roommate contributions to Crossmint or retailers; do not design real pooling without financial/legal review.

**Gate D (post-MVP):** Verify Crossmint Agent Checkouts merchant coverage and Canadian shipping, eligibility, payment consent, API stability, cost and an explicitly safe sandbox/test path. Public quickstart may involve production/live credentials and human payment input: do not experiment with a real purchase unintentionally.

**Gate E (ongoing):** No additional paid services without approval. No real orders, funds handling, automated checkout, or production secrets until explicit team authorization and comprehensive testing.

## Change control
### Approved M1 defaults
The owner approved starting M1 with CAD, equal splits, admin-only future purchase approval, 24-hour single-use invitations, and mock-only checkout. Approval does not authorize later milestones, paid API usage, destructive database changes, publication, or real commerce.

### Conditional M2 authorization
The owner subsequently authorized proceeding to M2 once **all M1 acceptance criteria are satisfied**. This condition is not yet met. Gemini remains the selected provider; the exact model and budget/quota still require confirmation against the recorded configuration. Real purchases and payments must remain disabled. This does not authorize new paid services, publication, or bypassing remaining security tests.

Log: date, proposer/approver, feature/vendor, reason, alternatives, impact, and new acceptance tests. Current document is a decision summary, not proof that any live connection was tested.
