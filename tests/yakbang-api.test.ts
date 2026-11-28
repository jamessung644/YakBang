import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createYakbangMiddleware } from '../server/yakbang-api';

const token = 'verified-test-token-123456789';
async function app(verify: 'valid' | 'invalid' | 'email' = 'valid') {
  const calls: string[] = [];
  const middleware = createYakbangMiddleware({}, {
    async verifyToken(value) { calls.push('verify'); return value === token && verify !== 'invalid' ? { id: 'test-user', google: verify !== 'email' } : null; },
    medicine: { async search() { calls.push('medicine'); return []; }, async detail() { throw new Error('unused'); } },
    catalog: {
      async searchFoods(_query, value) { assert.equal(value, token); calls.push('foods'); return { items: [], truncated: false }; },
      async searchIngredients() { return { items: [], truncated: false }; },
      async getFoodDetail() { return null; },
      async getInteractions() { return { ingredient: '', foodQuery: '', items: [], truncated: false }; },
    },
    photo: { async recognize() { calls.push('photo'); return { rawText: 'fixture', candidates: [], provider: 'Google Cloud Vision' }; } },
  });
  const server = createServer((req, res) => { void middleware(req, res, () => { res.writeHead(404); res.end(); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { calls, url: `http://127.0.0.1:${address.port}`, close: async () => { server.closeAllConnections(); server.close(); await once(server, 'close'); } };
}
test('all data and photo routes reject anonymous requests before touching upstream services', async () => {
  const server = await app();
  try {
    for (const path of ['/api/medicines/search?q=test', '/api/medicines/detail?id=123456', '/api/catalog/foods?q=milk', '/api/catalog/food?id=1&kind=food', '/api/catalog/ingredients?q=warfarin', '/api/catalog/interactions?ingredient=warfarin', '/api/photo']) {
      const response = await fetch(server.url + path, { method: path === '/api/photo' ? 'POST' : 'GET' });
      assert.equal(response.status, 401, path);
    }
    assert.deepEqual(server.calls, []);
  } finally { await server.close(); }
});
test('expired and non-Google identities cannot use search', async () => {
  for (const identity of ['invalid', 'email'] as const) {
    const server = await app(identity);
    try {
      const response = await fetch(server.url + '/api/catalog/foods?q=milk', { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, identity === 'invalid' ? 401 : 403);
      assert.deepEqual(server.calls, ['verify']);
    } finally { await server.close(); }
  }
});
test('verified Google identity passes user token to DB service and responses are not cached', async () => {
  const server = await app();
  try {
    const response = await fetch(server.url + '/api/catalog/foods?q=milk', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(server.calls, ['verify', 'foods']);
  } finally { await server.close(); }
});
test('cross-origin photo requests and oversized bodies cannot spend OCR quota', async () => {
  const server = await app();
  try {
    const forbidden = await fetch(server.url + '/api/photo', { method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: 'https://other.example' } });
    assert.equal(forbidden.status, 403); assert.equal(server.calls.length, 0);
    const oversized = await fetch(server.url + '/api/photo', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ imageBase64: 'A'.repeat(4.2 * 1024 * 1024), mimeType: 'image/png' }) });
    assert.equal(oversized.status, 413); assert.ok(!server.calls.includes('photo'));
  } finally { await server.close(); }
});
