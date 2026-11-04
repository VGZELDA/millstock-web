import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../../netlify/functions/api.js';

const userId='00000000-0000-4000-8000-000000000001';
const sessionId='00000000-0000-4000-8000-000000000002';
const jwt=`${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:userId,session_id:sessionId})).toString('base64url')}.test`;
const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});

test('API verifies bearer identity before calling the privileged database RPC',async()=>{
  const previous={url:process.env.SUPABASE_URL,anon:process.env.SUPABASE_ANON_KEY,key:process.env.SUPABASE_SERVICE_ROLE_KEY,fetch:globalThis.fetch};
  process.env.SUPABASE_URL='https://test.supabase.co'; process.env.SUPABASE_ANON_KEY='public-test'; process.env.SUPABASE_SERVICE_ROLE_KEY='server-test';
  const calls:{path:string;body:any;authorization:string|null}[]=[];
  try {
    globalThis.fetch=async(input,init)=>{
      const request=new Request(input,init),url=new URL(request.url);
      const data=request.method==='POST'?await request.json():null;
      calls.push({path:url.pathname,body:data,authorization:request.headers.get('authorization')});
      if(url.pathname==='/auth/v1/user') return respond({id:userId,email:'owner@example.com',aud:'authenticated',role:'authenticated',created_at:'2026-01-01T00:00:00Z'});
      if(url.pathname==='/rest/v1/rpc/millstock_api') return respond(data.p_path==='/auth/me'?{user_id:userId,role:'admin',status:'approved',perms:[],must_change_password:false}:[]);
      throw new Error(`Unexpected test request ${url.pathname}`);
    };
    const unauthenticated=await handler(new Request('https://example.com/api/stock'));
    assert.equal(unauthenticated.status,401); assert.equal(calls.length,0);
    const response=await handler(new Request('https://example.com/api/stock?category=main&p_user_id=attacker',{headers:{authorization:`Bearer ${jwt}`}}));
    assert.equal(response.status,200);
    assert.equal(calls[0].path,'/auth/v1/user'); assert.equal(calls[0].authorization,`Bearer ${jwt}`);
    const rpc=calls.filter(c=>c.path.endsWith('/millstock_api'));
    assert.equal(rpc.length,2); assert.equal(rpc[1].body.p_user_id,userId); assert.equal(rpc[1].body.p_session_id,sessionId);
    assert.equal(rpc[1].body.p_query.category,'main');
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.ok(!(await response.text()).includes('server-test'));
  } finally {
    globalThis.fetch=previous.fetch;
    for(const [name,value] of Object.entries({SUPABASE_URL:previous.url,SUPABASE_ANON_KEY:previous.anon,SUPABASE_SERVICE_ROLE_KEY:previous.key})) {
      if(value===undefined) delete process.env[name]; else process.env[name]=value;
    }
  }
});

test('a token that Supabase rejects never reaches the database',async()=>{
  const originalFetch=globalThis.fetch;
  process.env.SUPABASE_URL='https://test.supabase.co'; process.env.SUPABASE_ANON_KEY='public-test'; process.env.SUPABASE_SERVICE_ROLE_KEY='server-test';
  let calls=0;
  try {
    globalThis.fetch=async()=>{calls++;return respond({msg:'Invalid JWT',code:'bad_jwt'},401);};
    const response=await handler(new Request('https://example.com/api/stock',{headers:{authorization:`Bearer ${jwt}`}}));
    assert.equal(response.status,401); assert.equal(calls,1);
  } finally { globalThis.fetch=originalFetch; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_ANON_KEY; delete process.env.SUPABASE_SERVICE_ROLE_KEY; }
});

for (const operation of [
  { name: 'merge', route: '/stock/merge', rpc: 'millstock_merge', migration: '004', result: { merged_items: 2, total_mt: 3 } },
  { name: 'bulk entry edit', route: '/transactions/bulk-edit', rpc: 'millstock_bulk_edit', migration: '005', result: { updated: 2 } },
]) test(`${operation.name} endpoint uses verified identity and reports an unapplied database migration`, async () => {
  const previous = { fetch: globalThis.fetch, url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.SUPABASE_URL = 'https://test.supabase.co'; process.env.SUPABASE_ANON_KEY = 'public-test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'server-test';
  let missingMigration = false;
  const payload = { item_ids: ['first','second'], target_item_id: 'second', expected_updated_at: { first: '2026-11-04T00:00:00Z', second: '2026-11-04T00:00:00Z' }, p_user_id: 'untrusted' };
  try {
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init), path = new URL(request.url).pathname;
      if (path === '/auth/v1/user') return respond({ id: userId, email: 'owner@example.com', aud: 'authenticated', role: 'authenticated', created_at: '2026-01-01T00:00:00Z' });
      const data = await request.json();
      if (path.endsWith('/millstock_api')) return respond({ user_id: userId, role: 'admin', perms: [], must_change_password: false });
      assert.ok(path.endsWith(`/${operation.rpc}`));
      assert.equal(data.p_user_id, userId); assert.equal(data.p_session_id, sessionId);
      assert.deepEqual(data.p_body, payload);
      return missingMigration ? respond({ code: 'PGRST202', message: 'Function not found' }, 404) : respond(operation.result);
    };
    const send = () => handler(new Request(`https://example.com/api${operation.route}`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));
    const success = await send(); assert.equal(success.status, 200); assert.deepEqual(await success.json(), operation.result);
    missingMigration = true;
    const missing = await send(); assert.equal(missing.status, 503); assert.ok((await missing.json()).detail.includes(`database update ${operation.migration}`));
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [name, value] of Object.entries({ SUPABASE_URL: previous.url, SUPABASE_ANON_KEY: previous.anon, SUPABASE_SERVICE_ROLE_KEY: previous.key })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
