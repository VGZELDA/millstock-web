
-- MILLSTOCK migration 019
-- Fix History category filtering and calculate transfer totals by destination.
-- Existing stock and transaction records are not modified.

begin;

do $$
declare
  fn text;
  old_category text :=
    $old$(nullif(p_query->>'category','') is null or t.category=p_query->>'category') and$old$;
  new_category text :=
    $new$(nullif(p_query->>'category','') is null
        or t.category=p_query->>'category'
        or (t.type='transfer' and t.to_category=p_query->>'category')) and$new$;
  old_declaration text :=
    $old$total numeric:=0; existed boolean; selected_perms text[]; today date; a numeric; b numeric; l numeric;$old$;
  new_declaration text :=
    $new$total numeric:=0; transfer_by_destination jsonb;
  existed boolean; selected_perms text[]; today date; a numeric; b numeric; l numeric;$new$;
  old_return text :=
    $old$return out||jsonb_build_object('all',jsonb_build_object('count',jsonb_array_length(rows),'total_mt',null));$old$;
  new_return text :=
    $new$select jsonb_object_agg(cat, jsonb_build_object(
      'count', cnt,
      'total_mt', total_mt
    )) into transfer_by_destination
    from (
      select c.cat,
        count(r.value) as cnt,
        coalesce(sum((r.value->>'weight_mt')::numeric),0) as total_mt
      from unnest(array['main','end_cutting','under_over']) as c(cat)
      left join jsonb_array_elements(rows) as r(value)
        on r.value->>'type'='transfer'
        and r.value->>'to_category'=c.cat
      group by c.cat
    ) destinations;

    return out||jsonb_build_object(
      'all',jsonb_build_object('count',jsonb_array_length(rows),'total_mt',null),
      'transfer_by_destination',transfer_by_destination
    );$new$;
begin
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );

  if position(old_category in fn) = 0 then
    raise exception 'Migration stopped: expected category filter was not found.';
  end if;

  if position(old_declaration in fn) = 0 then
    raise exception 'Migration stopped: expected declaration was not found.';
  end if;

  if position(old_return in fn) = 0 then
    raise exception 'Migration stopped: expected summary return was not found.';
  end if;

  fn := replace(fn, old_category, new_category);
  fn := replace(fn, old_declaration, new_declaration);
  fn := replace(fn, old_return, new_return);

  execute fn;
end $$;

notify pgrst, 'reload schema';

commit;
