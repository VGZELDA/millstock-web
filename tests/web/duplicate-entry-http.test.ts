import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../../netlify/functions/api.js';
import { api,ApiError } from '../../frontend/src/api.js';

const warning={duplicate_review_required:true,detail:'Possible duplicate entries found.',review:{token:'review-token',changed:false,duplicates:[{row_index:0,existing_count:1}]}};
test('duplicate reviews use HTTP 409 and verified database identity instead of reporting a successful save',async()=>{
  const previousFetch=globalThis.fetch;
  const names=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
  const previous=Object.fromEntries(names.map(n=>[n,process.env[n]]));
  Object.assign(process.env,{SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'public-test',SUPABASE_SERVICE_ROLE_KEY:'server-test'});
  const id='00000000-0000-4000-8000-000000000001',sid='00000000-0000-4000-8000-000000000002';
  const jwt=`${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:id,session_id:sid})).toString('base64url')}.test`;
  try {
    globalThis.fetch=async(input,init)=>{
      const req=new Request(input,init),path=new URL(req.url).pathname;
      if(path==='/auth/v1/user') return Response.json({id,email:'owner@example.com',aud:'authenticated',role:'authenticated',created_at:'2026-01-01T00:00:00Z'});
      assert.ok(path.endsWith('/millstock_api'));
      const data=await req.json();assert.equal(data.p_user_id,id);assert.equal(data.p_session_id,sid);
      return Response.json(data.p_path==='/auth/me'?{user_id:id,role:'admin',perms:[],must_change_password:false}:warning);
    };
    const res=await handler(new Request('https://example.com/api/entries/bulk',{method:'POST',headers:{authorization:`Bearer ${jwt}`,'content-type':'application/json'},body:'{"type":"production","rows":[]}'}));
    assert.equal(res.status,409);assert.deepEqual(await res.json(),warning);
  } finally {globalThis.fetch=previousFetch;for(const n of names) {if(previous[n]===undefined) delete process.env[n];else process.env[n]=previous[n];}}
});
test('browser API preserves structured warning details for the Keep/Discard dialog',async()=>{
  const previous=globalThis.fetch;
  try {
    globalThis.fetch=async()=>Response.json(warning,{status:409});
    await assert.rejects(api('/entries/bulk',{method:'POST',body:{}}),error=>{
      assert.ok(error instanceof ApiError);assert.equal(error.status,409);assert.deepEqual(error.data,warning);return true;
    });
  } finally {globalThis.fetch=previous;}
});
