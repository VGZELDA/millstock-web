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
    assert.equal(String(input), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    const headers = new Headers(init?.headers); assert.equal(headers.get('x-goog-api-key'), key);
    const request = JSON.parse(String(init?.body));
    assert.equal(request.contents[0].parts[1].inlineData.data, photo.toString('base64'));
    return Response.json({ candidates: [{ content: { parts: [{ thought: true, text: 'not JSON' }, { text: JSON.stringify({ type: 'production', date: '2026-02-30', rows: [null, { size: '1250x8', grade: 'en31', weight_mt: 1.25 }, { size: '100x5', grade: 'MS', weight_mt: -2 }] }) }] } }] });
  }, async () => {
    const result = await extractPhoto(photo, 'image/jpeg', key);
    assert.equal(result.type, 'production'); assert.equal(result.date, null);
    assert.equal(result.rows.length, 2); assert.equal(result.rows[0].grade, 'EN31');
    assert.equal(result.rows[1].weight_mt, null);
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

test('timeouts have a useful 504 response', async () => {
  const previousLog = console.error; console.error = () => {};
  try {
    await withFetch(async () => { throw new DOMException('Timed out', 'TimeoutError'); }, async () => {
      await assert.rejects(extractPhoto(photo, 'image/jpeg', key), error => error instanceof HttpError && error.status === 504 && /timed out/.test(error.message));
    });
  } finally { console.error = previousLog; }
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
