import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApiHandler, restoreRoutedUrl } from '../server/api-handler';

test('restores the original /api path carried by the Vercel route', () => {
  assert.equal(restoreRoutedUrl('/api?__yakbang_path=medicines/search&q=%ED%83%80%EC%9D%B4'), '/api/medicines/search?q=%ED%83%80%EC%9D%B4');
  assert.equal(restoreRoutedUrl('/api?__yakbang_path=quiz'), '/api/quiz');
  assert.equal(restoreRoutedUrl('/api/config'), '/api/config');
  assert.equal(restoreRoutedUrl('/api?__yakbang_path=../secret'), '/api/__invalid');
  assert.equal(restoreRoutedUrl('/api?__yakbang_path=a//b'), '/api/__invalid');
});

async function serve(handler: ReturnType<typeof createApiHandler>): Promise<{ server: Server; base: string }> {
  const server = createServer((request, response) => { void handler(request, response); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test('one handler serves quiz and yakbang routes and 404s the rest', async () => {
  const { server, base } = await serve(createApiHandler({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-anon-key' }));
  try {
    const config = await fetch(`${base}/api?__yakbang_path=config`);
    assert.equal(config.status, 200);
    assert.deepEqual(await config.json(), { supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'public-anon-key' });

    const search = await fetch(`${base}/api?__yakbang_path=medicines/search&q=abc`);
    assert.equal(search.status, 401);
    assert.equal((await search.json()).code, 'LOGIN_REQUIRED');

    const quiz = await fetch(`${base}/api?__yakbang_path=quiz`, { method: 'GET' });
    assert.equal(quiz.status, 405);

    const missing = await fetch(`${base}/api?__yakbang_path=nope`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, 'NOT_FOUND');
  } finally { server.close(); }
});

test('reports missing configuration instead of exposing anything', async () => {
  const { server, base } = await serve(createApiHandler({}));
  try {
    const response = await fetch(`${base}/api/config`);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'NOT_CONFIGURED');
  } finally { server.close(); }
});

test('public sample quiz is rate limited per client address', async () => {
  const { createQuizMiddleware } = await import('../server/quiz-api');
  let calls = 0;
  const middleware = createQuizMiddleware({ getQuiz: async () => { calls++; return { ok: true } as never; } }, { limit: 2, windowMs: 60_000 });
  const server = createServer((req, res) => { void middleware(req, res, () => { res.writeHead(404); res.end(); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (ip: string) => fetch(`${base}/api/quiz`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip }, body: JSON.stringify({ lessonId: 'grapefruit' }) });
  try {
    assert.equal((await post('1.1.1.1')).status, 200);
    assert.equal((await post('1.1.1.1')).status, 200);
    const limited = await post('1.1.1.1');
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).code, 'RATE_LIMIT');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await post('2.2.2.2')).status, 200);
    assert.equal(calls, 3);
  } finally { server.close(); }
});
