-- Run after 001–004. Adds atomic date/type edits with private before/after audit records.
begin;
create table public.entry_bulk_edits (
  edit_id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  user_name text not null,
  changes jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.entry_bulk_edits enable row level security;
revoke all on public.entry_bulk_edits from public,anon,authenticated;
grant all on public.entry_bulk_edits to service_role;

create function public.millstock_bulk_edit(p_user_id uuid,p_session_id uuid,p_body jsonb,p_timezone text default 'Asia/Kolkata')
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  u public.profiles; tx public.transactions; after_tx public.transactions;
  ids text[]; id text; typ text; new_date date; delta numeric;
  expected jsonb; changes jsonb:='[]'; operation_id uuid;
begin
  perform pg_advisory_xact_lock(68714522);
  select * into u from public.profiles where user_id=p_user_id and status='approved';
  perform public.ms_assert(found,'Access removed or awaiting approval',401);
  perform public.ms_assert(exists(select 1 from public.app_sessions where session_id=p_session_id and user_id=u.user_id),'Session revoked. Sign in again.',401);
  perform public.ms_assert(not u.must_change_password,'Change your temporary password before continuing.',403);
  perform public.ms_need(u,array['view_history']);
  perform public.ms_need(u,array['txn_edit']);
  perform public.ms_assert(jsonb_typeof(p_body->'txn_ids')='array','Select entries to edit');
  perform public.ms_assert(jsonb_array_length(p_body->'txn_ids') between 1 and 500,'Select 1–500 entries');
  perform public.ms_assert(not exists(select 1 from jsonb_array_elements(p_body->'txn_ids') value where jsonb_typeof(value)<>'string'),'Invalid entry selection');
  ids:=array(select jsonb_array_elements_text(p_body->'txn_ids'));
  perform public.ms_assert(cardinality(ids)=(select count(distinct value) from unnest(ids) value),'Select each entry only once');
  perform public.ms_assert(p_body ? 'date' or p_body ? 'type','Choose a new date or entry type');
  if p_body ? 'type' then
    typ:=p_body->>'type';
    perform public.ms_assert(typ in ('production','purchase','sale'),'Choose Production, Purchase or Sale');
  end if;
  if p_body ? 'date' then
    perform public.ms_assert(jsonb_typeof(p_body->'date')='string','Choose a valid date');
    new_date:=public.ms_date(p_body->>'date',p_timezone);
  end if;
  expected:=p_body->'expected_entries';
  perform public.ms_assert(jsonb_typeof(expected)='object','Refresh History and select the entries again');
  perform public.ms_assert((select count(*) from jsonb_object_keys(expected))=cardinality(ids),'Refresh History and select the entries again');
  perform 1 from public.transactions where txn_id=any(ids) order by txn_id for update;
  perform public.ms_assert((select count(*) from public.transactions where txn_id=any(ids))=cardinality(ids),'Some selected entries no longer exist. Refresh History and select again.',409);
  foreach id in array ids loop
    select * into tx from public.transactions where txn_id=id;
    perform public.ms_assert(tx.type in ('production','purchase','sale'),'Select only Production, Purchase and Sale entries');
    perform public.ms_assert(to_jsonb(tx)=expected->id,'An entry changed while you were selecting. Cancel, refresh History and select again.',409);
    delta:=0;
    if typ is not null and typ<>tx.type then
      perform public.ms_assert(tx.weight_mt>0,'Entries with non-positive weights cannot change type');
      perform public.ms_item(tx.item_id);
      delta:=(case when typ='sale' then -tx.weight_mt else tx.weight_mt end)
        -(case when tx.type='sale' then -tx.weight_mt else tx.weight_mt end);
      perform public.ms_inc(tx.item_id,delta);
    end if;
    update public.transactions set type=coalesce(typ,tx.type),date=coalesce(new_date,tx.date),balance_after=balance_after+delta
      where txn_id=id returning * into after_tx;
    changes:=changes||jsonb_build_array(jsonb_build_object('before',to_jsonb(tx),'after',to_jsonb(after_tx)));
  end loop;
  insert into public.entry_bulk_edits(user_id,user_name,changes) values(u.user_id,u.name,changes) returning edit_id into operation_id;
  return jsonb_build_object('edit_id',operation_id,'updated',cardinality(ids));
end $$;
revoke execute on function public.millstock_bulk_edit(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.millstock_bulk_edit(uuid,uuid,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
