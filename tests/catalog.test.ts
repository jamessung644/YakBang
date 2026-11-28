import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CatalogError, createCatalogService } from '../server/catalog-service';

const config = { supabaseUrl: 'https://catalog.example.test', anonKey: 'public-test-key' };
const food = { food_code: 'F001', food_name: '우유', manufacturer: '제조사', source_name: null, serving_size: '100 ml', main_category: '음료' };
const supplement = { id: 3, product_name: '칼슘 영양제', main_ingredient: '칼슘', source: '기록된 출처', serving_size: null };
const evidence = (id: number, description: string, ingredient = 'Warfarin') => ({ id, drug_name: ingredient, interaction_description: description, source: null, source_reference: null });
const failure = (code: string) => (error: unknown) => error instanceof CatalogError && error.code === code;

test('catalog requests are read-only and carry each caller token, never an admin key or shared token', async () => {
  const tokens: string[] = [];
  const service = createCatalogService({ ...config, fetchImpl: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, config.supabaseUrl);
    assert.equal(init?.method, 'GET');
    assert.equal(init?.body, undefined);
    assert.equal(new Headers(init?.headers).get('apikey'), config.anonKey);
    tokens.push(new Headers(init?.headers).get('Authorization') ?? '');
    assert.equal(url.searchParams.has('or'), false);
    return Response.json(url.pathname.endsWith('processed_foods') ? [food] : [supplement]);
  } });
  const first = await service.searchFoods('우유', 'user-one');
  await service.searchFoods('칼슘', 'user-two');
  assert.deepEqual(tokens.slice(0, 3), Array(3).fill('Bearer user-one'));
  assert.deepEqual(tokens.slice(3), Array(3).fill('Bearer user-two'));
  assert.equal(first.items.length, 2);
  assert.equal(first.items.find(item => item.kind === 'food')?.source, null);
  assert.equal(first.items.find(item => item.kind === 'supplement')?.mainIngredient, '칼슘');
});

test('wildcards, filter grammar, control characters, excessive queries and empty tokens make no requests', async () => {
  let calls = 0;
  const service = createCatalogService({ ...config, fetchImpl: async () => { calls++; return Response.json([]); } });
  for (const query of ['', '%', '*', '_', 'milk\\', 'milk&limit=9999', 'milk\n', 'x'.repeat(81)]) {
    await assert.rejects(service.searchFoods(query, 'user'), failure('INVALID_QUERY'));
    await assert.rejects(service.searchIngredients(query, 'user'), failure('INVALID_QUERY'));
    await assert.rejects(service.getInteractions(query, '', 'user'), failure('INVALID_QUERY'));
  }
  await assert.rejects(service.searchFoods('우유', ''), failure('AUTH_REQUIRED'));
  await assert.rejects(service.searchFoods('우유', 'token\r\nother'), failure('AUTH_REQUIRED'));
  await assert.rejects(service.getFoodDetail('1&select=*', 'food', 'user'), failure('INVALID_SELECTION'));
  assert.equal(calls, 0);
});

test('ingredient Korean aliases use exact ingredient names and deduplicate source rows', async () => {
  const queries: string[] = [];
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const url = new URL(String(input));
    queries.push(url.searchParams.get('drug_name') ?? '');
    return Response.json([{ drug_name: 'Warfarin', source: null }, { drug_name: 'warfarin', source: 'DrugBank' }]);
  } });
  assert.deepEqual(await service.searchIngredients('와파린', 'user'), { items: [{ name: 'warfarin', source: 'DrugBank' }], truncated: false });
  assert.deepEqual(queries, ['ilike.warfarin']);
});

test('ingredient and food caps are explicit, even if many source rows collapse into one ingredient', async () => {
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('drug_food_interactions')) return Response.json(Array.from({ length: 201 }, () => ({ drug_name: 'Warfarin', source: null })));
    return Response.json(url.pathname.endsWith('processed_foods') ? Array.from({ length: 21 }, (_, i) => ({ ...food, food_code: `F${i}`, food_name: `우유 ${i}` })) : []);
  } });
  assert.equal((await service.searchIngredients('war', 'user')).truncated, true);
  const foods = await service.searchFoods('우유', 'user');
  assert.equal(foods.truncated, true);
  assert.equal(foods.items.length, 20);
});

test('evidence uses exact ingredient names, preserves original source, and rejects unsafe source links', async () => {
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('drug_name'), 'ilike.Warfarin');
    assert.equal(url.searchParams.get('offset'), '0');
    return Response.json([
      { ...evidence(1, 'Avoid grapefruit.'), source: 'Source A', source_reference: 'https://example.test/source' },
      { ...evidence(2, 'Read the label.'), source_reference: 'javascript:alert(1)' },
    ]);
  } });
  const result = await service.getInteractions('Warfarin', '', 'user');
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].description, 'Avoid grapefruit.');
  assert.equal(result.items[0].sourceUrl, 'https://example.test/source');
  assert.equal(result.items[1].sourceUrl, null);
  assert.equal(result.items[1].source, null);
  assert.equal(result.items[0].foodMatched, false);
  const wrong = createCatalogService({ ...config, fetchImpl: async () => Response.json([evidence(1, 'Different drug.', 'Warfarin sodium')]) });
  await assert.rejects(wrong.getInteractions('Warfarin', '', 'user'), failure('CATALOG_INVALID_RESPONSE'));
});

test('food matching uses direct words and explicit synonyms, excludes milk thistle, and never infers composition', async () => {
  const service = createCatalogService({ ...config, fetchImpl: async () => Response.json([
    evidence(1, 'Grapefruit juice may affect the medicine.'),
    evidence(2, 'Vitamin K intake should be consistent.'),
    evidence(3, 'Milk thistle may interact.'),
    evidence(4, 'Avoid almond milk for this example.'),
    evidence(5, 'Take with milk.'),
    evidence(6, 'The patient is an ironworker.'),
  ]) });
  assert.deepEqual((await service.getInteractions('Warfarin', '자몽', 'user')).items.map(item => item.id), ['1']);
  assert.deepEqual((await service.getInteractions('Warfarin', '우유', 'user')).items.map(item => item.id), ['5']);
  assert.deepEqual((await service.getInteractions('Warfarin', '시금치', 'user')).items, []);
  assert.deepEqual((await service.getInteractions('Warfarin', '철분', 'user')).items, []);
});

test('evidence pagination keeps later matches and marks the bounded read as incomplete', async () => {
  const offsets: number[] = [];
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const offset = Number(new URL(String(input)).searchParams.get('offset'));
    offsets.push(offset);
    return Response.json(Array.from({ length: 100 }, (_, i) => evidence(offset + i, offset + i === 450 ? 'Avoid grapefruit.' : 'General information.')));
  } });
  const result = await service.getInteractions('warfarin', '자몽', 'user');
  assert.deepEqual(offsets, [0, 100, 200, 300, 400]);
  assert.deepEqual(result.items.map(item => item.id), ['450']);
  assert.equal(result.truncated, true);
});

test('food details keep zero distinct from unknown and do not manufacture supplement nutrient quantities', async () => {
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('supplements')) return Response.json([supplement]);
    assert.equal(url.searchParams.get('food_code'), 'eq.F001');
    return Response.json([{ ...food, energy_kcal: 0, calcium_mg: '125.5', iron_mg: '', sugar_g: null, fat_g: -1, carbs_g: '12 g' }]);
  } });
  const detail = await service.getFoodDetail('F001', 'food', 'user');
  assert.deepEqual(detail?.nutrients, [{ name: '열량', amount: 0, unit: 'kcal' }, { name: '칼슘', amount: 125.5, unit: 'mg' }]);
  assert.ok(detail?.missingNutrients.includes('철'));
  assert.equal(detail?.servingSize, '100 ml');
  assert.equal(detail?.referenceDate, null);
  const supplementDetail = await service.getFoodDetail('3', 'supplement', 'user');
  assert.deepEqual(supplementDetail?.nutrients, []);
  assert.equal(supplementDetail?.servingSize, null);
});

test('not found, ambiguity, malformed records and upstream failures remain distinct from successful empty evidence', async () => {
  const empty = createCatalogService({ ...config, fetchImpl: async () => Response.json([]) });
  assert.equal(await empty.getFoodDetail('F001', 'food', 'user'), null);
  const ambiguous = createCatalogService({ ...config, fetchImpl: async () => Response.json([food, food]) });
  await assert.rejects(ambiguous.getFoodDetail('F001', 'food', 'user'), failure('CATALOG_INVALID_RESPONSE'));
  const wrongId = createCatalogService({ ...config, fetchImpl: async () => Response.json([{ ...food, food_code: 'other' }]) });
  await assert.rejects(wrongId.getFoodDetail('F001', 'food', 'user'), failure('CATALOG_INVALID_RESPONSE'));
  for (const body of [{ data: [] }, [null], [{ id: 1, drug_name: 'Warfarin', interaction_description: '' }]]) {
    const malformed = createCatalogService({ ...config, fetchImpl: async () => Response.json(body) });
    await assert.rejects(malformed.getInteractions('Warfarin', '', 'user'), failure('CATALOG_INVALID_RESPONSE'));
  }
  for (const status of [401, 403, 429, 500]) {
    const broken = createCatalogService({ ...config, fetchImpl: async () => new Response('private upstream details', { status }) });
    await assert.rejects(broken.getInteractions('Warfarin', '', 'user'), (error: unknown) => error instanceof CatalogError && !error.message.includes('private'));
  }
  const network = createCatalogService({ ...config, fetchImpl: async () => { throw new Error('private network details'); } });
  await assert.rejects(network.getInteractions('Warfarin', '', 'user'), failure('CATALOG_UNAVAILABLE'));
});

test('DrugBank exact ester identity wins and verified synonyms are only a fallback', async () => {
  const queries: string[] = [];
  const data = [evidence(1, 'Take with food.', 'Prednisolone acetate'), evidence(2, 'Avoid alcohol.', 'Acetaminophen'), evidence(3, 'Avoid grapefruit products.', 'Amlodipine')];
  const service = createCatalogService({ ...config, fetchImpl: async input => {
    const query = new URL(String(input)).searchParams.get('drug_name')!;
    queries.push(query);
    return Response.json(data.filter(row => `ilike.${row.drug_name}`.toLowerCase() === query.toLowerCase()));
  } });
  const exact = await service.getInteractions('Prednisolone acetate', '', 'user');
  assert.equal(exact.items[0].ingredient, 'Prednisolone acetate');
  assert.deepEqual(queries, ['ilike.Prednisolone acetate']);
  const alias = await service.getInteractions('paracetamol', '맥주', 'user');
  assert.equal(alias.status, 'matched'); assert.equal(alias.matchedIngredient, 'Acetaminophen');
  assert.ok(alias.mappingSource); assert.equal(alias.items[0].description, 'Avoid alcohol.');
  assert.equal((await service.getInteractions('amlodipine besylate', '자몽', 'user')).items.length, 1);
  assert.equal((await service.getInteractions('acetaminophen', '무알코올 맥주', 'user')).status, 'food_not_found');
  assert.equal((await service.getInteractions('unknown acetate', '우유', 'user')).status, 'ingredient_not_found');
  assert.ok(!queries.includes('ilike.unknown'));
});

test('a known ingredient without food evidence remains distinct from an unknown ingredient and a connection failure', async () => {
  const service = createCatalogService({ ...config, fetchImpl: async input => Response.json(new URL(String(input)).searchParams.get('drug_name') === 'ilike.Warfarin' ? [evidence(1, 'Take with water.')] : []) });
  const missingFood = await service.getInteractions('Warfarin', '자몽', 'user');
  assert.equal(missingFood.status, 'food_not_found'); assert.equal(missingFood.matchedIngredient, 'Warfarin');
  const missingIngredient = await service.getInteractions('not-a-drug', '자몽', 'user');
  assert.equal(missingIngredient.status, 'ingredient_not_found'); assert.equal(missingIngredient.matchedIngredient, null);
  const broken = createCatalogService({ ...config, fetchImpl: async () => new Response('', { status: 503 }) });
  await assert.rejects(broken.getInteractions('Warfarin', '자몽', 'user'), failure('CATALOG_UNAVAILABLE'));
});
