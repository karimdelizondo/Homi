-- Run in the original Homi Supabase project's SQL Editor.
-- READ ONLY: this query does not change data, permissions, or schema.
-- Run it before deciding whether migration 014 is needed. Do not rerun 014
-- if the contribution tables or RPC functions already exist.
select
  current_database() as database_name,
  (
    to_regclass('public.households') is not null
    and to_regclass('public.profiles') is not null
    and to_regclass('public.household_members') is not null
    and to_regclass('public.purchase_proposals') is not null
    and to_regclass('public.expense_allocations') is not null
  ) as required_homi_tables_present,
  (
    coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.households')), false)
    and coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.purchase_proposals')), false)
    and coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.expense_allocations')), false)
  ) as required_rls_enabled,
  (
    to_regprocedure('homi_private.require_member(uuid,boolean)') is not null
    and to_regprocedure('homi_private.is_member(uuid)') is not null
  ) as membership_helpers_present,
  to_regclass('public.purchase_contributions') is not null as contributions_table_present,
  to_regclass('public.purchase_contribution_sessions') is not null as private_sessions_table_present,
  to_regclass('public.stripe_contribution_events') is not null as webhook_deduplication_table_present,
  (
    to_regprocedure('public.homi_start_purchase_contribution(uuid,uuid,uuid)') is not null
    and to_regprocedure('public.homi_attach_purchase_contribution_checkout(uuid,uuid,uuid,text,text)') is not null
    and to_regprocedure('public.homi_process_stripe_contribution_event(text,text,boolean,text,uuid,uuid,uuid,uuid,integer,text,text,text,text)') is not null
  ) as contribution_functions_present,
  (
    exists (
      select 1 from pg_trigger
      where tgname = 'purchase_proposals_cleanup_test_contributions'
        and not tgisinternal
    )
    and exists (
      select 1 from pg_trigger
      where tgname = 'purchase_contributions_immutable_fields'
        and not tgisinternal
    )
  ) as contribution_triggers_present;
