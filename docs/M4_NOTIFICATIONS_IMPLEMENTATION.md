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

Review `supabase/migrations/008_m4_notifications.sql` and apply it only to the
development Supabase project after approval. The migration is additive: it
creates a notification table, recipient-only read policy, trigger functions,
triggers, and the mark-read RPC. It does not rewrite existing household,
inventory, purchase, authentication, or notification records.

The migration ends with read-only checks for table installation, RLS,
privileges, all four event triggers, mark-read RPC access, and Realtime
publication membership. **The migration has not been applied by this change.**
Until it is applied, persistent notifications and live events cannot be
confirmed and the notification API will report that setup is required.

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
- Authenticated API, RLS, trigger behavior, duplicate-event behavior,
  mark-read behavior, and Supabase Realtime delivery remain unverified until the
  development migration is applied and tested with isolated household users.
- The signed-in notification interface was not visually verified because the
  available preview session is signed out.
- No database migration was run and no household data was modified.
