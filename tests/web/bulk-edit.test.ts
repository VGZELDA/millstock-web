import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const session = '00000000-0000-4000-8000-000000000003';
const staffSession = '00000000-0000-4000-8000-000000000004';
let serial = 0;
async function api(method: string, path: string, body: unknown = {}, query: unknown = {}) {
  return (await db.query<{ result: any }>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) result',
    [owner, session, method, path, JSON.stringify(body), JSON.stringify(query)])).rows[0].result;
}
async function fixture() {
  const item = await api('POST', '/stock', { width: 100 + ++serial, thickness: 8, grade: 'BULK', initial_weight_mt: 10 });
  for (const [type, weight] of [['production', 3], ['purchase', 2], ['sale', 1]] as const)
    await api('POST', `/stock/${item.item_id}/${type}`, { weight_mt: weight, date: '2026-10-01', note: type });
  const entries = (await api('GET', '/transactions', {}, { item_id: item.item_id })).filter((t: any) => t.type !== 'opening');
  return { item, entries };
}
function request(entries: any[], changes: Record<string, unknown>) {
  return { txn_ids: entries.map(t => t.txn_id), expected_entries: Object.fromEntries(entries.map(t => [t.txn_id, t])), ...changes };
}
async function edit(body: unknown, user = owner, sid = session) {
  return (await db.query<{ result: any }>('select millstock_bulk_edit($1::uuid,$2::uuid,$3::jsonb) result',
    [user, sid, JSON.stringify(body)])).rows[0].result;
}
const stock = async (id: string) => (await api('GET', `/stock/${id}`)).weight_mt;
before(async () => {
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
  for (const file of ['001_millstock.sql', '002_legacy_import.sql', '003_history_date_order.sql', '004_stock_merge.sql', '005_bulk_entry_edit.sql'])
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  await db.exec(`insert into auth.users values('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,role,status,auth,perms) values('${staff}','staff@example.com','Staff','staff','approved','phone',array['view_history']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async () => { await db.close(); });

test('bulk date edits preserve quantities, types, attribution and stock, and reorder History', async () => {
  const { item, entries } = await fixture();
  assert.equal((await edit(request(entries, { date: '2026-11-03' }))).updated, 3);
  assert.equal(await stock(item.item_id), 14);
  for (const entry of entries) {
    const updated = await api('GET', `/transactions/${entry.txn_id}`);
    assert.deepEqual(updated, { ...entry, date: '2026-11-03' });
  }
  const history = await api('GET', '/transactions', {}, { item_id: item.item_id });
  assert.equal(history.find((t: any) => t.type !== 'opening').date, '2026-11-03');
});

test('all type directions apply exact signed balance deltas, including repeated edits and later delete', async () => {
  for (const destination of ['production', 'purchase', 'sale']) {
    const { item, entries } = await fixture();
    await edit(request(entries, { type: destination, date: '2026-09-30' }));
    assert.equal(await stock(item.item_id), destination === 'sale' ? 4 : 16);
    for (const entry of entries) {
      const updated = await api('GET', `/transactions/${entry.txn_id}`);
      const delta = (destination === 'sale' ? -entry.weight_mt : entry.weight_mt) - (entry.type === 'sale' ? -entry.weight_mt : entry.weight_mt);
      assert.equal(updated.type, destination); assert.equal(updated.balance_after, entry.balance_after + delta);
      assert.equal(updated.date, '2026-09-30'); assert.equal(updated.note, entry.note);
      await edit(request([updated], { type: destination }));
    }
    assert.equal(await stock(item.item_id), destination === 'sale' ? 4 : 16);
    for (const entry of entries) await api('DELETE', `/transactions/${entry.txn_id}`);
    assert.equal(await stock(item.item_id), 10);
  }
});

test('stale or deleted selections roll back the entire batch', async () => {
  const { item, entries } = await fixture();
  await api('PUT', `/transactions/${entries[1].txn_id}`, { weight_mt: entries[1].weight_mt, date: '2026-10-02', note: 'changed' });
  await assert.rejects(edit(request(entries, { type: 'sale' })), /entry changed/);
  assert.equal(await stock(item.item_id), 14);
  assert.deepEqual(await api('GET', `/transactions/${entries[0].txn_id}`), entries[0]);
  await api('DELETE', `/transactions/${entries[1].txn_id}`);
  await assert.rejects(edit(request(entries, { date: '2026-11-01' })), /no longer exist/);
});

test('invalid dates, types, selections and opening/transfer entries are rejected without changes', async () => {
  const { item, entries } = await fixture();
  for (const changes of [{}, { date: null }, { date: '2026-02-30' }, { type: 'opening' }, { type: null }])
    await assert.rejects(edit(request(entries, changes)));
  await assert.rejects(edit(request([entries[0], entries[0]], { type: 'sale' })), /only once/);
  await assert.rejects(edit(request([], { type: 'sale' })), /1–500/);
  await assert.rejects(edit({ ...request(entries, { date: '2026-11-01' }), expected_entries: {} }), /Refresh/);
  const opening = (await api('GET', '/transactions', {}, { item_id: item.item_id })).find((t: any) => t.type === 'opening');
  await assert.rejects(edit(request([entries[0], opening], { type: 'sale' })), /only Production/);
  assert.equal(await stock(item.item_id), 14);
  await api('POST', `/stock/${item.item_id}/transfer`, { weight_mt: 1, to_category: 'end_cutting' });
  const transfer = (await api('GET', '/transactions', {}, { item_id: item.item_id })).find((t: any) => t.type === 'transfer');
  await assert.rejects(edit(request([transfer], { date: '2026-11-01' })), /only Production/);
});

test('deleted product history can change date but cannot change type', async () => {
  const { item, entries } = await fixture();
  await api('DELETE', `/stock/${item.item_id}`);
  await edit(request(entries, { date: '2026-09-01' }));
  const current = await api('GET', `/transactions/${entries[0].txn_id}`);
  await assert.rejects(edit(request([current], { type: current.type === 'sale' ? 'production' : 'sale' })), /Product not found/);
});

test('audit failure rolls back entries and balances; audit preserves snapshots and actor', async () => {
  const { item, entries } = await fixture();
  await db.exec("create function fail_edit() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$; create trigger fail_edit before insert on entry_bulk_edits for each row execute function fail_edit();");
  try {
    await assert.rejects(edit(request(entries, { type: 'sale' })), /audit unavailable/);
    assert.equal(await stock(item.item_id), 14);
    assert.deepEqual(await api('GET', `/transactions/${entries[0].txn_id}`), entries[0]);
  } finally { await db.exec('drop trigger fail_edit on entry_bulk_edits; drop function fail_edit();'); }
  const result = await edit(request(entries, { type: 'sale' }));
  const audit = (await db.query<any>('select * from entry_bulk_edits where edit_id=$1', [result.edit_id])).rows[0];
  assert.equal(audit.user_id, owner); assert.equal(audit.changes.length, 3);
  assert.deepEqual(audit.changes[0].before, entries[0]); assert.equal(audit.changes[0].after.type, 'sale');
});

test('bulk edit requires approved access, session, password change and edit permission; browser roles have no direct access', async () => {
  const { entries } = await fixture(), body = request(entries, { type: 'purchase' });
  await assert.rejects(edit(body, staff, staffSession), /permission/);
  await db.exec(`update profiles set perms=array['view_history','txn_edit'],must_change_password=true where user_id='${staff}'`);
  await assert.rejects(edit(body, staff, staffSession), /temporary password/);
  await db.exec(`update profiles set must_change_password=false,status='removed' where user_id='${staff}'`);
  await assert.rejects(edit(body, staff, staffSession), /Access removed/);
  await db.exec(`update profiles set status='approved' where user_id='${staff}'`);
  await assert.rejects(edit(body, staff, owner), /Session revoked/);
  assert.equal((await edit(body, staff, staffSession)).updated, 3);
  for (const role of ['anon', 'authenticated']) {
    const allowed = (await db.query<any>("select has_function_privilege($1,'public.millstock_bulk_edit(uuid,uuid,jsonb,text)','execute') rpc,has_table_privilege($1,'entry_bulk_edits','select') audit", [role])).rows[0];
    assert.equal(allowed.rpc, false); assert.equal(allowed.audit, false);
  }
});
