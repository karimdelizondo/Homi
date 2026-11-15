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

create temporary table m2_ai_quota_before on commit drop as
select public.homi_get_ai_requests_remaining(
  '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
) as remaining;

create temporary table m2_ai_quota_summary on commit drop as
with attempts as materialized (
  -- 21 is greater than the configured maximum. Any remaining slots should
  -- be accepted, with every subsequent reservation returning zero.
  select n, public.homi_reserve_ai_request(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) as reservation_result
  from generate_series(1, 21) as series(n)
)
select
  before_test.remaining as remaining_before,
  count(*) filter (where attempts.reservation_result > 0) as accepted,
  count(*) filter (where attempts.reservation_result = 0) as rejected,
  max(attempts.reservation_result) as peak_count
from m2_ai_quota_before as before_test
cross join attempts
group by before_test.remaining;

-- Use a new SQL statement for this read. homi_get_ai_requests_remaining is
-- STABLE, so a read in the same statement as the reservations sees that
-- statement's original snapshot instead of the writes made by the RPC calls.
select
  summary.remaining_before as requests_available_before_test,
  summary.accepted as requests_reserved_until_limit,
  summary.rejected as attempts_rejected_at_limit,
  summary.peak_count as peak_daily_count,
  public.homi_get_ai_requests_remaining(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) as requests_available_during_test,
  summary.accepted = summary.remaining_before as accepted_exactly_available_quota,
  summary.rejected = 21 - summary.remaining_before as rejected_after_limit,
  summary.peak_count <= 20 as never_exceeded_20,
  public.homi_get_ai_requests_remaining(
    '4bcffe94-0efd-4fe4-af19-54b6a02b582a'
  ) = 0 as no_quota_left_during_test
from m2_ai_quota_summary as summary;

rollback;
