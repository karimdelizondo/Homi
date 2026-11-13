# M1 runtime cleanup crash investigation

Date: 2026-11-13

## Root cause and reproduction

`AppShell` in `artifacts/homi/src/components/shell.tsx` used:

```tsx
useEffect(() => window.scrollTo(0, 0), [loc]);
```

In the test browser, `window.scrollTo` returns a Promise. The expression-bodied
callback implicitly returned that Promise to React. On route dependency changes
or unmount, React tried to call its saved cleanup value and threw
`destroy is not a function`. This explains why retrying recovered the screen
until another cleanup occurred.

The existing browser console showed React's warning that an effect must return
only a cleanup function, followed by the boundary's component stack:
`AppShell → RequireAuth → Route → Switch`.
The reported location was the served shell module, not a database RPC.

A browser tester reproduced the error before the fix using an isolated React
19.1.0 harness with the source's effect callback and a dependency change from
`/dashboard` to `/inventory`. It produced the same effect warning and cleanup
exception. Its component stack named the harness `Probe`, not the real app;
this reproduction must not be represented as authenticated application testing.
The boundary caught the error, so a zero `pageerror` count alone would not prove
success.

TypeScript's installed DOM declarations accepted the call as void. Passing
typecheck therefore did not guarantee the actual browser returned nothing.

## Code changes and lifecycle audit

- `components/shell.tsx`: explicit block callback calls `scrollTo` and returns
  nothing. Navigation still scrolls to the top.
- `lib/auth.tsx`: cleanup still unsubscribes the Supabase Auth subscription, now
  explicitly returns nothing, detaches the token getter, and prevents delayed
  session reads/callbacks from applying after unmount. Newer auth events take
  precedence over the initial pending session read.
- `components/ui/carousel.tsx`: removes both registered `select` and `reInit`
  listeners on cleanup. This was an audit finding, not the crash root cause.
- `pages/household.tsx`: copied-invite feedback timeout belongs to an effect and
  is cleared when feedback changes or the component unmounts.
- `scripts/src/check-homi-effects.mjs`: repeatable source-based regression tests.

Audited all effect calls in Homi's source tree, including metadata, household
selection, item/consumption dialogs, toast subscribers, media query listeners,
sidebar keyboard listeners, carousel, and calendar focus. No effect callback is
async. Cleanup callbacks must be synchronous functions; async work runs inside
an effect, never as the effect's returned value.

There are no Supabase Realtime channels in M1 to unsubscribe: freshness uses
React Query polling/refocus. Realtime remains a later-milestone feature.
Toast subscribers, media query listeners, and sidebar listeners already had
matching cleanup functions. Toast dismissal timers are shared store-owned
timers, rather than per-component subscriptions.

Both error boundaries and their console reporting were retained. No changes
were made to SQL, RLS, database grants, API authorization, session storage
policy, verification settings, or purchasing guards.

## Verification results

Passed:

- `node --test scripts/src/check-homi-effects.mjs`: four tests. Covers synchronous
  block effects throughout the source, the actual shell callback under both
  void/Promise scroll implementations (100 calls each), Auth cleanup with a
  pending session read and late event, and sign-out racing the initial read.
- `pnpm run typecheck`: workspace passed.
- Frontend workflow restarted successfully.
- Updated browser harness: 28 dependency changes spanning all four route values,
  with mount/unmount/remount and browser refresh. Zero boundary reports,
  cleanup warnings/errors, or pageerrors. Actual browser `scrollTo` still
  returned a Promise.
- Real public `/demo`: direct load in a second tab, refresh, eight fictional
  items retained, and navigation to/from sign-in.
- Real signed-out `/dashboard`, `/inventory`, `/activity`, and `/household`:
  each redirected to sign-in.

**Initial verification blocker (subsequently resolved for navigation/security):**

Later verified test credentials enabled real signed-in browser navigation,
refresh, edit-dialog cancellation and account-switch tests, with zero console
warnings/errors/pageerrors. Target-specific outsider API/RLS/mutation tests
also passed. See `docs/M1_ACCEPTANCE_RESULTS.md` for current evidence and the
remaining, separate M1 edge-case checklist. The paragraphs below preserve the
initial verification limits; they are not the current blocker.

The test browser had no authenticated session. The allowed disposable signup
attempt received Supabase HTTP 429, `email rate limit exceeded`. No verification
bypass, privileged account creation, settings change, or repeated signup retry
was used. Mocked auth/database responses were not substituted for acceptance.

Consequently, signed-in repeated navigation/refresh, household creation/join,
inventory create/edit/consume/flag/delete and persistence, real sign-in/sign-out,
and multi-user RLS isolation still require a legitimate verified test account.
The harness validates the cleanup fix, not these authenticated journeys.
M1 is **not accepted** and M2 must not start.

Separate observation: backend logs also contained an Express rate-limit proxy
configuration warning. It is not the React cleanup exception and this frontend
repair does not change proxy trust or rate-limit security.

## Remaining acceptance procedure

With an authorized, verified disposable test account (not the owner's household):

1. Sign in, create a uniquely named test household, verify admin membership.
2. Navigate Overview → Shelf → Activity → Household repeatedly; refresh each
   route, exercise dialogs/buttons, and inspect warnings, boundary reports,
   and pageerrors, not just the visible fallback.
3. Create an item; edit quantity/threshold; flag low; consume; confirm summary,
   activity and persistence after navigation/refresh. Delete only this test item.
4. Sign out, confirm protected routes redirect, sign back in and verify
   persistence and cache isolation.
5. Use separate member/outsider test accounts to complete the invitation,
   role restrictions and household-isolation checklist in `docs/SETUP.md`.
6. Record actual results before accepting M1 or considering M2.
