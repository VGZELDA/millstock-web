export type PhotoExtraction = {
  type: 'production' | 'sale' | 'purchase' | null;
  date: string | null;
  rows: { size: string; grade: string; weight_mt: number | null; category?: 'main' | 'end_cutting' | 'under_over' | 'miss_roll' | null }[];
};
export type PhotoJob = {
  job_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  result?: PhotoExtraction;
  detail?: string;
};
function pause(ms:number,signal:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(new Error('Photo scan cancelled'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    if(signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
  });
}

/** Polling never reuploads an image or starts another Gemini request. */
export async function waitForPhotoScan(load:(signal:AbortSignal)=>Promise<PhotoJob>,onStatus:(status:PhotoJob['status'])=>void,
  signal:AbortSignal,clock={now:Date.now,pause}) {
  const started=clock.now(); let failures=0;
  while(clock.now()-started<5*60*1000 && !signal.aborted) {
    const attempt=new AbortController();
    const abort=()=>attempt.abort(); signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>attempt.abort(),15000);
    let job:PhotoJob;
    try { job=await load(attempt.signal); failures=0; }
    catch(error:any) {
      if(signal.aborted || [401,403,404].includes(error?.status)) throw error;
      if(++failures>=3) throw new Error('Could not check the photo scan. Check your connection and try again.');
      await clock.pause(2000,signal); continue;
    } finally {clearTimeout(timer);signal.removeEventListener('abort',abort);}
    if(signal.aborted) throw new Error('Photo scan cancelled');
    onStatus(job.status);
    if(job.status==='failed') throw new Error(job.detail || 'The photo could not be read. Try again.');
    if(job.status==='succeeded') {
      if(!job.result || !Array.isArray(job.result.rows)) throw new Error('The photo reader returned incomplete entries. Try a cropped page.');
      return job.result;
    }
    if(!['queued','running'].includes(job.status)) throw new Error('Unexpected photo scan status. Refresh the app and try again.');
    await clock.pause(2000,signal);
  }
  throw new Error(signal.aborted?'Photo scan cancelled':'The photo scan took too long. Please try again with a cropped page.');
}
