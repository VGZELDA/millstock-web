import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('history upgrade puts newer transaction dates first before limiting results, preserving existing records', async () => {
  const db = new PGlite();
  const user = '00000000-0000-4000-8000-000000000001';
  const session = '00000000-0000-4000-8000-000000000002';
  const api = async (path: string, query: unknown = {}) => (await db.query<{ result: any }>(
    "select millstock_api($1::uuid,$2::uuid,'GET',$3,'{}'::jsonb,$4::jsonb) result",
    [user, session, path, JSON.stringify(query)],
  )).rows[0].result;
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);');
    await db.exec(await readFile(new URL('../../supabase/migrations/001_millstock.sql', import.meta.url), 'utf8'));
    await db.exec(`insert into auth.users values ('${user}');
      insert into profiles(user_id,email,name,role,status,auth) values('${user}','owner@example.com','Owner','admin','approved','email');
      insert into app_sessions values('${session}','${user}',now());
      insert into transactions(txn_id,item_id,type,weight_mt,date,size_label,grade,category,balance_after,user_name,created_at) values
        ('old_backdated','item','production',1,'2026-11-01','100 x 8 mm','EN31','main',1,'Owner','2026-11-04T12:00:00Z'),
        ('new_early','item','production',1,'2026-11-04','100 x 8 mm','EN31','main',2,'Owner','2026-11-01T12:00:00Z'),
        ('new_tie_a','item','production',1,'2026-11-04','100 x 8 mm','EN31','main',3,'Owner','2026-11-02T12:00:00Z'),
        ('new_tie_b','item','production',1,'2026-11-04','100 x 8 mm','EN31','main',4,'Owner','2026-11-02T12:00:00Z');`);
    assert.equal((await api('/transactions'))[0].txn_id, 'old_backdated');
    const snapshot = async () => (await db.query('select * from transactions order by txn_id')).rows;
    const before = await snapshot();
    const migration = await readFile(new URL('../../supabase/migrations/003_history_date_order.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    const expected = ['new_tie_b','new_tie_a','new_early','old_backdated'];
    assert.deepEqual((await api('/transactions')).map((t: any) => t.txn_id), expected);
    assert.deepEqual((await api('/transactions', { item_id: 'item' })).map((t: any) => t.txn_id), expected);
    assert.deepEqual((await api('/transactions', { limit: 2 })).map((t: any) => t.txn_id), expected.slice(0,2));
    assert.equal((await api('/transactions/summary')).production.total_mt, 4);
    assert.deepEqual(await snapshot(), before);
    await db.exec(migration); // Safe if the SQL editor query is rerun.
    assert.deepEqual((await api('/transactions')).map((t: any) => t.txn_id), expected);
    assert.equal((await db.query<{ allowed: boolean }>("select has_function_privilege('anon','public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)','execute') allowed")).rows[0].allowed, false);
  } finally { await db.close(); }
});
