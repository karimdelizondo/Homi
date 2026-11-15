# M3 product discovery — SerpApi

**Status:** Implementation and workspace typechecks are complete. The owner
applied the development migration and all three installation/access checks
passed. Live verification is blocked because SerpApi returned an error payload
instead of offers; the provider's non-secret error reason is still needed.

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

After the owner applies that migration in the **development** Supabase SQL
Editor, the three returned checks should be true:

- `usage_table_installed`
- `authenticated_reservation_rpc_enabled`
- `direct_usage_reads_blocked`

Then run one product search from a current Shelf inventory item. Verify the
actual retailer, raw price, title/pack text, source link, and returned timestamp
against what SerpApi supplies. A live search is intentionally not claimed as
passed before that manual database setup and query occur.

## Live verification attempt — 2026-11-15

The owner applied the migration; `usage_table_installed`,
`authenticated_reservation_rpc_enabled`, and `direct_usage_reads_blocked` all
returned true. Three authenticated searches through Homi's route returned
HTTP 503 and no offers. Two diagnostic attempts confirmed a SerpApi JSON error
payload, but the provider's raw message was not logged or returned. The exact
cause is therefore unknown; no more live calls should be made until the
provider-side error reason is checked. Homi's monthly counter reserved three
attempts. No household or inventory rows were changed.

## Safety and remaining M3 scope

The invitation-expiry and five-member M1 checks remain deferred and untested,
as recorded in `docs/M1_ACCEPTANCE_RESULTS.md`. This M3 slice does not yet
connect Gemini recommendations to product searches or implement purchase
proposals, approvals, mock orders/history, CAD expense splits, Stripe, or
Crossmint. Real purchases, payments, and transfers remain disabled.
