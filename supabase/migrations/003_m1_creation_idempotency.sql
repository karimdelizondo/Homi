-- DEVELOPMENT migration. Changes function definitions and execute grants.
-- No household, inventory, membership or event records are modified by installation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

create function public.homi_create_item(
  p_household_id uuid,p_name text,p_category text,p_quantity numeric,
  p_unit text,p_low_threshold numeric,p_running_low boolean,p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_item public.inventory_items;
  v_event public.inventory_events;
  v_result jsonb;
begin
  perform homi_private.require_member(p_household_id);
  perform homi_private.validate_item(p_name,p_category,p_quantity,p_unit,p_low_threshold);
  if p_idempotency_key is null then
    raise exception 'Request key required' using errcode='22023';
  end if;
  -- Same actor/key lock namespace as consumption: keys cannot cross actions.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_idempotency_key::text,0));
  select * into v_event from public.inventory_events
    where actor_id=auth.uid() and idempotency_key=p_idempotency_key;
  if found then
    if v_event.event_type<>'created' or v_event.household_id<>p_household_id
      or v_event.result_snapshot is null
      or v_event.result_snapshot->>'name' is distinct from btrim(p_name)
      or v_event.result_snapshot->>'category' is distinct from p_category
      or (v_event.result_snapshot->>'quantity')::numeric is distinct from p_quantity
      or v_event.result_snapshot->>'unit' is distinct from btrim(p_unit)
      or (v_event.result_snapshot->>'low_threshold')::numeric is distinct from p_low_threshold
      or (v_event.result_snapshot->>'running_low')::boolean is distinct from coalesce(p_running_low,false)
    then
      raise exception 'This request key was already used for a different action.' using errcode='22023';
    end if;
    return v_event.result_snapshot;
  end if;
  perform 1 from public.households where id=p_household_id for update;
  if (select count(*) from public.inventory_items where household_id=p_household_id)>=200 then
    raise exception 'A household can contain at most 200 inventory items.' using errcode='22023';
  end if;
  insert into public.inventory_items(name,household_id,category,quantity,unit,low_threshold,running_low)
    values(btrim(p_name),p_household_id,p_category,p_quantity,btrim(p_unit),p_low_threshold,coalesce(p_running_low,false))
    returning * into v_item;
  v_result := to_jsonb(v_item);
  perform homi_private.log_event(v_item,'created',v_item.quantity,p_idempotency_key,v_result);
  return v_result;
end;
$$;

-- Prevent bypass through the legacy, unkeyed RPC; retain it for migration history.
revoke all on function public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean)
  from public,anon,authenticated;
revoke all on function public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid)
  from public,anon,authenticated;
grant execute on function public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;

select
  to_regprocedure('public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean,uuid)') is not null
    as keyed_creation_installed,
  not has_function_privilege('authenticated',
    'public.homi_create_item(uuid,text,text,numeric,text,numeric,boolean)', 'EXECUTE')
    as unkeyed_creation_blocked;
