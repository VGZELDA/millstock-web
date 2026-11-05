import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const session = '00000000-0000-4000-8000-000000000003';
const staffSession = '00000000-0000-4000-8000-000000000004';
async function api(method:string,path:string,body:unknown={},query:unknown={},user=owner,sid=session) {
  const result=await db.query<{result:any}>(`select public.millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb,'Asia/Kolkata') result`,[user,sid,method,path,JSON.stringify(body),JSON.stringify(query)]);
  return result.rows[0].result;
}
before(async()=>{
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);`);
  await db.exec(await readFile(new URL('../../supabase/migrations/001_millstock.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/003_history_date_order.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/007_staff_multi_entry.sql',import.meta.url),'utf8'));
  await db.exec(`insert into auth.users values ('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,phone,role,status,auth,perms) values('${staff}','staff@example.com','Operator','9876543210','staff','approved','phone',array['production']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async()=>{await db.close();});

test('atomic stock lifecycle: create, production, purchase, negative sale, transfer, amend and delete',async()=>{
  let item=await api('POST','/stock',{width:1250,thickness:8,grade:'EN-31',initial_weight_mt:10});
  const id=item.item_id;
  item=await api('POST',`/stock/${id}/production`,{weight_mt:2.125,date:'2026-11-02'}); assert.equal(item.weight_mt,12.125);
  item=await api('POST',`/stock/${id}/purchase`,{weight_mt:1}); assert.equal(item.weight_mt,13.125);
  const sale=await api('POST',`/stock/${id}/sale`,{weight_mt:15,transfer_to:'end_cutting'});
  assert.equal(sale.item.weight_mt,0); assert.equal(sale.transferred_mt,-1.875);
  const target=await api('GET',`/stock/${sale.transfer_item_id}`); assert.equal(target.weight_mt,-1.875);
  const txs=await api('GET','/transactions',{}, {item_id:id});
  const production=txs.find((t:any)=>t.type==='production');
  await api('PUT',`/transactions/${production.txn_id}`,{weight_mt:3.125,date:'2026-11-01',note:'Corrected'});
  assert.equal((await api('GET',`/stock/${id}`)).weight_mt,1);
  await api('DELETE',`/transactions/${production.txn_id}`);
  assert.equal((await api('GET',`/stock/${id}`)).weight_mt,-2.125);
});

test('grade identity is normalized and duplicate products are refused',async()=>{
  await assert.rejects(api('POST','/stock',{width:1250,thickness:8,grade:'en 31'}),/already exists/);
  const rows=await api('GET','/stock',{}, {grade:'en.31'}); assert.equal(rows.length,2);
});

test('a bad row rolls back the whole multi-entry request',async()=>{
  const count=(await api('GET','/stock')).length;
  await assert.rejects(api('POST','/entries/bulk',{type:'production',rows:[{size:'100x5',grade:'NEW',weight_mt:7},{size:'bad',grade:'NEW',weight_mt:1}]}),/Size not readable/);
  assert.equal((await api('GET','/stock')).length,count);
  assert.equal((await api('GET','/transactions',{}, {grade:'NEW'})).length,0);
});

test('opening import replaces balances, accepts mixed totals, reports invalid rows',async()=>{
  const result=await api('POST','/stock/import-rows',{rows:[
    {size:'1250x8',grade:'EN31',weight_mt:9,category:'main'},
    {size:'',grade:'',weight_mt:4.5,category:'under_over'},
    {size:'bad',grade:'X',weight_mt:2,category:'main'},
  ]});
  assert.equal(result.updated,1); assert.equal(result.created,1); assert.equal(result.skipped[0].row,3);
  const mixed=await api('GET','/stock',{}, {category:'under_over'}); assert.equal(mixed[0].weight_mt,4.5);
  assert.equal(mixed[0].grade,'MIXED');
});

test('server permits staff multi entry for granted types while enforcing other permissions and password change',async()=>{
  await assert.rejects(api('GET','/stock',{}, {},staff,staffSession),/permission/);
  const catalog=await api('GET','/catalog',{}, {},staff,staffSession); assert.ok(catalog.length>0);
  const batch={type:'production',rows:[{size:'100x5',grade:'X',weight_mt:1},{size:'100x6',grade:'X',weight_mt:1}]};
  assert.equal((await api('POST','/entries/bulk',batch,{},staff,staffSession)).count,2);
  await assert.rejects(api('POST','/entries/bulk',{...batch,type:'purchase'},{},staff,staffSession),/permission/);
  await assert.rejects(api('POST','/entries/bulk',{...batch,type:'sale'},{},staff,staffSession),/permission/);
  await api('POST','/entries/bulk',{type:'production',rows:[{size:'100x5',grade:'X',weight_mt:1}]},{},staff,staffSession);
  await db.exec(`update profiles set must_change_password=true where user_id='${staff}'`);
  assert.equal((await api('GET','/auth/me',{}, {},staff,staffSession)).must_change_password,true);
  await assert.rejects(api('GET','/catalog',{}, {},staff,staffSession),/Change your temporary password/);
  await db.exec(`update profiles set must_change_password=false where user_id='${staff}'`);
});

test('owner permission edits close dependencies and revocation blocks existing sessions',async()=>{
  const updated=await api('PUT',`/admin/users/${staff}/perms`,{perms:['txn_edit','export_pdf']});
  assert.ok(updated.perms.includes('view_history')); assert.ok(updated.perms.includes('view_stock'));
  await api('POST',`/admin/users/${staff}/remove`);
  await assert.rejects(api('GET','/auth/me',{}, {},staff,staffSession),/Access removed/);
});

test('invalid dates and zero-rounded weights cannot create stock movements',async()=>{
  const item=(await api('GET','/stock'))[0]; const before=item.weight_mt;
  await assert.rejects(api('POST',`/stock/${item.item_id}/production`,{weight_mt:1,date:'2026-02-30'}),/real calendar/);
  await assert.rejects(api('POST',`/stock/${item.item_id}/production`,{weight_mt:0.00001}),/positive/);
  assert.equal((await api('GET',`/stock/${item.item_id}`)).weight_mt,before);
});

test('history summaries match filters and orphan entries can be deleted',async()=>{
  const summary=await api('GET','/transactions/summary',{}, {grade:'EN31'});
  const rows=await api('GET','/transactions',{}, {grade:'EN31'});
  assert.equal(summary.all.count,rows.length);
  const disposable=await api('POST','/stock',{width:999,thickness:9,grade:'DELETE',initial_weight_mt:2});
  const [txn]=await api('GET','/transactions',{}, {item_id:disposable.item_id});
  await api('DELETE',`/stock/${disposable.item_id}`);
  await api('DELETE',`/transactions/${txn.txn_id}`);
  assert.equal((await api('GET','/transactions',{}, {item_id:disposable.item_id})).length,0);
});

test('anonymous browser role cannot read tables or execute privileged RPCs',async()=>{
  for(const role of ['anon','authenticated']) {
    const {rows:[result]}=await db.query<{tables:boolean;rpc:boolean}>(`select has_table_privilege($1,'public.stock_items','select') tables, has_function_privilege($1,'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)','execute') rpc`,[role]);
    assert.equal(result.tables,false); assert.equal(result.rpc,false);
  }
});

test('shared rate limits persist across requests',async()=>{
  const call=async()=> (await db.query<{ok:boolean}>("select ms_rate_limit('test',2,900) ok")).rows[0].ok;
  assert.equal(await call(),true); assert.equal(await call(),true); assert.equal(await call(),false);
});
