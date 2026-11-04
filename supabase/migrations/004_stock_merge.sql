-- Run after 001–003. Adds atomic consolidation of two or more stock items.
begin;

create table if not exists public.stock_merges (
  merge_id uuid primary key default gen_random_uuid(),
  target_item_id text not null,
  target_before jsonb not null,
  target_after jsonb not null,
  sources jsonb not null,
  user_id uuid not null,
  user_name text not null,
  date date not null,
  created_at timestamptz not null default now()
);
alter table public.stock_merges enable row level security;
revoke all on public.stock_merges from public,anon,authenticated;
grant all on public.stock_merges to service_role;
create index if not exists stock_merges_target on public.stock_merges(target_item_id,created_at desc);

create or replace function public.millstock_merge(p_user_id uuid,p_session_id uuid,p_body jsonb,p_timezone text default 'Asia/Kolkata')
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  u public.profiles; destination public.stock_items; current_item public.stock_items; after_item public.stock_items;
  ids text[]; source_ids text[]; id text; destination_id text;
  sources jsonb:='[]'; expected jsonb; combined numeric:=0; added numeric:=0;
  existing integer; operation_id uuid;
begin
  -- Uses the same lock as stock/entry/transfer writes; the whole request commits or rolls back.
  perform pg_advisory_xact_lock(68714522);
  select * into u from public.profiles where user_id=p_user_id and status='approved';
  perform public.ms_assert(found,'Access removed or awaiting approval',401);
  perform public.ms_assert(exists(select 1 from public.app_sessions where session_id=p_session_id and user_id=u.user_id),'Session revoked. Sign in again.',401);
  perform public.ms_assert(not u.must_change_password,'Change your temporary password before continuing.',403);
  perform public.ms_need(u,array['view_stock']);
  perform public.ms_need(u,array['products_edit']);
  perform public.ms_need(u,array['products_delete']);

  perform public.ms_assert(jsonb_typeof(p_body->'item_ids')='array','Select at least two stock items');
  perform public.ms_assert(jsonb_array_length(p_body->'item_ids') between 2 and 500,'Select 2–500 stock items');
  perform public.ms_assert(not exists(select 1 from jsonb_array_elements(p_body->'item_ids') value where jsonb_typeof(value)<>'string'),'Invalid item selection');
  ids:=array(select jsonb_array_elements_text(p_body->'item_ids'));
  perform public.ms_assert(cardinality(ids)=(select count(distinct value) from unnest(ids) value),'Select each item only once');
  destination_id:=p_body->>'target_item_id';
  perform public.ms_assert(destination_id=any(ids),'Choose which selected item to merge into');
  expected:=p_body->'expected_updated_at';
  perform public.ms_assert(jsonb_typeof(expected)='object','Refresh the stock list and select the items again');
  perform public.ms_assert((select count(*) from jsonb_object_keys(expected))=cardinality(ids)
    and not exists(select 1 from unnest(ids) as selected(value) where jsonb_typeof(expected->selected.value) is distinct from 'string'),
    'Refresh the stock list and select the items again');

  -- Lock every selected row before checking the version shown on the confirmation screen.
  perform 1 from public.stock_items s where s.item_id=any(ids) order by s.item_id for update;
  select count(*) into existing from public.stock_items where item_id=any(ids);
  perform public.ms_assert(existing=cardinality(ids),'Some selected items no longer exist. Refresh stock and select them again.',409);
  destination:=public.ms_item(destination_id);
  source_ids:=array(select value from unnest(ids) value where value<>destination_id);
  foreach id in array ids loop
    current_item:=public.ms_item(id);
    perform public.ms_assert(current_item.category=destination.category,'Merge items within the same category. Use Move first for a different category.');
    perform public.ms_assert(current_item.updated_at=(expected->>id)::timestamptz,
      'Stock changed while you were choosing the merge. Close this window, refresh stock and select the items again.',409);
    combined:=combined+current_item.weight_mt;
    if id<>destination_id then
      added:=added+current_item.weight_mt;
      sources:=sources||jsonb_build_array(to_jsonb(current_item));
    end if;
  end loop;

  update public.stock_items set weight_mt=combined,updated_at=now() where item_id=destination_id returning * into after_item;
  -- Keep all entries, their quantities, original size/grade labels and timestamps.
  -- Remap both ends of transfers so later amendments/deletions still adjust the correct stock.
  update public.transactions set item_id=destination_id where item_id=any(source_ids);
  update public.transactions set to_item_id=destination_id where to_item_id=any(source_ids);
  delete from public.stock_items where item_id=any(source_ids);
  insert into public.stock_merges(target_item_id,target_before,target_after,sources,user_id,user_name,date)
    values(destination_id,to_jsonb(destination),to_jsonb(after_item),sources,u.user_id,u.name,(now() at time zone p_timezone)::date)
    returning merge_id into operation_id;

  return jsonb_build_object('merge_id',operation_id,'merged_items',cardinality(ids),'removed_items',cardinality(source_ids),
    'merged_weight_mt',added,'total_mt',combined,'target',to_jsonb(after_item));
end $$;

revoke execute on function public.millstock_merge(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.millstock_merge(uuid,uuid,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
