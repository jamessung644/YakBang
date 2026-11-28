import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createAuthVerifier, createYakbangMiddleware } from '../server/yakbang-api';

const config = { supabaseUrl: 'https://auth-unit.example.test', supabaseAnonKey: 'public-unit-test-key' };
const token = 'verified-unit-test-token-1234567890';
const unavailable = (error: unknown) => error instanceof Error && 'status' in error && error.status === 503
  && 'code' in error && error.code === 'AUTH_UNAVAILABLE' && !error.message.includes('private');

test('auth infrastructure failures and rate limits are unavailable, never invalid sessions', async () => {
  for (const status of [429, 500, 502, 503, 504, 520]) {
    const verify = createAuthVerifier(config, async () => Response.json({ message: 'private upstream details' }, { status }));
    await assert.rejects(verify(token), unavailable);
  }
  for (const error of [new Error('private network detail'), new DOMException('private timeout detail', 'TimeoutError')]) {
    const verify = createAuthVerifier(config, async () => { throw error; });
    await assert.rejects(verify(token), unavailable);
  }
});

test('every auth request is bounded and sends only the supplied user token to the configured service', async () => {
  let signal: AbortSignal | undefined;
  const verify = createAuthVerifier(config, async (input, init) => {
    assert.equal(String(input), `${config.supabaseUrl}/auth/v1/user`);
    assert.equal(init?.method, 'GET');
    assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${token}`);
    signal = init?.signal ?? undefined;
    assert.ok(signal);
    assert.equal(signal.aborted, false);
    return Response.json({ id: 'google-user', app_metadata: { provider: 'google' }, identities: [{ provider: 'google' }] });
  });
  assert.deepEqual(await verify(token), { id: 'google-user', google: true });
  assert.ok(signal);
});

test('actual rejected sessions remain invalid, and email identities do not become Google identities', async () => {
  for (const status of [401, 403]) {
    assert.equal(await createAuthVerifier(config, async () => Response.json({ code: 'bad_jwt', message: 'expired token' }, { status }))(token), null);
  }
  assert.equal(await createAuthVerifier(config, async () => Response.json({ code: 'bad_jwt' }, { status: 400, headers: { 'X-Supabase-Api-Version': '2024-01-01' } }))(token), null);
  assert.deepEqual(await createAuthVerifier(config, async () => Response.json({ id: 'email-user', app_metadata: { provider: 'email' }, identities: [{ provider: 'email' }] }))(token), { id: 'email-user', google: false });
  for (const body of [{}, { id: null }, { id: '' }]) {
    await assert.rejects(createAuthVerifier(config, async () => Response.json(body))(token), unavailable);
  }
});

test('middleware returns 503 on auth outage without calling protected data services', async () => {
  let dataCalls = 0;
  const middleware = createYakbangMiddleware({}, {
    verifyToken: createAuthVerifier(config, async () => Response.json({ message: 'private auth outage' }, { status: 503 })),
    medicine: { async search() { dataCalls++; return []; }, async detail() { throw new Error('unused'); } },
    catalog: {
      async searchFoods() { dataCalls++; return { items: [], truncated: false }; },
      async searchIngredients() { return { items: [], truncated: false }; },
      async getFoodDetail() { return null; },
      async getInteractions() { return { ingredient: '', foodQuery: '', items: [], truncated: false }; },
    },
    photo: { async recognize() { throw new Error('unused'); } },
  });
  const server = createServer((req, res) => { void middleware(req, res, () => { res.writeHead(404); res.end(); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address === 'object');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/catalog/foods?q=milk`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.code, 'AUTH_UNAVAILABLE');
    assert.equal(body.message.includes('private'), false);
    assert.equal(dataCalls, 0);
  } finally { server.closeAllConnections(); server.close(); await once(server, 'close'); }
});
