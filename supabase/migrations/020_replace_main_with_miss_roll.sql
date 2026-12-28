
-- MILLSTOCK migration 020
-- Replace MAIN with MISS ROLL in transfer destination totals.
-- Does not modify any stock or transaction records.

begin;

do $$
declare
  fn text;
  updated_fn text;
begin
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );

  updated_fn := regexp_replace(
    fn,
    'unnest[[:space:]]*\([[:space:]]*ARRAY[[:space:]]*\[[^]]*''main''[^]]*''end_cutting''[^]]*''under_over''[^]]*\][[:space:]]*\)',
    'unnest(ARRAY[''miss_roll''::text, ''end_cutting''::text, ''under_over''::text])'
  );

  if updated_fn = fn then
    raise exception 'Could not find the existing destination list. No changes applied.';
  end if;

  execute updated_fn;
end $$;

notify pgrst, 'reload schema';

commit;
