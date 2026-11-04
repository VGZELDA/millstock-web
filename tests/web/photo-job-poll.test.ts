import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForPhotoScan, type PhotoJob } from '../../frontend/src/utils/photo-job.js';

const result={type:'production' as const,date:null,rows:[{size:'1250x8',grade:'EN31',weight_mt:2}]};
function clock() {let elapsed=0;return {now:()=>elapsed,pause:async(ms:number)=>{elapsed+=ms;}};}
test('a scan that takes over 90 seconds is polled to completion without another upload',async()=>{
  let calls=0;const time=clock(),states:string[]=[];
  const actual=await waitForPhotoScan(async()=>({job_id:'job',status:++calls<=50?'running':'succeeded',result}),s=>states.push(s),new AbortController().signal,time);
  assert.deepEqual(actual,result);assert.ok(time.now()>90000);assert.equal(calls,51);assert.equal(states.at(-1),'succeeded');
});
test('polling recovers from a transient gateway response but does not hide a failed scan or lost access',async()=>{
  let calls=0;
  assert.deepEqual(await waitForPhotoScan(async()=>{if(++calls===1) throw new Error('HTTP 504');return {job_id:'job',status:'succeeded',result};},()=>{},new AbortController().signal,clock()),result);
  await assert.rejects(waitForPhotoScan(async()=>({job_id:'job',status:'failed',detail:'Quota reached'}),()=>{},new AbortController().signal,clock()),/Quota reached/);
  let unauthorized=0;
  await assert.rejects(waitForPhotoScan(async()=>{unauthorized++;throw Object.assign(new Error('Sign in again'),{status:401});},()=>{},new AbortController().signal,clock()),/Sign in/);
  assert.equal(unauthorized,1);
});
test('polling has bounded retries, an overall deadline, cancellation and result validation',async()=>{
  let failures=0;
  await assert.rejects(waitForPhotoScan(async()=>{failures++;throw new Error('network');},()=>{},new AbortController().signal,clock()),/Could not check/);
  assert.equal(failures,3);
  await assert.rejects(waitForPhotoScan(async()=>({job_id:'job',status:'running'}),()=>{},new AbortController().signal,clock()),/too long/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(waitForPhotoScan(async()=>{throw new Error('must not request');},()=>{},controller.signal,clock()),/cancelled/);
  await assert.rejects(waitForPhotoScan(async()=>({job_id:'job',status:'succeeded'}),()=>{},new AbortController().signal,clock()),/incomplete/);
});
