import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMyMedicinesService, MyMedicinesError } from '../server/my-medicines-service';
import type { DrugDetail } from '../server/medicine-service';
import type { MedicationPlan } from '../src/lib/medication-plan';

const config = { supabaseUrl: 'https://medicines-unit.example.test', anonKey: 'public-unit-test-key' };
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const product = '202600001';
const row = { user_id: owner, item_seq: product, item_name: '검증용 가상약 10밀리그램', manufacturer: null, ingredient_label: '검증용 성분', created_at: '2026-11-06T00:00:00+00:00', learned_at: null };
const detail: DrugDetail = {
  itemSeq: product, itemName: row.item_name, manufacturer: null, ingredientLabel: row.ingredient_label, ingredientEng: [], productType: null,
  sourceUrl: `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${product}`, source: '식품의약품안전처', retrievedAt: '2026-11-06T00:00:00Z', detailStatus: 'not_listed',
  sections: { efficacy: null, usage: null, warnings: null, precautions: null, interactions: null, sideEffects: null, storage: null },
};
const failure = (code: string) => (error: unknown) => error instanceof MyMedicinesError && error.code === code;

test('private listing sends the current user token and owner filter, without returning owner identifiers', async () => {
  const tokens: string[] = [];
  const service = createMyMedicinesService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/yakbang_user_medicines');
    assert.equal(url.searchParams.get('user_id'), `eq.${owner}`);
    assert.equal(init?.method, 'GET'); assert.equal(init?.cache, 'no-store');
    assert.equal(new Headers(init?.headers).get('apikey'), config.anonKey);
    tokens.push(new Headers(init?.headers).get('Authorization') ?? '');
    return Response.json([row]);
  } });
  const items = await service.list(owner, 'first-token');
  await service.list(owner, 'second-token');
  assert.deepEqual(tokens, ['Bearer first-token', 'Bearer second-token']);
  assert.equal(items[0].itemSeq, product); assert.equal(items[0].learnedAt, null);
  assert.equal(items[0].plan, null); // Records saved before plans remain usable.
  assert.equal('user_id' in items[0], false);
});

test('saving a user-entered plan patches only that plan on the exact owned medicine; null removes it', async () => {
  const plan: MedicationPlan = { startDate: '2026-11-07', daysSupply: 7, dosesPerDay: null, unitsPerDose: null, unitLabel: null, reminderTimes: [], timezone: 'Asia/Seoul', reminderEnabled: false };
  const service = createMyMedicinesService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(init?.method, 'PATCH');
    assert.equal(url.searchParams.get('user_id'), `eq.${owner}`);
    assert.equal(url.searchParams.get('item_seq'), `eq.${product}`);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer user-token');
    const body = JSON.parse(init?.body as string);
    assert.deepEqual(Object.keys(body), ['medication_plan']);
    assert.ok(body.medication_plan === null || body.medication_plan.daysSupply === 7);
    return Response.json([{ ...row, medication_plan: body.medication_plan }]);
  } });
  assert.deepEqual((await service.savePlan(owner, product, plan, 'user-token')).plan, plan);
  assert.equal((await service.savePlan(owner, product, null, 'user-token')).plan, null);
  let calls = 0;
  const rejecting = createMyMedicinesService({ ...config, fetchImpl: async () => { calls++; return Response.json([]); } });
  await assert.rejects(rejecting.savePlan(owner, product, { ...plan, daysSupply: 0 }, 'user-token'), failure('INVALID_MEDICATION_PLAN'));
  await assert.rejects(rejecting.savePlan(owner, product, { ...plan, user_id: other }, 'user-token'), failure('INVALID_MEDICATION_PLAN'));
  await assert.rejects(rejecting.savePlan(owner, product, undefined, 'user-token'), failure('INVALID_MEDICATION_PLAN'));
  assert.equal(calls, 0);
  await assert.rejects(rejecting.savePlan(owner, product, plan, 'user-token'), failure('MY_MEDICINE_NOT_FOUND'));
  for (const invalid of [{ ...row, user_id: other, medication_plan: plan }, { ...row, medication_plan: { ...plan, daysSupply: 8 } }, { ...row, medication_plan: { ...plan, daysSupply: '7' } }]) {
    const wrong = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([invalid]) });
    await assert.rejects(wrong.savePlan(owner, product, plan, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
  }
});

test('only verified product display metadata is inserted; photos, dose, sections and learning flags are excluded', async () => {
  const service = createMyMedicinesService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(init?.method, 'POST');
    assert.equal(url.searchParams.get('on_conflict'), 'user_id,item_seq');
    assert.equal(new Headers(init?.headers).get('Prefer'), 'return=representation,resolution=ignore-duplicates');
    assert.deepEqual(JSON.parse(init?.body as string), { user_id: owner, item_seq: product, item_name: row.item_name, manufacturer: null, ingredient_label: row.ingredient_label });
    return Response.json([row], { status: 201 });
  } });
  assert.equal((await service.add(owner, { ...detail, rawPhoto: 'not-for-storage', dose: 7, learnedAt: 'forged' } as DrugDetail, 'user-token')).itemName, row.item_name);
});

test('repeated registration returns the existing row without resetting its completion or overwriting product fields', async () => {
  const methods: string[] = [];
  const completed = { ...row, learned_at: '2026-11-06T01:00:00+00:00' };
  const service = createMyMedicinesService({ ...config, fetchImpl: async (_input, init) => {
    methods.push(init?.method ?? '');
    return Response.json(init?.method === 'POST' ? [] : [completed]);
  } });
  const saved = await service.add(owner, detail, 'user-token');
  assert.deepEqual(methods, ['POST', 'GET']);
  assert.equal(saved.learnedAt, completed.learned_at);
  const raced = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([]) });
  await assert.rejects(raced.add(owner, detail, 'user-token'), failure('MY_MEDICINES_RETRY'));
});

test('exact product ownership is checked on read, insert and delete responses', async () => {
  for (const wrong of [{ ...row, user_id: other }, { ...row, item_seq: '202600002' }]) {
    const service = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([wrong]) });
    await assert.rejects(service.get(owner, product, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
    await assert.rejects(service.add(owner, detail, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
    await assert.rejects(service.remove(owner, product, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
  }
});

test('deleting one medicine always scopes both user and stable product ID, and missing rows are harmless', async () => {
  let calls = 0;
  const service = createMyMedicinesService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input)); calls++;
    assert.equal(init?.method, 'DELETE');
    assert.equal(url.searchParams.get('user_id'), `eq.${owner}`);
    assert.equal(url.searchParams.get('item_seq'), `eq.${product}`);
    assert.equal(init?.body, undefined);
    return Response.json(calls === 1 ? [row] : []);
  } });
  assert.equal(await service.remove(owner, product, 'user-token'), true);
  assert.equal(await service.remove(owner, product, 'user-token'), false);
});

test('learning completion changes only learned_at and requires a matching saved medicine', async () => {
  const before = Date.now();
  const service = createMyMedicinesService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(init?.method, 'PATCH');
    assert.equal(url.searchParams.get('user_id'), `eq.${owner}`);
    assert.equal(url.searchParams.get('item_seq'), `eq.${product}`);
    const body = JSON.parse(init?.body as string);
    assert.deepEqual(Object.keys(body), ['learned_at']);
    assert.ok(Date.parse(body.learned_at) >= before);
    return Response.json([{ ...row, learned_at: body.learned_at }]);
  } });
  assert.ok((await service.markLearned(owner, product, 'user-token')).learnedAt);
  const missing = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([]) });
  await assert.rejects(missing.markLearned(owner, product, 'user-token'), failure('MY_MEDICINE_NOT_FOUND'));
  const notUpdated = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([row]) });
  await assert.rejects(notUpdated.markLearned(owner, product, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
});

test('unsafe identities and invalid official product metadata never reach the database', async () => {
  let calls = 0;
  const service = createMyMedicinesService({ ...config, fetchImpl: async () => { calls++; return Response.json([]); } });
  await assert.rejects(service.list('other-user&limit=99', 'user-token'), failure('AUTH_REQUIRED'));
  await assert.rejects(service.list(owner, ''), failure('AUTH_REQUIRED'));
  await assert.rejects(service.get(owner, '123456&user_id=other', 'user-token'), failure('INVALID_MEDICINE'));
  await assert.rejects(service.remove(owner, '*', 'user-token'), failure('INVALID_MEDICINE'));
  await assert.rejects(service.add(owner, { ...detail, source: 'client guess' } as unknown as DrugDetail, 'user-token'), failure('INVALID_MEDICINE'));
  await assert.rejects(service.add(owner, { ...detail, itemName: '' }, 'user-token'), failure('INVALID_MEDICINE'));
  assert.equal(calls, 0);
});

test('pagination preserves complete results and does not silently mix another account', async () => {
  const service = createMyMedicinesService({ ...config, fetchImpl: async input => {
    const offset = Number(new URL(String(input)).searchParams.get('offset'));
    return Response.json(offset === 0 ? Array.from({ length: 100 }, (_, index) => ({ ...row, item_seq: String(202600001 + index) })) : [{ ...row, item_seq: '202600101' }]);
  } });
  assert.equal((await service.list(owner, 'user-token')).length, 101);
  const leaked = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([{ ...row, user_id: other }]) });
  await assert.rejects(leaked.list(owner, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
});

test('missing medicines differ from schema failures, malformed records and transport errors', async () => {
  const empty = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json([]) });
  assert.equal(await empty.get(owner, product, 'user-token'), null);
  assert.equal(await empty.has(owner, product, 'user-token'), false);
  const missingSchema = createMyMedicinesService({ ...config, fetchImpl: async () => new Response('private relation name', { status: 404 }) });
  await assert.rejects(missingSchema.list(owner, 'user-token'), failure('MY_MEDICINES_NOT_CONFIGURED'));
  for (const data of [{ data: [] }, [null], [{ ...row, created_at: 'invalid' }], [{ ...row, ingredient_label: 123 }], [row, row]]) {
    const service = createMyMedicinesService({ ...config, fetchImpl: async () => Response.json(data) });
    await assert.rejects(service.get(owner, product, 'user-token'), failure('MY_MEDICINES_INVALID_RESPONSE'));
  }
  for (const status of [401, 403, 429, 500]) {
    const service = createMyMedicinesService({ ...config, fetchImpl: async () => new Response('private detail', { status }) });
    await assert.rejects(service.list(owner, 'user-token'), (error: unknown) => error instanceof MyMedicinesError && !error.message.includes('private'));
  }
  const offline = createMyMedicinesService({ ...config, fetchImpl: async () => { throw new Error('private transport detail'); } });
  await assert.rejects(offline.list(owner, 'user-token'), failure('MY_MEDICINES_UNAVAILABLE'));
});
