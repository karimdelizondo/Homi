-- Homi Purchasing Agent automation.
-- Additive only. This migration adds draft suggestions and run history; it does
-- not create proposals/orders, change inventory, or reset existing spending.
-- Review and apply manually to the intended Homi Supabase project.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('public.households') is null
    or to_regclass('public.household_members') is null
    or to_regclass('public.inventory_items') is null
    or to_regclass('public.homi_agent_limits') is null
    or to_regclass('public.homi_agent_proposals') is null
    or to_regclass('public.homi_agent_proposal_lines') is null
    or to_regclass('public.homi_agent_authorizations') is null
    or to_regclass('public.homi_agent_orders') is null
    or to_regclass('public.homi_agent_audit') is null
    or to_regclass('public.notifications') is null
    or to_regclass('public.purchase_proposals') is null
    or to_regclass('public.mock_orders') is null
    or to_regprocedure('homi_private.require_member(uuid,boolean)') is null
    or to_regprocedure('homi_private.homi_agent_audit(uuid,text,text,uuid,uuid,jsonb)') is null
    or to_regprocedure('public.homi_delete_household(uuid)') is null then
    raise exception 'Migration 018 stopped: the Homi household, notification, purchasing, or audit schema is incomplete.';
  end if;
  if to_regclass('public.cron_runs') is not null
    or to_regclass('public.shelf_suggestions') is not null
    or not exists (
      select 1 from pg_constraint
       where conrelid='public.homi_agent_audit'::regclass
         and conname='homi_agent_audit_action_check' and contype='c'
    )
    or not exists (
      select 1 from pg_constraint
       where conrelid='public.notifications'::regclass
         and conname='notifications_target_path_check' and contype='c'
    )
    or not exists (
      select 1 from pg_index
       where indrelid='public.notifications'::regclass
         and indisunique and indisvalid
         and pg_get_indexdef(indexrelid) like '%(recipient_id, event_key)%'
    ) then
    raise exception 'Migration 018 stopped: expected notification/audit constraints are missing or migration tables already exist.';
  end if;
  if exists (
    select 1 from pg_class
    where oid in (
      'public.households'::regclass,'public.household_members'::regclass,
      'public.inventory_items'::regclass,'public.homi_agent_limits'::regclass,
      'public.homi_agent_proposals'::regclass,'public.homi_agent_proposal_lines'::regclass,
      'public.homi_agent_authorizations'::regclass,'public.homi_agent_orders'::regclass,
      'public.homi_agent_audit'::regclass,'public.notifications'::regclass,
      'public.purchase_proposals'::regclass,'public.mock_orders'::regclass
    ) and not relrowsecurity
  ) then
    raise exception 'Migration 018 stopped: RLS is not enabled on a required Homi table.';
  end if;
end;
$preflight$;

alter table public.households
  add column timezone text not null default 'America/Edmonton',
  add constraint households_timezone_not_blank
    check (length(btrim(timezone)) between 1 and 100);

create table public.cron_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null check (job_name in ('low-stock-scan','expire-stale','monthly-rollover')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('success','partial','failed')),
  households_processed integer not null default 0 check (households_processed >= 0),
  items_created integer not null default 0 check (items_created >= 0),
  error_message text check (error_message is null or length(error_message) <= 500)
);
create index cron_runs_job_recent on public.cron_runs(job_name,started_at desc);
alter table public.cron_runs enable row level security;
revoke all on public.cron_runs from public,anon,authenticated;
grant select,insert,update on public.cron_runs to service_role;

create table public.shelf_suggestions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  shelf_item_id uuid not null,
  suggested_quantity numeric(12,3) not null check (suggested_quantity > 0),
  status text not null default 'open'
    check (status in ('open','converted','dismissed','expired')),
  created_at timestamptz not null default now(),
  run_id uuid not null references public.cron_runs(id),
  foreign key (household_id,shelf_item_id)
    references public.inventory_items(household_id,id) on delete cascade
);
create index shelf_suggestions_household_status_recent
  on public.shelf_suggestions(household_id,status,created_at desc);
create unique index shelf_suggestions_one_open_per_item
  on public.shelf_suggestions(household_id,shelf_item_id)
  where status='open';
alter table public.shelf_suggestions enable row level security;
create policy shelf_suggestions_member_read on public.shelf_suggestions
  for select to authenticated using (homi_private.is_member(household_id));
revoke all on public.shelf_suggestions from public,anon,authenticated;
grant select on public.shelf_suggestions to authenticated;
grant select,insert,update on public.shelf_suggestions to service_role;

alter table public.homi_agent_audit
  drop constraint homi_agent_audit_action_check;
alter table public.homi_agent_audit
  add constraint homi_agent_audit_action_check check (action in (
    'request_created','request_parsed','proposal_created','authorization_requested',
    'admin_approved','admin_rejected','proposal_invalidated','submission_refused',
    'simulated_order_created','monthly_limit_updated','shelf_suggestion_converted',
    'cron_low_stock_suggestion_created','cron_shelf_suggestion_dismissed',
    'cron_authorization_expired','cron_proposal_expired','cron_suggestion_expired',
    'cron_monthly_rollover'
  ));

alter table public.notifications
  drop constraint notifications_target_path_check;
alter table public.notifications
  add constraint notifications_target_path_check
  check (target_path in ('/inventory','/purchases','/purchasing-agent'));

create function public.homi_convert_shelf_suggestion(
  p_household_id uuid,p_shelf_item_id uuid,p_request_id uuid
)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_suggestion public.shelf_suggestions;
  v_request public.homi_agent_requests;
begin
  perform homi_private.require_member(p_household_id);
  if p_shelf_item_id is null or p_request_id is null then
    raise exception 'A shelf item and saved replenishment request are required.' using errcode='22023';
  end if;
  select * into v_request
    from public.homi_agent_requests
   where id=p_request_id
     and household_id=p_household_id
     and requested_by=auth.uid()
   for share;
  if not found or not exists (
    select 1 from jsonb_array_elements(v_request.items) request_item(value)
     where request_item.value->>'inventory_item_id'=p_shelf_item_id::text
  ) then
    raise exception 'The saved request does not include this shelf item.' using errcode='22023';
  end if;
  update public.shelf_suggestions
     set status='converted'
   where household_id=p_household_id
     and shelf_item_id=p_shelf_item_id
     and status='open'
  returning * into v_suggestion;
  if not found then return; end if;
  perform homi_private.homi_agent_audit(
    p_household_id,'shelf_suggestion_converted',
    'A roommate sent an automated shelf suggestion as a replenishment request.',
    p_request_id,null,jsonb_build_object(
      'shelf_suggestion_id',v_suggestion.id,
      'request_id',p_request_id,
      'shelf_item_id',v_suggestion.shelf_item_id,
      'suggested_quantity',v_suggestion.suggested_quantity
    )
  );
end;
$$;
revoke all on function public.homi_convert_shelf_suggestion(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.homi_convert_shelf_suggestion(uuid,uuid,uuid) to authenticated;

create function public.homi_cron_create_shelf_suggestions(
  p_household_id uuid,p_run_id uuid,p_local_day date,p_suggestions jsonb
)
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_candidate jsonb;
  v_item public.inventory_items;
  v_created integer:=0;
  v_suggestion public.shelf_suggestions;
  v_admin record;
begin
  if p_household_id is null or p_run_id is null or p_local_day is null or p_suggestions is null
    or jsonb_typeof(p_suggestions)<>'array'
    or jsonb_array_length(p_suggestions)>200 then
    raise exception 'Invalid cron suggestion batch.' using errcode='22023';
  end if;
  if not exists (select 1 from public.cron_runs where id=p_run_id and job_name='low-stock-scan') then
    raise exception 'The cron run is not available.' using errcode='23503';
  end if;

  -- Retire old drafts when stock recovered or an active/recent purchase now
  -- covers the item. This also releases the one-open-suggestion key.
  for v_suggestion in
    update public.shelf_suggestions suggestion
       set status='dismissed'
      from public.inventory_items item
     where suggestion.household_id=p_household_id
       and suggestion.status='open'
       and item.household_id=suggestion.household_id
       and item.id=suggestion.shelf_item_id
       and (
         not (item.running_low or item.quantity<=item.low_threshold)
         or item.par_level<=item.quantity
         or exists (
           select 1
             from public.homi_agent_proposal_lines line
             join public.homi_agent_proposals proposal on proposal.id=line.proposal_id
            where line.household_id=p_household_id
              and line.inventory_item_id=item.id
              and proposal.status in ('pending_admin_authorization','authorized')
         )
         or exists (
           select 1
             from public.homi_agent_orders order_row
             join public.homi_agent_proposal_lines line on line.proposal_id=order_row.proposal_id
            where order_row.household_id=p_household_id
              and line.inventory_item_id=item.id
              and order_row.created_at>=clock_timestamp()-interval '7 days'
         )
         or exists (
           select 1
             from public.mock_orders order_row
             join public.purchase_proposals proposal on proposal.id=order_row.proposal_id
            where order_row.household_id=p_household_id
              and proposal.item_id=item.id
              and order_row.created_at>=clock_timestamp()-interval '7 days'
         )
       )
    returning suggestion.*
  loop
    perform homi_private.homi_agent_audit(
      p_household_id,'cron_shelf_suggestion_dismissed',
      'system/cron dismissed a draft shelf suggestion that was no longer eligible.',
      null,null,jsonb_build_object(
        'shelf_suggestion_id',v_suggestion.id,
        'shelf_item_id',v_suggestion.shelf_item_id,
        'run_id',p_run_id
      )
    );
  end loop;

  for v_candidate in select value from jsonb_array_elements(p_suggestions)
  loop
    if jsonb_typeof(v_candidate)<>'object'
      or coalesce(v_candidate->>'shelf_item_id','') !~* '^[0-9a-f-]{36}$'
      or coalesce(v_candidate->>'suggested_quantity','') !~ '^[0-9]+(\.[0-9]{1,3})?$' then
      raise exception 'Invalid cron suggestion item.' using errcode='22023';
    end if;
    select * into v_item from public.inventory_items
     where household_id=p_household_id
       and id=(v_candidate->>'shelf_item_id')::uuid
     for share;
    if not found or not (v_item.running_low or v_item.quantity<=v_item.low_threshold)
      or v_item.par_level<=v_item.quantity
      or (v_candidate->>'suggested_quantity')::numeric<>v_item.par_level-v_item.quantity then
      continue;
    end if;
    if exists (
      select 1
        from public.homi_agent_proposal_lines line
        join public.homi_agent_proposals proposal on proposal.id=line.proposal_id
       where line.household_id=p_household_id
         and line.inventory_item_id=v_item.id
         and proposal.status in ('pending_admin_authorization','authorized')
    ) or exists (
      select 1
        from public.homi_agent_orders order_row
        join public.homi_agent_proposal_lines line on line.proposal_id=order_row.proposal_id
       where order_row.household_id=p_household_id
         and line.inventory_item_id=v_item.id
         and order_row.created_at>=clock_timestamp()-interval '7 days'
    ) or exists (
      select 1
        from public.mock_orders order_row
        join public.purchase_proposals proposal on proposal.id=order_row.proposal_id
       where order_row.household_id=p_household_id
         and proposal.item_id=v_item.id
         and order_row.created_at>=clock_timestamp()-interval '7 days'
    ) then
      continue;
    end if;

    insert into public.shelf_suggestions(
      household_id,shelf_item_id,suggested_quantity,status,run_id
    ) values (
      p_household_id,v_item.id,v_item.par_level-v_item.quantity,'open',p_run_id
    ) on conflict do nothing
    returning * into v_suggestion;
    if found then
      v_created:=v_created+1;
      perform homi_private.homi_agent_audit(
        p_household_id,'cron_low_stock_suggestion_created',
        'system/cron created a draft restock suggestion; no proposal or order was created.',
        null,null,jsonb_build_object(
          'shelf_suggestion_id',v_suggestion.id,
          'shelf_item_id',v_item.id,
          'suggested_quantity',v_suggestion.suggested_quantity,
          'run_id',p_run_id
        )
      );
    end if;
  end loop;

  if v_created>0 then
    for v_admin in
      select user_id from public.household_members
       where household_id=p_household_id and role='admin'
    loop
      insert into public.notifications(
        recipient_id,household_id,type,title,message,target_path,event_key
      ) values (
        v_admin.user_id,p_household_id,'low_stock',
        'Automated restock suggestions are ready',
        format('%s household essential%s %s running low. Review the draft suggestions; nothing was ordered.',
          v_created,case when v_created=1 then '' else 's' end,
          case when v_created=1 then 'is' else 'are' end),
        '/purchasing-agent',
        'automation-low-stock:'||p_household_id::text||':'||p_local_day::text||':'||p_run_id::text
      ) on conflict (recipient_id,event_key) do nothing;
    end loop;
  end if;
  return v_created;
end;
$$;
revoke all on function public.homi_cron_create_shelf_suggestions(uuid,uuid,date,jsonb)
  from public,anon,authenticated;
grant execute on function public.homi_cron_create_shelf_suggestions(uuid,uuid,date,jsonb)
  to service_role;

create function public.homi_cron_expire_household(
  p_household_id uuid,p_now timestamptz
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_authorization public.homi_agent_authorizations;
  v_proposal public.homi_agent_proposals;
  v_suggestion public.shelf_suggestions;
  v_authorizations integer:=0;
  v_proposals integer:=0;
  v_suggestions integer:=0;
begin
  if p_household_id is null or p_now is null then
    raise exception 'A household and timestamp are required.' using errcode='22023';
  end if;
  for v_authorization in
    select * from public.homi_agent_authorizations
     where household_id=p_household_id and decision='approved'
       and used_at is null and invalidated_at is null and expires_at<=p_now
     for update
  loop
    update public.homi_agent_authorizations
       set invalidated_at=p_now where id=v_authorization.id;
    update public.homi_agent_proposals
       set status='expired'
     where id=v_authorization.proposal_id and status='authorized'
     returning * into v_proposal;
    v_authorizations:=v_authorizations+1;
    perform homi_private.homi_agent_audit(
      p_household_id,'cron_authorization_expired',
      'system/cron expired an unused administrator authorization.',
      null,v_authorization.proposal_id,jsonb_build_object(
        'authorization_id',v_authorization.id,'run_at',p_now
      )
    );
  end loop;

  for v_proposal in
    update public.homi_agent_proposals
       set status='expired'
     where household_id=p_household_id
       and status='pending_admin_authorization'
       and created_at<=p_now-interval '7 days'
    returning *
  loop
    v_proposals:=v_proposals+1;
    perform homi_private.homi_agent_audit(
      p_household_id,'cron_proposal_expired',
      'system/cron expired a proposal that remained pending; it was never approved.',
      v_proposal.request_id,v_proposal.id,jsonb_build_object('run_at',p_now)
    );
  end loop;

  for v_suggestion in
    update public.shelf_suggestions
       set status='expired'
     where household_id=p_household_id and status='open'
       and created_at<=p_now-interval '14 days'
    returning *
  loop
    v_suggestions:=v_suggestions+1;
    perform homi_private.homi_agent_audit(
      p_household_id,'cron_suggestion_expired',
      'system/cron expired an old draft shelf suggestion.',
      null,null,jsonb_build_object(
        'shelf_suggestion_id',v_suggestion.id,'shelf_item_id',v_suggestion.shelf_item_id,
        'run_at',p_now
      )
    );
  end loop;
  return jsonb_build_object(
    'authorizations_expired',v_authorizations,
    'proposals_expired',v_proposals,
    'suggestions_expired',v_suggestions
  );
end;
$$;
revoke all on function public.homi_cron_expire_household(uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function public.homi_cron_expire_household(uuid,timestamptz)
  to service_role;

create function public.homi_cron_monthly_rollover_household(
  p_household_id uuid,p_month_start date,p_month_start_utc timestamptz
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_limits public.homi_agent_limits;
  v_changed boolean:=false;
  v_monthly_spent_cents integer;
begin
  if p_household_id is null or p_month_start is null or p_month_start_utc is null then
    raise exception 'Invalid monthly rollover values.' using errcode='22023';
  end if;
  select least(100000000,coalesce(sum(total_cents::bigint),0))::integer
    into v_monthly_spent_cents
    from public.homi_agent_orders
   where household_id=p_household_id and created_at>=p_month_start_utc;
  select * into v_limits from public.homi_agent_limits
   where household_id=p_household_id for update;
  if not found then
    insert into public.homi_agent_limits(
      household_id,monthly_spent_cents,month_start,updated_at
    ) values (
      p_household_id,v_monthly_spent_cents,p_month_start,clock_timestamp()
    ) returning * into v_limits;
    v_changed:=true;
  elsif v_limits.month_start is distinct from p_month_start
    or v_limits.monthly_spent_cents is distinct from v_monthly_spent_cents then
    update public.homi_agent_limits
       set monthly_spent_cents=v_monthly_spent_cents,
           month_start=p_month_start,
           updated_at=clock_timestamp()
     where household_id=p_household_id returning * into v_limits;
    v_changed:=true;
  end if;
  if v_changed then
    perform homi_private.homi_agent_audit(
      p_household_id,'cron_monthly_rollover',
      'system/cron recalculated current-month simulated spending; purchase history was preserved.',
      null,null,jsonb_build_object(
        'month_start',p_month_start,
        'monthly_spent_cents',v_monthly_spent_cents
      )
    );
  end if;
  return jsonb_build_object(
    'changed',v_changed,
    'month_start',v_limits.month_start,
    'monthly_spent_cents',v_limits.monthly_spent_cents
  );
end;
$$;
revoke all on function public.homi_cron_monthly_rollover_household(uuid,date,timestamptz)
  from public,anon,authenticated;
grant execute on function public.homi_cron_monthly_rollover_household(uuid,date,timestamptz)
  to service_role;

-- Keep the existing guarded household deletion function aware of the new
-- household-linked table. Deleting one household still deletes only its rows.
create or replace function public.homi_delete_household(p_household_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog
set lock_timeout='5s' set statement_timeout='30s' as $function$
declare v_locked_household_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
  if p_household_id is null then raise exception 'A household ID is required.' using errcode='22023'; end if;
  select household.id into v_locked_household_id
    from public.households household
   where household.id=p_household_id and (
     household.owner_id=auth.uid() or exists (
       select 1 from public.household_members member
        where member.household_id=household.id and member.user_id=auth.uid() and member.role='admin'
     )
   ) for update of household;
  if not found then raise exception 'Household not found or access denied.' using errcode='P0002'; end if;

  if exists (
    with recursive household_tree(relid,path) as (
      select to_regclass('public.households')::oid,array[to_regclass('public.households')::oid]::oid[]
      union all
      select fk.conrelid,tree.path||fk.conrelid
        from household_tree tree join pg_constraint fk on fk.contype='f' and fk.confrelid=tree.relid
       where not fk.conrelid=any(tree.path)
    )
    select 1 from household_tree tree
      join pg_class rel on rel.oid=tree.relid
      join pg_namespace ns on ns.oid=rel.relnamespace
     where not exists (
       select 1 from unnest(array[
         'public.households','public.household_members','public.household_invites',
         'public.inventory_items','public.inventory_events','public.purchase_proposals',
         'public.purchase_approvals','public.expense_allocations','public.mock_orders',
         'public.notifications','public.homi_agent_requests','public.homi_agent_preferences',
         'public.homi_agent_limits','public.homi_agent_proposals','public.homi_agent_proposal_lines',
         'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit',
         'public.shelf_suggestions'
       ]::text[]) expected(table_name)
       where to_regclass(expected.table_name)=rel.oid
     )
  ) or exists (
    select 1 from pg_attribute attr join pg_class rel on rel.oid=attr.attrelid
      join pg_namespace ns on ns.oid=rel.relnamespace
     where attr.attnum>0 and not attr.attisdropped
       and attr.attname in ('household_id','home_id') and rel.relkind in ('r','p')
       and ns.nspname not like 'pg_%' and ns.nspname<>'information_schema'
       and not (
         ns.nspname='public' and rel.relname in (
           'household_members','household_invites','inventory_items','inventory_events',
           'purchase_proposals','purchase_approvals','expense_allocations','mock_orders',
           'notifications','homi_agent_requests','homi_agent_preferences','homi_agent_limits',
           'homi_agent_proposals','homi_agent_proposal_lines','homi_agent_authorizations',
           'homi_agent_orders','homi_agent_audit','shelf_suggestions'
         )
       )
  ) then
    raise exception 'Household data links changed. No data was deleted; review the schema and update this function.'
      using errcode='55000';
  end if;

  if exists (
    select 1 from unnest(array[
      'public.households','public.household_members','public.household_invites',
      'public.inventory_items','public.inventory_events','public.purchase_proposals',
      'public.purchase_approvals','public.expense_allocations','public.mock_orders',
      'public.notifications','public.homi_agent_requests','public.homi_agent_preferences',
      'public.homi_agent_limits','public.homi_agent_proposals','public.homi_agent_proposal_lines',
      'public.homi_agent_authorizations','public.homi_agent_orders','public.homi_agent_audit',
      'public.shelf_suggestions'
    ]::text[]) expected(table_name)
    join pg_class rel on rel.oid=to_regclass(expected.table_name)
    where not rel.relrowsecurity
  ) then
    raise exception 'Row-level security changed. No data was deleted.' using errcode='55000';
  end if;
  if to_regclass('public.agent_runs') is not null or to_regclass('public.restock_requests') is not null then
    raise exception 'Legacy optional household data needs review. No data was deleted.' using errcode='55000';
  end if;

  if exists (
    select 1 from public.homi_agent_proposal_lines line
    join public.homi_agent_proposals proposal on proposal.id=line.proposal_id
    join public.purchase_proposals purchase on purchase.id=line.purchase_proposal_id
    where (line.household_id=p_household_id or proposal.household_id=p_household_id
      or purchase.household_id=p_household_id)
      and (line.household_id is distinct from proposal.household_id
        or line.household_id is distinct from purchase.household_id)
  ) or exists (
    select 1 from public.homi_agent_orders order_row
    join public.homi_agent_proposals proposal on proposal.id=order_row.proposal_id
    where (order_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and order_row.household_id is distinct from proposal.household_id
  ) then
    raise exception 'Purchasing Agent records link across households. No data was deleted.' using errcode='55000';
  end if;
  if exists (
    select 1 from public.purchase_approvals approval
    left join public.purchase_proposals proposal on proposal.id=approval.proposal_id
    where (approval.household_id=p_household_id or proposal.household_id=p_household_id)
      and approval.household_id is distinct from proposal.household_id
  ) or exists (
    select 1 from public.expense_allocations allocation
    left join public.purchase_proposals proposal on proposal.id=allocation.proposal_id
    where (allocation.household_id=p_household_id or proposal.household_id=p_household_id)
      and allocation.household_id is distinct from proposal.household_id
  ) or exists (
    select 1 from public.expense_allocations allocation
    join public.homi_agent_orders agent_order on agent_order.id=allocation.agent_order_id
    where (allocation.household_id=p_household_id or agent_order.household_id=p_household_id)
      and allocation.household_id is distinct from agent_order.household_id
  ) or exists (
    select 1 from public.mock_orders order_row
    left join public.purchase_proposals proposal on proposal.id=order_row.proposal_id
    where (order_row.household_id=p_household_id or proposal.household_id=p_household_id)
      and order_row.household_id is distinct from proposal.household_id
  ) then
    raise exception 'Purchase records are linked across households. No data was deleted.' using errcode='55000';
  end if;

  insert into homi_private.homi_agent_action_context(
    transaction_id,action,purchase_proposal_id
  )
  select txid_current(),'delete_household',line.purchase_proposal_id
    from public.homi_agent_proposal_lines line
   where line.household_id=p_household_id
  on conflict do nothing;
  delete from public.homi_agent_orders where household_id=p_household_id;
  delete from public.homi_agent_authorizations where household_id=p_household_id;
  delete from public.homi_agent_proposal_lines where household_id=p_household_id;
  delete from homi_private.homi_agent_action_context
   where transaction_id=txid_current() and action='delete_household';
  delete from public.homi_agent_proposals where household_id=p_household_id;
  delete from public.homi_agent_audit where household_id=p_household_id;
  delete from public.homi_agent_requests where household_id=p_household_id;
  delete from public.homi_agent_preferences where household_id=p_household_id;
  delete from public.homi_agent_limits where household_id=p_household_id;
  delete from public.shelf_suggestions where household_id=p_household_id;
  delete from public.notifications where household_id=p_household_id;
  delete from public.purchase_approvals where household_id=p_household_id;
  delete from public.expense_allocations where household_id=p_household_id;
  delete from public.mock_orders where household_id=p_household_id;
  delete from public.purchase_proposals where household_id=p_household_id;
  delete from public.household_invites where household_id=p_household_id;
  delete from public.inventory_events where household_id=p_household_id;
  delete from public.inventory_items where household_id=p_household_id;
  delete from public.household_members where household_id=p_household_id;
  delete from public.households where id=p_household_id;
  if not found then raise exception 'Household not found or access denied.' using errcode='P0002'; end if;
end;
$function$;
revoke all on function public.homi_delete_household(uuid) from public,anon,authenticated,service_role;
grant execute on function public.homi_delete_household(uuid) to authenticated;

notify pgrst,'reload schema';
commit;

-- Read-only post-install verification.
select
  (select relrowsecurity from pg_class where oid='public.shelf_suggestions'::regclass) as suggestions_rls_enabled,
  (select relrowsecurity from pg_class where oid='public.cron_runs'::regclass) as runs_rls_enabled,
  has_table_privilege('authenticated','public.shelf_suggestions','SELECT')
    and not has_table_privilege('authenticated','public.shelf_suggestions','INSERT')
    and not has_table_privilege('authenticated','public.shelf_suggestions','UPDATE') as suggestions_client_write_blocked,
  has_table_privilege('service_role','public.shelf_suggestions','INSERT')
    and has_table_privilege('service_role','public.cron_runs','SELECT')
    and has_table_privilege('service_role','public.cron_runs','UPDATE') as cron_server_privileges_ready,
  not has_table_privilege('authenticated','public.cron_runs','SELECT')
    and not has_table_privilege('anon','public.cron_runs','SELECT') as run_history_client_read_blocked,
  has_function_privilege('authenticated','public.homi_cron_expire_household(uuid,timestamptz)','EXECUTE') as authenticated_can_expire,
  has_function_privilege('service_role','public.homi_cron_expire_household(uuid,timestamptz)','EXECUTE') as service_role_can_expire,
  has_function_privilege('authenticated','public.homi_convert_shelf_suggestion(uuid,uuid,uuid)','EXECUTE')
    and not has_function_privilege('anon','public.homi_convert_shelf_suggestion(uuid,uuid,uuid)','EXECUTE') as member_conversion_rpc_ready,
  has_function_privilege('service_role','public.homi_cron_create_shelf_suggestions(uuid,uuid,date,jsonb)','EXECUTE')
    and not has_function_privilege('authenticated','public.homi_cron_create_shelf_suggestions(uuid,uuid,date,jsonb)','EXECUTE') as cron_draft_rpc_service_only,
  has_function_privilege('service_role','public.homi_cron_monthly_rollover_household(uuid,date,timestamptz)','EXECUTE')
    and not has_function_privilege('authenticated','public.homi_cron_monthly_rollover_household(uuid,date,timestamptz)','EXECUTE') as cron_rollover_rpc_service_only,
  exists (
    select 1 from pg_index
    where indexrelid='public.shelf_suggestions_one_open_per_item'::regclass
      and indisunique and indpred is not null
  ) as one_open_suggestion_index_ready;
