-- Safe daily-cap boundary check for the disposable Homi test household.
-- Run the entire script in Supabase SQL Editor. It temporarily exercises the
-- shared quota counter and ROLLBACK restores its original value. No household,
-- member, or inventory rows are changed.
begin;

select set_config(
  'request.jwt.claim.sub',
  (
    select user_id::text
    from public.household_members
    where household_id = '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
      and role = 'admin'
    order by joined_at
    limit 1
  ),
  true
);
select set_config(
  'request.jwt.claims',
  (
    select jsonb_build_object(
      'sub', user_id::text,
      'role', 'authenticated'
    )::text
    from public.household_members
    where household_id = '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
      and role = 'admin'
    order by joined_at
    limit 1
  ),
  true
);

with before_test as materialized (
  select public.homi_get_ai_requests_remaining(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) as remaining
),
attempts as materialized (
  select n, public.homi_reserve_ai_request(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) as reservation_result
  from generate_series(1, 21) as series(n)
),
summary as materialized (
  select
    before_test.remaining as remaining_before,
    count(*) filter (where attempts.reservation_result > 0) as accepted,
    count(*) filter (where attempts.reservation_result = 0) as rejected,
    max(attempts.reservation_result) as peak_count
  from before_test cross join attempts
  group by before_test.remaining
),
after_test as materialized (
  select public.homi_get_ai_requests_remaining(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) as remaining
  from summary
)
select
  summary.remaining_before as requests_available_before_test,
  summary.accepted as requests_reserved_until_limit,
  summary.rejected as attempts_rejected_at_limit,
  summary.peak_count as peak_daily_count,
  after_test.remaining as requests_available_during_test,
  summary.accepted = summary.remaining_before as accepted_exactly_available_quota,
  summary.rejected = 21 - summary.remaining_before as rejected_after_limit,
  summary.peak_count <= 20 as never_exceeded_20,
  after_test.remaining = 0 as no_quota_left_during_test
from summary cross join after_test;

rollback;
