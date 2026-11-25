---
name: Household deletion allowlist
description: How Homi's guarded household deletion interacts with new household-scoped tables.
---

When adding household-scoped tables, update the safe household-deletion function's recursive foreign-key allowlist, RLS preflight, cross-household consistency checks where applicable, and explicit household-scoped delete sequence. When replacing that function, start from the latest migration and preserve every prior household table (including automation tables such as shelf suggestions). Keep shared catalogs and global usage counters outside household deletion.

**Why:** Homi intentionally refuses household deletion when it encounters an unreviewed relationship, so a new table can otherwise make existing household deletion fail closed. A replacement based on an older version can also silently omit cleanup for features added by later migrations.

**How to apply:** review the full schema dependency tree whenever a migration adds a household-scoped table or foreign key; add only the table and child cleanup needed for that specific household.
