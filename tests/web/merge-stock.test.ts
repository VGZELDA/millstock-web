import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const session = '00000000-0000-4000-8000-000000000003';
const staffSession = '00000000-0000-4000-8000-000000000004';
let sequence = 0;
async function api(method: string, path: string, body: unknown = {}, query: unknown = {}) {
  return (await db.query<{ result: any }>("select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) result",
    [owner, session, method, path, JSON.stringify(body), JSON.stringify(query)])).rows[0].result;
}
async function item(weight: number, category = 'main') {
  const serial = ++sequence;
  let result = await api('POST', '/stock', { width: 100 + serial, thickness: 8, grade: `MERGE${serial}`, category, initial_weight_mt: Math.max(weight, 0) });
  if (weight < 0) result = (await api('POST', `/stock/${result.item_id}/sale`, { weight_mt: -weight })).item;
  return result;
}
function request(items: any[], target = items[0]) {
  return { item_ids: items.map(i => i.item_id), target_item_id: target.item_id,
    expected_updated_at: Object.fromEntries(items.map(i => [i.item_id, i.updated_at])) };
}
async function merge(body: unknown, user = owner, sid = session) {
  return (await db.query<{ result: any }>('select millstock_merge($1::uuid,$2::uuid,$3::jsonb) result',
    [user, sid, JSON.stringify(body)])).rows[0].result;
}
const auditCount = async () => (await db.query<{ n: number }>('select count(*)::int n from stock_merges')).rows[0].n;
before(async () => {
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
  for (const file of ['001_millstock.sql','002_legacy_import.sql','003_history_date_order.sql','004_stock_merge.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`insert into auth.users values('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,role,status,auth,perms) values('${staff}','staff@example.com','Operator','staff','approved','phone',array['view_stock','transfer']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async () => { await db.close(); });

test('merge combines exact signed balances into the chosen identity and keeps original history labels', async () => {
  const destination = await item(10.125), positive = await item(3.250), negative = await item(-1.125);
  const inputs = [positive, destination, negative];
  const beforeSummary = await api('GET', '/stock/summary');
  const originalEntries = await api('GET', '/transactions', {}, { item_id: positive.item_id });
  const audits = await auditCount();
  const result = await merge(request(inputs, destination));
  assert.equal(result.merged_items, 3); assert.equal(result.removed_items, 2);
  assert.equal(result.total_mt, 12.25); assert.equal(result.merged_weight_mt, 2.125);
  assert.equal(result.target.item_id, destination.item_id); assert.equal(result.target.grade, destination.grade);
  assert.equal(result.target.width, destination.width); assert.equal(result.target.category, destination.category);
  const afterSummary = await api('GET', '/stock/summary');
  assert.deepEqual(afterSummary.totals, beforeSummary.totals);
  assert.equal(afterSummary.grand_total, beforeSummary.grand_total);
  assert.equal(afterSummary.sale_today, beforeSummary.sale_today);
  assert.equal(afterSummary.counts.main, beforeSummary.counts.main - 2);
  await assert.rejects(api('GET', `/stock/${positive.item_id}`), /not found/);
  const history = await api('GET', '/transactions', {}, { item_id: destination.item_id });
  const retained = history.find((t: any) => t.txn_id === originalEntries[0].txn_id);
  assert.equal(retained.grade, positive.grade); assert.equal(retained.size_label, originalEntries[0].size_label);
  assert.equal(retained.weight_mt, originalEntries[0].weight_mt); assert.equal(retained.created_at, originalEntries[0].created_at);
  assert.equal(await auditCount(), audits + 1);
  const audit = (await db.query<{ sources: any[]; target_before: any; target_after: any }>('select sources,target_before,target_after from stock_merges where merge_id=$1', [result.merge_id])).rows[0];
  assert.equal(audit.sources.length, 2); assert.equal(audit.target_before.weight_mt, 10.125); assert.equal(audit.target_after.weight_mt, 12.25);
  await api('PUT', `/transactions/${retained.txn_id}`, { weight_mt: 4.25 });
  assert.equal((await api('GET', `/stock/${destination.item_id}`)).weight_mt, 13.25);
  await api('DELETE', `/transactions/${retained.txn_id}`);
  assert.equal((await api('GET', `/stock/${destination.item_id}`)).weight_mt, 9);
});

test('incoming and outgoing transfer references remain amendable after a merge', async () => {
  let source = await item(5);
  const external = await api('POST', '/stock', { width: source.width, thickness: source.thickness, grade: source.grade, category: 'end_cutting', initial_weight_mt: 4 });
  await api('POST', `/stock/${external.item_id}/transfer`, { to_category: 'main', weight_mt: 2 });
  const outgoing = await api('POST', `/stock/${source.item_id}/transfer`, { to_category: 'under_over', weight_mt: 1 });
  source = await api('GET', `/stock/${source.item_id}`);
  const destination = await item(10), third = await item(1);
  const before = await api('GET', '/transactions', {}, { item_id: source.item_id });
  const incomingTxn = before.find((t: any) => t.type === 'transfer' && t.to_item_id === source.item_id);
  const outgoingTxn = before.find((t: any) => t.type === 'transfer' && t.item_id === source.item_id);
  const grand = (await api('GET', '/stock/summary')).grand_total;
  await merge(request([source, destination, third], destination));
  const incoming = await api('GET', `/transactions/${incomingTxn.txn_id}`);
  const out = await api('GET', `/transactions/${outgoingTxn.txn_id}`);
  assert.equal(incoming.to_item_id, destination.item_id); assert.equal(out.item_id, destination.item_id);
  await api('PUT', `/transactions/${incoming.txn_id}`, { weight_mt: 3 });
  await api('PUT', `/transactions/${out.txn_id}`, { weight_mt: 1.5 });
  assert.equal((await api('GET', '/stock/summary')).grand_total, grand);
  await api('DELETE', `/transactions/${incoming.txn_id}`);
  await api('DELETE', `/transactions/${out.txn_id}`);
  assert.equal((await api('GET', `/stock/${destination.item_id}`)).weight_mt, 16);
  assert.equal((await api('GET', `/stock/${external.item_id}`)).weight_mt, 4);
  assert.equal((await api('GET', `/stock/${outgoing.transfer_item_id}`)).weight_mt, 0);
});

test('stale confirmations and a repeated request cannot change stock twice', async () => {
  const first = await item(1), second = await item(2);
  const stale = request([first, second]);
  await api('POST', `/stock/${second.item_id}/production`, { weight_mt: 1 });
  const audits = await auditCount();
  await assert.rejects(merge(stale), /Stock changed/);
  assert.equal((await api('GET', `/stock/${first.item_id}`)).weight_mt, 1);
  assert.equal((await api('GET', `/stock/${second.item_id}`)).weight_mt, 3);
  assert.equal(await auditCount(), audits);
  const fresh = request([first, await api('GET', `/stock/${second.item_id}`)]);
  await merge(fresh);
  await assert.rejects(merge(fresh), /no longer exist/);
  assert.equal((await api('GET', `/stock/${first.item_id}`)).weight_mt, 4);
});

test('merge validates selection, destination, category and every expected version before writing', async () => {
  const first = await item(2), second = await item(3), otherCategory = await item(4, 'end_cutting');
  const valid = request([first, second]);
  await assert.rejects(merge(request([first])), /2–500/);
  await assert.rejects(merge({ ...valid, item_ids: [first.item_id, first.item_id] }), /only once/);
  await assert.rejects(merge({ ...valid, target_item_id: 'not-selected' }), /Choose which/);
  await assert.rejects(merge({ ...valid, expected_updated_at: {} }), /Refresh/);
  await assert.rejects(merge(request([first, otherCategory])), /same category/);
  await assert.rejects(merge({ ...valid, item_ids: [first.item_id, 'missing'], expected_updated_at: { [first.item_id]: first.updated_at, missing: second.updated_at } }), /no longer exist/);
  assert.equal((await api('GET', `/stock/${first.item_id}`)).weight_mt, 2);
  assert.equal((await api('GET', `/stock/${second.item_id}`)).weight_mt, 3);
});

test('a failure writing the audit record rolls back balances, history links and deleted rows', async () => {
  const first = await item(1), second = await item(2);
  const tx = (await api('GET', '/transactions', {}, { item_id: second.item_id }))[0];
  await db.exec("create function fail_merge_audit() returns trigger language plpgsql as $$ begin raise exception 'simulated audit failure'; end $$; create trigger fail_merge_audit before insert on stock_merges for each row execute function fail_merge_audit();");
  try {
    await assert.rejects(merge(request([first, second])), /simulated audit failure/);
    assert.equal((await api('GET', `/stock/${first.item_id}`)).weight_mt, 1);
    assert.equal((await api('GET', `/stock/${second.item_id}`)).weight_mt, 2);
    assert.equal((await api('GET', `/transactions/${tx.txn_id}`)).item_id, second.item_id);
  } finally { await db.exec('drop trigger fail_merge_audit on stock_merges; drop function fail_merge_audit();'); }
});

test('merge needs view, edit and delete permissions, with approved access and a current session', async () => {
  const inputs = [await item(1), await item(2)], body = request(inputs);
  for (const perms of ["'view_stock','transfer'", "'view_stock','products_edit'", "'view_stock','products_delete'"]) {
    await db.exec(`update profiles set perms=array[${perms}] where user_id='${staff}'`);
    await assert.rejects(merge(body, staff, staffSession), /permission/);
  }
  await db.exec(`update profiles set perms=array['view_stock','products_edit','products_delete'],must_change_password=true where user_id='${staff}'`);
  await assert.rejects(merge(body, staff, staffSession), /Change your temporary/);
  await db.exec(`update profiles set must_change_password=false where user_id='${staff}'`);
  await assert.rejects(merge(body, staff, '00000000-0000-4000-8000-000000000099'), /Session revoked/);
  assert.equal((await merge(body, staff, staffSession)).total_mt, 3);
});

test('merges can produce zero stock, and browser roles cannot access merge RPC or audit data', async () => {
  const positive = await item(2.5), negative = await item(-2.5);
  const result = await merge(request([positive, negative]));
  assert.equal(result.total_mt, 0);
  for (const role of ['anon','authenticated']) {
    const allowed = (await db.query<{ rpc: boolean; audit: boolean }>("select has_function_privilege($1,'public.millstock_merge(uuid,uuid,jsonb,text)','execute') rpc,has_table_privilege($1,'public.stock_merges','select') audit", [role])).rows[0];
    assert.equal(allowed.rpc, false); assert.equal(allowed.audit, false);
  }
});
