-- Run only in Homi Development's Supabase SQL Editor.
-- READ ONLY: no data, permissions, or schema changes.
-- Do not rerun migration 008: its notifications table already exists.
select
  to_regclass('public.notifications') is not null as notification_table_installed,
  coalesce((select relrowsecurity from pg_class
    where oid=to_regclass('public.notifications')),false) as notification_rls_enabled,
  to_regprocedure('public.homi_mark_notification_read(uuid,uuid)') is not null
    as mark_read_function_installed,
  exists(select 1 from pg_policies where schemaname='public'
    and tablename='notifications' and policyname='notifications_recipient_read')
    as recipient_policy_installed,
  exists(select 1 from pg_trigger where tgname='inventory_low_stock_notification'
    and not tgisinternal) as low_stock_trigger_installed,
  exists(select 1 from pg_trigger where tgname='purchase_proposal_notification'
    and not tgisinternal) as proposal_trigger_installed,
  exists(select 1 from pg_trigger where tgname='purchase_decision_notification'
    and not tgisinternal) as decision_trigger_installed,
  exists(select 1 from pg_trigger where tgname='simulated_purchase_notification'
    and not tgisinternal) as simulated_purchase_trigger_installed,
  exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
    and schemaname='public' and tablename='notifications') as realtime_enabled;

-- Exactly one event receipt and exactly one paid contribution for its member/share.
-- No names, email addresses, credentials, or Checkout URLs are returned.
with receipt as (
  select contribution_id from public.stripe_contribution_events
  where event_id='evt_1UdDdtFmkdHCmbdTTl8KKrBe'
), target as (
  select c.* from public.purchase_contributions c
  join receipt r on r.contribution_id=c.id
)
select
  (select count(*) from receipt) as event_receipt_count,
  (select count(*) from target where status='paid_test') as paid_target_count,
  (select count(*) from public.purchase_contributions c
    where c.status='paid_test' and exists (
      select 1 from target t where t.proposal_id=c.proposal_id
        and t.user_id=c.user_id
    )) as paid_rows_for_same_member_share;
