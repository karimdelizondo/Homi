---
name: Grouped purchase authorization
description: Security constraint when a multi-item proposal reuses Homi's per-item purchase system.
---

A grouped proposal must authorize and submit as one exact parent snapshot, and the existing per-item decision and simulated-receipt RPCs must reject its child rows unless called inside the parent transaction's private authorization context.

**Why:** reusing the legacy single-item RPCs without guarding them would let a caller bypass the new grouped approval boundary.

**How to apply:** whenever adding grouped or bundled purchasing, secure every legacy child-level decision and order path in the database, not just the new UI or parent endpoint.
