---
name: Stripe delivery verification
description: Distinguish local webhook tests from Stripe-originated delivery and private-preview access.
---
Treat locally signed webhook replays as handler/database tests, not evidence that Stripe can reach the app or that the configured secret belongs to the registered endpoint.

**Why:** Local requests succeeded while Stripe received ReplShield HTTP 307 redirects. Signing and verifying with the same configured secret cannot independently prove endpoint pairing.

**How to apply:** Verify Stripe-originated HTTP 2xx delivery separately. Check current Replit documentation for private-preview external access rather than changing payment code. Never leave preview privacy disabled without informed approval. Compare Stripe account IDs, not similar sandbox names, before changing destinations.
