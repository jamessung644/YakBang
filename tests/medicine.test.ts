import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMedicineService, MedicineServiceError, officialEnglishIngredients, officialText } from '../server/medicine-service';

const product = { ITEM_SEQ: '202106092', ITEM_NAME: '타이레놀정500밀리그람(아세트아미노펜)', ENTP_NAME: '공식 제조사', ITEM_INGR_NAME: 'Acetaminophen' };
const mfds = (items: unknown[], totalCount = items.length) => Response.json({ header: { resultCode: '00' }, body: { totalCount, items } });

test('search keeps distinct strengths as explicit product choices rather than selecting the first hit', async () => {
  const service = createMedicineService({ apiKey: 'test', fetchImpl: async () => mfds([product, { ...product, ITEM_SEQ: '202106093', ITEM_NAME: '타이레놀정160밀리그람' }]) });
  const results = await service.search('타이레놀');
  assert.equal(results.length, 2);
  assert.deepEqual(results[0].ingredientEng, ['acetaminophen']);
  assert.match(results[0].sourceUrl, /itemSeq=202106092$/);
});

test('strength spelling variants find official 밀리그람 names without removing the requested strength', async () => {
  const queries: string[] = [];
  const service = createMedicineService({ apiKey: 'test', fetchImpl: async input => {
    const query = new URL(String(input)).searchParams.get('item_name')!;
    queries.push(query);
    return mfds(query.includes('밀리그람') ? [product] : []);
  } });
  assert.equal((await service.search('타이레놀정 500mg'))[0].itemSeq, product.ITEM_SEQ);
  assert.deepEqual(queries, ['타이레놀정500밀리그램', '타이레놀정500밀리그람']);
});

test('detail uses stable itemSeq and refuses unrelated records even if returned first', async () => {
  const urls: URL[] = [];
  const service = createMedicineService({ apiKey: 'test', fetchImpl: async input => {
    const url = new URL(String(input)); urls.push(url);
    if (url.pathname.includes('getDrugPrdtPrmsnDtl')) return mfds([{ ...product, ITEM_SEQ: '202106099', ITEM_NAME: '다른약정' }, product]);
    return mfds([{ itemSeq: product.ITEM_SEQ, itemName: product.ITEM_NAME, efcyQesitm: '<p>공식 효능</p>', useMethodQesitm: '공식 사용법', depositMethodQesitm: '공식 보관법' }]);
  } });
  const result = await service.detail(product.ITEM_SEQ);
  assert.equal(result.itemSeq, product.ITEM_SEQ);
  assert.equal(result.sections.efficacy, '공식 효능');
  assert.equal(result.sections.usage, '공식 사용법');
  assert.equal(result.sections.storage, '공식 보관법');
  assert.equal(urls[0].searchParams.get('item_seq'), product.ITEM_SEQ);
  assert.equal(urls[1].searchParams.get('itemSeq'), product.ITEM_SEQ);
});

test('a wrong detail product, or conflicting duplicate identity, is never presented as the selected medicine', async () => {
  for (const records of [[{ ...product, ITEM_SEQ: '202106099' }], [product, { ...product, ITEM_NAME: '다른약정' }]]) {
    const service = createMedicineService({ apiKey: 'test', fetchImpl: async () => mfds(records) });
    await assert.rejects(service.detail(product.ITEM_SEQ), MedicineServiceError);
  }
});

test('missing e약은요 and unavailable e약은요 stay distinguishable, and wrong joins cannot leak another product instructions', async () => {
  for (const scenario of ['absent', 'error', 'wrong'] as const) {
    const service = createMedicineService({ apiKey: 'test', fetchImpl: async input => {
      if (String(input).includes('getDrugPrdtPrmsnDtl')) return mfds([product]);
      if (scenario === 'error') throw new Error('provider-secret-body');
      if (scenario === 'wrong') return mfds([{ itemSeq: '202106099', itemName: '다른약정', useMethodQesitm: '다른 약 용법' }]);
      return mfds([]);
    } });
    const result = await service.detail(product.ITEM_SEQ);
    assert.equal(result.detailStatus, scenario === 'absent' ? 'not_listed' : 'unavailable');
    assert.equal(result.sections.usage, null);
  }
});

test('official permit XML is an exact-product fallback when patient leaflet is absent', async () => {
  const service = createMedicineService({ apiKey: 'test', fetchImpl: async input => String(input).includes('getDrugPrdtPrmsnDtl')
    ? mfds([{ ...product, EE_DOC_DATA: '<DOC><SECTION title="효능"><ARTICLE title="원문"><PARAGRAPH><![CDATA[허가된 설명]]></PARAGRAPH></ARTICLE></SECTION></DOC>', STORAGE_METHOD: '허가된 보관법' }]) : mfds([]) });
  const result = await service.detail(product.ITEM_SEQ);
  assert.match(result.sections.efficacy!, /허가된 설명/);
  assert.equal(result.sections.storage, '허가된 보관법');
  assert.equal(result.detailStatus, 'available');
});

test('incomplete paging, malformed rows, and official failure codes are errors rather than a claim of no results', async () => {
  for (const response of [() => mfds([], 5), () => mfds([{}]), () => Response.json({ header: { resultCode: '30' }, body: { totalCount: 0, items: [] } })]) {
    const service = createMedicineService({ apiKey: 'test', fetchImpl: async () => response() });
    await assert.rejects(service.search('타이레놀'), MedicineServiceError);
  }
});

test('a partly unresolved combination never becomes a single-ingredient interaction lookup', () => {
  assert.deepEqual(officialEnglishIngredients('Acetaminophen / 미확인성분'), []);
  assert.deepEqual(officialEnglishIngredients('덱스트로메토르판(Dextromethorphan) + 미확인성분'), []);
  assert.deepEqual(officialEnglishIngredients('Dextromethorphan Hydrobromide / Guaifenesin'), ['dextromethorphan hydrobromide', 'guaifenesin']);
  assert.deepEqual(officialEnglishIngredients('Sodium Chloride'), ['sodium chloride']);
  assert.deepEqual(officialEnglishIngredients('천연물 추출물'), []);
  assert.equal(officialText('<script>bad()</script><p>공식 &amp; 설명</p>'), '공식 & 설명');
});

test('official ingredient names retain salts and esters for exact DrugBank lookup', () => {
  // The catalog contains these complete names; dropping their endings can
  // lose all evidence or select the different prednisolone entry.
  for (const name of [
    'Ferrous sulfate anhydrous', 'Eslicarbazepine acetate',
    'Medroxyprogesterone acetate', 'Prednisolone acetate',
    'Sodium lauryl sulfate', 'Calcium acetate', 'Amlodipine besylate',
  ]) assert.deepEqual(officialEnglishIngredients(name), [name.toLowerCase()]);
  assert.notDeepEqual(officialEnglishIngredients('Prednisolone acetate'), officialEnglishIngredients('Prednisolone'));
  assert.deepEqual(officialEnglishIngredients('  ACETAMINOPHEN / Caffeine   Anhydrous / acetaminophen  '), ['acetaminophen', 'caffeine anhydrous']);
  assert.deepEqual(officialEnglishIngredients('Paracetamol'), ['paracetamol']);
});

test('official product results preserve complete ingredients instead of resolving catalog aliases early', async () => {
  const service = createMedicineService({ apiKey: 'test', fetchImpl: async () => mfds([{ ...product, MAIN_INGR_ENG: 'Prednisolone acetate / Ferrous sulfate anhydrous' }]) });
  assert.deepEqual((await service.search('타이레놀'))[0].ingredientEng, ['ferrous sulfate anhydrous', 'prednisolone acetate']);
});
