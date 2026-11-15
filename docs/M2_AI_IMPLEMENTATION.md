# M2 Gemini inventory guidance

**Updated:** 2026-11-15  
**Status:** Live low-stock recommendation and the 20-request ceiling are verified. The owner-run rollback test accepted exactly the 19 available reservations, rejected two additional attempts, and peaked at 20. Its final remaining-quota value read the pre-test snapshot because it called a `STABLE` function in the same SQL statement. The diagnostic now performs that read in a later statement.

## Selected provider and privacy

- Model: `gemini-3.5-flash-lite`, pinned with no paid-model fallback.
- Google lists this model's input and output as free on the Free tier:
  https://ai.google.dev/gemini-api/docs/pricing?model=gemini-3.5-flash-lite
- Model availability: https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite
- The API key is stored in Replit Secrets and sent only from the backend in the Google API request header.
- Google states that Free-tier content may be used to improve its products. Homi discloses this and sends only the item name/category, stock/threshold/unit, and recent aggregate consumption—not household names, member names, or addresses.
- The app makes no retailer, payment, Stripe, or Crossmint calls. Live purchasing remains disabled.

## Implemented behavior

- Authenticated household membership is required before inventory data is read or an AI request is reserved.
- Low/out-of-stock items are analyzed with recent consumption where available. The model must provide one bounded, structured recommendation per low-stock item. Unsupported quantities/timing may be null; the app does not invent a purchase, price, or schedule.
- Overview and Shelf show explanations, replenishment quantity/timing when evidence supports them, and the daily remaining count.
- A Supabase table and atomic reservation function enforce one UTC-day counter shared across all households and capped at 20. Direct client table access is revoked. A request that finds no low-stock items does not consume a Gemini request.
- The cap migration is `supabase/migrations/005_m2_ai_daily_limit.sql`. The owner reported both installation checks as `true`.

## Recorded development test

`docs/M2_AI_TEST_RESULTS.json` records the successful live test:

- Authenticated through the disposable M1 test household, not a personal household.
- Created a disposable out-of-stock item through the API, received structured guidance from `gemini-3.5-flash-lite`, and deleted the item.
- Daily availability changed from 20 to 19, confirming exactly one request was reserved.
- Inventory was unchanged by the AI review. Test data and session were cleaned up.
- The test did not make 20 Gemini calls. It temporarily reserved slots in a transaction and rolled back. The recorded 19 accepted reservations, 2 rejected attempts, and peak count of 20 confirm enforcement. The first diagnostic's final read returned 19 instead of 0 because it used the `STABLE` remaining-quota function in the same statement as the reservations; that function correctly read its statement snapshot. The corrected `docs/M2_AI_QUOTA_BOUNDARY_TEST.sql` performs the final read in a separate statement and should return all four booleans as `true`.

## Limits on the verification claim

The direct Google billing configuration is not exposed to the app, so the project billing switch itself was not inspected. Keep the Google project on Free tier with billing disabled. The live response confirms the key/model worked; it does not independently prove the account's billing configuration. The remaining manual check is to run the corrected SQL diagnostic and confirm its final snapshot-aware boolean.
