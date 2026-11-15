---
name: Permanent edit conflicts
description: Distinguish optimistic edit conflicts from transient database transaction failures.
---

Use an explicit application conflict response for a stale optimistic version;
do not deliberately raise the serialization-failure SQLSTATE for that condition.

**Why:** A fixed stale version cannot succeed by replaying the same request.
Homi's isolated tests produced repeated database conflict errors and client
timeouts even for a single stale RPC request. The logs support repeated
execution but do not identify which infrastructure component retried it.
Live before/after tests confirmed that an explicit non-serialization conflict
response eliminated those timeouts without weakening the version guard.

**How to apply:** Preserve row locks, authorization and version comparisons.
Keep application conflict codes mapped to HTTP 409 and verify the full live
request path after changing SQL. Do not claim the deployed fix works based
only on source review or local mapping tests.
