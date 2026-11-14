-- Apply after 015. Record furnace loss for reporting without adjusting stock.
begin;

create or replace function public.ms_review_new_entries(p_type text,p_date date,p_rows jsonb,p_body jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare
  r jsonb; i public.stock_items; dims numeric[]; a numeric; b numeric; l numeric; g text; w numeric;
  identity_key text; signature text; kind text; matches text[]; previous jsonb;
  seen jsonb:='{}'; warnings jsonb:='[]'; evidence jsonb:='[]'; kept jsonb:='[]';
  idx integer:=0; skipped integer:=0; token text; decisions jsonb;
begin
  for r in select value from jsonb_array_elements(p_rows) loop
    kind:=case when r->>'category'='furnace_loss' then 'weight_loss' else p_type end;
    w:=public.ms_weight(r->'weight_mt',kind<>'weight_loss');
    if r->>'category'='furnace_loss' then
      perform public.ms_assert(p_type='production','Furnace loss is available only for Production');
      perform public.ms_assert(w<>0,'Enter a non-zero furnace loss');
      i:=null; i.item_id:='furnace_loss_report'; i.width:=0; i.thickness:=0; i.grade:='FURNACE'; i.category:='main';
    elsif nullif(r->>'item_id','') is not null then
      i:=public.ms_item(r->>'item_id');
    elsif r ? 'category' then
      perform public.ms_assert(r->>'category' in ('end_cutting','under_over','miss_roll'),'Invalid category total');
      i:=null; i.width:=0; i.thickness:=0; i.grade:='MIXED'; i.category:=r->>'category';
    else
      dims:=public.ms_size_parts(coalesce(r->>'size',''));
      perform public.ms_assert(dims is not null,'Size not readable (use e.g. 1250x8)');
      a:=dims[1]::numeric; b:=dims[2]::numeric; l:=dims[3];
      perform public.ms_assert(a>0 and b>0,'Dimensions must be positive');
      g:=upper(trim(r->>'grade'));
      perform public.ms_assert(length(g)<=100 and regexp_replace(g,'[^A-Z0-9]','','g')<>'','Grade is required (max 100 characters)');
      select * into i from public.stock_items where width=a and thickness=b and coalesce(length,0)=coalesce(l,0)
        and grade_key=regexp_replace(g,'[^A-Z0-9]','','g') and category='main';
      if not found then
        i:=null; i.width:=a; i.thickness:=b; i.length:=l; i.grade:=g; i.category:='main';
      end if;
    end if;
    identity_key:=jsonb_build_array(trim_scale(i.width),trim_scale(i.thickness),trim_scale(i.length),regexp_replace(upper(i.grade),'[^A-Z0-9]','','g'),i.category)::text;
    signature:=jsonb_build_array(kind,identity_key,w)::text;
    previous:=coalesce(seen->signature,'[]');
    -- Match the recorded size/grade/category, not just an internal item ID:
    -- deleted/recreated products still match, while merged history retains its original labels.
    select coalesce(array_agg(t.txn_id order by t.txn_id),'{}') into matches from public.transactions t
      cross join lateral (select public.ms_size_parts(t.size_label) d) parsed
      where t.date=p_date and t.type=kind and t.weight_mt=w and t.category=i.category
        and t.grade_key=regexp_replace(upper(i.grade),'[^A-Z0-9]','','g')
        and case when i.item_id='furnace_loss_report' then t.item_id=i.item_id
          else t.item_id<>'furnace_loss_report' and (
            ((parsed.d)[1]=i.width and (parsed.d)[2]=i.thickness and coalesce((parsed.d)[3],0)=coalesce(i.length,0))
            or (i.width=0 and i.thickness=0 and t.size_label='Mixed sizes'))
          end;
    if cardinality(matches)>0 or jsonb_array_length(previous)>0 then
      warnings:=warnings||jsonb_build_array(jsonb_build_object('row_index',idx,'type',kind,'date',p_date,
        'size_label',case when i.item_id='furnace_loss_report' then 'Furnace loss' else public.ms_size(i) end,'grade',i.grade,'category',i.category,'weight_mt',w,
        'existing_count',cardinality(matches),'previous_rows',previous));
      evidence:=evidence||jsonb_build_array(jsonb_build_object('row',idx,'matches',matches,'previous',previous,'identity',identity_key));
    end if;
    seen:=seen||jsonb_build_object(signature,previous||to_jsonb(idx)); idx:=idx+1;
  end loop;
  if jsonb_array_length(warnings)=0 then return jsonb_build_object('rows',p_rows,'skipped',0); end if;
  -- Binds confirmation to the submitted data AND currently matching saved entries.
  -- All business writes share the caller's advisory lock, closing the check/save race.
  token:=md5(jsonb_build_object('body',p_body-'duplicate_review','type',p_type,'date',p_date,'evidence',evidence)::text);
  if p_body->'duplicate_review'->>'token' is distinct from token then
    return jsonb_build_object('duplicate_review_required',true,'detail','Possible duplicate entries found. Choose Keep or Discard for each one.',
      'review',jsonb_build_object('token',token,'duplicates',warnings,'changed',p_body ? 'duplicate_review'));
  end if;
  decisions:=p_body->'duplicate_review'->'decisions';
  perform public.ms_assert(jsonb_typeof(decisions)='object','Choose Keep or Discard for each duplicate');
  perform public.ms_assert((select count(*) from jsonb_object_keys(decisions))=jsonb_array_length(warnings)
    and not exists(select 1 from jsonb_array_elements(warnings) v where coalesce(decisions->>(v->>'row_index'),'') not in ('keep','discard')),
    'Choose Keep or Discard for each duplicate');
  idx:=0;
  for r in select value from jsonb_array_elements(p_rows) loop
    if decisions->>idx::text='discard' then skipped:=skipped+1;
    else kept:=kept||jsonb_build_array(r); end if;
    idx:=idx+1;
  end loop;
  return jsonb_build_object('rows',kept,'skipped',skipped);
end $$;
revoke execute on function public.ms_review_new_entries(text,date,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ms_review_new_entries(text,date,jsonb,jsonb) to service_role;

create or replace function public.millstock_api(p_user_id uuid, p_session_id uuid, p_method text, p_path text,
  p_body jsonb default '{}', p_query jsonb default '{}', p_timezone text default 'Asia/Kolkata')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u public.profiles; staff public.profiles; i public.stock_items; target public.stock_items; tx public.transactions;
  id text; action text; typ text; g text; k text; c text; n text; sz text; w numeric; balance numeric; delta numeric;
  dims numeric[]; d date; row jsonb; out jsonb; skipped jsonb := '[]'; rows jsonb;
  created integer:=0; updated integer:=0; moved integer:=0; ignored integer:=0; rn integer:=0;
  total numeric:=0; existed boolean; selected_perms text[]; today date; a numeric; b numeric; l numeric;
begin
  -- Serializes business writes, including duplicate create attempts and read-modify-write transfers.
  -- PostgreSQL commits the ENTIRE request or rolls it back on any exception.
  if p_method<>'GET' then perform pg_advisory_xact_lock(68714522); end if;
  select * into u from public.profiles where user_id=p_user_id and status='approved';
  perform public.ms_assert(found,'Access removed or awaiting approval',401);
  perform public.ms_assert(exists(select 1 from public.app_sessions where session_id=p_session_id and user_id=u.user_id),'Session revoked. Sign in again.',401);
  if u.must_change_password then
    perform public.ms_assert(p_path='/auth/me','Change your temporary password before continuing.',403);
  end if;
  today := (now() at time zone p_timezone)::date;
  if p_path='/auth/me' and p_method='GET' then return public.ms_public_user(u); end if;

  if p_path like '/admin/%' then
    perform public.ms_assert(u.role='admin','Only the owner can do this',403);
    if p_path='/admin/requests/count' and p_method='GET' then
      return jsonb_build_object('pending',(select count(*) from public.profiles where role='staff' and status='pending'));
    end if;
    if p_path='/admin/users' and p_method='GET' then
      return coalesce((select jsonb_agg(public.ms_public_user(p) order by created_at desc) from public.profiles p where role='staff' and status in ('pending','approved')),'[]');
    end if;
    id:=split_part(p_path,'/',4); action:=split_part(p_path,'/',5);
    select * into staff from public.profiles where user_id::text=id and role='staff';
    perform public.ms_assert(found,'Person not found',404);
    if action='' and p_method='GET' then return public.ms_public_user(staff); end if;
    if (action='approve' and p_method='POST') or (action='perms' and p_method='PUT') then
      selected_perms:=public.ms_close_perms(array(select jsonb_array_elements_text(p_body->'perms')));
      update public.profiles set perms=selected_perms, status='approved' where user_id=staff.user_id returning * into staff;
      return public.ms_public_user(staff);
    elsif action in ('reject','remove') and p_method='POST' then
      update public.profiles set status=case when action='reject' then 'rejected' else 'removed' end,perms='{}' where user_id=staff.user_id;
      delete from public.app_sessions where user_id=staff.user_id;
      return '{"ok":true}';
    end if;
    perform public.ms_assert(false,'Endpoint not found',404);
  end if;

  if p_path in ('/stock','/catalog','/grades','/stock/summary','/stock/export-data') and p_method='GET' then
    if p_path='/catalog' then
      perform public.ms_need(u,array['production','purchase','sale','view_stock']);
    elsif p_path='/stock/export-data' then perform public.ms_need(u,array['export_pdf']);
    elsif p_path<>'/grades' then perform public.ms_need(u,array['view_stock']); end if;
    if p_path='/grades' then return coalesce((select jsonb_agg(grade order by grade) from (select distinct grade from public.stock_items) x),'[]'); end if;
    if p_path='/stock/summary' then
      select jsonb_build_object('totals',jsonb_object_agg(cat,mt),'counts',jsonb_object_agg(cat,cnt),'grand_total',sum(mt)) into out from (
        select cat,coalesce(sum(s.weight_mt),0) mt,count(s.item_id) cnt from unnest(array['main','end_cutting','under_over','miss_roll']) cat
        left join public.stock_items s on s.category=cat group by cat) x;
      return out || jsonb_build_object(
        'production_today',coalesce((select sum(weight_mt) from public.transactions where date=today and type='production'),0),
        'purchase_today',coalesce((select sum(weight_mt) from public.transactions where date=today and type='purchase'),0),
        'sale_today',coalesce((select sum(weight_mt) from public.transactions where date=today and type='sale'),0));
    end if;
    return coalesce((select jsonb_agg(to_jsonb(s) order by s.grade_key,s.width,s.thickness,s.length nulls first) from public.stock_items s
      where (p_path<>'/stock' or (
        (nullif(p_query->>'category','') is null or s.category=p_query->>'category') and
        (nullif(p_query->>'grade','') is null or s.grade_key=regexp_replace(upper(p_query->>'grade'),'[^A-Z0-9]','','g')) and
        (nullif(p_query->>'q','') is null or (public.ms_size_key(public.ms_size(s)) like '%'||public.ms_size_key(p_query->>'q')||'%' or s.grade_key like '%'||regexp_replace(upper(p_query->>'q'),'[^A-Z0-9]','','g')||'%'))
      ))),'[]');
  end if;

  if p_path='/stock' and p_method='POST' then
    perform public.ms_need(u,array['products_edit']);
    a:=(p_body->>'width')::numeric; b:=(p_body->>'thickness')::numeric; l:=(p_body->>'length')::numeric;
    perform public.ms_assert(a>0 and b>0 and (l is null or l>0),'Dimensions must be positive');
    g:=upper(trim(p_body->>'grade')); c:=coalesce(p_body->>'category','main'); k:=regexp_replace(g,'[^A-Z0-9]','','g');
    perform public.ms_assert(not exists(select 1 from public.stock_items where width=a and thickness=b and coalesce(length,0)=coalesce(l,0) and grade_key=k and category=c),'Product already exists',409);
    w:=public.ms_weight(coalesce(p_body->'initial_weight_mt','0'),false);
    perform public.ms_assert(w>=0,'Opening weight cannot be negative');
    i:=public.ms_find(a,b,l,g,c);
    perform public.ms_inc(i.item_id,w);
    if w<>0 then perform public.ms_log(i,'opening',w,w,u,today,'Opening stock'); end if;
    return to_jsonb(public.ms_item(i.item_id));
  end if;

  if p_path='/stock/import-rows' and p_method='POST' then
    perform public.ms_need(u,array['opening_import']); rows:=p_body->'rows';
    perform public.ms_assert(jsonb_typeof(rows)='array' and jsonb_array_length(rows) between 1 and 2000,'Import 1–2000 rows at a time');
    for row in select value from jsonb_array_elements(rows) loop
      rn:=rn+1;
      begin
        c:=coalesce(row->>'category','main'); sz:=trim(coalesce(row->>'size','')); g:=coalesce(row->>'grade','');
        if sz='' and c in ('end_cutting','under_over','miss_roll') then sz:='0x0'; if trim(g)='' then g:='MIXED'; end if; end if;
        dims:=public.ms_size_parts(sz);
        perform public.ms_assert(dims is not null,'Size not readable (use e.g. 1250x8)');
        a:=dims[1]::numeric; b:=dims[2]::numeric; l:=dims[3]; k:=regexp_replace(upper(g),'[^A-Z0-9]','','g');
        w:=public.ms_weight(row->'weight_mt',false); perform public.ms_assert(w>=0,'Opening weight cannot be negative');
        select exists(select 1 from public.stock_items where width=a and thickness=b and coalesce(length,0)=coalesce(l,0) and grade_key=k and category=c) into existed;
        i:=public.ms_find(a,b,l,g,c); delta:=w-i.weight_mt;
        if delta<>0 then
          perform public.ms_inc(i.item_id,delta); perform public.ms_log(i,'opening',delta,w,u,today,'Opening stock import = '||w||' MT');
        end if;
        if existed then updated:=updated+1; else created:=created+1; end if;
      exception when others then skipped:=skipped||jsonb_build_array(jsonb_build_object('row',rn,'reason',sqlerrm));
      end;
    end loop;
    return jsonb_build_object('created',created,'updated',updated,'skipped',skipped);
  end if;

  if p_path='/entries/bulk' and p_method='POST' then
    typ:=p_body->>'type'; perform public.ms_assert(typ in ('production','purchase','sale'),'Invalid entry type');
    perform public.ms_need(u,array[typ]); rows:=p_body->'rows';
    perform public.ms_assert(jsonb_typeof(rows)='array' and jsonb_array_length(rows) between 1 and 200,'Enter 1–200 rows');
    -- Staff may submit multiple rows when granted the selected entry-type permission above.
    d:=public.ms_date(p_body->>'date',p_timezone);
    out:=public.ms_review_new_entries(typ,d,rows,p_body);
    if out->>'duplicate_review_required'='true' then return out; end if;
    rows:=out->'rows'; ignored:=(out->>'skipped')::integer;
    for row in select value from jsonb_array_elements(rows) loop
      if row->>'category'='furnace_loss' then
        w:=public.ms_weight(row->'weight_mt',false);
        insert into public.transactions(item_id,type,weight_mt,date,size_label,grade,category,balance_after,user_name,user_id)
          values('furnace_loss_report','weight_loss',w,d,'Furnace loss','FURNACE','main',0,u.name,u.user_id);
        delta:=coalesce(delta,0)+w;
        continue;
      end if;
      w:=public.ms_weight(row->'weight_mt');
      if nullif(row->>'item_id','') is not null then i:=public.ms_item(row->>'item_id');
      elsif row ? 'category' then
        c:=row->>'category';
        select exists(select 1 from public.stock_items where width=0 and thickness=0 and length is null and grade_key='MIXED' and category=c) into existed;
        i:=public.ms_find(0,0,null,'MIXED',c); if not existed then created:=created+1; end if;
      else
        dims:=public.ms_size_parts(coalesce(row->>'size',''));
        perform public.ms_assert(dims is not null,'Size not readable (use e.g. 1250x8)');
        a:=dims[1]::numeric; b:=dims[2]::numeric; l:=dims[3];
        perform public.ms_assert(a>0 and b>0,'Dimensions must be positive');
        select exists(select 1 from public.stock_items where width=a and thickness=b and coalesce(length,0)=coalesce(l,0) and grade_key=regexp_replace(upper(row->>'grade'),'[^A-Z0-9]','','g') and category='main') into existed;
        i:=public.ms_find(a,b,l,row->>'grade','main'); if not existed then created:=created+1; end if;
      end if;
      balance:=public.ms_inc(i.item_id,case when typ='sale' then -w else w end);
      -- Older clients send one batch note. An explicit row note, including null, takes precedence.
      n:=case when row ? 'note' then row->>'note' else p_body->>'note' end;
      perform public.ms_log(i,typ,w,balance,u,d,n); total:=total+w;
    end loop;
    return jsonb_build_object('count',jsonb_array_length(rows),'total_mt',total,'furnace_loss_mt',coalesce(delta,0),'created_products',created,'discarded',ignored);
  end if;

  if p_path='/stock/transfer-bulk' and p_method='POST' then
    perform public.ms_need(u,array['transfer']); c:=p_body->>'to_category';
    perform public.ms_assert(c in ('main','end_cutting','under_over','miss_roll'),'Unknown category');
    perform public.ms_assert(jsonb_typeof(p_body->'item_ids')='array' and jsonb_array_length(p_body->'item_ids') between 1 and 500,'Select 1–500 products');
    for id in select distinct jsonb_array_elements_text(p_body->'item_ids') loop
      select * into i from public.stock_items where item_id=id;
      if not found or i.category=c or i.weight_mt=0 then ignored:=ignored+1; continue; end if;
      target:=public.ms_transfer(i,c,i.weight_mt,u,today,coalesce(p_body->>'note','Bulk move'));
      moved:=moved+1; total:=total+i.weight_mt;
    end loop;
    return jsonb_build_object('moved',moved,'skipped',ignored,'total_mt',total);
  end if;

  if p_path ~ '^/stock/[^/]+(/[^/]+)?$' then
    id:=split_part(p_path,'/',3); action:=split_part(p_path,'/',4); i:=public.ms_item(id);
    if action='' and p_method='GET' then perform public.ms_need(u,array['view_stock']); return to_jsonb(i); end if;
    if action='' and p_method='DELETE' then
      perform public.ms_need(u,array['products_delete']); delete from public.stock_items where item_id=id; return '{"ok":true}';
    end if;
    if action='' and p_method='PUT' then
      perform public.ms_need(u,array['products_edit']); a:=(p_body->>'width')::numeric; b:=(p_body->>'thickness')::numeric; l:=(p_body->>'length')::numeric;
      perform public.ms_assert(a>0 and b>0 and (l is null or l>0),'Dimensions must be positive');
      g:=upper(trim(p_body->>'grade')); k:=regexp_replace(g,'[^A-Z0-9]','','g');
      select grade into sz from public.stock_items where grade_key=k and item_id<>id limit 1; g:=coalesce(sz,g);
      update public.stock_items set width=a,thickness=b,length=l,grade=g,updated_at=now() where item_id=id returning * into i;
      update public.transactions set grade=i.grade,size_label=public.ms_size(i) where item_id=id;
      return to_jsonb(i);
    end if;
    if action='weight-loss' and p_method='POST' then
      perform public.ms_need(u,array['transfer']);
      w:=case when p_body->>'weight_mt' is null then i.weight_mt else public.ms_weight(p_body->'weight_mt',false) end;
      perform public.ms_assert(w<>0,'Enter a non-zero weight loss or use a non-zero full balance.');
      d:=public.ms_date(p_body->>'date',p_timezone);
      out:=public.ms_review_new_entries('weight_loss',d,jsonb_build_array(jsonb_build_object('item_id',id,'weight_mt',w)),p_body);
      if out->>'duplicate_review_required'='true' then return out; end if;
      if (out->>'skipped')::integer=1 then return '{"discarded":true}'; end if;
      balance:=public.ms_inc(id,-w);
      perform public.ms_log(i,'weight_loss',w,balance,u,d,p_body->>'note');
      return jsonb_build_object('item',to_jsonb(public.ms_item(id)),'lost_mt',w);
    end if;
    if action in ('production','purchase','sale','transfer') and p_method='POST' then
      perform public.ms_need(u,array[action]); d:=public.ms_date(p_body->>'date',p_timezone); n:=p_body->>'note';
      if action='transfer' then
        w:=case when p_body->>'weight_mt' is null then i.weight_mt else public.ms_weight(p_body->'weight_mt') end;
        target:=public.ms_transfer(i,p_body->>'to_category',w,u,d,n);
        return jsonb_build_object('item',to_jsonb(public.ms_item(id)),'transferred_mt',w,'transfer_item_id',target.item_id);
      end if;
      w:=public.ms_weight(p_body->'weight_mt');
      out:=public.ms_review_new_entries(action,d,jsonb_build_array(jsonb_build_object('item_id',id,'weight_mt',w)),p_body);
      if out->>'duplicate_review_required'='true' then return out; end if;
      if (out->>'skipped')::integer=1 then return '{"discarded":true}'; end if;
      c:=p_body->>'transfer_to';
      if c is not null then
        perform public.ms_assert(action='sale' and c in ('end_cutting','under_over') and c<>i.category,'Invalid remainder category');
        -- Sales permission includes the existing move-remainder workflow.
      end if;
      balance:=public.ms_inc(id,case when action='sale' then -w else w end);
      perform public.ms_log(i,action,w,balance,u,d,n);
      if action<>'sale' then return to_jsonb(public.ms_item(id)); end if;
      w:=0;
      if c is not null and balance<>0 then
        target:=public.ms_transfer(i,c,balance,u,d,'Remaining after sale'); w:=balance;
      end if;
      return jsonb_build_object('item',to_jsonb(public.ms_item(id)),'transferred_mt',w,'transfer_item_id',target.item_id);
    end if;
  end if;

  if p_path in ('/transactions','/transactions/summary') and p_method='GET' then
    perform public.ms_need(u,array['view_history','view_stock']);
    if p_path='/transactions/summary' or nullif(p_query->>'item_id','') is null then perform public.ms_need(u,array['view_history']); end if;
    if nullif(p_query->>'date_from','') is not null then perform public.ms_date(p_query->>'date_from',p_timezone); end if;
    if nullif(p_query->>'date_to','') is not null then perform public.ms_date(p_query->>'date_to',p_timezone); end if;
    select coalesce(jsonb_agg(to_jsonb(t) order by t.date desc,t.created_at desc,t.txn_id desc),'[]') into rows from public.transactions t where
      (nullif(p_query->>'item_id','') is null or t.item_id=p_query->>'item_id' or t.to_item_id=p_query->>'item_id') and
      (p_path='/transactions/summary' or nullif(p_query->>'type','') is null
        or (case when t.item_id='furnace_loss_report' then 'furnace_loss' else t.type end)=p_query->>'type') and
      (nullif(p_query->>'date_from','') is null or t.date>=(p_query->>'date_from')::date) and
      (nullif(p_query->>'date_to','') is null or t.date<=(p_query->>'date_to')::date) and
      (nullif(p_query->>'category','') is null or t.category=p_query->>'category') and
      (nullif(p_query->>'grade','') is null or t.grade_key=regexp_replace(upper(p_query->>'grade'),'[^A-Z0-9]','','g')) and
      (nullif(p_query->>'q','') is null or public.ms_size_key(t.size_label) like public.ms_size_key(p_query->>'q')||'%');
    if p_path='/transactions' then
      return coalesce((select jsonb_agg(value order by position) from (select value,position from jsonb_array_elements(rows) with ordinality as entries(value,position) order by position limit least(greatest(coalesce((p_query->>'limit')::integer,500),1),5000)) x),'[]');
    end if;
    out:='{}';
    foreach typ in array array['production','purchase','sale','transfer','opening','weight_loss','furnace_loss'] loop
      select count(*),coalesce(sum((value->>'weight_mt')::numeric),0) into rn,total from jsonb_array_elements(rows)
        where (case when value->>'item_id'='furnace_loss_report' then 'furnace_loss' else value->>'type' end)=typ;
      out:=out||jsonb_build_object(typ,jsonb_build_object('count',rn,'total_mt',total));
    end loop;
    return out||jsonb_build_object('all',jsonb_build_object('count',jsonb_array_length(rows),'total_mt',null));
  end if;

  if p_path ~ '^/transactions/[^/]+$' then
    id:=split_part(p_path,'/',3); select * into tx from public.transactions where txn_id=id;
    perform public.ms_assert(found,'Entry not found',404);
    if p_method='GET' then perform public.ms_need(u,array['view_history']); return to_jsonb(tx); end if;
    perform public.ms_need(u,array['txn_edit']);
    if p_method='PUT' then
      if tx.item_id<>'furnace_loss_report' then i:=public.ms_item(tx.item_id); end if;
      if p_body ? 'weight_delta_mt' then
        perform public.ms_assert(not (p_body ? 'weight_mt'),'Choose either a new weight or an adjustment.');
        delta:=public.ms_weight(p_body->'weight_delta_mt',false);
        perform public.ms_assert(delta<>0,'Enter a non-zero weight adjustment.');
        -- The business write lock is held before reading tx, so adjustments use the latest saved weight.
        w:=public.ms_weight(to_jsonb(tx.weight_mt+delta),false);
      else
        w:=public.ms_weight(p_body->'weight_mt',false);
      end if;
      if tx.type='weight_loss' then
        perform public.ms_assert(w<>0,'Enter a non-zero weight loss.');
      else
        perform public.ms_assert(w<>0 and (w>0 or tx.type in ('transfer','opening')),'Weight must be positive');
      end if;
      delta:=w-tx.weight_mt;
      d:=case when p_body->>'date' is null then tx.date else public.ms_date(p_body->>'date',p_timezone) end;
    elsif p_method='DELETE' then delta:=-tx.weight_mt;
    else perform public.ms_assert(false,'Endpoint not found',404); end if;
    if tx.item_id<>'furnace_loss_report' then
      perform public.ms_inc(tx.item_id,case when tx.type in ('sale','transfer','weight_loss') then -delta else delta end);
    end if;
    if tx.type='transfer' and tx.to_item_id is not null then perform public.ms_inc(tx.to_item_id,delta); end if;
    if p_method='DELETE' then delete from public.transactions where txn_id=id; return '{"ok":true}'; end if;
    update public.transactions set weight_mt=w,date=d,note=p_body->>'note',balance_after=balance_after+case when tx.item_id='furnace_loss_report' then 0 when tx.type in ('sale','transfer','weight_loss') then -delta else delta end where txn_id=id returning * into tx;
    return to_jsonb(tx);
  end if;
  perform public.ms_assert(false,'Endpoint not found',404);
  return null;
end $$;

revoke execute on function public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
