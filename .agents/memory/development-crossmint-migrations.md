---
name: Development Crossmint migrations
description: Project constraint for preparing Crossmint prerequisites in Homi Development.
---

For Homi Development, do not apply migration 018's scheduled purchasing automation just to satisfy migration 019's `shelf_suggestions` dependency. Use a separately reviewed Development-only schema compatibility step and keep the production migration files unchanged.

**Why:** the user explicitly excluded restoring migration 018 automation while preparing the Development Crossmint schema.

**How to apply:** before preparing or applying the Development migration sequence, verify its optional shelf dependency is satisfied without adding cron jobs, automation RPCs, or service-role write paths.
