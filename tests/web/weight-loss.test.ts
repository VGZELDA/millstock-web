import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001', staff = '00000000-0000-4000-8000-000000000002';
const session = '00000000-0000-4000-8000-000000000003', staffSession = '00000000-0000-4000-8000-000000000004';
const folder = new URL('../../supabase/migrations/', import.meta.url);
async function api(method: string, path: string, body: unknown = {}, query: unknown = {}, user = owner, sid = session) {
  return (await db.query<{ result: any }>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) result',
    [user, sid, method, path, JSON.stringify(body), JSON.stringify(query)])).rows[0].result;
}
let counter = 0;
const item = (category = 'main', weight = 10) => api('POST', '/stock', { width: 1000 + counter++, thickness: 8, grade: 'LOSS', category, initial_weight_mt: weight });
const loss = (id: string, weight: number | null = 2) => api('POST', `/stock/${id}/weight-loss`, { weight_mt: weight, date: '2026-11-10', note: 'Process loss' });
const snapshot = async () => (await db.query("select (select jsonb_agg(to_jsonb(s) order by item_id) from stock_items s) stock,(select jsonb_agg(to_jsonb(t) order by txn_id) from transactions t) history")).rows;
before(async () => {
  await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);');
  for (const file of (await readdir(folder)).filter(n => /^\d+.*\.sql$/.test(n)).sort()) await db.exec(await readFile(new URL(file, folder), 'utf8'));
  await db.exec(`insert into auth.users values('${owner}'),('${staff}');
    insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@example.com','Owner','admin','approved','email');
    insert into profiles(user_id,email,name,role,status,auth,perms) values('${staff}','staff@example.com','Staff','staff','approved','phone',array['view_stock','transfer']);
    insert into app_sessions(session_id,user_id) values('${session}','${owner}'),('${staffSession}','${staff}');`);
});
after(async () => { await db.close(); });

test('loss reduces only source and total stock, creates no destination, and is separately labelled/filterable in history', async () => {
  for (const category of ['main', 'end_cutting', 'under_over']) {
    const it = await item(category), before = await api('GET', '/stock/summary');
    const count = (await db.query<any>('select count(*)::integer n from stock_items')).rows[0].n;
    const result = await loss(it.item_id, 1.234);
    assert.equal(result.lost_mt, 1.234); assert.equal(result.item.weight_mt, 8.766);
    assert.equal((await db.query<any>('select count(*)::integer n from stock_items')).rows[0].n, count);
    const after = await api('GET', '/stock/summary');
    for (const c of ['main', 'end_cutting', 'under_over']) assert.equal(after.totals[c], Number((before.totals[c] - (c === category ? 1.234 : 0)).toFixed(3)));
    const history = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'weight_loss' });
    assert.equal(history.length, 1); assert.equal(history[0].type, 'weight_loss');
    assert.equal(history[0].weight_mt, 1.234); assert.equal(history[0].balance_after, 8.766);
    assert.equal(history[0].to_item_id, null); assert.equal(history[0].to_category, null);
    assert.equal(history[0].date, '2026-11-10'); assert.equal(history[0].note, 'Process loss');
  }
  const summary = await api('GET', '/transactions/summary');
  assert.equal(summary.weight_loss.count, 3); assert.equal(summary.weight_loss.total_mt, 3.702);
  assert.equal(summary.sale.count, 0); assert.equal(summary.transfer.count, 0);
});

test('blank weight uses the full balance; invalid losses roll back without changing any records', async () => {
  const it = await item(); assert.equal((await loss(it.item_id, null)).item.weight_mt, 0);
  for (const weight of [null, 0, -0.0001, 'bad']) {
    const before = await snapshot();
    await assert.rejects(api('POST', `/stock/${it.item_id}/weight-loss`, { weight_mt: weight }));
    assert.deepEqual(await snapshot(), before);
  }
  const negative = await item(); await api('POST', `/stock/${negative.item_id}/sale`, { weight_mt: 11 });
  assert.equal((await loss(negative.item_id, null)).item.weight_mt, 0);
  const valid = await item(), before = await snapshot();
  await assert.rejects(api('POST', `/stock/${valid.item_id}/weight-loss`, { weight_mt: 2, date: '2026-02-30' }));
  assert.deepEqual(await snapshot(), before);
});

test('amending a loss adjusts only its source; deleting it restores stock without creating another item', async () => {
  const it = await item(); await loss(it.item_id);
  const [tx] = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'weight_loss' });
  await api('PUT', `/transactions/${tx.txn_id}`, { weight_mt: 3.5, date: '2026-11-09', note: 'Corrected loss' });
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 6.5);
  await api('PUT', `/transactions/${tx.txn_id}`, { weight_mt: -1 });
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 11);
  await assert.rejects(api('PUT', `/transactions/${tx.txn_id}`, { weight_mt: 0 }), /non-zero/);
  await api('DELETE', `/transactions/${tx.txn_id}`);
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 10);
  assert.equal((await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'weight_loss' })).length, 0);
});

test('only Move permission authorizes loss, and revoked sessions cannot write', async () => {
  const it = await item();
  assert.equal((await api('POST', `/stock/${it.item_id}/weight-loss`, { weight_mt: 1 }, {}, staff, staffSession)).item.weight_mt, 9);
  await db.exec(`update profiles set perms=array['sale','view_stock'] where user_id='${staff}'`);
  const before = await snapshot();
  await assert.rejects(api('POST', `/stock/${it.item_id}/weight-loss`, { weight_mt: 1 }, {}, staff, staffSession), /permission/);
  await assert.rejects(api('POST', `/stock/${it.item_id}/weight-loss`, { weight_mt: 1 }, {}, owner, staffSession), /Session revoked/);
  assert.deepEqual(await snapshot(), before);
});

test('migration reruns preserve existing balances and loss history; loss is excluded from bulk type conversion', async () => {
  const it = await item(); await loss(it.item_id);
  const [tx] = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'weight_loss' });
  const before = await snapshot();
  await db.exec(await readFile(new URL('012_entry_weight_adjustment.sql', folder), 'utf8'));
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(db.query('select millstock_bulk_edit($1::uuid,$2::uuid,$3::jsonb)', [owner, session, JSON.stringify({ txn_ids: [tx.txn_id], type: 'sale', expected_entries: { [tx.txn_id]: tx } })]), /Select only Production/);
  assert.deepEqual(await snapshot(), before);
});


test('positive losses may exceed stock, negative losses add stock, and duplicates match the signed amount', async () => {
  const it = await item();
  assert.equal((await loss(it.item_id, 11)).item.weight_mt, -1);
  assert.equal((await loss(it.item_id, -11)).item.weight_mt, 10);
  const before = await snapshot(), warning = await loss(it.item_id, -11);
  assert.equal(warning.duplicate_review_required, true); assert.deepEqual(await snapshot(), before);
  const body = { weight_mt: -11, date: '2026-11-10', note: 'Process loss' };
  const discarded = await api('POST', `/stock/${it.item_id}/weight-loss`, { ...body, duplicate_review: { token: warning.review.token, decisions: { '0': 'discard' } } });
  assert.equal(discarded.discarded, true); assert.deepEqual(await snapshot(), before);
  const kept = await api('POST', `/stock/${it.item_id}/weight-loss`, { ...body, duplicate_review: { token: warning.review.token, decisions: { '0': 'keep' } } });
  assert.equal(kept.item.weight_mt, 21);
});

test('entry adjustments accumulate against the saved weight and preserve replacement and validation', async () => {
  const it = await item();
  await api('POST', `/stock/${it.item_id}/production`, { weight_mt: 3 });
  const [tx] = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'production' });
  const path = `/transactions/${tx.txn_id}`;
  assert.equal((await api('PUT', path, { weight_delta_mt: 0.5 })).weight_mt, 3.5);
  assert.equal((await api('PUT', path, { weight_delta_mt: -0.75 })).weight_mt, 2.75);
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 12.75);

  const before = await snapshot();
  await assert.rejects(api('PUT', path, { weight_delta_mt: -3 }), /positive/);
  await assert.rejects(api('PUT', path, { weight_delta_mt: 0.0001 }), /non-zero/);
  await assert.rejects(api('PUT', path, { weight_delta_mt: 1, weight_mt: 8 }), /either/);
  await assert.rejects(api('PUT', path, { weight_delta_mt: 1 }, {}, staff, staffSession), /permission/);
  assert.deepEqual(await snapshot(), before);

  assert.equal((await api('PUT', path, { weight_mt: 4 })).weight_mt, 4);
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 14);
});

test('entry adjustments respect outgoing weights and update both ends of a transfer', async () => {
  const it = await item();
  const moved = await api('POST', `/stock/${it.item_id}/transfer`, { to_category: 'end_cutting', weight_mt: 2 });
  const [transfer] = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'transfer' });
  assert.equal((await api('PUT', `/transactions/${transfer.txn_id}`, { weight_delta_mt: 1 })).weight_mt, 3);
  assert.equal((await api('GET', `/stock/${moved.transfer_item_id}`)).weight_mt, 3);
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 7);

  await loss(it.item_id, 2);
  const [lossEntry] = await api('GET', '/transactions', {}, { item_id: it.item_id, type: 'weight_loss' });
  assert.equal((await api('PUT', `/transactions/${lossEntry.txn_id}`, { weight_delta_mt: -3 })).weight_mt, -1);
  assert.equal((await api('GET', `/stock/${it.item_id}`)).weight_mt, 8);
  assert.equal((await api('GET', `/stock/${moved.transfer_item_id}`)).weight_mt, 3);
});
