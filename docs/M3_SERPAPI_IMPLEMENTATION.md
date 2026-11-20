# M3 product discovery — SerpApi

**Current behavior (2026-11-20; supersedes earlier notes below):**

- The `q` parameter contains only the inventory product name. Calgary
  localization comes from `location=Calgary, Alberta, Canada`,
  `google_domain=google.ca`, `gl=ca`, and `hl=en`.
- Postal code remains optional and is validated as Calgary T1/T2/T3 syntax, but
  it does not change or filter the search. SerpApi previously rejected postal
  codes as `location`; the app uses city-level Calgary results and asks users
  to confirm exact delivery availability with the retailer.
- Tier 1 offers have provider text explicitly naming Calgary, Alberta, or
  Canada-wide delivery. Tier 2 offers have a provider delivery signal and an
  allow-listed Canadian retailer or a non-Google `.ca` retailer link; exact
  Calgary coverage must be confirmed at checkout. Pickup-only, non-Canadian,
  unverified-retailer, and no-delivery-evidence results do not appear as offers.
- Excluded parsed listings remain available in a collapsed, read-only
  “Show all results anyway” section; they cannot be proposed for purchase.
  A diagnostics toggle shows raw/normalized, tier, and dropped-reason counts.
- Empty or filtered-to-zero responses are not cached. Only non-empty offer
  results are cached in process memory; the updated versioned key and API
  restart invalidate prior cached searches. The shared 100-search monthly
  reservation and no-automatic-retry behavior remain in place.
- No database changes, purchase actions, payment collection, paid services, or
  live SerpApi calls were made for this update.

## Earlier Calgary search localization and delivery filtering — 2026-11-20

- The client and API accept an optional Canadian postal code with a T1, T2, or T3 FSA;
  both `T2X1A1` and `T2X 1A1` normalize to `T2X 1A1`. Invalid or out-of-area
  input is rejected before monthly quota reservation or any SerpApi request.
- The API geocodes validated codes through Nominatim, requires a Canadian
  Calgary result, and fails closed if lookup fails. Successful geocodes are
  held in bounded process memory for 24 hours. Nominatim requests are
  rate-limited to at most one per second and use an identifying User-Agent.
  Postal codes are not stored in Homi's database or written to application
  logs. They are sent to Nominatim for validation; SerpApi receives only the
  city-level Calgary location. The UI links to OpenStreetMap attribution.
- SerpApi receives the supported `location=Calgary, Alberta, Canada` setting,
  alongside `google_domain=google.ca`, `gl=ca`, and `hl=en`. The Google
  Shopping docs do not document coordinate/UULE or postal-specific stock
  parameters. The geocoded coordinates are used to validate Calgary, not passed
  as unsupported SerpApi parameters. SerpApi searches at city level, so Homi
  does not claim that provider listings are specific to the submitted postal
  area.
- Only provider text naming Calgary or Alberta as a delivery destination is
  shown. Pickup-only, generic delivery text, generic “in stock”, static retailer
  store lists, and product links do not qualify. The interface labels delivery
  as provider-reported and asks users to confirm it with the retailer.
- Search results are cached in process memory for six hours by Calgary region
  and product query. Different postal codes share results because SerpApi searches
  city-wide. Identical in-flight requests are coalesced; a cache
  hit makes no SerpApi request and does not reserve monthly quota. The quota
  remaining field is omitted for cached results rather than shown stale. Cache
  entries are not persistent and clear when the API process restarts.
- Server logs record only raw, irrelevant, and unverified-result counts; they
  do not include the postal code. No automatic retry, paid fallback, or real
  purchasing/payment was added.
- Offline tests cover optional postal validation/normalization, Nominatim
  success/fail and cache behavior, duplicate search coalescing, delivery
  destination filtering, irrelevant products, and empty states. A live,
  free Nominatim check verified the three sample codes T2P 1J9, T3H 0A1, and
  T1Y 1A1 as Calgary. The approved T2P 1J9 live search is described below;
  T3H 0A1 and T1Y 1A1 have not had live product searches.

## Historical restored behavior — 2026-11-16

- Shelf inventory and Gemini recommendation actions open the product-offer
  dialog. A roommate explicitly starts each search; Gemini does not trigger
  searches automatically.
- The API checks household membership and inventory-item ownership, restricts
  search city/province to Calgary, Alberta, and optionally passes the postal
  code as a localization hint. It reserves the shared monthly quota before
  making one SerpApi request. There is no automatic retry or paid fallback.
- Search results are relevance-filtered and require a title, retailer, listed
  price, and HTTPS product link. The UI separates provider-listed package price
  from a calculated per-unit price and labels provider currency only when
  explicit.
- Store-locator evidence indicates only that a retailer has a Calgary store;
  it does not identify the exact branch in the user's postal area or prove
  item-level stock. Every result remains unverified for current local
  availability and checkout price. Retailer product links let users confirm.
- Existing proposal, approval, CAD split, and simulated-purchase flows remain
  available. A proposal created from a listing is still an estimate; no order
  or payment is made.
- The owner approved restoring broader SerpApi listings with unverified labels.
  No live SerpApi request was made for this restoration.

## Postal location parameter correction — 2026-11-20

The one approved product search for the test member's existing toilet-paper
item and T2P 1J9 returned HTTP 503 from Homi, with the sanitized provider code
`SERPAPI_HTTP_400`. The application log confirms that it reached the search
route; the provider response body is intentionally not logged, so its exact
error text was not captured. The request had supplied
`T2P 1J9, Calgary, Alberta, Canada` as SerpApi's `location`. Earlier owner
testing also reported that a postal-code search failed while a search without
one returned products. The strongest supported cause is that SerpApi's
Google-Shopping `location` expects a supported geographic location, not an
arbitrary Canadian postal address. The request was not retried.

Homi now uses the documented city-level location (`Calgary, Alberta, Canada`)
for SerpApi and uses a city-and-product cache key. An optional postal code is
used only for Nominatim validation. This avoids repeating the rejected
parameter and reduces postal-code sharing. It does not provide postal-level
provider inventory.

After separate approval, the corrected T2P 1J9 search returned HTTP 200 from
Homi and 40 raw shopping results. The server dropped 3 irrelevant products and
37 listings without explicit local-stock/delivery evidence. **Zero offers**
qualified, so the UI's postal-specific empty state is the correct result; Homi
did not show generic listings as local. The remaining application quota was 79
of 100, reflecting the earlier rejected request and this corrected search.
No inventory, household, payment, or purchase data was changed. The live query
verifies the city-level request and strict filter, but it does not establish
postal-specific stock or successful product retrieval for T2P.

At the owner's request on 2026-11-20, postal-code entry is optional and only
provider text naming Calgary or Alberta as a delivery destination is returned.
Pickup-only and generic delivery listings are excluded. The previous response
was filtered under the older rule and its raw listings were not retained, so
this update has not been live-verified; it applies to the next user-initiated
search.

Exact postal-area filtering can only be restored when Homi has a current,
appropriately licensed postal-geography source and product data tied to
eligible physical branches.

Source review found no free authoritative source that supplies both pieces:
Statistics Canada's Postal Code Conversion File uses Canada Post licensed
data under a fee-based licence; Statistics Canada's open address dataset is
openly licensed but its published version is not a complete, current postal
code registry. SerpApi Google Shopping uses search location for localization,
while its Shopping results do not identify a physical branch postal code or
item-level branch stock.

## SerpApi integration and data limits

- The Shelf inventory item menu has a manual **Compare retailer listings** action.
- The authenticated API verifies household membership and reads only the
  selected inventory item's name before making a search. The `q` parameter
  contains only that name; units, city, and delivery terms are not appended.
- Searches use SerpApi Google Shopping with `google.ca`, `gl=ca`, `hl=en`, and
  the supported Calgary city-level location. Postal codes remain optional and
  non-filtering; SerpApi receives city-level Calgary only. One click makes at
  most one provider request; there is no automatic retry.
- Tier 1 requires provider delivery text naming Calgary, Alberta, or Canada-wide
  coverage. Tier 2 requires a provider delivery signal and a Canadian retailer
  name from the allowlist or an external retailer link on a `.ca` domain.
  Pickup-only offers and delivery from unconfirmed/non-Canadian retailers are
  excluded. Tier 2 is not a claim of Calgary or postal-area availability.
- Delivery signals are read from `delivery`, optional `shipping`,
  `availability`/`stock_status`, `snippet`, `extensions`, and `tag`; retailer
  identity uses `source`/`store`, and retailer domains use external `link` or
  `product_link` hosts (excluding Google/SerpApi hosts). The `badge` field is
  not treated as delivery evidence.
- Results must have a product title, retailer, provider-listed price, and HTTPS
  product link. The relevance filter rejects holders, dispensers, empty rolls,
  cardboard tubes, and craft materials (including the previously observed
  French-language result). Relevant offers with ambiguous package counts can
  still display, but receive no unit price or local price rank.
- The UI labels the listing price separately from a calculated per-unit price.
  Roll counts are accepted only when the listing explicitly states rolls;
  pack/case counts are separate and never treated as roll counts. Homi
  calculates a unit price only with an explicit comparable-unit count and
  numeric provider price. Currency is labeled only when the provider explicitly
  supplies a code/symbol; a bare `$` is not assumed to be CAD.
- Direct retailer links are used when supplied; otherwise the link is labeled
  as a Google Shopping product page. Provider-supplied name, retailer, price,
  quantity and links remain unverified for current stock and final checkout.
- Filtered listings remain visible in a collapsed, read-only section with their
  exclusion reason. The diagnostics toggle shows raw and normalized result
  counts, tier counts, and dropped counts by reason. Server logs contain only
  counts/reasons and never log postal codes.
- Gemini recommendation cards can open the offer dialog for the same inventory
  item and show the suggested restock amount. A roommate must click Search;
  displaying an AI recommendation does not make a SerpApi request.
- Provider listing URLs are limited to HTTPS links and are never fetched by
  Homi's server. Users open retailer links separately to verify checkout price
  and exact delivery availability.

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

The Canadian localization parameters matched SerpApi's documented Google
Shopping configuration. The previous query was only `Toilet paper rolls`,
which was too broad to distinguish the consumable from accessories. The
upstream sign-in page and explicit empty result also point to an availability
issue, but the provider-side cause is not independently verified. Homi's old
response handling incorrectly turned the explicit empty result into HTTP 503;
it now returns an empty offer list. No household or inventory rows were
changed.

The approved one-call Light comparison returned HTTP 200, ten provider
listings, and 96 Homi searches remaining. Its first result was for empty
cardboard tubes for crafts, not toilet paper. This confirms that Light can
return structured listings for this query, but does not establish relevance
or a suitable replacement. Homi therefore retains `google_shopping` as its
default and has made no further live calls.

The official docs describe Light as faster with core listing fields; they do
not establish a separate retailer catalog or a relevance advantage. Both
engines return `shopping_results` with title, source, price and a
`product_link`. The normal engine's docs demonstrate `location` and the
Canadian `google_domain`, `gl`, and `hl` settings; the Light example also
shows the domain, country and language parameters. The prior Light test
returned an irrelevant result, so Homi does not use it by default.

SerpApi's Google Product API needs a product ID from Shopping and would add a
provider request for each product; it is not a replacement search engine.
Walmart Search is retailer-specific, so it cannot provide a broad retailer
comparison. Neither is being activated as a fallback. The proposed one-call
test uses the standard, multi-retailer engine with the new specific query.

Offline regression tests use the owner-reported saved Light result fragment
and synthetic positive/negative examples; they do not make SerpApi requests.
The initial six tests passed, including query/localization, French
cardboard-tube exclusion, complete-offer filtering, and unit-price suppression
when quantity is absent.
Official references:

- https://serpapi.com/google-shopping-light-api
- https://serpapi.com/shopping-results
- https://serpapi.com/google-product-api
- https://serpapi.com/walmart-search-api
- https://serpapi.com/google-shopping-api/release-notes
- https://serpapi.com/google-shopping-light-api/release-notes

## Approved live search and quantity correction — 2026-11-15

The owner approved one controlled request through Homi's authenticated search
route. It used the standard `google_shopping` engine, query
`toilet tissue 12 pack 2 ply bathroom Canada`, `google.ca`, `gl=ca`, `hl=en`,
and Calgary, Alberta, Canada. The endpoint returned HTTP 200, six provider
offers, and 95 Homi searches remaining this month. No retry or second provider
request was made.

The live response contained relevant Canadian listings:

- Food Basics: Selection double toilet tissue, 12 rolls, $6.99; calculated
  $0.58/roll.
- Amazon CA: Cashmere toilet tissue, 12 rolls, $32.88; calculated $2.74/roll.
- Walmart.ca: Black & White, 12 triple rolls, $7.90; calculated $0.66/roll.
- Staples Canada: DuraPlus bathroom tissue, 12 pack, $47.99; calculated
  $4.00/roll.
- Walmart.ca: Cashmere double tissue, 24 rolls, $49.99; calculated
  $2.08/roll.
- Walmart.ca also returned a “Triple Roll 363 Sheets” listing for $8.76.

The live response exposed a confirmed parsing defect: sheet counts such as
`363 Sheets` were being treated as counts of rolls. The parser now accepts
only count units matching the requested product unit; a toilet-paper offer
with only a sheet count no longer receives a roll quantity or calculated
per-roll price and is excluded from comparison until its package quantity is
explicit. An offline regression test covers both the ambiguous title and a
separate explicit “12 Triple Roll” title. This correction has not been
rechecked with a second live provider call.

The returned links were HTTPS Google Shopping product pages rather than
retailer-direct links. SerpApi did not supply availability for these offers.
Homi labels the link destination and does not represent availability or final
checkout pricing as verified. The live provider response and offline test do
not prove the listing pages remain reachable or that the retailer will honor
the displayed price.

The owner approved one final verification request after the first quantity
correction. It returned HTTP 200, six offers, and 94 searches remaining that
month. A later review found two additional interpretation limits: the title
“12 Pack” is not proof of 12 rolls, and a bare `$` is not provider-confirmed
CAD. The table below records the provider's original values; under the current
parser, only explicit roll counts receive a per-roll calculation, and none of
these bare-dollar prices is labeled CAD:

| Retailer | Provider listing | Package price | Rolls | Calculated per roll |
|---|---|---:|---:|---:|
| Food Basics | Selection double toilet tissue | $6.99 | 12 | $0.58 |
| Amazon CA | Cashmere 2-ply, 12 rolls | $32.88 | 12 | $2.74 |
| Walmart.ca | Black & White, 12 triple rolls | $7.90 | 12 | $0.66 |
| RONA | Cashmere 2-ply, 12 triple rolls | $17.99 | 12 | $1.50 |
| Staples Canada | DuraPlus bathroom tissue, 12 pack | $47.99 | 12 | $4.00 |
| Walmart.ca | Cashmere double tissue, 24 rolls | $49.99 | 24 | $2.08 |

The response no longer produced the erroneous 363-roll value from “363
Sheets.” The separate ambiguous “Triple Roll 363 Sheets” result was absent
from the second response; tests now ensure that sheets and ambiguous pack
counts do not become roll quantities. No automatic retries were made.
Retailer availability was absent from all six provider records, and the
Google Shopping links were not opened independently. Neither stock nor
destination-page reachability is claimed as verified. No inventory, household
membership, purchase, or payment data was changed.

## Geographic coverage correction — 2026-11-16

The owner identified that Food Basics' $6.99 listing must not be treated as a
Calgary offer. A Google Shopping `location` parameter affects the search origin
but does not prove that a merchant has a local store or can deliver a specific
item to a postal code. SerpApi documents listing fields such as `source`,
`price`, `delivery`, and `extensions`, but does not provide a reliable
product-specific local store, pickup, delivery-eligibility, or currency-code
field for these results.

No new SerpApi request was made for this correction. Existing saved offer
records are used for the offline tests. Official retailer locators checked on
2026-11-16 show:

- Walmart lists Calgary stores:
  https://www.walmart.ca/en/stores-near-me/calgary-alberta-5726
- RONA lists Calgary stores:
  https://www.rona.ca/en/store/alberta/calgary/rona-calgary-bowness-66120
- Staples lists Calgary stores:
  https://stores.staples.ca/ab/calgary
- Food Basics' official store finder lists Ontario as its available province
  and no Calgary store:
  https://www.foodbasics.ca/find-shopping-store

The application attaches these locator sources to store-coverage status, not
to item stock or price. Walmart, RONA, and Staples offers are labeled
“Calgary store found; item availability unverified.” Food Basics is labeled
“Online offer; Calgary delivery unverified” and is excluded from local
comparison. Amazon and unknown merchants are likewise excluded unless
delivery eligibility can be verified. Coverage data expires after 90 days;
unsupported cities and stale records become `coverage_unknown`.

The offer UI now separates local-store candidates from other online listings
and reports when no offer qualifies for a local price ranking. Current
provider offers all remain ineligible because there is no item-specific
pickup/delivery confirmation plus a verified local price and explicit CAD
currency. A bare `$` is displayed as provider text with currency unconfirmed.
The app does not call any offer “cheapest locally.”

Package parsing distinguishes a pack/case from its contents. `12 Pack` is
recorded as package format only; it is not converted to 12 rolls. Counts and
unit prices require explicit comparable units (for toilet paper, rolls).
`363 Sheets` cannot become a roll count. Saved-result tests cover Food Basics
exclusion, local store presence, unknown cities, stale coverage, provider
availability text, ambiguous currency, packs/cases, and explicit roll counts.

The search form lets a household member enter city and province/territory and
optionally a Canadian postal code. The postal code is sent to SerpApi only as a
search-location hint; Homi does not save it. This improves search localization
but does **not** verify item-level fulfillment. Exact pickup/delivery
verification and local price ranking remain blocked on a retailer or
availability-data source that provides product-specific fulfillment,
applicable local price, and explicit currency.

## Free retailer-availability API review — 2026-11-16

**Conclusion:** No free, official source was found that covers Calgary
household essentials across retailers and returns product-specific local stock
or delivery eligibility together with an applicable CAD price. Homi therefore
keeps its conservative status labels and does not rank current offers as local.

Official documentation reviewed:

- [Walmart I/O API services](https://walmart.io/apirefservices) lists online
  pickup/delivery APIs as subscription-based. Its
  [real-time price and availability guide](https://walmart.io/docs/opd/v1/catalog-pricing-and-availability-realtime)
  describes price and availability by store or ZIP code, with a San Bruno
  default. The docs reviewed do not establish Canadian postal-code or
  Walmart.ca coverage, nor a free tier. It is not ready to use for Calgary.
- Walmart's
  [Affiliate Marketing API](https://walmart.io/docs/affiliates/v1/affiliate-marketing-api)
  can search Walmart.com products and retrieve real-time item price and
  availability using a publisher ID. Its documentation also refers to ZIP
  codes and Walmart.com; it does not establish Walmart.ca or Canadian postal
  code coverage, and the review did not confirm a free access entitlement.
- [Walmart Canada Marketplace APIs](https://developer.walmart.com/ca-marketplace/docs)
  require seller or approved Solution Provider onboarding. These APIs manage
  marketplace sellers' own listings and inventory; they are not a free
  cross-retailer consumer-shopping source.
- [Google Merchant API local inventory](https://developers.google.com/merchant/api/guides/inventories/add-local-inventory)
  lets a merchant submit local inventory for that merchant's products through
  its Merchant Center and Business Profile. It does not expose other retailers'
  catalogs to Homi.
- The [Canadian Tire developer portal](https://developer.cantire.com/interactive-documentation)
  currently documents an Echo service, not a consumer product search or local
  inventory API. Unofficial website wrappers found in search are not an
  approved or stable source.
- [Best Buy Canada's public API documentation](https://best-buy-canada.github.io/)
  describes its own product catalog and search, with `storeId`/`zipCode`
  parameters, but Best Buy does not carry Homi's household essentials. Its
  documentation does not establish it as a general multi-retailer source.
- The [HomeGadgets API](https://www.homegadgets.ca/api) offers free Canadian
  price lookups for consumer electronics and appliances, not toilet paper,
  cleaning supplies, or other household staples, and does not confirm
  postal-code-specific fulfillment.
- [Lowvyn's API](https://lowvyn.com/docs/api) has a non-commercial developer
  tier with attribution, but describes price intelligence rather than
  product-specific stock or local delivery; commercial use is paid. It does
  not satisfy Homi's local-availability requirement.

No account or API key was requested, no paid service was activated, and no
product API or SerpApi request was made during this review. Keep SerpApi for
manual broad product discovery within the existing 100-search monthly budget;
continue to label its offers as unverified and exclude them from local price
rankings. To add verified local comparisons later, Homi needs a retailer or
provider that explicitly supports Canadian postal codes, product-specific
stock/fulfillment, applicable local pricing, and CAD.

## Safety and remaining M3 scope

The invitation-expiry and five-member M1 checks remain deferred and untested,
as recorded in `docs/M1_ACCEPTANCE_RESULTS.md`. This M3 slice does not implement
purchase proposals, approvals, mock orders/history, CAD expense splits, Stripe,
or Crossmint. Real purchases, payments, and transfers remain disabled.
