-- Run after 001–005. Temporary private photo jobs; no stock/history changes.
begin;
create table public.photo_scan_jobs (
  job_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  session_id uuid not null,
  worker_token text,
  status text not null default 'queued' check(status in ('queued','running','succeeded','failed')),
  mime text not null,
  image_base64 text,
  result jsonb,
  error_text text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  expires_at timestamptz not null default (now()+interval '10 minutes')
);
create index on public.photo_scan_jobs(expires_at);
alter table public.photo_scan_jobs enable row level security;
revoke all on public.photo_scan_jobs from public,anon,authenticated;
grant all on public.photo_scan_jobs to service_role;

create function public.ms_photo_cleanup() returns void language sql security definer set search_path=public as $$
  delete from public.photo_scan_jobs where expires_at<=now();
$$;

create function public.millstock_photo_job(p_user_id uuid,p_session_id uuid,p_action text,p_body jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=public as $$
declare u public.profiles; j public.photo_scan_jobs; token text;
begin
  select * into u from public.profiles where user_id=p_user_id and status='approved';
  perform public.ms_assert(found,'Access removed or awaiting approval',401);
  perform public.ms_assert(exists(select 1 from public.app_sessions where session_id=p_session_id and user_id=u.user_id),'Session revoked. Sign in again.',401);
  perform public.ms_assert(not u.must_change_password,'Change your temporary password before continuing.',403);
  perform public.ms_need(u,array['opening_import']);
  perform public.ms_photo_cleanup();
  if p_action='create' then
    perform public.ms_assert(p_body->>'mime' in ('image/jpeg','image/png','image/webp'),'Upload a JPEG, PNG or WEBP photo');
    perform public.ms_assert(jsonb_typeof(p_body->'image_base64')='string' and length(p_body->>'image_base64') between 4 and 5592408,'Upload a photo smaller than 4 MB');
    perform public.ms_assert(public.ms_rate_limit('photo:'||u.user_id::text,30,3600),'Photo scan limit reached. Wait before trying again.',429);
    token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
    insert into public.photo_scan_jobs(user_id,session_id,worker_token,mime,image_base64)
      values(u.user_id,p_session_id,token,p_body->>'mime',p_body->>'image_base64') returning * into j;
    return jsonb_build_object('job_id',j.job_id,'worker_token',token,'status',j.status);
  end if;
  perform public.ms_assert(p_action='status','Invalid photo job action');
  select * into j from public.photo_scan_jobs where job_id=(p_body->>'job_id')::uuid and user_id=u.user_id for update;
  perform public.ms_assert(found,'Photo scan expired or was not found. Upload the photo again.',404);
  if (j.status='queued' and j.created_at<now()-interval '1 minute') or
     (j.status='running' and j.started_at<now()-interval '4 minutes') then
    update public.photo_scan_jobs set status='failed',error_text='The photo worker did not finish. Try scanning again; if this repeats, check the photo-scan-background function logs.',
      image_base64=null,worker_token=null where job_id=j.job_id returning * into j;
  end if;
  return jsonb_build_object('job_id',j.job_id,'status',j.status,'result',j.result,'detail',j.error_text);
end $$;

-- Only the server-generated, unguessable dispatch token can claim/finish a job.
-- Duplicate Netlify invocations cannot call Gemini twice for the same job.
create function public.ms_photo_claim(p_job_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare j public.photo_scan_jobs;
begin
  perform public.ms_photo_cleanup();
  select * into j from public.photo_scan_jobs where job_id=p_job_id and worker_token=p_token and status='queued' for update;
  if not found then return null; end if;
  if not exists(select 1 from public.profiles u join public.app_sessions s on s.user_id=u.user_id
    where u.user_id=j.user_id and u.status='approved' and not u.must_change_password
    and (u.role='admin' or 'opening_import'=any(u.perms)) and s.session_id=j.session_id) then
    update public.photo_scan_jobs set status='failed',error_text='Access changed. Sign in again before scanning.',image_base64=null,worker_token=null where job_id=j.job_id;
    return null;
  end if;
  update public.photo_scan_jobs set status='running',started_at=now() where job_id=j.job_id;
  return jsonb_build_object('image_base64',j.image_base64,'mime',j.mime,'grades',
    coalesce((select jsonb_agg(grade) from (select distinct grade from public.stock_items order by grade limit 200) g),'[]'));
end $$;

create function public.ms_photo_finish(p_job_id uuid,p_token text,p_result jsonb default null,p_error text default null)
returns void language sql security definer set search_path=public as $$
  update public.photo_scan_jobs set status=case when p_error is null then 'succeeded' else 'failed' end,
    result=p_result,error_text=p_error,image_base64=null,worker_token=null
    where job_id=p_job_id and worker_token=p_token and status in ('queued','running') and expires_at>now();
$$;
revoke execute on function public.ms_photo_cleanup() from public,anon,authenticated;
revoke execute on function public.millstock_photo_job(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke execute on function public.ms_photo_claim(uuid,text) from public,anon,authenticated;
revoke execute on function public.ms_photo_finish(uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ms_photo_cleanup() to service_role;
grant execute on function public.millstock_photo_job(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.ms_photo_claim(uuid,text) to service_role;
grant execute on function public.ms_photo_finish(uuid,text,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;
