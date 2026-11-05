import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001',staff='00000000-0000-4000-8000-000000000002';
const session='00000000-0000-4000-8000-000000000003',staffSession='00000000-0000-4000-8000-000000000004';
const migration=()=>readFile(new URL('../../supabase/migrations/007_staff_multi_entry.sql',import.meta.url),'utf8');
async function api(method:string,path:string,body:unknown={},user=owner,sid=session) {
  return (await db.query<{result:any}>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb) result',[user,sid,method,path,JSON.stringify(body)])).rows[0].result;
}
const rows=[{size:'910x8',grade:'STAFF',weight_mt:1.125},{size:'920x8',grade:'STAFF',weight_mt:2.25}];
const batch=(type:string,entries=rows)=>api('POST','/entries/bulk',{type,date:'2026-11-05',note:'Operator batch',rows:entries},staff,staffSession);
const snapshot=async()=>(await db.query<any>(`select
  coalesce((select jsonb_agg(to_jsonb(s) order by item_id) from stock_items s),'[]') stock,
  coalesce((select jsonb_agg(to_jsonb(t) order by txn_id) from transactions t),'[]') history`)).rows[0];
before(async()=>{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
  for(const file of ['001_millstock.sql','002_legacy_import.sql','003_history_date_order.sql','004_stock_merge.sql','005_bulk_entry_edit.sql','006_photo_scan_jobs.sql'])
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.exec(`insert into auth.users values('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,role,status,auth,perms) values('${staff}','staff@example.com','Operator','staff','approved','phone',array['production']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async()=>{await db.close();});

test('upgrade removes the actual owner-only restriction without changing existing records or history order',async()=>{
  await api('POST','/entries/bulk',{type:'production',date:'2026-11-01',rows:[{size:'800x8',grade:'EXISTING',weight_mt:3}]});
  await api('POST','/entries/bulk',{type:'production',date:'2026-11-04',rows:[{size:'800x8',grade:'EXISTING',weight_mt:1}]});
  await assert.rejects(batch('production'),/owner only/);
  const before=await snapshot();
  await db.exec(await migration());
  assert.deepEqual(await snapshot(),before);
  const saved=await batch('production');assert.equal(saved.count,2);assert.equal(saved.total_mt,3.375);
  const entries=(await api('GET','/transactions')).filter((t:any)=>t.user_id===staff);
  assert.equal(entries.length,2);assert.ok(entries.every((t:any)=>t.user_name==='Operator' && t.date==='2026-11-05' && t.note==='Operator batch'));
  const expected=await snapshot();await db.exec(await migration());assert.deepEqual(await snapshot(),expected);
  const dates=(await api('GET','/transactions')).map((t:any)=>t.date);
  assert.deepEqual(dates,[...dates].sort().reverse());
  for(const role of ['anon','authenticated']) {
    assert.equal((await db.query<any>("select has_function_privilege($1,'millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)','execute') allowed",[role])).rows[0].allowed,false);
  }
});

test('each staff entry permission supports multiple rows, exact stock effects and atomic rollback without granting management rights',async()=>{
  for(const type of ['production','purchase','sale']) {
    await db.query('update profiles set perms=$1 where user_id=$2',[[type],staff]);
    const before=await api('GET','/stock');
    const saved=await batch(type);assert.equal(saved.count,2);
    const after=await api('GET','/stock');
    for(const row of rows) {
      const width=Number(row.size.split('x')[0]);
      const old=before.find((i:any)=>i.width===width).weight_mt;
      assert.equal(after.find((i:any)=>i.width===width).weight_mt,old+(type==='sale'?-row.weight_mt:row.weight_mt));
    }
    for(const denied of ['production','purchase','sale'].filter(t=>t!==type)) await assert.rejects(batch(denied),/permission/);
    const unchanged=await snapshot();
    await assert.rejects(batch(type,[rows[0],{size:'bad',grade:'STAFF',weight_mt:2}]),/Size not readable/);
    await assert.rejects(batch(type,Array.from({length:201},()=>rows[0])),/1–200/);
    await assert.rejects(api('GET','/stock',{},staff,staffSession),/permission/);
    await assert.rejects(api('GET','/admin/users',{},staff,staffSession),/Only the owner/);
    assert.deepEqual(await snapshot(),unchanged);
  }
  await db.exec(`update profiles set must_change_password=true where user_id='${staff}'`);
  await assert.rejects(batch('sale'),/temporary password/);
  await db.exec(`update profiles set must_change_password=false,status='removed' where user_id='${staff}'`);
  await assert.rejects(batch('sale'),/Access removed/);
  await db.exec(`update profiles set status='approved' where user_id='${staff}';delete from app_sessions where user_id='${staff}';`);
  await assert.rejects(batch('sale'),/Session revoked/);
});
