import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhotoService, extractPhotoCandidates, extractPhotoImprints, MAX_PHOTO_BYTES, PhotoServiceError } from '../server/photo-service';

// Synthetic signature-only bytes test validation; no patient's photograph is used.
const imageBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64');
const input = { imageBase64, mimeType: 'image/png' };

test('recognition returns editable product-name candidates without inferring prescription schedules or confidence', async () => {
  const rawText = '시험용 가상 약봉투\n타이레놀정 500mg\n리피토정10밀리그램\n1일 3회 7일분 식후\n타이레놀정 160mg';
  const service = createPhotoService({ apiKey: 'test-secret', fetchImpl: async (url, init) => {
    assert.equal(String(url).includes('test-secret'), false);
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'test-secret');
    const sent = JSON.parse(init?.body as string);
    assert.equal(sent.requests[0].image.content, imageBase64);
    assert.equal(sent.requests[0].features[0].type, 'DOCUMENT_TEXT_DETECTION');
    return Response.json({ responses: [{ fullTextAnnotation: { text: rawText } }] });
  } });
  const result = await service.recognize(input);
  assert.equal(result.rawText, rawText);
  assert.deepEqual(result.candidates, [{ name: '타이레놀정', strength: '500mg' }, { name: '리피토정', strength: '10밀리그램' }, { name: '타이레놀정', strength: '160mg' }]);
  assert.equal(JSON.stringify(result).includes('confidence'), false);
  assert.equal(result.candidates.some(candidate => 'days' in candidate || 'frequency' in candidate), false);
});

test('readable words without medicine candidates do not get fabricated identities', () => {
  assert.deepEqual(extractPhotoCandidates('성명 홍길동\n주의사항\n1일 3회 식후\n조제일자 2026년 11월 6일'), []);
  assert.deepEqual(extractPhotoCandidates('Tylenol 500mg'), [{ name: 'Tylenol', strength: '500mg' }]);
});

test('isolated pill marks stay separate from medicine identities and omit personal/dose-like text', async () => {
  const rawText = 'TY\n500\nA 10\nTY\n010-1234-5678\n900101-1234567\n20261107\n500mg\nmg\nTEL\n홍길동\n1일 3회';
  assert.deepEqual(extractPhotoCandidates(rawText), []);
  assert.deepEqual(extractPhotoImprints(rawText), ['TY', '500', 'A 10']);
  const service = createPhotoService({ apiKey: 'test', fetchImpl: async () => Response.json({ responses: [{ fullTextAnnotation: { text: rawText } }] }) });
  const result = await service.recognize(input);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.imprints, ['TY', '500', 'A 10']);
  assert.equal(JSON.stringify(result).includes('itemSeq'), false);
});

test('MIME mismatch, invalid base64, and oversized images are blocked before external upload', async () => {
  let calls = 0;
  const service = createPhotoService({ apiKey: 'test', fetchImpl: async () => { calls++; throw new Error('should not call'); } });
  for (const invalid of [
    { imageBase64, mimeType: 'image/jpeg' },
    { imageBase64: 'https://private-address/photo', mimeType: 'image/png' },
    { imageBase64: '<script>', mimeType: 'image/png' },
    { imageBase64: Buffer.alloc(MAX_PHOTO_BYTES + 1).toString('base64'), mimeType: 'image/png' },
    { imageBase64, mimeType: 'image/heic' },
  ]) await assert.rejects(service.recognize(invalid), PhotoServiceError);
  assert.equal(calls, 0);
});

test('upstream errors cannot expose provider secrets or become an empty successful result', async () => {
  for (const response of [() => Response.json({ error: { message: 'private-account-details' } }, { status: 403 }), () => Response.json({ responses: [{ error: { message: 'private-account-details' } }] }), () => Response.json({ wrongShape: true })]) {
    const service = createPhotoService({ apiKey: 'test', fetchImpl: async () => response() });
    await assert.rejects(service.recognize(input), (error: unknown) => error instanceof PhotoServiceError && error.code === 'PHOTO_UNAVAILABLE' && !error.message.includes('private-account'));
  }
});

test('empty OCR results explain that the photo needs printed medication names', async () => {
  const service = createPhotoService({ apiKey: 'test', fetchImpl: async () => Response.json({ responses: [{}] }) });
  await assert.rejects(service.recognize(input), (error: unknown) => error instanceof PhotoServiceError && error.code === 'PHOTO_NO_TEXT');
});
