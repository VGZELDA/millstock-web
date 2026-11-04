import { createClient } from '@supabase/supabase-js';
import { assert, HttpError } from './validation.js';
import { extractPhoto } from './photo-extract.js';

export const photoDb = () => {
  assert(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,'Photo worker is not configured.',503);
  return createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
};

export type PhotoDeploy = { deploy?: { id:string }; site?: { name:string } };
export async function dispatchPhotoJob(jobId:string,token:string,context?:PhotoDeploy) {
  // Pin to this deploy so preview credentials/jobs never go to the production worker.
  // Platform context is trusted; incoming Host/Origin headers are not.
  let base=process.env.DEPLOY_URL || process.env.URL;
  if(process.env.NETLIFY_DEV!=='true' && context?.deploy?.id && context.site?.name) {
    assert(/^[a-z0-9-]+$/i.test(context.deploy.id) && /^[a-z0-9-]+$/i.test(context.site.name),'Invalid photo worker deploy metadata.',503);
    base=`https://${context.deploy.id}--${context.site.name}.netlify.app`;
  }
  assert(base,'Photo worker URL is missing. Deploy this app on Netlify before scanning.',503);
  const url=new URL('/.netlify/functions/photo-scan-background',base);
  assert(url.protocol==='https:' || (process.env.NETLIFY_DEV==='true' && ['localhost','127.0.0.1'].includes(url.hostname)), 'Photo worker URL must use HTTPS.',503);
  try {
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job_id:jobId,worker_token:token}),signal:AbortSignal.timeout(8000),redirect:'error'});
    assert(response.status===202,'Photo background worker is unavailable. Check that photo-scan-background is deployed and Background Functions are enabled on your Netlify plan.',503);
  } catch(error) {
    if(error instanceof HttpError) throw error;
    throw new HttpError(503,'Could not start the photo worker. Please retry; if it repeats, check the Netlify function logs.');
  }
}

export async function runPhotoJob(request:Request) {
  if(request.method!=='POST') return;
  // Background invocations are public, but do no work without a valid private job token.
  const raw=await request.text(); if(Buffer.byteLength(raw)>1024) return;
  let input:any; try {input=JSON.parse(raw);} catch {return;}
  if(!input || !/^[0-9a-f-]{36}$/i.test(input.job_id??'') || !/^[0-9a-f]{64}$/.test(input.worker_token??'')) return;
  const db=photoDb(), started=Date.now();
  const {data:job,error}=await db.rpc('ms_photo_claim',{p_job_id:input.job_id,p_token:input.worker_token});
  if(error) throw new Error('Photo job claim failed');
  if(!job) return;
  let result:unknown=null, message:string|null=null;
  try {
    assert(process.env.GEMINI_API_KEY,'Photo scanning is not configured. Set GEMINI_API_KEY for Netlify Functions, then redeploy.',503);
    for(let attempt=0;attempt<2;attempt++) {
      try {
        console.info('Photo job attempt',{job_id:input.job_id,attempt:attempt+1});
        result=await extractPhoto(Buffer.from(job.image_base64,'base64'),job.mime,process.env.GEMINI_API_KEY!,process.env.GEMINI_MODEL,job.grades,{job_id:input.job_id,attempt:attempt+1});
        break;
      } catch(error) {
        // Retry transient connections, timeouts and provider unavailability once, not quota/key/format errors.
        const transient=error instanceof HttpError && (error.status===504 || /connection.*interrupted|temporarily unavailable/i.test(error.message));
        if(!transient || attempt===1) throw error;
        console.info('Photo job retry',{job_id:input.job_id,attempt:attempt+1});
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }
  } catch(error) {
    message=error instanceof HttpError?error.message:'The photo could not be read. Try again or enter rows manually.';
  }
  const {error:finishError}=await db.rpc('ms_photo_finish',{p_job_id:input.job_id,p_token:input.worker_token,p_result:result,p_error:message});
  if(finishError) throw new Error('Photo job result could not be saved');
  console.info('Photo job finished',{job_id:input.job_id,status:message?'failed':'succeeded',duration_ms:Date.now()-started});
}
