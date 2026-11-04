import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../../netlify/functions/api.js';
import { runPhotoJob, dispatchPhotoJob } from '../../netlify/lib/photo-jobs.js';

const user='00000000-0000-4000-8000-000000000001',session='00000000-0000-4000-8000-000000000002';
const id='00000000-0000-4000-8000-000000000003',dispatchToken='a'.repeat(64);
const jwt=`${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:user,session_id:session})).toString('base64url')}.test`;
const image=Buffer.from([255,216,255,1,2,3]);
const response=(data:unknown,status=200)=>Response.json(data,{status});
async function environment(action:()=>Promise<void>) {
  const names=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','GEMINI_API_KEY','GEMINI_MODEL','DEPLOY_URL','URL'];
  const previous=Object.fromEntries(names.map(n=>[n,process.env[n]])),originalFetch=globalThis.fetch;
  Object.assign(process.env,{SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'public-test',SUPABASE_SERVICE_ROLE_KEY:'server-test',GEMINI_API_KEY:'gemini-test',DEPLOY_URL:'https://deploy--millstock.netlify.app'});
  delete process.env.GEMINI_MODEL;
  try {await action();} finally {globalThis.fetch=originalFetch;for(const n of names) {if(previous[n]===undefined) delete process.env[n];else process.env[n]=previous[n];}}
}
function upload() {
  const form=new FormData();form.append('file',new File([image],'photo.jpg',{type:'image/jpeg'}));
  return new Request('https://untrusted-host.invalid/api/entries/extract',{method:'POST',headers:{authorization:`Bearer ${jwt}`},body:form});
}
function identity(path:string,data:any):Response|undefined {
  if(path==='/auth/v1/user') return response({id:user,email:'owner@example.com',aud:'authenticated',role:'authenticated',created_at:'2026-01-01T00:00:00Z'});
  if(path.endsWith('/millstock_api')) {assert.equal(data.p_user_id,user);assert.equal(data.p_session_id,session);return response({user_id:user,role:'admin',perms:[],must_change_password:false});}
}

test('photo upload returns a job ID without calling Gemini; dispatch uses trusted deploy URL and no image/bearer',()=>environment(async()=>{
  let dispatched=false;
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url),data=req.method==='POST'?await req.json():null;
    const auth=identity(url.pathname,data);if(auth) return auth;
    if(url.pathname.endsWith('/millstock_photo_job')) {
      assert.equal(data.p_user_id,user);assert.equal(data.p_action,'create');assert.equal(data.p_body.image_base64,image.toString('base64'));
      return response({job_id:id,worker_token:dispatchToken,status:'queued'});
    }
    assert.equal(url.href,'https://deploy--millstock.netlify.app/.netlify/functions/photo-scan-background');
    assert.deepEqual(data,{job_id:id,worker_token:dispatchToken});assert.equal(req.headers.get('authorization'),null);
    dispatched=true;return new Response(null,{status:202});
  };
  const result=await handler(upload());assert.equal(result.status,202);assert.deepEqual(await result.json(),{job_id:id,status:'queued'});assert.equal(dispatched,true);
}));

test('photo polling verifies identity and reports missing migration; worker dispatch failure clears the staged image',()=>environment(async()=>{
  let missing=true,finished=false;
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url),data=req.method==='POST'?await req.json():null;
    const auth=identity(url.pathname,data);if(auth) return auth;
    if(url.pathname.endsWith('/millstock_photo_job')) {
      assert.equal(data.p_user_id,user);assert.equal(data.p_session_id,session);
      if(missing) return response({code:'PGRST202',message:'missing'},404);
      if(data.p_action==='status') {assert.deepEqual(data.p_body,{job_id:id});return response({job_id:id,status:'running'});}
      return response({job_id:id,worker_token:dispatchToken});
    }
    if(url.pathname.endsWith('/ms_photo_finish')) {assert.equal(data.p_token,dispatchToken);assert.ok(data.p_error);finished=true;return response(null);}
    return response({error:'background not available'},404);
  };
  const missingResult=await handler(upload());assert.equal(missingResult.status,503);assert.match((await missingResult.json()).detail,/006/);
  missing=false;
  const polling=await handler(new Request(`https://example.com/api/entries/extract/${id}`,{headers:{authorization:`Bearer ${jwt}`}}));
  assert.equal(polling.status,200);assert.equal((await polling.json()).status,'running');
  const failed=await handler(upload());assert.equal(failed.status,503);assert.equal(finished,true);assert.ok(!(await failed.text()).includes(dispatchToken));
}));

test('worker dispatch is pinned to platform deploy metadata even when URL points to production',()=>environment(async()=>{
  delete process.env.DEPLOY_URL;process.env.URL='https://millstock.netlify.app';
  globalThis.fetch=async(input)=>{assert.equal(String(input),'https://abcdef123456--millstock.netlify.app/.netlify/functions/photo-scan-background');return new Response(null,{status:202});};
  await dispatchPhotoJob(id,dispatchToken,{deploy:{id:'abcdef123456'},site:{name:'millstock'}});
}));

test('background worker ignores invalid dispatches, claims only once and saves reviewed data without touching stock',()=>environment(async()=>{
  let claims=0,google=0,finishes=0;
  const extracted={type:'production',date:null,rows:[{size:'1250x8',grade:'EN31',weight_mt:1,category:null}]};
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init),path=new URL(req.url).pathname,data=await req.json();
    if(path.endsWith('/ms_photo_claim')) {assert.equal(data.p_token,dispatchToken);return response(++claims===1?{image_base64:image.toString('base64'),mime:'image/jpeg',grades:['EN31']}:null);}
    if(path.endsWith(':generateContent')) {google++;assert.equal(data.contents[0].parts[1].inlineData.data,image.toString('base64'));return response({candidates:[{content:{parts:[{text:JSON.stringify(extracted)}]},finishReason:'STOP'}]});}
    assert.ok(path.endsWith('/ms_photo_finish'));finishes++;assert.equal(data.p_error,null);assert.deepEqual(data.p_result,extracted);return response(null);
  };
  const request=()=>new Request('https://example.com/.netlify/functions/photo-scan-background',{method:'POST',body:JSON.stringify({job_id:id,worker_token:dispatchToken})});
  await runPhotoJob(new Request('https://example.com/worker',{method:'POST',body:'invalid'}));assert.equal(claims,0);
  await runPhotoJob(request());await runPhotoJob(request());assert.equal(google,1);assert.equal(finishes,1);
}));

test('worker retries an interrupted Gemini connection once, but records quota failures without repeating them',()=>environment(async()=>{
  let google=0,quota=false,finishes=0;
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init),path=new URL(req.url).pathname,data=await req.json();
    if(path.endsWith('/ms_photo_claim')) return response({image_base64:image.toString('base64'),mime:'image/jpeg',grades:[]});
    if(path.endsWith(':generateContent')) {
      google++;if(quota) return response({error:{message:'quota'}},429);
      if(google===1) throw new DOMException('timeout','TimeoutError');
      return response({candidates:[{content:{parts:[{text:'{"type":null,"date":null,"rows":[]}'}]}}]});
    }
    assert.ok(path.endsWith('/ms_photo_finish'));finishes++;
    if(quota) {assert.equal(data.p_result,null);assert.match(data.p_error,/quota/);} else assert.equal(data.p_error,null);
    return response(null);
  };
  const request=()=>new Request('https://example.com/worker',{method:'POST',body:JSON.stringify({job_id:id,worker_token:dispatchToken})});
  await runPhotoJob(request());assert.equal(google,2);quota=true;
  await runPhotoJob(request());assert.equal(google,3);assert.equal(finishes,2);
}));
