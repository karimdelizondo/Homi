-- DEVELOPMENT ONLY. Modifies ONE function definition; no table data or grants.
-- Keep authorization, row locking, version checks and audit logging unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $patch$
declare
  target regprocedure :=
    'public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer)'::regprocedure;
  definition text;
  old_fragment text := 'raise exception ''Concurrent edit'' using errcode=''40001''';
  new_fragment text := 'raise exception ''Concurrent edit'' using errcode=''PT409''';
begin
  select pg_get_functiondef(target) into definition;
  if strpos(definition, old_fragment) > 0 then
    if (length(definition) - length(replace(definition, old_fragment, '')))
       / length(old_fragment) <> 1 then
      raise exception 'Unexpected function definition; no change applied';
    end if;
    execute replace(definition, old_fragment, new_fragment);
  elsif strpos(definition, new_fragment) = 0 then
    raise exception 'Expected conflict branch missing; no change applied';
  end if;
end;
$patch$;

notify pgrst, 'reload schema';
commit;

-- Confirms installation only, NOT acceptance-test success.
select strpos(pg_get_functiondef(
  'public.homi_update_item(uuid,uuid,text,text,numeric,text,numeric,boolean,integer)'::regprocedure
), 'raise exception ''Concurrent edit'' using errcode=''PT409''') > 0
as explicit_conflict_response_installed;
