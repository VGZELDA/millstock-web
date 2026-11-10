import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001',staff='00000000-0000-4000-8000-000000000002';
const session='00000000-0000-4000-8000-000000000003',staffSession='00000000-0000-4000-8000-000000000004';
let sequence=0;
async function api(method:string,path:string,body:unknown={},user=owner,sid=session) {
  return (await db.query<{result:any}>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb) result',[user,sid,method,path,JSON.stringify(body)])).rows[0].result;
}
const snapshot=async()=>(await db.query<any>(`select
  coalesce((select jsonb_agg(to_jsonb(s) order by item_id) from stock_items s),'[]') stock,
  coalesce((select jsonb_agg(to_jsonb(t) order by txn_id) from transactions t),'[]') history`)).rows[0];
async function item(category='main') {
  return api('POST','/stock',{width:1000+(++sequence),thickness:8,grade:'EN-31',category,initial_weight_mt:20});
}
const date='2026-11-10';
const request=(it:any,type='production',weight=1.25)=>({type,date,rows:[{item_id:it.item_id,weight_mt:weight}]});
const confirm=(body:any,warning:any,choices:Record<string,string>)=>({...body,duplicate_review:{token:warning.review.token,decisions:choices}});
before(async()=>{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
  for(const file of ['001_millstock.sql','002_legacy_import.sql','003_history_date_order.sql','004_stock_merge.sql','005_bulk_entry_edit.sql','006_photo_scan_jobs.sql','007_staff_multi_entry.sql','008_duplicate_entry_review.sql'])
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.exec(`insert into auth.users values('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,role,status,auth,perms) values('${staff}','staff@example.com','Staff','staff','approved','phone',array['production']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async()=>{await db.close();});

test('duplicate warnings perform no writes, ignoring note and entering user',async()=>{
  const it=await item(),body={...request(it),note:'Original note'};
  assert.equal((await api('POST','/entries/bulk',body)).count,1);
  const before=await snapshot();
  const changed={...body,note:'Different note',rows:[{size:'9999x4',grade:'NEW',weight_mt:2},...body.rows]};
  const warning=await api('POST','/entries/bulk',changed,staff,staffSession);
  assert.equal(warning.duplicate_review_required,true);assert.equal(warning.review.duplicates.length,1);
  assert.equal(warning.review.duplicates[0].row_index,1);assert.equal(warning.review.duplicates[0].existing_count,1);
  assert.deepEqual(await snapshot(),before);
  const result=await api('POST','/entries/bulk',confirm(changed,warning,{'1':'discard'}),staff,staffSession);
  assert.equal(result.count,1);assert.equal(result.discarded,1);assert.equal(result.created_products,1);
});

test('Keep saves another exact quantity; Discard changes no stock or history; stale confirmations cannot save twice',async()=>{
  const it=await item(),body=request(it);await api('POST','/entries/bulk',body);
  const warning=await api('POST','/entries/bulk',body),before=await snapshot();
  const skipped=await api('POST','/entries/bulk',confirm(body,warning,{'0':'discard'}));
  assert.equal(skipped.count,0);assert.equal(skipped.discarded,1);assert.deepEqual(await snapshot(),before);
  const confirmation=confirm(body,warning,{'0':'keep'});
  assert.equal((await api('POST','/entries/bulk',confirmation)).count,1);
  assert.equal((await api('GET',`/stock/${it.item_id}`)).weight_mt,22.5);
  const after=await snapshot();const repeated=await api('POST','/entries/bulk',confirmation);
  assert.equal(repeated.duplicate_review_required,true);assert.equal(repeated.review.changed,true);assert.deepEqual(await snapshot(),after);
});

test('in-batch checks normalize typed dimensions and grades, flag later repeated rows and allow individual decisions',async()=>{
  const body={type:'purchase',date,rows:[
    {size:'7777x8',grade:'en-31',weight_mt:2},
    {size:'7777.0 x 8.00',grade:'EN 31',weight_mt:2.000},
    {size:'7777x8',grade:'EN31',weight_mt:2},
  ]};
  const before=await snapshot(),warning=await api('POST','/entries/bulk',body);
  assert.deepEqual(warning.review.duplicates.map((d:any)=>d.row_index),[1,2]);
  assert.deepEqual(warning.review.duplicates[1].previous_rows,[0,1]);
  assert.deepEqual(await snapshot(),before);
  const result=await api('POST','/entries/bulk',confirm(body,warning,{'1':'discard','2':'keep'}));
  assert.equal(result.count,2);assert.equal(result.total_mt,4);assert.equal(result.created_products,1);
});

test('matching requires the same date, type, item/category and rounded weight',async()=>{
  const it=await item(),other=await item('end_cutting'),body=request(it);await api('POST','/entries/bulk',body);
  for(const changed of [{...body,date:'2026-11-09'},{...body,type:'purchase'},{...body,rows:[{item_id:it.item_id,weight_mt:1.251}]},request(other)])
    assert.equal((await api('POST','/entries/bulk',changed)).count,1);
  const normalized={type:'production',date,rows:[{size:`${it.width}.0x8.00`,grade:'en31',weight_mt:1.2504}]};
  assert.equal((await api('POST','/entries/bulk',normalized)).duplicate_review_required,true);
});

test('single item entry supports duplicate review; discarding a sale also skips its remainder transfer',async()=>{
  const it=await item(),path=`/stock/${it.item_id}/sale`,body={date,weight_mt:2,note:'Sale'};
  await api('POST',path,body);
  const second={...body,transfer_to:'end_cutting'},warning=await api('POST',path,second),before=await snapshot();
  assert.equal(warning.review.duplicates[0].existing_count,1);
  assert.deepEqual(await api('POST',path,confirm(second,warning,{'0':'discard'})),{discarded:true});
  assert.deepEqual(await snapshot(),before);
  const saved=await api('POST',path,confirm(second,warning,{'0':'keep'}));
  assert.equal(saved.transferred_mt,16);assert.equal(saved.item.weight_mt,0);
  const prodPath=`/stock/${it.item_id}/production`,production={date,weight_mt:3};
  await api('POST',prodPath,production);assert.equal((await api('POST',prodPath,production)).duplicate_review_required,true);
});

test('duplicate identity follows recorded dimensions/grade/category after product recreation or a merge',async()=>{
  const original=await item(),body=request(original);await api('POST','/entries/bulk',body);
  await api('DELETE',`/stock/${original.item_id}`);
  const recreated=await api('POST','/stock',{width:original.width,thickness:8,grade:'EN31',initial_weight_mt:0});
  assert.notEqual(recreated.item_id,original.item_id);
  assert.equal((await api('POST','/entries/bulk',request(recreated))).duplicate_review_required,true);
  const source=await item();await api('POST','/entries/bulk',request(source));
  const target=await api('POST','/stock',{width:8900,thickness:8,grade:'E250',initial_weight_mt:5});
  const current=await api('GET',`/stock/${source.item_id}`);
  await db.query('select millstock_merge($1::uuid,$2::uuid,$3::jsonb)',[owner,session,JSON.stringify({item_ids:[source.item_id,target.item_id],target_item_id:target.item_id,expected_updated_at:{[source.item_id]:current.updated_at,[target.item_id]:target.updated_at}})]);
  assert.equal((await api('POST','/entries/bulk',request(target))).count,1);
});

test('changed payloads or newly matching saved entries require a new review before confirmation',async()=>{
  const it=await item(),body=request(it);await api('POST','/entries/bulk',body);
  const warning=await api('POST','/entries/bulk',body);
  // Another user intentionally keeps a duplicate while the first review is open.
  await api('POST','/entries/bulk',confirm(body,warning,{'0':'keep'}),staff,staffSession);
  const before=await snapshot(),changed=await api('POST','/entries/bulk',confirm(body,warning,{'0':'keep'}));
  assert.equal(changed.duplicate_review_required,true);assert.equal(changed.review.duplicates[0].existing_count,2);
  assert.deepEqual(await snapshot(),before);
  const changedNote=await api('POST','/entries/bulk',confirm({...body,note:'Changed after review'},changed,{'0':'keep'}));
  assert.equal(changedNote.duplicate_review_required,true);
});

test('missing/invalid choices, invalid rows and revoked permissions cannot partially save',async()=>{
  const it=await item(),body=request(it);await api('POST','/entries/bulk',body);const warning=await api('POST','/entries/bulk',body);
  const before=await snapshot();
  for(const choices of [{},{'0':'yes'},{'0':'keep','1':'discard'}] as Record<string,string>[])
    await assert.rejects(api('POST','/entries/bulk',confirm(body,warning,choices)),/Choose Keep or Discard/);
  await assert.rejects(api('POST','/entries/bulk',{...body,rows:[...body.rows,{size:'bad',grade:'X',weight_mt:1}]}),/Size not readable/);
  await assert.rejects(api('POST','/entries/bulk',{...body,type:'sale'},staff,staffSession),/permission/);
  await db.exec(`update profiles set must_change_password=true where user_id='${staff}'`);
  await assert.rejects(api('POST','/entries/bulk',confirm(body,warning,{'0':'keep'}),staff,staffSession),/temporary password/);
  await db.exec(`update profiles set must_change_password=false where user_id='${staff}'`);
  assert.deepEqual(await snapshot(),before);
});

test('migration reruns preserve records and browser roles cannot bypass guarded entry saves',async()=>{
  const before=await snapshot();await db.exec(await readFile(new URL('../../supabase/migrations/008_duplicate_entry_review.sql',import.meta.url),'utf8'));
  assert.deepEqual(await snapshot(),before);
  for(const role of ['anon','authenticated']) {
    const result=(await db.query<any>("select has_function_privilege($1,'millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)','execute') api,has_function_privilege($1,'ms_review_new_entries(text,date,jsonb,jsonb)','execute') helper",[role])).rows[0];
    assert.deepEqual(result,{api:false,helper:false});
  }
});
