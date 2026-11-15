# M3 product discovery — SerpApi

**Status:** The development budget migration is applied. Shelf search is
connected to Gemini's low-stock recommendations, and explicit empty-result
payloads now display as no offers rather than a 503. The observed upstream
query returned no listings; no retailer offer has been verified. A one-call
Google Shopping Light comparison is awaiting owner approval.

## Scope delivered

- The Shelf inventory item menu has a manual **Compare retailer offers** action.
- The authenticated API verifies household membership and reads only the
  selected inventory item's name and unit before making a search.
- Searches use Google Shopping through SerpApi, localized to Google Canada,
  English, and Calgary. One click makes at most one provider request; there is
  no polling, automatic retry, order, checkout, or payment behavior.
- The results show the provider's product title, retailer, raw listed price,
  any separately supplied pack details, provider notes/availability, listing
  URL, and retrieval time. Missing fields stay missing. Homi does not convert
  prices to CAD, calculate a delivered total, or independently verify stock.
- Gemini recommendation cards can open the offer dialog for the same inventory
  item and show the suggested restock amount. A roommate must still click Search;
  displaying an AI recommendation does not make a SerpApi request.
- Provider listing URLs are limited to HTTPS links and are never fetched by
  Homi's server. The UI labels results as unverified and links open separately.

## Free-tier protection

Google's public SerpApi pricing page lists 250 searches per month on the Free
plan. Homi reserves a maximum of 100 searches per UTC month across the whole
project. The shared counter is protected by a member-checked Supabase function;
authenticated clients cannot read or change the counter table directly. Failed
provider attempts count toward the cap, and the server never retries or
upgrades to a paid plan. The key is read only from `SERPAPI_API_KEY` on the API
server; it is not returned to the browser or written to logs.

## Required setup and verification

`supabase/migrations/006_m3_serpapi_search_budget.sql` creates the isolated
usage counter and its restricted reservation function. It does not alter
households, inventory, authentication, RLS policies on existing tables, or
payment settings.

The owner applied that migration in the **development** Supabase SQL Editor.
The three returned checks were true:

- `usage_table_installed`
- `authenticated_reservation_rpc_enabled`
- `direct_usage_reads_blocked`

An actual retailer, price, title/pack text, source link, or provider-reported
availability is not considered verified until SerpApi returns a nonempty
`shopping_results` list.

## Live verification attempt — 2026-11-15

The owner applied the migration; `usage_table_installed`,
`authenticated_reservation_rpc_enabled`, and `direct_usage_reads_blocked` all
returned true. Three authenticated searches through Homi's route returned
HTTP 503 and no offers, reserving three Homi monthly slots. The owner inspected
the dashboard response for the toilet-paper query: `google_shopping`,
`gl=ca`, `hl=en`, Calgary, `search_metadata.status=Success`,
`shopping_results_state=Fully empty`, and the message “Google hasn't returned
any results for this query.” The HTML preview was Google's “Sign in to
continue” page.

The parameters match the documented Canadian query configuration. This points
to an upstream Google/SerpApi result-availability issue rather than a malformed
Homi query, though the HTML sign-in challenge's root cause is not independently
verified. Homi's earlier response handling incorrectly turned this explicit
empty result into HTTP 503. It now returns an empty offer list; workspace
fixture checks confirm the reported empty response produces zero offers. No
household or inventory rows were changed.

SerpApi documents `google_shopping_light` as a faster Google Shopping engine
with the core product, source, price, and delivery fields but fewer rich
details. Its release notes also record recent empty-result fixes (Oct. 13,
2026); the standard engine has similar empty-result fixes (Sep. 25, 2026).
This history means Light may be worth one controlled comparison but is not a
guaranteed workaround. Homi has not switched engines or made a Light request.
Official references:

- https://serpapi.com/google-shopping-light-api
- https://serpapi.com/google-shopping-api/release-notes
- https://serpapi.com/google-shopping-light-api/release-notes

## Safety and remaining M3 scope

The invitation-expiry and five-member M1 checks remain deferred and untested,
as recorded in `docs/M1_ACCEPTANCE_RESULTS.md`. This M3 slice does not implement
purchase proposals, approvals, mock orders/history, CAD expense splits, Stripe,
or Crossmint. Real purchases, payments, and transfers remain disabled.
