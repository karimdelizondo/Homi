-- Repair the Original Homi Purchasing Agent audit constraint.
-- The monthly-limit RPC already records the action "monthly_limit_updated",
-- but an earlier installed constraint rejects it and rolls back the limit save.
--
-- This transaction preserves the existing check expression and expands it to
-- permit only the additional monthly_limit_updated action. It changes no rows,
-- household limits, memberships, proposals, or inventory.
-- Run manually in the Supabase SQL Editor for Original Homi after review.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $repair$
declare
  v_constraint oid;
  v_definition text;
  v_expression text;
begin
  if to_regclass('public.homi_agent_audit') is null then
    raise exception 'Repair stopped: public.homi_agent_audit does not exist.';
  end if;

  select constraint_row.oid, pg_get_constraintdef(constraint_row.oid)
    into v_constraint, v_definition
    from pg_constraint constraint_row
   where constraint_row.conrelid = 'public.homi_agent_audit'::regclass
     and constraint_row.conname = 'homi_agent_audit_action_check'
     and constraint_row.contype = 'c';

  if v_constraint is null then
    raise exception 'Repair stopped: the expected audit action check constraint was not found.';
  end if;

  if position('monthly_limit_updated' in v_definition) > 0 then
    return;
  end if;

  if left(v_definition, 7) <> 'CHECK (' or right(v_definition, 1) <> ')' then
    raise exception 'Repair stopped: the audit constraint has an unexpected definition.';
  end if;
  v_expression := substr(v_definition, 8, length(v_definition) - 8);
  if v_expression is null or length(v_expression) = 0 then
    raise exception 'Repair stopped: could not safely read the existing audit check expression.';
  end if;

  execute 'alter table public.homi_agent_audit drop constraint homi_agent_audit_action_check';
  execute format(
    'alter table public.homi_agent_audit add constraint homi_agent_audit_action_check check ((%s) or action = %L)',
    v_expression,
    'monthly_limit_updated'
  );
end;
$repair$;

select position(
  'monthly_limit_updated' in pg_get_constraintdef(constraint_row.oid)
) > 0 as monthly_limit_audit_action_enabled
from pg_constraint constraint_row
where constraint_row.conrelid = 'public.homi_agent_audit'::regclass
  and constraint_row.conname = 'homi_agent_audit_action_check'
  and constraint_row.contype = 'c';

commit;
