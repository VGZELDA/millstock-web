import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
const session='00000000-0000-4000-8000-000000000003', otherSession='00000000-0000-4000-8000-000000000004';
async function rpc(name:string,args:unknown[]) {
  const parameters=args.map((_,i)=>`$${i+1}`).join(',');
  return (await db.query<{result:any}>(`select ${name}(${parameters}) result`,args)).rows[0].result;
}
const job=(action:string,body:unknown={},user=owner,sid=session)=>rpc('millstock_photo_job',[user,sid,action,JSON.stringify(body)]);
const create=()=>job('create',{mime:'image/jpeg',image_base64:Buffer.from('photo').toString('base64')});
const status=(id:string,user=owner,sid=session)=>job('status',{job_id:id},user,sid);
const claim=(j:any,token=j.worker_token)=>rpc('ms_photo_claim',[j.job_id,token]);
const stored=async(id:string)=>(await db.query<any>('select * from photo_scan_jobs where job_id=$1',[id])).rows[0];
before(async()=>{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
  for(const file of ['001_millstock.sql','002_legacy_import.sql','003_history_date_order.sql','004_stock_merge.sql','005_bulk_entry_edit.sql','006_photo_scan_jobs.sql'])
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.exec(`insert into auth.users values('${owner}'),('${other}');
    insert into profiles(user_id,email,name,role,status,auth,perms) values
    ('${owner}','owner@example.com','Owner','admin','approved','email','{}'),
    ('${other}','other@example.com','Other','staff','approved','phone',array['opening_import']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${otherSession}','${other}');`);
});
after(async()=>{await db.close();});

test('photo jobs are owner-isolated, use private dispatch tokens and can only be claimed once',async()=>{
  const j=await create(); assert.equal(j.status,'queued'); assert.match(j.worker_token,/^[a-f0-9]{64}$/);
  const initial=await status(j.job_id);
  assert.ok(!JSON.stringify(initial).includes(j.worker_token)); assert.ok(!('image_base64' in initial));
  await assert.rejects(status(j.job_id,other,otherSession),/not found/);
  assert.equal(await claim(j,'wrong'),null);
  assert.equal((await claim(j)).image_base64,Buffer.from('photo').toString('base64'));
  assert.equal(await claim(j),null); assert.equal((await status(j.job_id)).status,'running');
  const result={type:'production',date:null,rows:[]};
  await rpc('ms_photo_finish',[j.job_id,'wrong',JSON.stringify(result),null]);
  assert.equal((await status(j.job_id)).status,'running');
  await rpc('ms_photo_finish',[j.job_id,j.worker_token,JSON.stringify(result),null]);
  assert.deepEqual((await status(j.job_id)).result,result);
  assert.equal((await stored(j.job_id)).image_base64,null); assert.equal((await stored(j.job_id)).worker_token,null);
  await rpc('ms_photo_finish',[j.job_id,j.worker_token,null,'duplicate']);
  assert.equal((await status(j.job_id)).status,'succeeded');
});

test('failed jobs, stalled workers and expired jobs clear temporary images',async()=>{
  const failed=await create(); await claim(failed);
  await rpc('ms_photo_finish',[failed.job_id,failed.worker_token,null,'Readable error']);
  assert.equal((await status(failed.job_id)).detail,'Readable error'); assert.equal((await stored(failed.job_id)).image_base64,null);
  const queued=await create(); await db.query("update photo_scan_jobs set created_at=now()-interval '2 minutes' where job_id=$1",[queued.job_id]);
  assert.equal((await status(queued.job_id)).status,'failed'); assert.equal((await stored(queued.job_id)).image_base64,null);
  const running=await create(); await claim(running);
  await db.query("update photo_scan_jobs set started_at=now()-interval '5 minutes' where job_id=$1",[running.job_id]);
  assert.equal((await status(running.job_id)).status,'failed');
  const expired=await create(); await db.query("update photo_scan_jobs set expires_at=now()-interval '1 second' where job_id=$1",[expired.job_id]);
  await rpc('ms_photo_cleanup',[]); assert.equal(await stored(expired.job_id),undefined);
});

test('job creation/polling require current permission and session, and revocation prevents worker processing',async()=>{
  await db.exec(`update profiles set perms='{}' where user_id='${other}'`);
  await assert.rejects(job('create',{mime:'image/jpeg',image_base64:'abcd'},other,otherSession),/permission/);
  await assert.rejects(job('create',{},owner,otherSession),/Session revoked/);
  await db.exec(`update profiles set perms=array['opening_import'] where user_id='${other}'`);
  const j=await job('create',{mime:'image/jpeg',image_base64:'abcd'},other,otherSession);
  await db.exec(`update profiles set must_change_password=true where user_id='${other}'`);
  await assert.rejects(status(j.job_id,other,otherSession),/temporary password/);
  assert.equal(await claim(j),null); assert.equal((await stored(j.job_id)).status,'failed');
  assert.equal((await stored(j.job_id)).image_base64,null);
  await db.exec(`update profiles set must_change_password=false where user_id='${other}'`);
});

test('photo job limits and direct browser database access are enforced',async()=>{
  await assert.rejects(job('create',{mime:'text/plain',image_base64:'abcd'}),/JPEG/);
  await db.exec("delete from rate_limits where key like 'photo:%'");
  for(let i=0;i<30;i++) await create();
  await assert.rejects(create(),/scan limit/);
  for(const role of ['anon','authenticated']) {
    const rights=(await db.query<any>("select has_table_privilege($1,'photo_scan_jobs','select') data,has_function_privilege($1,'millstock_photo_job(uuid,uuid,text,jsonb)','execute') api,has_function_privilege($1,'ms_photo_claim(uuid,text)','execute') worker,has_function_privilege($1,'ms_photo_finish(uuid,text,jsonb,text)','execute') finish",[role])).rows[0];
    assert.deepEqual(rights,{data:false,api:false,worker:false,finish:false});
  }
});
