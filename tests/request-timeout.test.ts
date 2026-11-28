import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundedAuthFetch, RequestTimeoutError, withRequestTimeout } from '../src/lib/request-timeout';

test('a never-settling operation is aborted and bounded, even when it ignores cancellation', async () => {
  let seen: AbortSignal | undefined;
  await assert.rejects(withRequestTimeout(signal => { seen = signal; return new Promise(() => {}); }, 10, 'safe timeout'), RequestTimeoutError);
  assert.equal(seen?.aborted, true);
});

test('response-body stalls become retryable auth failures rather than rejected sessions', async () => {
  const fetcher: typeof fetch = async () => new Response(new ReadableStream({ start() {} }), { status: 200 });
  const response = await createBoundedAuthFetch(fetcher, 10)('https://fixture.invalid/auth/v1/token');
  assert.equal(response.status, 503);
  assert.equal((await response.json()).message, 'Authentication service temporarily unavailable');
});

test('auth transport failures hide details and preserve actual authorization rejection statuses', async () => {
  const unavailable = await createBoundedAuthFetch(async () => { throw new Error('secret transport detail'); }, 10)('https://fixture.invalid');
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.text()).includes('secret'), false);
  const rejected = await createBoundedAuthFetch(async () => Response.json({ error: 'invalid_grant' }, { status: 400 }), 10)('https://fixture.invalid');
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).error, 'invalid_grant');
});

test('caller cancellation rejects immediately without waiting for the deadline', async () => {
  const controller = new AbortController(); controller.abort(); let called = false;
  await assert.rejects(withRequestTimeout(async () => { called = true; return 'never'; }, 1000, 'timeout', controller.signal), { name: 'AbortError' });
  assert.equal(called, false);
});

test('late operation completion does not replace a timeout result', async () => {
  let finish: ((value: string) => void) | undefined;
  const task = withRequestTimeout<string>(() => new Promise(resolve => { finish = resolve; }), 10, 'timed out');
  await assert.rejects(task, { message: 'timed out' }); finish?.('late');
  await assert.rejects(task, { message: 'timed out' });
});
