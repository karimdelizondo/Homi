-- Run only in the intended Homi Supabase project.
-- READ ONLY: returns object/policy presence only; no user or payment records.
select
  to_regclass('public.notifications') is not null
    as notification_table_installed,
  coalesce((
    select relrowsecurity
    from pg_class
    where oid = to_regclass('public.notifications')
  ), false) as notification_rls_enabled,
  to_regprocedure('public.homi_mark_notification_read(uuid,uuid)') is not null
    as mark_read_function_installed,
  exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'notifications'
      and policyname = 'notifications_recipient_read'
  ) as recipient_policy_installed,
  exists (
    select 1
    from pg_trigger
    where tgname = 'inventory_low_stock_notification'
      and not tgisinternal
  ) as low_stock_trigger_installed,
  exists (
    select 1
    from pg_trigger
    where tgname = 'purchase_proposal_notification'
      and not tgisinternal
  ) as proposal_trigger_installed,
  exists (
    select 1
    from pg_trigger
    where tgname = 'purchase_decision_notification'
      and not tgisinternal
  ) as decision_trigger_installed,
  exists (
    select 1
    from pg_trigger
    where tgname = 'simulated_purchase_notification'
      and not tgisinternal
  ) as simulated_purchase_trigger_installed,
  exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) as realtime_enabled;
