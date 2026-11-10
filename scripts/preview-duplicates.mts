// Isolated UI acceptance environment. Never loads .env or contacts Supabase/Google.
// The actual migrations/business RPC run in temporary, in-memory PostgreSQL.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile,readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';

const root=fileURLToPath(new URL('../',import.meta.url)), apiPort=8877, webPort=8082;
const db=new PGlite();
const owner='00000000-0000-4000-8000-000000000001', staff='00000000-0000-4000-8000-000000000002';
const sessionIds:Record<string,string>={[owner]:'00000000-0000-4000-8000-000000000003',[staff]:'00000000-0000-4000-8000-000000000004'};
const users:Record<string,any>={
  [owner]:{id:owner,email:'owner@preview.local',aud:'authenticated',role:'authenticated',created_at:'2026-11-10T00:00:00Z',app_metadata:{provider:'email'},user_metadata:{}},
  [staff]:{id:staff,email:'staff@preview.local',aud:'authenticated',role:'authenticated',created_at:'2026-11-10T00:00:00Z',app_metadata:{provider:'email'},user_metadata:{}},
};
await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);');
const migrations=new URL('../supabase/migrations/',import.meta.url);
for(const name of (await readdir(migrations)).filter(n=>/^\d+.*\.sql$/.test(n)).sort()) await db.exec(await readFile(new URL(name,migrations),'utf8'));
await db.exec(`insert into auth.users values('${owner}'),('${staff}');
  insert into profiles(user_id,email,name,role,status,auth) values('${owner}','owner@preview.local','LOCAL PREVIEW Owner','admin','approved','email');
  insert into profiles(user_id,email,name,phone,role,status,auth,perms) values('${staff}','staff@preview.local','LOCAL PREVIEW Staff','9876543210','staff','approved','phone',array['view_stock','view_history','production','purchase','sale']);
  insert into app_sessions(session_id,user_id) values('${sessionIds[owner]}','${owner}'),('${sessionIds[staff]}','${staff}');`);
async function rpc(userId:string,method:string,path:string,body:unknown={},query:unknown={}) {
  return (await db.query<{result:any}>('select millstock_api($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) result',[userId,sessionIds[userId],method,path,JSON.stringify(body),JSON.stringify(query)])).rows[0].result;
}
const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
const date=['year','month','day'].map(type=>parts.find(p=>p.type===type)!.value).join('-');
const item=await rpc(owner,'POST','/stock',{width:1250,thickness:8,grade:'EN31',initial_weight_mt:20});
await rpc(owner,'POST',`/stock/${item.item_id}/production`,{weight_mt:1.25,date,note:'Synthetic existing entry'});
await rpc(owner,'POST',`/stock/${item.item_id}/production`,{weight_mt:2.5,date,note:'Second synthetic existing entry'});
await rpc(owner,'POST','/stock',{width:1500,thickness:10,grade:'EN8',initial_weight_mt:15});
const longItem=await rpc(owner,'POST','/stock',{width:1250,thickness:8,length:6000,grade:'EN31',initial_weight_mt:5});
await rpc(owner,'POST',`/stock/${longItem.item_id}/production`,{weight_mt:1.25,date,note:'Synthetic length-specific entry'});

function issueSession(id:string) {
  const now=Math.floor(Date.now()/1000);
  const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const token=`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:id,session_id:sessionIds[id],aud:'authenticated',role:'authenticated',iat:now,exp:now+86400})}.local-preview-only`;
  return {access_token:token,refresh_token:`preview:${id}`,token_type:'bearer',expires_in:86400,expires_at:now+86400,user:users[id]};
}
function identity(req:IncomingMessage) {
  try {const claims=JSON.parse(Buffer.from((req.headers.authorization??'').replace(/^Bearer /,'').split('.')[1],'base64url').toString());return users[claims.sub]?claims.sub:null;} catch {return null;}
}
async function body(req:IncomingMessage) {
  let data='';for await(const part of req) {data+=part;if(Buffer.byteLength(data)>1024*1024) throw new Error('Preview request too large');}
  return data?JSON.parse(data):{};
}
function send(res:ServerResponse,data:unknown,status=200) {res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));}
const server=createServer(async(req,res)=>{
  // Loopback-only listener plus an origin check keep this disposable harness local.
  const origin=req.headers.origin;
  if(origin && ![`http://localhost:${webPort}`,`http://127.0.0.1:${webPort}`,`http://localhost:${apiPort}`,`http://127.0.0.1:${apiPort}`].includes(origin)) return send(res,{detail:'Local preview only'},403);
  if(origin) res.setHeader('access-control-allow-origin',origin);
  res.setHeader('access-control-allow-methods','GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers']||'authorization,apikey,content-type,x-client-info');
  if(req.method==='OPTIONS') {res.writeHead(204);res.end();return;}
  try {
    const url=new URL(req.url??'/',`http://localhost:${apiPort}`),method=req.method??'GET';
    if(url.pathname==='/__preview-health') return send(res,{mode:'isolated-in-memory',seed_date:date,seed_item_id:item.item_id});
    if(url.pathname==='/api/auth/login') {
      const input=await body(req);
      const id=input.email==='owner@preview.local'?owner:input.phone==='9876543210'?staff:null;
      if(!id || input.password!=='preview-only') return send(res,{detail:'Use the local preview credentials printed in the terminal.'},401);
      return send(res,{session:issueSession(id)});
    }
    if(url.pathname==='/auth/v1/token') {
      const input=await body(req),id=String(input.refresh_token??'').replace(/^preview:/,'');
      return users[id]?send(res,issueSession(id)):send(res,{msg:'Unknown preview session'},401);
    }
    const id=identity(req);
    if(!id) return send(res,{detail:'Sign in with the local preview account.'},401);
    if(url.pathname==='/auth/v1/user') return send(res,users[id]);
    if(['/auth/v1/logout','/api/auth/logout'].includes(url.pathname)) return send(res,{ok:true});
    if(url.pathname==='/api/entries/extract') return send(res,{detail:'Photo services are disabled in this isolated preview. Test with typed rows; photo rows use the same save check.'},422);
    if(!url.pathname.startsWith('/api/')) return send(res,{detail:'Unknown preview route'},404);
    const result=await rpc(id,method,url.pathname.slice(4),method==='GET'?{}:await body(req),Object.fromEntries(url.searchParams));
    return send(res,result,result?.duplicate_review_required?409:200);
  } catch(error:any) {
    return send(res,{detail:error.message??'Preview request failed'},Number(error.detail)||422);
  }
});
await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(apiPort,'127.0.0.1',resolve);});
console.log(`\nISOLATED LOCAL PREVIEW - no live business data or credentials used.\nOpen http://localhost:${webPort}\nOwner email: owner@preview.local  Password: preview-only\nStaff phone: 9876543210  Password: preview-only\nSeed: ${date}, Production, 1250x8, EN31, 1.250 MT (also 2.500 MT).\nLength example: 1250x8x6000, EN31, 1.250 MT Production.\nAll changes disappear on Ctrl+C/restart.\n`);
let child:ReturnType<typeof spawn>|undefined;
if(!process.argv.includes('--api-only')) {
  child=spawn(process.execPath,[fileURLToPath(new URL('../frontend/node_modules/expo/bin/cli',import.meta.url)),'start','--web','--offline','--port',String(webPort)],{
    cwd:fileURLToPath(new URL('../frontend/',import.meta.url)),windowsHide:true,stdio:'inherit',env:{...process.env,
      EXPO_PUBLIC_BACKEND_URL:`http://localhost:${apiPort}`,EXPO_PUBLIC_SUPABASE_URL:`http://localhost:${apiPort}`,
      EXPO_PUBLIC_SUPABASE_ANON_KEY:'local-preview-public-key',EXPO_NO_TELEMETRY:'1',BROWSER:'none'},
  });
  child.once('exit',()=>{server.close();void db.close();});
}
let closing=false;
async function close() {if(closing)return;closing=true;child?.kill();server.close();await db.close();process.exit(0);}
process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
