-- Run once in the Supabase SQL editor. All application data is server-only.
-- This migration intentionally has no public sign-up trigger or first-user-admin rule.
begin;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null,
  phone text unique check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  role text not null default 'staff' check (role in ('admin','staff')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
  perms text[] not null default '{}',
  auth text not null default 'phone' check (auth in ('email','phone')),
  picture text,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.app_sessions (
  session_id uuid primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on public.app_sessions(user_id);

create table public.rate_limits (
  key text primary key,
  hits integer not null,
  expires_at timestamptz not null
);

create table public.stock_items (
  item_id text primary key default ('item_' || replace(gen_random_uuid()::text,'-','')),
  thickness numeric not null check (thickness >= 0 and thickness < 10000000),
  width numeric not null check (width >= 0 and width < 10000000),
  length numeric check (length > 0 and length < 10000000),
  grade text not null check (length(grade) between 1 and 100),
  grade_key text generated always as (regexp_replace(upper(grade),'[^A-Z0-9]','','g')) stored,
  category text not null check (category in ('main','end_cutting','under_over')),
  weight_mt numeric(18,3) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (grade_key <> ''),
  check ((width > 0 and thickness > 0) or (width = 0 and thickness = 0))
);
create unique index stock_identity on public.stock_items(width,thickness,coalesce(length,0),grade_key,category);

-- Item IDs intentionally have no FK: deleting a product preserves its history.
create table public.transactions (
  txn_id text primary key default ('txn_' || replace(gen_random_uuid()::text,'-','')),
  item_id text not null,
  type text not null check (type in ('production','purchase','sale','transfer','opening')),
  weight_mt numeric(18,3) not null,
  date date not null,
  size_label text not null,
  grade text not null,
  grade_key text generated always as (regexp_replace(upper(grade),'[^A-Z0-9]','','g')) stored,
  category text not null check (category in ('main','end_cutting','under_over')),
  to_category text check (to_category in ('main','end_cutting','under_over')),
  to_item_id text,
  balance_after numeric(18,3) not null,
  note text,
  user_name text not null,
  user_id uuid,
  created_at timestamptz not null default now()
);
create index on public.transactions(created_at desc);
create index on public.transactions(item_id);
create index on public.transactions(to_item_id);
create index on public.transactions(date, type);

alter table public.profiles enable row level security;
alter table public.app_sessions enable row level security;
alter table public.rate_limits enable row level security;
alter table public.stock_items enable row level security;
alter table public.transactions enable row level security;
revoke all on public.profiles, public.app_sessions, public.rate_limits, public.stock_items, public.transactions from anon, authenticated;
grant all on public.profiles, public.app_sessions, public.rate_limits, public.stock_items, public.transactions to service_role;

create function public.ms_assert(ok boolean, message text, status integer default 422)
returns void language plpgsql set search_path = public as $$
begin
  if not coalesce(ok,false) then
    raise exception using message = message, errcode = 'P0001', detail = status::text;
  end if;
end $$;

create function public.ms_perms() returns text[] language sql immutable as $$
  select array['view_stock','export_pdf','view_history','production','purchase','sale','transfer',
    'products_edit','products_delete','opening_import','txn_edit']::text[]
$$;

create function public.ms_close_perms(p text[]) returns text[] language plpgsql immutable as $$
begin
  perform public.ms_assert(cardinality(p)>0 and p <@ public.ms_perms(), 'Select valid permissions');
  if p && array['export_pdf','transfer','products_delete'] then p := array_append(p,'view_stock'); end if;
  if 'txn_edit' = any(p) then p := array_append(p,'view_history'); end if;
  return array(select distinct unnest(p));
end $$;

create function public.ms_need(u public.profiles, p text[]) returns void language plpgsql as $$
begin
  perform public.ms_assert(u.role='admin' or u.perms && p, 'You do not have permission. Ask the owner.',403);
end $$;

create function public.ms_public_user(u public.profiles) returns jsonb language sql stable as $$
  select to_jsonb(u) || jsonb_build_object('perms',case when u.role='admin' then public.ms_perms() else u.perms end)
$$;

create function public.ms_size(i public.stock_items) returns text language sql immutable as $$
  select case when i.width=0 and i.thickness=0 then 'Mixed sizes' else
    trim_scale(i.width)::text || ' x ' || trim_scale(i.thickness)::text ||
    case when i.length is null then '' else ' x ' || trim_scale(i.length)::text end || ' mm' end
$$;

create function public.ms_weight(v jsonb, positive boolean default true) returns numeric language plpgsql as $$
declare n numeric;
begin
  perform public.ms_assert(jsonb_typeof(v)='number', 'Enter a valid numeric weight');
  n := (v#>>'{}')::numeric;
  perform public.ms_assert(abs(n)<1000000000000 and (not positive or round(n,3)>0), 'Weight must be positive and within range');
  return round(n,3);
end $$;

create function public.ms_date(v text, tz text) returns date language plpgsql as $$
begin
  if v is null then return (now() at time zone tz)::date; end if;
  perform public.ms_assert(v ~ '^\d{4}-\d{2}-\d{2}$', 'Date must be YYYY-MM-DD');
  return v::date;
exception when invalid_datetime_format or datetime_field_overflow then
  perform public.ms_assert(false,'Enter a real calendar date');
end $$;

create function public.ms_item(id text) returns public.stock_items language plpgsql as $$
declare i public.stock_items;
begin
  select * into i from public.stock_items where item_id=id;
  perform public.ms_assert(found,'Product not found',404);
  return i;
end $$;

create function public.ms_find(w numeric, t numeric, l numeric, g text, c text) returns public.stock_items language plpgsql as $$
declare i public.stock_items; k text; canonical text;
begin
  g := upper(trim(g)); k := regexp_replace(g,'[^A-Z0-9]','','g');
  perform public.ms_assert(k<>'' and length(g)<=100,'Grade is required (max 100 characters)');
  select grade into canonical from public.stock_items where grade_key=k order by created_at limit 1;
  g := coalesce(canonical,g);
  insert into public.stock_items(width,thickness,length,grade,category) values(w,t,l,g,c)
    on conflict do nothing;
  select * into i from public.stock_items where width=w and thickness=t and coalesce(length,0)=coalesce(l,0)
    and grade_key=k and category=c;
  perform public.ms_assert(i.item_id is not null,'Could not create product');
  return i;
end $$;

create function public.ms_inc(id text, delta numeric) returns numeric language plpgsql as $$
declare result numeric;
begin
  update public.stock_items set weight_mt=weight_mt+delta, updated_at=now() where item_id=id returning weight_mt into result;
  return result;
end $$;

create function public.ms_log(i public.stock_items, kind text, w numeric, balance numeric, u public.profiles,
  d date, n text default null, target public.stock_items default null) returns void language plpgsql as $$
begin
  insert into public.transactions(item_id,type,weight_mt,date,size_label,grade,category,to_category,to_item_id,balance_after,note,user_name,user_id)
    values(i.item_id,kind,w,d,public.ms_size(i),i.grade,i.category,target.category,target.item_id,balance,n,u.name,u.user_id);
end $$;

create function public.ms_transfer(i public.stock_items, c text, w numeric, u public.profiles, d date, n text)
returns public.stock_items language plpgsql as $$
declare target public.stock_items; balance numeric;
begin
  perform public.ms_assert(c in ('main','end_cutting','under_over') and c<>i.category,'Choose a different category');
  perform public.ms_assert(w<>0,'Nothing to transfer (balance is 0)',400);
  target := public.ms_find(i.width,i.thickness,i.length,i.grade,c);
  balance := public.ms_inc(i.item_id,-w);
  perform public.ms_inc(target.item_id,w);
  perform public.ms_log(i,'transfer',w,balance,u,d,n,target);
  return target;
end $$;

-- One fixed-window counter shared by every serverless instance.
create function public.ms_rate_limit(p_key text, p_limit integer, p_seconds integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.rate_limits(key,hits,expires_at) values(p_key,1,now()+make_interval(secs=>p_seconds))
  on conflict(key) do update set hits=case when rate_limits.expires_at<=now() then 1 else rate_limits.hits+1 end,
    expires_at=case when rate_limits.expires_at<=now() then excluded.expires_at else rate_limits.expires_at end
  returning hits into n;
  -- Opportunistic expiry cleanup; counter keys cannot grow forever.
  delete from public.rate_limits where expires_at < now()-interval '1 day';
  return n<=p_limit;
end $$;

create function public.millstock_api(p_user_id uuid, p_session_id uuid, p_method text, p_path text,
  p_body jsonb default '{}', p_query jsonb default '{}', p_timezone text default 'Asia/Kolkata')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u public.profiles; staff public.profiles; i public.stock_items; target public.stock_items; tx public.transactions;
  id text; action text; typ text; g text; k text; c text; n text; sz text; w numeric; balance numeric; delta numeric;
  dims text[]; d date; row jsonb; out jsonb; skipped jsonb := '[]'; rows jsonb;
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
        select cat,coalesce(sum(s.weight_mt),0) mt,count(s.item_id) cnt from unnest(array['main','end_cutting','under_over']) cat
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
        (nullif(p_query->>'q','') is null or regexp_replace(upper(public.ms_size(s)||s.grade),'[^A-Z0-9.]','','g') like '%'||regexp_replace(upper(p_query->>'q'),'[^A-Z0-9.]','','g')||'%')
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
        if sz='' and c in ('end_cutting','under_over') then sz:='0x0'; if trim(g)='' then g:='MIXED'; end if; end if;
        dims:=regexp_match(sz,'^\s*(\d+(?:\.\d+)?)\s*[^\d.]+\s*(\d+(?:\.\d+)?)');
        perform public.ms_assert(dims is not null,'Size not readable (use e.g. 1250x8)');
        a:=dims[1]::numeric; b:=dims[2]::numeric; k:=regexp_replace(upper(g),'[^A-Z0-9]','','g');
        w:=public.ms_weight(row->'weight_mt',false); perform public.ms_assert(w>=0,'Opening weight cannot be negative');
        select exists(select 1 from public.stock_items where width=a and thickness=b and length is null and grade_key=k and category=c) into existed;
        i:=public.ms_find(a,b,null,g,c); delta:=w-i.weight_mt;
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
    perform public.ms_assert(u.role='admin' or jsonb_array_length(rows)=1,'Multi entry is for the owner only',403);
    d:=public.ms_date(p_body->>'date',p_timezone);
    for row in select value from jsonb_array_elements(rows) loop
      w:=public.ms_weight(row->'weight_mt');
      if nullif(row->>'item_id','') is not null then i:=public.ms_item(row->>'item_id');
      else
        dims:=regexp_match(coalesce(row->>'size',''),'^\s*(\d+(?:\.\d+)?)\s*[^\d.]+\s*(\d+(?:\.\d+)?)');
        perform public.ms_assert(dims is not null,'Size not readable (use e.g. 1250x8)');
        a:=dims[1]::numeric; b:=dims[2]::numeric;
        perform public.ms_assert(a>0 and b>0,'Dimensions must be positive');
        select exists(select 1 from public.stock_items where width=a and thickness=b and length is null and grade_key=regexp_replace(upper(row->>'grade'),'[^A-Z0-9]','','g') and category='main') into existed;
        i:=public.ms_find(a,b,null,row->>'grade','main'); if not existed then created:=created+1; end if;
      end if;
      balance:=public.ms_inc(i.item_id,case when typ='sale' then -w else w end);
      perform public.ms_log(i,typ,w,balance,u,d,p_body->>'note'); total:=total+w;
    end loop;
    return jsonb_build_object('count',jsonb_array_length(rows),'total_mt',total,'created_products',created);
  end if;

  if p_path='/stock/transfer-bulk' and p_method='POST' then
    perform public.ms_need(u,array['transfer']); c:=p_body->>'to_category';
    perform public.ms_assert(c in ('main','end_cutting','under_over'),'Unknown category');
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
    if action in ('production','purchase','sale','transfer') and p_method='POST' then
      perform public.ms_need(u,array[action]); d:=public.ms_date(p_body->>'date',p_timezone); n:=p_body->>'note';
      if action='transfer' then
        w:=case when p_body->>'weight_mt' is null then i.weight_mt else public.ms_weight(p_body->'weight_mt') end;
        target:=public.ms_transfer(i,p_body->>'to_category',w,u,d,n);
        return jsonb_build_object('item',to_jsonb(public.ms_item(id)),'transferred_mt',w,'transfer_item_id',target.item_id);
      end if;
      w:=public.ms_weight(p_body->'weight_mt');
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
    select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.txn_id),'[]') into rows from public.transactions t where
      (nullif(p_query->>'item_id','') is null or t.item_id=p_query->>'item_id' or t.to_item_id=p_query->>'item_id') and
      (p_path='/transactions/summary' or nullif(p_query->>'type','') is null or t.type=p_query->>'type') and
      (nullif(p_query->>'date_from','') is null or t.date>=(p_query->>'date_from')::date) and
      (nullif(p_query->>'date_to','') is null or t.date<=(p_query->>'date_to')::date) and
      (nullif(p_query->>'category','') is null or t.category=p_query->>'category') and
      (nullif(p_query->>'grade','') is null or t.grade_key=regexp_replace(upper(p_query->>'grade'),'[^A-Z0-9]','','g')) and
      (nullif(p_query->>'q','') is null or regexp_replace(upper(t.size_label),'[^A-Z0-9.]','','g') like regexp_replace(upper(p_query->>'q'),'[^A-Z0-9.]','','g')||'%');
    if p_path='/transactions' then
      return coalesce((select jsonb_agg(value) from (select value from jsonb_array_elements(rows) limit least(greatest(coalesce((p_query->>'limit')::integer,500),1),5000)) x),'[]');
    end if;
    out:='{}';
    foreach typ in array array['production','purchase','sale','transfer','opening'] loop
      select count(*),coalesce(sum((value->>'weight_mt')::numeric),0) into rn,total from jsonb_array_elements(rows) where value->>'type'=typ;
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
      i:=public.ms_item(tx.item_id); w:=public.ms_weight(p_body->'weight_mt',false);
      perform public.ms_assert(w<>0 and (w>0 or tx.type in ('transfer','opening')),'Weight must be positive'); delta:=w-tx.weight_mt;
      d:=case when p_body->>'date' is null then tx.date else public.ms_date(p_body->>'date',p_timezone) end;
    elsif p_method='DELETE' then delta:=-tx.weight_mt;
    else perform public.ms_assert(false,'Endpoint not found',404); end if;
    perform public.ms_inc(tx.item_id,case when tx.type in ('sale','transfer') then -delta else delta end);
    if tx.type='transfer' and tx.to_item_id is not null then perform public.ms_inc(tx.to_item_id,delta); end if;
    if p_method='DELETE' then delete from public.transactions where txn_id=id; return '{"ok":true}'; end if;
    update public.transactions set weight_mt=w,date=d,note=p_body->>'note',balance_after=balance_after+case when tx.type in ('sale','transfer') then -delta else delta end where txn_id=id returning * into tx;
    return to_jsonb(tx);
  end if;
  perform public.ms_assert(false,'Endpoint not found',404);
  return null;
end $$;

-- Default Postgres function grants are too broad for a server-only RPC.
do $$ declare f record;
begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and (p.proname like 'ms\_%' escape '\' or p.proname='millstock_api') loop
    execute format('revoke execute on function %s from public, anon, authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
commit;
