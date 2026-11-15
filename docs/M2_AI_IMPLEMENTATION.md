# M2 Gemini inventory guidance

**Updated:** 2026-11-15  
**Status:** Live low-stock recommendations and the project-wide 20-request cap are verified. The owner reran the corrected rollback test; all four checks passed, with 19 reservations accepted, later requests rejected, and the counter capped at 20.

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
- Overview and Shelf show stock on hand and thresholds with units, low-stock explanations, replenishment quantity/timing when evidence supports them, and the shared daily remaining count.
- A Supabase table and atomic reservation function enforce one UTC-day counter shared across all households and capped at 20. Direct client table access is revoked. A request that finds no low-stock items does not consume a Gemini request.
- The cap migration is `supabase/migrations/005_m2_ai_daily_limit.sql`. The owner reported both installation checks as `true`.

## Recorded development test

`docs/M2_AI_TEST_RESULTS.json` records the successful live test:

- Authenticated through the disposable M1 test household, not a personal household.
- Created a disposable out-of-stock item through the API, received structured guidance from `gemini-3.5-flash-lite`, and deleted the item.
- Daily availability changed from 20 to 19, confirming exactly one request was reserved.
- Inventory was unchanged by the AI review. Test data and session were cleaned up.
- The quota boundary test did not make 20 Gemini calls. It temporarily reserved slots in a transaction and rolled back. All four corrected checks passed; the corrected query reads remaining quota in a separate statement.

## Limits on the verification claim

The direct Google billing configuration is not exposed to the app, so the project billing switch itself was not inspected. Keep the Google project on Free tier with billing disabled. The live response confirms the key/model worked; it does not independently prove the account's billing configuration.
