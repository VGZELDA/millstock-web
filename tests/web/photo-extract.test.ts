import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPhoto } from '../../netlify/lib/photo-extract.js';
import { HttpError } from '../../netlify/lib/validation.js';

const key = 'private-test-key-do-not-log';
const photo = Buffer.from('private-image-content');
async function withFetch(implementation: typeof fetch, action: () => Promise<void>) {
  const previous = globalThis.fetch;
  globalThis.fetch = implementation;
  try { await action(); } finally { globalThis.fetch = previous; }
}

test('photo extraction sends the image and normalizes reviewed rows', async () => {
  await withFetch(async (input, init) => {
    assert.equal(String(input), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent');
    const headers = new Headers(init?.headers); assert.equal(headers.get('x-goog-api-key'), key);
    const request = JSON.parse(String(init?.body));
    assert.equal(request.contents[0].parts[1].inlineData.data, photo.toString('base64'));
    assert.equal(request.generationConfig.mediaResolution, 'MEDIA_RESOLUTION_HIGH');
    assert.deepEqual(request.generationConfig.thinkingConfig,{thinkingLevel:'LOW'});
    assert.equal(request.generationConfig.responseFormat.text.mimeType, 'APPLICATION_JSON');
    assert.ok(request.generationConfig.responseFormat.text.schema.properties.rows);
    return Response.json({ candidates: [{ content: { parts: [{ thought: true, text: 'not JSON' }, { text: JSON.stringify({ type: 'production', date: '2026-02-30', rows: [null, { size: '1250x8', grade: 'en31', weight_mt: 1.25 }, { size: '100x5', grade: 'MS', weight_mt: -2 }] }) }] } }] });
  }, async () => {
    const result = await extractPhoto(photo, 'image/jpeg', key);
    assert.equal(result.type, 'production'); assert.equal(result.date, null);
    assert.equal(result.rows.length, 2); assert.equal(result.rows[0].grade, 'EN31');
    assert.equal(result.rows[1].weight_mt, null);
  });
});

test('known grades guide the model without fuzzy correction, and wrapped JSON remains readable', async () => {
  await withFetch(async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    assert.ok(request.contents[0].parts[0].text.includes('EN-31'));
    assert.ok(request.contents[0].parts[0].text.includes('never force an unreadable'));
    assert.equal(request.systemInstruction.parts.length, 1);
    const data = { type: 'production', date: '2026-11-04', rows: [
      { size: '100x8', grade: 'en 31', weight_mt: '1.250', category: 'main' },
      { size: '100x8', grade: 'EN81', weight_mt: '1,250', category: 'main' },
      { size: '100x8', grade: null, weight_mt: 2, category: null },
    ] };
    return Response.json({ candidates: [{ content: { parts: [{ text: 'Here are the entries:\n```json\n' + JSON.stringify(data) + '\n```' }] } }] });
  }, async () => {
    const result = await extractPhoto(photo, 'image/jpeg', key, undefined, ['EN-31', 'EN8']);
    assert.equal(result.rows[0].grade, 'EN-31'); assert.equal(result.rows[0].weight_mt, 1.25);
    assert.equal(result.rows[1].grade, 'EN81'); assert.equal(result.rows[1].weight_mt, null);
    assert.equal(result.rows[2].grade, '');
    assert.equal(result.rows.length, 3); // Repeated sizes are preserved.
  });
});

test('a timeout reading the response body is reported as a timeout, not unreadable JSON', async () => {
  const previousLog = console.error; console.error = () => {};
  try {
    await withFetch(async () => new Response(new ReadableStream({ start(controller) { controller.error(new DOMException('Aborted', 'AbortError')); } })), async () => {
      await assert.rejects(extractPhoto(photo, 'image/jpeg', key), error => error instanceof HttpError && error.status === 504);
    });
  } finally { console.error = previousLog; }
});

test('large extracted registers are rejected instead of silently losing rows', async () => {
  await withFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ rows: Array.from({ length: 201 }, () => ({ size: '100x8', grade: 'EN8', weight_mt: 1 })) }) }] } }] }), async () => {
    await assert.rejects(extractPhoto(photo, 'image/jpeg', key), /more than 200 entries/);
  });
});

test('provider errors explain key, access, model and quota problems without leaking secrets', async () => {
  const previousLog = console.error; const logs: unknown[][] = [];
  console.error = (...args) => { logs.push(args); };
  try {
    for (const [status, reason, expected, code] of [
      [400, 'API_KEY_INVALID', /rejected the API key/, 503],
      [403, 'SERVICE_DISABLED', /denied Gemini API access/, 503],
      [404, '', /model is unavailable/, 503],
      [429, '', /quota or rate limit/, 429],
      [503, '', /temporarily unavailable/, 503],
    ] as const) {
      await withFetch(async () => Response.json({ error: { message: `${key} ${photo.toString()}`, details: [{ reason }] } }, { status }), async () => {
        await assert.rejects(extractPhoto(photo, 'image/jpeg', key), error => {
          assert.ok(error instanceof HttpError); assert.equal(error.status, code); assert.match(error.message, expected);
          assert.ok(!error.message.includes(key)); return true;
        });
      });
    }
    assert.ok(!JSON.stringify(logs).includes(key));
    assert.ok(!JSON.stringify(logs).includes(photo.toString()));
  } finally { console.error = previousLog; }
});

test('timeouts have a useful 504 response without claiming the image has too many rows', async () => {
  const previousLog = console.error; console.error = () => {};
  try {
    await withFetch(async () => { throw new DOMException('Timed out', 'TimeoutError'); }, async () => {
      await assert.rejects(extractPhoto(photo, 'image/jpeg', key), error => error instanceof HttpError && error.status === 504 && /90 seconds/.test(error.message) && !/fewer rows/.test(error.message));
    });
  } finally { console.error = previousLog; }
});

test('reasoning controls do not send Gemini 3 parameters to other model families',async()=>{
  await withFetch(async(_input,init)=>{
    const request=JSON.parse(String(init?.body));
    assert.equal(request.generationConfig.thinkingConfig,undefined);
    return Response.json({candidates:[{content:{parts:[{text:'{"type":null,"date":null,"rows":[]}'}]}}]});
  },async()=>{await extractPhoto(photo,'image/jpeg',key,'gemini-2.5-flash');});
});

test('photo sizes normalize separators without reversing dimensions or losing written length',async()=>{
  await withFetch(async(_input,init)=>{
    const request=JSON.parse(String(init?.body));
    assert.ok(request.contents[0].parts[0].text.includes('never swap dimensions'));
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({type:null,date:null,rows:[
      {size:'001250.50 - 08.50 / 6000',grade:'EN31',weight_mt:1},
      {size:'8 / 1250',grade:'EN31',weight_mt:2},
    ]})}]}}]});
  },async()=>{
    const result=await extractPhoto(photo,'image/jpeg',key);
    assert.equal(result.rows[0].size,'1250.5x8.5x6000');assert.equal(result.rows[1].size,'8x1250');
  });
});

test('latency diagnostics report safe timings and token counts without image, prompt, key or model text',async()=>{
  const messages:unknown[][]=[];const info=console.info;console.info=(...args)=>messages.push(args);
  try {
    await withFetch(async()=>Response.json({usageMetadata:{thoughtsTokenCount:64,candidatesTokenCount:120},candidates:[{finishReason:'STOP',content:{parts:[{text:'{"type":null,"date":null,"rows":[]}'}]}}]}),
      async()=>{await extractPhoto(photo,'image/jpeg',key,undefined,['EN31'],{job_id:'test-job',attempt:1});});
    const started=messages.find(m=>m[0]==='Photo extraction started')?.[1] as any;
    const finished=messages.find(m=>m[0]==='Photo extraction response received')?.[1] as any;
    assert.equal(started.thinking_level,'LOW');assert.equal(started.image_bytes,photo.length);
    assert.equal(finished.thought_tokens,64);assert.equal(finished.finish_reason,'STOP');assert.equal(finished.job_id,'test-job');
    assert.ok(finished.duration_ms>=0);
    const logs=JSON.stringify(messages);assert.ok(!logs.includes(key));assert.ok(!logs.includes(photo.toString()));assert.ok(!logs.includes(photo.toString('base64')));assert.ok(!logs.includes('EN31'));
  } finally {console.info=info;}
});

test('empty, malformed and blocked results do not silently succeed', async () => {
  for (const result of [{}, { candidates: [{ content: { parts: [{ text: 'not JSON' }] } }] }, { candidates: [{ content: { parts: [{ text: 'null' }] } }] }]) {
    await withFetch(async () => Response.json(result), async () => { await assert.rejects(extractPhoto(photo, 'image/jpeg', key), HttpError); });
  }
  await withFetch(async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), async () => {
    await assert.rejects(extractPhoto(photo, 'image/jpeg', key), /smaller sections/);
  });
  await withFetch(async () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }), async () => {
    await assert.rejects(extractPhoto(photo, 'image/jpeg', key), /content filter/);
  });
});
