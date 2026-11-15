-- M2 project-wide daily Gemini request cap. Apply in the development Supabase project.
-- Private usage counters; no household/inventory rows are modified.
begin;

create table public.homi_ai_daily_usage (
  usage_date date primary key,
  request_count integer not null check (request_count between 0 and 20),
  updated_at timestamptz not null default now()
);
alter table public.homi_ai_daily_usage enable row level security;
revoke all on public.homi_ai_daily_usage from public, anon, authenticated;

create function public.homi_reserve_ai_request(p_household_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_date date := (clock_timestamp() at time zone 'UTC')::date;
  v_count integer;
begin
  perform homi_private.require_member(p_household_id);
  insert into public.homi_ai_daily_usage(usage_date,request_count)
    values(v_date,1)
    on conflict(usage_date) do update
      set request_count=public.homi_ai_daily_usage.request_count+1,
          updated_at=clock_timestamp()
      where public.homi_ai_daily_usage.request_count < 20
    returning request_count into v_count;
  return coalesce(v_count,0);
end;
$$;
create function public.homi_get_ai_requests_remaining(p_household_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_count integer;
  v_date date := (clock_timestamp() at time zone 'UTC')::date;
begin
  perform homi_private.require_member(p_household_id);
  select request_count into v_count from public.homi_ai_daily_usage where usage_date=v_date;
  return greatest(0,20-coalesce(v_count,0));
end;
$$;
revoke all on function public.homi_reserve_ai_request(uuid) from public,anon,authenticated;
grant execute on function public.homi_reserve_ai_request(uuid) to authenticated;
revoke all on function public.homi_get_ai_requests_remaining(uuid) from public,anon,authenticated;
grant execute on function public.homi_get_ai_requests_remaining(uuid) to authenticated;
notify pgrst,'reload schema';
commit;

select
  to_regclass('public.homi_ai_daily_usage') is not null as daily_limit_table_installed,
  has_function_privilege(
    'authenticated','public.homi_reserve_ai_request(uuid)','EXECUTE'
  ) as authenticated_reservation_rpc_enabled;
