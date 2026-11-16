# Homi in-app notifications

## Scope

This change implements only in-app notifications. It does not add roommate
voting, emails, SMS, app-closed push, retailer orders, payments, Stripe,
Crossmint, or paid services.

## Notification behavior

| Event | Recipients | Destination |
|---|---|---|
| An item becomes low or out of stock | Other members of that household | Shelf |
| A member creates a purchase proposal | Household administrators other than the proposer | Purchases |
| An administrator approves or rejects a proposal | The proposal's creator | Purchases |
| A simulated purchase is recorded | Other members of that household | Purchases |

Low-stock notices are generated only when an item first enters a low/out state.
Repeated edits while it remains low do not create additional notices. If stock
recovers and later falls low again, that new transition may create a new notice.
The one-time migration also alerts household members about items that are
already low when notifications are installed.
The event key is unique per recipient, and all trigger inserts use
`ON CONFLICT DO NOTHING` as a final duplicate guard.

## Access and delivery

- Notifications are stored in Supabase PostgreSQL.
- RLS permits reads only when the signed-in user is both the intended recipient
  and a current member of that household. The API repeats both checks.
- Clients receive no direct table write grants. A checked RPC lets a recipient
  mark only their own notification read; marking it twice is safe.
- The bell shows an unread count, persistent list, timestamps, and mark-as-read
  action.
- Supabase Realtime listens for the signed-in user's notifications. The client
  rehydrates on subscription/reconnect and polls periodically as a fallback.
- The migration adds the table to `supabase_realtime` when that publication
  exists; the installation query reports whether it was enabled.

## Development database setup

`supabase/migrations/008_m4_notifications.sql` was manually applied to the
development Supabase project after review. The migration is additive: it
creates a notification table, recipient-and-membership read policy, trigger
functions, triggers, and the mark-read RPC. It does not rewrite existing
household, inventory, purchase, authentication, or notification records. It
does insert new notifications for items already low at installation time.

The migration's read-only verification row returned `true` for all ten checks:
table installation, RLS enabled, authenticated read granted, direct writes
blocked, mark-read RPC enabled, all four event triggers installed, and Realtime
publication enabled.

## Verification record

- OpenAPI code generation completed successfully after adding the notification
  list and mark-read contracts.
- API-server and Homi TypeScript checks passed.
- The existing API-server test suite passed 16/16 tests. Those tests cover
  expense-split integrity and saved product-discovery behavior, not notification
  triggers, recipient access, or read state.
- Unauthenticated requests to both the notification-list and mark-read API
  endpoints returned `401 Sign in to access your household.`
- During signed-in preview traffic, the new list endpoint returned `503` while
  the migration was absent; existing household, inventory, summary, activity,
  and purchase endpoints continued returning successfully. This is expected
  setup gating, not proof of notification delivery.
- After the migration was applied, the signed-in preview's notification-list
  endpoint returned `200`. This verifies the route can read and validate the
  response, not that recipient filtering or notification contents are correct.
- Structural RLS/grant checks passed, but authenticated recipient isolation,
  trigger event behavior, duplicate-event behavior, mark-read persistence, and
  actual Supabase Realtime delivery remain unverified.
- The signed-in notification interface was not visually verified because the
  screenshot browser has no signed-in session.
