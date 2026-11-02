begin;
alter table public.transactions add column legacy_user_id text;

create function public.millstock_import_legacy(p_bundle jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; totals jsonb; expected jsonb;
begin
  perform pg_advisory_xact_lock(68714522);
  perform public.ms_assert(not exists(select 1 from public.stock_items) and not exists(select 1 from public.transactions),
    'Legacy import requires an empty stock/history database. It will not overwrite data.',409);
  perform public.ms_assert(jsonb_typeof(p_bundle->'stock_items')='array' and jsonb_typeof(p_bundle->'transactions')='array','Invalid backup');
  for r in select value from jsonb_array_elements(p_bundle->'stock_items') loop
    insert into public.stock_items(item_id,width,thickness,length,grade,category,weight_mt,created_at,updated_at)
      values(r->>'item_id',(r->>'width')::numeric,(r->>'thickness')::numeric,(r->>'length')::numeric,r->>'grade',r->>'category',(r->>'weight_mt')::numeric,(r->>'created_at')::timestamptz,(r->>'updated_at')::timestamptz);
  end loop;
  for r in select value from jsonb_array_elements(p_bundle->'transactions') loop
    insert into public.transactions(txn_id,item_id,type,weight_mt,date,size_label,grade,category,to_category,to_item_id,balance_after,note,user_name,legacy_user_id,created_at)
      values(r->>'txn_id',r->>'item_id',r->>'type',(r->>'weight_mt')::numeric,(r->>'date')::date,r->>'size_label',r->>'grade',r->>'category',r->>'to_category',r->>'to_item_id',(r->>'balance_after')::numeric,r->>'note',r->>'user_name',r->>'legacy_user_id',(r->>'created_at')::timestamptz);
  end loop;
  select jsonb_object_agg(cat,mt) into totals from (
    select cat,coalesce(sum(s.weight_mt),0) mt from unnest(array['main','end_cutting','under_over']) cat left join public.stock_items s on s.category=cat group by cat) x;
  expected:=p_bundle->'report'->'totals';
  perform public.ms_assert(expected=totals,'Imported totals do not match backup totals. Import rolled back.');
  return jsonb_build_object('products',(select count(*) from public.stock_items),'transactions',(select count(*) from public.transactions),'totals',totals);
end $$;
revoke execute on function public.millstock_import_legacy(jsonb) from public,anon,authenticated;
grant execute on function public.millstock_import_legacy(jsonb) to service_role;
commit;
