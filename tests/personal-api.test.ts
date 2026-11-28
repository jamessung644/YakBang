import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createYakbangMiddleware } from '../server/yakbang-api';
import type { DrugDetail } from '../server/medicine-service';
import { parseMedicationPlan } from '../src/lib/medication-plan';

const token = 'valid-personal-test-token-123456';
const userId = '10000000-0000-0000-0000-000000000001';
const itemSeq = '202106092';
async function fixture(registered = true) {
  const calls: string[] = [];
  const mine = { itemSeq, itemName: '공식 시험약', manufacturer: null, ingredientLabel: null, createdAt: '2026-11-06T00:00:00Z', learnedAt: null, plan: null };
  const detail: DrugDetail = { ...mine, ingredientEng: [], productType: null, sourceUrl: `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${itemSeq}`, source: '식품의약품안전처', retrievedAt: mine.createdAt, detailStatus: 'available', sections: { efficacy: null, usage: null, warnings: null, precautions: null, interactions: null, sideEffects: null, storage: null } };
  const middleware = createYakbangMiddleware({}, {
    async verifyToken(value) { return value === token ? { id: userId, google: true } : null; },
    medicine: { async search() { return []; }, async detail(id) { assert.equal(id, itemSeq); calls.push('official'); return detail; } },
    catalog: { async searchFoods() { return { items: [], truncated: false }; }, async searchIngredients() { return { items: [], truncated: false }; }, async getFoodDetail() { return null; }, async getInteractions() { return { ingredient: '', foodQuery: '', items: [], truncated: false }; } },
    photo: { async recognize() { throw new Error('unused'); } },
    myMedicines: {
      async list(id, jwt) { assert.equal(id, userId); assert.equal(jwt, token); return [mine]; },
      async add(id, value, jwt) { assert.equal(id, userId); assert.equal(jwt, token); assert.equal(value, detail); calls.push('save'); return mine; },
      async remove(id, seq) { assert.equal(id, userId); assert.equal(seq, itemSeq); return true; },
      async get() { return registered ? mine : null; },
      async has(id, seq, jwt) { assert.equal(id, userId); assert.equal(seq, itemSeq); assert.equal(jwt, token); calls.push('ownership'); return registered; },
      async markLearned() { return mine; },
      async savePlan(id, seq, input, jwt) { assert.equal(id, userId); assert.equal(seq, itemSeq); assert.equal(jwt, token); const plan = input === null ? null : parseMedicationPlan(input); calls.push('plan'); return { ...mine, plan }; },
    },
    personalLearning: {
      async getLesson(seq) { assert.equal(seq, itemSeq); calls.push('lesson'); return { status: 'insufficient', reason: 'fixture', lesson: { id: `medicine-${itemSeq}`, title: '시험', subtitle: '', intro: '', category: '기본부터', color: 'blue', icon: 'pill', minutes: 3, cards: [], sources: [] } }; },
      async getQuiz() { calls.push('quiz'); throw new Error('must not be reached without membership'); },
    },
  });
  const server = createServer((req, res) => { void middleware(req, res, () => { res.writeHead(404); res.end(); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); const address = server.address(); assert.ok(address && typeof address === 'object');
  const request = (path: string, body?: unknown, signedIn = true) => fetch(`http://127.0.0.1:${address.port}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { ...(signedIn ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { calls, request, close: async () => { server.closeAllConnections(); server.close(); await once(server, 'close'); } };
}
test('anonymous visitors cannot access personal lists, registration or personalized questions', async () => {
  const server = await fixture();
  try {
    assert.equal((await server.request('/api/my-medicines', undefined, false)).status, 401);
    assert.equal((await server.request('/api/my-medicines', { itemSeq }, false)).status, 401);
    assert.equal((await server.request('/api/my-learning/quiz', { itemSeq }, false)).status, 401);
    assert.deepEqual(server.calls, []);
  } finally { await server.close(); }
});
test('registration accepts only a product identifier and re-fetches its official identity before saving', async () => {
  const server = await fixture();
  try {
    assert.equal((await server.request('/api/my-medicines', { itemSeq, user_id: 'someone-else' })).status, 400);
    assert.equal((await server.request('/api/my-medicines', { itemSeq, itemName: 'invented facts' })).status, 400);
    assert.equal((await server.request('/api/my-medicines', { itemSeq })).status, 200);
    assert.deepEqual(server.calls, ['official', 'save']);
  } finally { await server.close(); }
});
test('personal material and question generation require an owned registration, even for valid Google sessions', async () => {
  const server = await fixture(false);
  try {
    assert.equal((await server.request(`/api/my-learning?itemSeq=${itemSeq}`)).status, 404);
    assert.equal((await server.request('/api/my-learning/quiz', { itemSeq })).status, 404);
    assert.deepEqual(server.calls, ['ownership', 'ownership']);
  } finally { await server.close(); }
});
test('registered medicine returns its actual material status instead of a generic personalized substitute', async () => {
  const server = await fixture();
  try {
    const response = await server.request(`/api/my-learning?itemSeq=${itemSeq}`);
    assert.equal(response.status, 200); assert.equal((await response.json()).status, 'insufficient');
    assert.deepEqual(server.calls, ['ownership', 'lesson']);
  } finally { await server.close(); }
});
test('medication plan endpoint requires authentication, rejects extra identity fields and forwards only the verified owner', async () => {
  const server = await fixture();
  const plan = { startDate: '2026-11-07', daysSupply: 7, dosesPerDay: null, unitsPerDose: null, unitLabel: null, reminderTimes: [], reminderEnabled: false, timezone: 'Asia/Seoul' };
  try {
    assert.equal((await server.request('/api/my-medicines/plan', { itemSeq, plan }, false)).status, 401);
    assert.equal((await server.request('/api/my-medicines/plan')).status, 405);
    for (const body of [{ itemSeq }, { itemSeq, plan, userId: 'another-user' }, { itemSeq: 'invalid', plan }, { itemSeq, plan: 'x'.repeat(5000) }]) {
      assert.ok([400, 413].includes((await server.request('/api/my-medicines/plan', body)).status));
    }
    assert.deepEqual(server.calls, []);
    const response = await server.request('/api/my-medicines/plan', { itemSeq, plan });
    assert.equal(response.status, 200); assert.deepEqual((await response.json()).plan, plan);
    assert.deepEqual(server.calls, ['plan']);
  } finally { await server.close(); }
});
