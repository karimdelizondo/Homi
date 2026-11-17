-- DEVELOPMENT migration for persistent, recipient-scoped Homi notifications.
-- Additive only: creates a new table, functions, triggers, and read policies.
-- No existing household, inventory, purchase, or auth records are modified.
-- Review and apply only in Homi's development Supabase project.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  type text not null check (
    type in ('low_stock','purchase_proposed','purchase_decision','simulated_purchase')
  ),
  title text not null check (length(btrim(title)) between 1 and 120),
  message text not null check (length(btrim(message)) between 1 and 500),
  target_path text not null check (target_path in ('/inventory','/purchases')),
  event_key text not null check (length(btrim(event_key)) between 1 and 200),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (recipient_id,event_key)
);
create index notifications_recipient_recent
  on public.notifications(recipient_id,household_id,created_at desc);
create index notifications_unread
  on public.notifications(recipient_id,household_id,created_at desc)
  where read_at is null;

alter table public.notifications enable row level security;
alter table public.notifications replica identity full;
create policy notifications_recipient_read on public.notifications
  for select to authenticated
  using (recipient_id=auth.uid() and homi_private.is_member(household_id));

revoke all on public.notifications from public,anon,authenticated;
grant select on public.notifications to authenticated;

create function homi_private.enqueue_notification(
  p_recipient_id uuid,
  p_household_id uuid,
  p_type text,
  p_title text,
  p_message text,
  p_target_path text,
  p_event_key text
)
returns void language sql security definer set search_path = pg_catalog as $$
  insert into public.notifications(
    recipient_id,household_id,type,title,message,target_path,event_key
  ) values (
    p_recipient_id,p_household_id,p_type,p_title,p_message,p_target_path,p_event_key
  )
  on conflict (recipient_id,event_key) do nothing;
$$;

create function homi_private.notify_low_stock_transition()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_was_low boolean := false;
  v_is_low boolean;
  v_recipient record;
begin
  if tg_op='UPDATE' then
    v_was_low := old.running_low or old.quantity<=old.low_threshold;
  end if;
  v_is_low := new.running_low or new.quantity<=new.low_threshold;

  if v_is_low and (tg_op='INSERT' or not v_was_low) then
    for v_recipient in
      select user_id from public.household_members
      where household_id=new.household_id
        and user_id is distinct from auth.uid()
    loop
      perform homi_private.enqueue_notification(
        v_recipient.user_id,
        new.household_id,
        'low_stock',
        'A household essential is running low',
        format('%s is at %s %s. It may be time to replenish it.',new.name,new.quantity::text,new.unit),
        '/inventory',
        'low-stock:' || new.id::text || ':' || new.version::text
      );
    end loop;
  end if;
  return new;
end;
$$;

create trigger inventory_low_stock_notification
  after insert or update of quantity,low_threshold,running_low
  on public.inventory_items
  for each row execute function homi_private.notify_low_stock_transition();

create function homi_private.notify_purchase_proposed()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_recipient record;
begin
  for v_recipient in
    select user_id from public.household_members
    where household_id=new.household_id
      and role='admin'
      and user_id<>new.created_by
  loop
    perform homi_private.enqueue_notification(
      v_recipient.user_id,
      new.household_id,
      'purchase_proposed',
      'A purchase proposal needs review',
      format('%s proposed %s for %s.',new.created_by_name,new.product_title,new.item_name),
      '/purchases',
      'purchase-proposed:' || new.id::text
    );
  end loop;
  return new;
end;
$$;

create trigger purchase_proposal_notification
  after insert on public.purchase_proposals
  for each row execute function homi_private.notify_purchase_proposed();

create function homi_private.notify_purchase_decision()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_decision text;
begin
  if old.status='awaiting_approval' and new.status in ('approved','rejected') then
    v_decision := case when new.status='approved' then 'approved' else 'rejected' end;
    perform homi_private.enqueue_notification(
      new.created_by,
      new.household_id,
      'purchase_decision',
      'Your purchase proposal was ' || v_decision,
      format('%s was %s by the household administrator.',new.item_name,v_decision),
      '/purchases',
      'purchase-decision:' || new.id::text
    );
  end if;
  return new;
end;
$$;

create trigger purchase_decision_notification
  after update of status on public.purchase_proposals
  for each row execute function homi_private.notify_purchase_decision();

create function homi_private.notify_simulated_purchase()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_item_name text;
  v_recipient record;
begin
  select item_name into v_item_name
  from public.purchase_proposals
  where id=new.proposal_id and household_id=new.household_id;

  for v_recipient in
    select user_id from public.household_members
    where household_id=new.household_id
      and user_id<>new.created_by
  loop
    perform homi_private.enqueue_notification(
      v_recipient.user_id,
      new.household_id,
      'simulated_purchase',
      'A simulated purchase was recorded',
      format('A mock receipt was recorded for %s. No order or payment was placed.',coalesce(v_item_name,'a household item')),
      '/purchases',
      'simulated-purchase:' || new.id::text
    );
  end loop;
  return new;
end;
$$;

create trigger simulated_purchase_notification
  after insert on public.mock_orders
  for each row execute function homi_private.notify_simulated_purchase();

-- Give roommates an initial alert for items that were already low when the
-- feature is installed. This inserts only new notification rows.
insert into public.notifications(
  recipient_id,household_id,type,title,message,target_path,event_key
)
select
  hm.user_id,
  item.household_id,
  'low_stock',
  'A household essential is running low',
  format('%s is at %s %s. It may be time to replenish it.',item.name,item.quantity::text,item.unit),
  '/inventory',
  'low-stock:' || item.id::text || ':' || item.version::text
from public.inventory_items item
join public.household_members hm on hm.household_id=item.household_id
where item.running_low or item.quantity<=item.low_threshold
on conflict (recipient_id,event_key) do nothing;

create function public.homi_mark_notification_read(
  p_household_id uuid,
  p_notification_id uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_notification public.notifications;
begin
  perform homi_private.require_member(p_household_id);
  select * into v_notification
  from public.notifications
  where id=p_notification_id
    and household_id=p_household_id
    and recipient_id=auth.uid()
  for update;
  if not found then
    raise exception 'Notification not found' using errcode='P0002';
  end if;

  if v_notification.read_at is null then
    update public.notifications
    set read_at=clock_timestamp()
    where id=p_notification_id and recipient_id=auth.uid()
    returning * into v_notification;
  end if;
  return to_jsonb(v_notification);
end;
$$;

revoke all on function public.homi_mark_notification_read(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.homi_mark_notification_read(uuid,uuid)
  to authenticated;
revoke all on function
  homi_private.enqueue_notification(uuid,uuid,text,text,text,text,text),
  homi_private.notify_low_stock_transition(),
  homi_private.notify_purchase_proposed(),
  homi_private.notify_purchase_decision(),
  homi_private.notify_simulated_purchase()
  from public,anon,authenticated;

-- Supabase Realtime is optional at project level; the client also refreshes
-- periodically. Add the table to its publication when that publication exists.
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname='supabase_realtime'
        and schemaname='public'
        and tablename='notifications'
    ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end;
$$;

notify pgrst,'reload schema';
commit;

-- Read-only installation and privilege checks. No data rows are changed here.
select
  to_regclass('public.notifications') is not null as notification_table_installed,
  coalesce((
    select relrowsecurity from pg_class where oid='public.notifications'::regclass
  ),false) as notification_rls_enabled,
  has_table_privilege('authenticated','public.notifications','SELECT')
    as authenticated_read_granted,
  not has_table_privilege('authenticated','public.notifications','INSERT')
    and not has_table_privilege('authenticated','public.notifications','UPDATE')
    and not has_table_privilege('authenticated','public.notifications','DELETE')
    as direct_notification_writes_blocked,
  has_function_privilege(
    'authenticated','public.homi_mark_notification_read(uuid,uuid)','EXECUTE'
  ) as mark_read_rpc_enabled,
  exists(select 1 from pg_trigger where tgname='inventory_low_stock_notification' and not tgisinternal)
    as low_stock_trigger_installed,
  exists(select 1 from pg_trigger where tgname='purchase_proposal_notification' and not tgisinternal)
    as proposal_trigger_installed,
  exists(select 1 from pg_trigger where tgname='purchase_decision_notification' and not tgisinternal)
    as decision_trigger_installed,
  exists(select 1 from pg_trigger where tgname='simulated_purchase_notification' and not tgisinternal)
    as simulated_purchase_trigger_installed,
  exists(
    select 1 from pg_publication_tables
    where pubname='supabase_realtime'
      and schemaname='public'
      and tablename='notifications'
  ) as realtime_publication_enabled;
