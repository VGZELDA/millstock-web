import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
// @ts-expect-error Migration helper is a plain JavaScript CLI module.
import { prepareLegacy } from "../../scripts/legacy-data.mjs";

function backup() {
  const base={width:1250,thickness:8,length:null,category:'main',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'};
  return {format:'millstock-mongo-v1',stock_items:[{...base,item_id:'old1',grade:'EN-31',weight_mt:1.125},{...base,item_id:'old2',grade:'en 31',weight_mt:2.001}],
    transactions:[{txn_id:'oldtxn',item_id:'old2',type:'production',weight_mt:2.001,date:'2026-01-01',size_label:'1250 x 8 mm',grade:'en 31',category:'main',balance_after:2.001,user_name:'Original Operator',user_id:'legacy-user',created_at:'2026-01-01T00:00:00Z'}],totals:{main:3.126,end_cutting:0,under_over:0}};
}
test('legacy normalization merges equivalent grades without losing balances or transaction references',()=>{
  const result=prepareLegacy(backup());
  assert.equal(result.stock_items.length,1); assert.equal(result.stock_items[0].weight_mt,3.126);
  assert.equal(result.transactions[0].item_id,'old1'); assert.equal(result.transactions[0].legacy_user_id,'legacy-user');
  const broken=backup(); broken.totals.main=99;
  assert.throws(()=>prepareLegacy(broken),/total mismatch/);
});
test('legacy import is atomic, verifies totals and refuses a second import',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
    for(const name of ['001_millstock.sql','002_legacy_import.sql','003_history_date_order.sql','004_stock_merge.sql']) await db.exec(await readFile(new URL(`../../supabase/migrations/${name}`,import.meta.url),'utf8'));
    const prepared=prepareLegacy(backup()); const broken=structuredClone(prepared); broken.report.totals.main=99;
    await assert.rejects(db.query('select millstock_import_legacy($1::jsonb)',[JSON.stringify(broken)]),/totals do not match/);
    assert.equal((await db.query<{n:number}>('select count(*)::int n from stock_items')).rows[0].n,0);
    await db.query('select millstock_import_legacy($1::jsonb)',[JSON.stringify(prepared)]);
    const [entry]=(await db.query<{user_name:string;legacy_user_id:string}>('select user_name,legacy_user_id from transactions')).rows;
    assert.equal(entry.user_name,'Original Operator'); assert.equal(entry.legacy_user_id,'legacy-user');
    await assert.rejects(db.query('select millstock_import_legacy($1::jsonb)',[JSON.stringify(prepared)]),/empty stock/);
  } finally { await db.close(); }
});
