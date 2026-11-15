---
name: Replit ingress rate limits
description: Express proxy trust and IP-based rate limiting behind Replit's development ingress.
---

In this project, requests to the API arrive through one Replit ingress proxy and include `X-Forwarded-For`. Express must trust exactly one proxy hop so `express-rate-limit` can use the forwarded client address.

**Why:** With Express proxy trust disabled, `express-rate-limit` v8 emitted `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`. Trusting an arbitrary chain (`true`) could let clients spoof rate-limit identity. A proxied `/api/config` request returned 200 without the validation error after setting the one-hop trust.

**How to apply:** Keep one-hop trust only while the API is reachable through Replit's single ingress proxy. Re-evaluate if the deployment topology changes; do not switch to unrestricted proxy trust.
