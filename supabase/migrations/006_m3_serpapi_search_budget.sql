-- Homi-wide monthly cap for SerpApi. The provider's Free plan lists 250
-- searches/month; Homi allows at most 100 searches/month and never upgrades.
begin;

create table public.homi_serpapi_monthly_usage (
  month_start date primary key,
  request_count integer not null check (request_count between 0 and 100),
  updated_at timestamptz not null default now()
);

alter table public.homi_serpapi_monthly_usage enable row level security;
revoke all on public.homi_serpapi_monthly_usage from public, anon, authenticated;

create function public.homi_reserve_serpapi_search(p_household_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_month date := date_trunc('month', clock_timestamp() at time zone 'UTC')::date;
  v_count integer;
begin
  perform homi_private.require_member(p_household_id);
  insert into public.homi_serpapi_monthly_usage(month_start, request_count)
    values(v_month, 1)
    on conflict(month_start) do update
      set request_count = public.homi_serpapi_monthly_usage.request_count + 1,
          updated_at = clock_timestamp()
      where public.homi_serpapi_monthly_usage.request_count < 100
    returning request_count into v_count;
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.homi_reserve_serpapi_search(uuid) from public, anon, authenticated;
grant execute on function public.homi_reserve_serpapi_search(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

select
  to_regclass('public.homi_serpapi_monthly_usage') is not null as usage_table_installed,
  has_function_privilege(
    'authenticated', 'public.homi_reserve_serpapi_search(uuid)', 'EXECUTE'
  ) as authenticated_reservation_rpc_enabled,
  not has_table_privilege(
    'authenticated', 'public.homi_serpapi_monthly_usage', 'SELECT'
  ) as direct_usage_reads_blocked;
