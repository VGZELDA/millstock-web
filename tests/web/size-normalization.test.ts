import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile,readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { canonicalSize,parseSize,sizeSearchKey,dimensionKey,sameSize } from '../../frontend/src/utils/size.js';
import { parseImport } from '../../netlify/lib/spreadsheets.js';

const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001',session='00000000-0000-4000-8000-000000000002';
async function api(method:string,path:string,body:unknown={},query:unknown={}) {
  return (await db.query<{result:any}>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) result',[owner,session,method,path,JSON.stringify(body),JSON.stringify(query)])).rows[0].result;
}
before(async()=>{
  await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);');
  const folder=new URL('../../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(folder)).filter(n=>/^\d+.*\.sql$/.test(n)).sort()) await db.exec(await readFile(new URL(file,folder),'utf8'));
  await db.exec(`insert into auth.users values('${owner}');insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');insert into app_sessions(session_id,user_id) values('${session}','${owner}');`);
});
after(async()=>{await db.close();});

test('size parser accepts separator variants and spaces, preserving order, decimals and optional length',()=>{
  for(const sep of ['x','X','-','/','*','×','—','#',':',' ',' -- / ']) {
    const text=`001250.500${sep}008.50${sep}06000.0 mm`;
    assert.deepEqual(parseSize(text),{width:1250.5,thickness:8.5,length:6000});
    assert.equal(canonicalSize(text),'1250.5x8.5x6000');
  }
  assert.equal(canonicalSize('1-2'),'1x2');assert.equal(canonicalSize('2-1'),'2x1');
  for(const bad of ['12508','1x','1x2x3x4','-1x2','0x2','2x0','1.2','EN31','1250x8oops']) assert.equal(parseSize(bad),null,bad);
  assert.equal(dimensionKey({width:1250,thickness:8,length:6000}),'1250x8x6000');
  assert.equal(sameSize({width:1250,thickness:8,length:6000},{width:1250,thickness:8,length:null}),false);
});

test('SQL and browser search keys agree for alternate separators, partial input, decimals and text queries',async()=>{
  for(const text of ['1250-8','1250 8','001250.50 / 08.500 / 6000 mm','1250-','1250.','EN-31','Mixed sizes','  ','1250x8x6000']) {
    const actual=(await db.query<any>('select ms_size_key($1) result',[text])).rows[0].result;
    assert.equal(actual,sizeSearchKey(text),text);
  }
});

test('Stock and History searches find the same entries for all size separator variants',async()=>{
  const it=await api('POST','/stock',{width:1250.5,thickness:8.5,grade:'SEARCH',initial_weight_mt:5});
  await api('POST','/entries/bulk',{type:'production',date:'2026-11-10',rows:[{size:'1250.5 / 8.5',grade:'SEARCH',weight_mt:1.25}]});
  await db.query("update transactions set size_label='1250.500-8.50 mm' where item_id=$1",[it.item_id]);
  for(const q of ['1250.5x8.5','1250.5-8.5','1250.5 / 8.5','1250.5 8.5','001250.500*08.50']) {
    assert.deepEqual((await api('GET','/stock',{}, {q})).map((i:any)=>i.item_id),[it.item_id]);
    const history=await api('GET','/transactions',{}, {q});assert.equal(history.length,2,q);
    assert.ok(history.every((t:any)=>t.item_id===it.item_id));
  }
  assert.equal((await api('GET','/stock',{}, {q:'SEARCH'})).length,1);
  assert.equal((await api('GET','/stock',{}, {q:'8.5x1250.5'})).length,0);
});

test('entry creation and duplicate review retain length and number order',async()=>{
  const body={type:'purchase',date:'2026-11-10',rows:[{size:'1200*6*6000',grade:'LENGTH',weight_mt:2}]};
  assert.equal((await api('POST','/entries/bulk',body)).created_products,1);
  const warning=await api('POST','/entries/bulk',{...body,rows:[{...body.rows[0],size:'1200-6-6000'}]});
  assert.equal(warning.duplicate_review_required,true);assert.equal(warning.review.duplicates[0].existing_count,1);
  assert.match(warning.review.duplicates[0].size_label,/6000/);
  const result=await api('POST','/entries/bulk',{...body,rows:['1200x6','1200 6 5000','6/1200/6000'].map(size=>({size,grade:'LENGTH',weight_mt:1}))});
  assert.equal(result.count,3);assert.equal(result.created_products,3);
  const stock=await api('GET','/stock',{}, {grade:'LENGTH'});
  assert.deepEqual(stock.map((i:any)=>[i.width,i.thickness,i.length]).sort(),[[1200,6,null],[1200,6,5000],[1200,6,6000],[6,1200,6000]].sort());
  assert.equal((await api('GET','/stock',{}, {q:'1200-6-6000',grade:'LENGTH'})).length,1);
});

test('file/opening import normalizes separators and updates the correct length without dropping mixed-size support',async()=>{
  const rows=await parseImport(new File(['Size,Grade,Weight,Category\n1400 / 8 / 6000,IMPORTSIZE,7,Main'],'sizes.csv'));
  assert.equal(rows[0].size,'1400x8x6000');
  assert.equal((await api('POST','/stock/import-rows',{rows})).created,1);
  const result=await api('POST','/stock/import-rows',{rows:[{...rows[0],size:'1400-8-6000',weight_mt:9},{...rows[0],size:'1400 8',weight_mt:3},{size:'',grade:'',category:'under_over',weight_mt:4}]});
  assert.equal(result.updated,1);assert.equal(result.created,2);assert.deepEqual(result.skipped,[]);
  const stock=await api('GET','/stock',{}, {grade:'IMPORTSIZE'});
  assert.equal(stock.find((i:any)=>i.length===6000).weight_mt,9);
  assert.equal(stock.find((i:any)=>i.length===null).weight_mt,3);
});

test('Miss Roll imports as a distinct mixed-size total and contributes to total stock', async () => {
  const before = await api('GET', '/stock/summary');
  const [row] = await parseImport(new File(['Size,Grade,Weight,Category\n,,2.500,Miss Roll'], 'miss-roll.csv'));
  assert.equal(row.category, 'miss_roll');
  assert.deepEqual(await api('POST', '/stock/import-rows', { rows: [row] }), { created: 1, updated: 0, skipped: [] });
  assert.deepEqual(await api('POST', '/stock/import-rows', { rows: [{ ...row, weight_mt: 4 }] }), { created: 0, updated: 1, skipped: [] });
  const stock = await api('GET', '/stock', {}, { category: 'miss_roll' });
  assert.equal(stock.length, 1);
  assert.deepEqual([stock[0].width, stock[0].thickness, stock[0].grade, stock[0].weight_mt], [0, 0, 'MIXED', 4]);
  const after = await api('GET', '/stock/summary');
  assert.deepEqual(after.totals, { ...before.totals, miss_roll: 4 });
  assert.equal(after.grand_total, before.grand_total + 4);
  const history = await api('GET', '/transactions', {}, { category: 'miss_roll' });
  assert.equal(history.length, 2);
  assert.ok(history.every((entry: { type: string }) => entry.type === 'opening'));
});

test('bulk entries retain their own notes through duplicate review and support older batch notes', async () => {
  const item = await api('POST', '/stock', { width: 1750, thickness: 8, grade: 'ROWNOTES' });
  const date = '2026-11-10';
  const body = { type: 'purchase', date, note: 'Legacy note', rows: [
    { item_id: item.item_id, weight_mt: 1, note: 'First load' },
    { item_id: item.item_id, weight_mt: 1, note: 'Discard this note' },
    { size: '1750x8', grade: 'ROWNOTES', weight_mt: 2, note: 'Second load' },
    { item_id: item.item_id, weight_mt: 3, note: null },
    { item_id: item.item_id, weight_mt: 4 },
  ] };
  const warning = await api('POST', '/entries/bulk', body);
  assert.equal(warning.duplicate_review_required, true);
  assert.equal(warning.review.duplicates[0].row_index, 1);
  const result = await api('POST', '/entries/bulk', {
    ...body, duplicate_review: { token: warning.review.token, decisions: { '1': 'discard' } },
  });
  assert.equal(result.count, 4);
  const history = await api('GET', '/transactions', {}, { item_id: item.item_id });
  assert.deepEqual(Object.fromEntries(history.map((entry: { weight_mt: number; note: string | null }) => [entry.weight_mt, entry.note])), {
    1: 'First load', 2: 'Second load', 3: null, 4: 'Legacy note',
  });
});

test('category entries use the batch date and type, preserve notes, and review duplicates', async () => {
  const date = '2026-11-09';
  const before = await api('GET', '/stock/summary');
  const body = { type: 'production', date, rows: [
    { category: 'end_cutting', weight_mt: 2, note: 'Offcuts' },
    { category: 'under_over', weight_mt: 3 },
    { category: 'miss_roll', weight_mt: 4 },
    { size: '1820x8', grade: 'CATEGORYTEST', weight_mt: 5 },
  ] };
  await assert.rejects(api('POST', '/entries/bulk', { ...body, rows: [...body.rows, { category: 'main', weight_mt: 1 }] }), /Invalid category total/);
  assert.deepEqual(await api('GET', '/stock/summary'), before);
  assert.equal((await api('POST', '/entries/bulk', body)).count, 4);
  assert.equal((await api('POST', '/entries/bulk', body)).review.duplicates.length, 4);
  assert.equal((await api('POST', '/entries/bulk', { type: 'sale', date, rows: [{ category: 'end_cutting', weight_mt: 1 }] })).count, 1);
  assert.equal((await api('POST', '/entries/bulk', { type: 'purchase', date, rows: [{ category: 'miss_roll', weight_mt: 1 }] })).count, 1);
  const after = await api('GET', '/stock/summary');
  assert.deepEqual(after.totals, {
    main: before.totals.main + 5, end_cutting: before.totals.end_cutting + 1,
    under_over: before.totals.under_over + 3, miss_roll: before.totals.miss_roll + 5,
  });
  const history = await api('GET', '/transactions', {}, { category: 'end_cutting', date_from: date, date_to: date });
  assert.equal(history.find((entry: { type: string }) => entry.type === 'production').note, 'Offcuts');
});

test('furnace loss is dated production reporting and never changes stock, including edits and deletion', async () => {
  const date = '2026-11-08';
  const before = await api('GET', '/stock/summary');
  const row = { category: 'furnace_loss', weight_mt: 2 };
  const body = { type: 'production', date, rows: [row] };
  await assert.rejects(api('POST', '/entries/bulk', { ...body, type: 'sale' }), /only for Production/);
  await assert.rejects(api('POST', '/entries/bulk', { ...body, rows: [{ ...row, weight_mt: 0 }] }), /non-zero/);
  const result = await api('POST', '/entries/bulk', body);
  assert.equal(result.count, 1);
  assert.equal(result.total_mt, 0);
  assert.equal(result.furnace_loss_mt, 2);
  assert.equal((await api('POST', '/entries/bulk', body)).review.duplicates[0].size_label, 'Furnace loss');
  const [entry] = await api('GET', '/transactions', {}, { type: 'furnace_loss', date_from: date, date_to: date });
  assert.equal(entry.weight_mt, 2);
  assert.equal(entry.item_id, 'furnace_loss_report');
  const summary = await api('GET', '/transactions/summary', {}, { date_from: date, date_to: date });
  assert.equal(summary.furnace_loss.total_mt, 2);
  assert.equal(summary.weight_loss.total_mt, 0);
  assert.deepEqual(await api('GET', '/stock/summary'), before);
  await api('PUT', `/transactions/${entry.txn_id}`, { weight_mt: -1 });
  assert.equal((await api('GET', `/transactions/${entry.txn_id}`)).weight_mt, -1);
  await api('DELETE', `/transactions/${entry.txn_id}`);
  assert.deepEqual(await api('GET', '/stock/summary'), before);
});

test('migration reruns retain stock/history and normalization helpers are not exposed to browser roles',async()=>{
  const before=await db.query("select (select jsonb_agg(to_jsonb(s) order by item_id) from stock_items s) stock,(select jsonb_agg(to_jsonb(t) order by txn_id) from transactions t) history");
  await db.exec(await readFile(new URL('../../supabase/migrations/009_consistent_size_matching.sql',import.meta.url),'utf8'));
  const after=await db.query("select (select jsonb_agg(to_jsonb(s) order by item_id) from stock_items s) stock,(select jsonb_agg(to_jsonb(t) order by txn_id) from transactions t) history");
  assert.deepEqual(after.rows,before.rows);
  for(const role of ['anon','authenticated']) assert.deepEqual((await db.query<any>("select has_function_privilege($1,'ms_size_parts(text)','execute') a,has_function_privilege($1,'ms_size_key(text)','execute') b",[role])).rows[0],{a:false,b:false});
});
