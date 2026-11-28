/** UI-only mobile flow test. All APIs and auth traffic are intercepted; no real photo upload or DB write. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = path.resolve(process.env.VERIFICATION_DIR || 'verification/mobile');
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

async function installTestSession(page) {
  await page.evaluate(() => {
    const encode = value => btoa(JSON.stringify(value));
    const user = { id: '00000000-0000-4000-a000-000000000001', aud: 'authenticated', email: 'ui-test@example.invalid', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, role: 'authenticated', created_at: new Date().toISOString() };
    localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.ui-test-signature`, refresh_token: 'not-a-real-refresh-token', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user }));
  });
}
(async () => {
  await fs.mkdir(out, { recursive: true });
  const previous = JSON.parse(await fs.readFile('verification/yakbang/photo-medicine-live.json', 'utf8'));
  const medicine = { ...previous.detail, productType: '일반의약품', sections: { interactions: 'UI 검증용 식약처 전체 주의사항입니다. 실제 의약품 자료가 아닙니다.', efficacy: 'UI 검증용 설명입니다. 의료 정보가 아닙니다.', usage: 'UI 검증용 일반 사용법 원문입니다. 실제 복용법이 아닙니다.' }, source: '식품의약품안전처', retrievedAt: previous.checkedAt };
  const alternate = { ...medicine, itemSeq: '999999991', itemName: 'UI 검증용 가상약 160mg', manufacturer: '실제 의약품 아님' };
  const combination = { ...medicine, itemSeq: '999999992', itemName: 'UI 검증용 복합제 · 실제 약 아님', manufacturer: '검증 자료', ingredientEng: ['fixture-ingredient-a', 'fixture-ingredient-b'], ingredientLabel: 'UI 검증용 가상 성분 두 개' };
  const saved = item => ({ itemSeq: item.itemSeq, itemName: item.itemName, manufacturer: item.manufacturer, ingredientLabel: item.ingredientLabel, createdAt: new Date().toISOString(), learnedAt: null, plan: null });
  let records = [saved(combination)];
  let photoMode = 'names'; let interactionMode = 'found';
  const longSource = 'UI-only fixture, not medical information. ' + 'This complete source text must remain unchanged, including every condition and qualification. '.repeat(5);
  const shortSource = 'UI 검증용 원문입니다. 실제 의약품의 복용 정보가 아닙니다.';
  const report = { scope: 'UI-only replay: fake Google session, intercepted APIs, synthetic image, no real photo upload, registration, DB write or live interaction claim.', checkedAt: new Date().toISOString(), checks: [], errors: [], requests: { photo: 0, search: [], detail: [], save: [], interactions: [] } };
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const fulfill = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  try {
    await context.route('**/auth/v1/**', route => fulfill(route, {}));
    await context.route('**/api/**', route => {
      const request = route.request(); const url = new URL(request.url());
      if (url.pathname === '/api/config') return fulfill(route, { supabaseUrl: 'https://ui-test.supabase.co', supabaseAnonKey: 'ui-only-public-placeholder' });
      if (url.pathname === '/api/my-medicines' && request.method() === 'GET') return fulfill(route, records);
      if (url.pathname === '/api/my-medicines' && request.method() === 'POST') {
        assert.deepEqual(request.postDataJSON(), { itemSeq: medicine.itemSeq }); report.requests.save.push(request.postDataJSON()); records.push(saved(medicine)); return fulfill(route, { success: true });
      }
      if (url.pathname === '/api/photo') {
        report.requests.photo++; const body = request.postDataJSON(); assert.deepEqual(Object.keys(body).sort(), ['imageBase64', 'mimeType']); assert.equal(body.mimeType, 'image/jpeg');
        if (photoMode === 'empty') return fulfill(route, { code: 'PHOTO_NO_TEXT', message: '읽을 수 있는 글자가 없어요.', retryable: false }, 422);
        return fulfill(route, { provider: 'Google Cloud Vision', rawText: photoMode === 'names' ? 'UI fixture' : 'TY\n500', candidates: photoMode === 'names' ? [{ name: '타이레놀점', strength: '500mg' }] : [], imprints: photoMode === 'names' ? [] : ['TY', '500'] });
      }
      if (url.pathname === '/api/medicines/search') { report.requests.search.push(url.searchParams.get('q')); return fulfill(route, [alternate, medicine]); }
      if (url.pathname === '/api/medicines/detail') { const id = url.searchParams.get('id'); report.requests.detail.push(id); return fulfill(route, id === combination.itemSeq ? combination : medicine); }
      if (url.pathname === '/api/catalog/interactions') {
        const ingredient = url.searchParams.get('ingredient'); const foodQuery = url.searchParams.get('food'); report.requests.interactions.push({ ingredient, foodQuery });
        if (interactionMode === 'partial' && ingredient.endsWith('-b')) return fulfill(route, { message: 'UI fixture unavailable' }, 503);
        return fulfill(route, { ingredient, foodQuery, items: interactionMode === 'empty' ? [] : [{ id: ingredient, ingredient, description: ingredient.endsWith('-a') ? longSource : shortSource, source: 'UI 검증용 원문 · 의료 자료 아님', sourceUrl: null, foodMatched: true }], truncated: false });
      }
      throw new Error(`Unexpected API: ${request.method()} ${url.pathname}`);
    });
    const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => report.errors.push(error.message));
    const go = async hash => { await page.evaluate(value => { location.hash = value; }, hash); };
    const noOverflow = async label => { const size = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth })); assert.ok(size.document <= size.width + 1, `${label}: ${JSON.stringify(size)}`); };
    const screenshot = async filename => { await noOverflow(filename); await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(80); await page.screenshot({ path: path.join(out, filename), fullPage: true }); };
    await page.goto(`${base}/#scan`);
    await page.getByRole('button', { name: 'Google로 계속', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Google로 계속', exact: true }).count(), 1);
    assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
    assert.equal(report.requests.photo, 0);
    report.checks.push('Guest scan has one Google action and no authenticated request or duplicated page heading');
    await installTestSession(page); await page.reload();
    await page.getByRole('heading', { name: '무엇을 찍을까요?', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '약봉투', exact: true }).getAttribute('aria-pressed'), 'true');
    await screenshot('scan-start-390.png');
    await page.setViewportSize({ width: 320, height: 740 }); await screenshot('scan-start-320.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('약 사진 앨범', { exact: true }).setInputFiles('verification/yakbang/photo-synthetic.png');
    await page.getByRole('button', { name: '사진 읽기', exact: true }).waitFor();
    assert.equal(report.requests.photo, 0, 'Choosing a photo must not send it before explicit read');
    assert.match(await page.locator('.scan-privacy').innerText(), /Google로 전송/);
    await page.getByRole('button', { name: '사진 읽기', exact: true }).click();
    await page.getByRole('heading', { name: '읽힌 이름을 확인해 주세요', exact: true }).waitFor();
    await page.getByLabel('약 이름', { exact: true }).fill('타이레놀정');
    await page.getByRole('button', { name: '이 이름으로 약 찾기', exact: true }).click();
    await page.getByRole('heading', { name: '같은 약을 골라 주세요', exact: true }).waitFor();
    assert.deepEqual(report.requests.search, ['타이레놀정 500mg']);
    assert.equal(report.requests.detail.length, 0, 'No first-result automatic choice');
    await page.getByRole('button', { name: new RegExp(medicine.itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click();
    await page.getByRole('heading', { name: '내 약이 맞나요?', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '내 약에 저장', exact: true }).isDisabled(), true);
    await page.getByText('약 설명 더 보기', { exact: true }).click();
    await page.getByText('일반적인 사용법', { exact: true }).click();
    assert.equal(await page.locator('.scan-description details[open]>p').innerText(), medicine.sections.usage);
    await page.getByText('약 설명 더 보기', { exact: true }).click();
    await screenshot('scan-confirm-390.png');
    await page.setViewportSize({ width: 320, height: 740 }); await screenshot('scan-confirm-320.png');
    await page.getByRole('checkbox', { name: '이름·함량·제조사가 내 약과 같아요', exact: true }).check();
    await page.getByRole('button', { name: '내 약에 저장', exact: true }).click();
    await page.getByRole('heading', { name: '내 약에 저장했어요', exact: true }).waitFor();
    assert.deepEqual(report.requests.save, [{ itemSeq: medicine.itemSeq }]);
    assert.equal(await page.getByRole('link', { name: '복용 일수 설정', exact: true }).getAttribute('href'), `#medicine/${medicine.itemSeq}`);
    report.checks.push('Photo chosen locally → explicit Google notice/read → editable OCR name → unselected exact product candidates → confirmation checkbox → one exact-ID save → dose-days setup link');
    await page.getByRole('button', { name: '다른 약도 저장', exact: true }).click();
    await page.getByRole('button', { name: '다시 찍기', exact: true }).click();
    await page.getByRole('button', { name: '알약', exact: true }).click(); photoMode = 'pill';
    await page.getByLabel('약 사진 앨범', { exact: true }).setInputFiles('verification/yakbang/photo-synthetic.png');
    await page.getByRole('button', { name: '사진 읽기', exact: true }).click();
    await page.getByText('각인·제품 확인이 필요해요', { exact: true }).waitFor();
    assert.match(await page.locator('.scan-callout').innerText(), /TY · 500/);
    assert.equal(await page.getByRole('link', { name: '식약처 낱알검색 열기', exact: true }).getAttribute('href'), 'https://nedrug.mfds.go.kr/searchDrug');
    assert.equal(report.requests.search.length, 1, 'Imprints must not become automatic name searches');
    assert.equal(report.requests.save.length, 1);
    await screenshot('pill-unconfirmed-320.png');
    await page.getByRole('button', { name: '다시 찍기', exact: true }).click(); photoMode = 'empty';
    await page.getByLabel('약 사진 앨범', { exact: true }).setInputFiles('verification/yakbang/photo-synthetic.png');
    await page.getByRole('button', { name: '사진 읽기', exact: true }).click();
    await page.getByText('각인·제품 확인이 필요해요', { exact: true }).waitFor();
    assert.equal(report.requests.search.length, 1);
    report.checks.push('Unverified pill OCR marks and no-text 422 both lead to packaging/pharmacist/manual fallback; no invented identity or imprint-to-product search');
    await go('interactions');
    await page.getByRole('button', { name: /UI 검증용 복합제/ }).click();
    await page.getByLabel('음식', { exact: true }).fill('자몽');
    await page.getByRole('button', { name: '함께 먹을 때 확인', exact: true }).click();
    await page.getByRole('heading', { name: '‘자몽’ 관련 자료 2건', exact: true }).waitFor();
    assert.deepEqual(report.requests.interactions.slice(0, 2).map(item => item.ingredient).sort(), combination.ingredientEng);
    const disclosure = page.locator('.scan-evidence-card details');
    assert.equal(await disclosure.evaluate(element => element.open), false);
    await disclosure.locator('summary').click();
    assert.equal(await disclosure.locator('.scan-evidence-text').innerText(), longSource);
    assert.equal(await page.locator('.scan-evidence-card .scan-evidence-text').last().innerText(), shortSource);
    assert.match(await page.locator('.scan-evidence .scan-callout').innerText(), /약사에게 확인/);
    await page.getByText('식약처 복용 주의사항', { exact: true }).click();
    assert.equal(await page.locator('.scan-korean-precautions .scan-evidence-text').innerText(), combination.sections.interactions);
    assert.match(await page.locator('.scan-korean-precautions .scan-note').innerText(), /검색한 음식만의 결론은 아니에요/);
    await page.getByText('식약처 복용 주의사항', { exact: true }).click();
    await disclosure.locator('summary').click();
    const pair = await page.locator('.interaction-field').evaluateAll(fields => fields.map(field => { const r = field.getBoundingClientRect(); return { y: r.y, height: r.height, x: r.x }; }));
    assert.equal(pair.length, 2); assert.equal(pair[0].y, pair[1].y); assert.equal(pair[0].height, pair[1].height); assert.ok(pair[0].x < pair[1].x);
    report.checks.push('Drug selection stays on the left and food input on the right at the same height on 320px');
    await screenshot('interactions-ui-fixture-320.png');
    await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
    await screenshot('interactions-large-ui-fixture-320.png');
    await page.evaluate(() => { document.documentElement.dataset.textSize = 'normal'; });
    await page.setViewportSize({ width: 390, height: 844 }); await screenshot('interactions-ui-fixture-390.png');
    interactionMode = 'empty'; await page.getByLabel('음식', { exact: true }).fill('우유');
    assert.equal(await page.locator('.scan-evidence').count(), 0, 'Changing food clears stale results');
    await page.getByRole('button', { name: '함께 먹을 때 확인', exact: true }).click();
    await page.getByRole('heading', { name: '해당 자료를 찾지 못했어요', exact: true }).waitFor();
    assert.match(await page.locator('.scan-evidence .scan-callout').innerText(), /없다고 안전하다는 뜻은 아니에요/);
    interactionMode = 'partial'; await page.getByLabel('음식', { exact: true }).fill('술');
    await page.getByRole('button', { name: '함께 먹을 때 확인', exact: true }).click();
    await page.getByRole('heading', { name: '일부 성분만 조회했어요', exact: true }).waitFor();
    assert.match(await page.locator('.scan-evidence .scan-callout').innerText(), /‘술’ 관련 자료 1건/);
    assert.match(await page.locator('.scan-evidence [role="alert"]').innerText(), /fixture-ingredient-b/);
    report.checks.push('Registered combination queries every verified ingredient; complete long source remains in disclosure, short Korean source unchanged; full MFDS product precautions disclosed with non-food-specific label; no-result is not safe; partial failure explicitly named; food edit clears stale result');
    await page.locator('.interaction-drug-select').click();
    await page.getByRole('button', { name: '이름으로 찾기', exact: true }).click();
    await page.getByLabel('약 이름', { exact: true }).fill('타이레놀');
    await page.getByRole('button', { name: '약 찾기', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(medicine.itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).waitFor();
    report.checks.push('Interaction flow also supports manual product-name search and candidate confirmation');
    await noOverflow('Final interaction search');
    assert.deepEqual(report.errors, []); report.passed = true;
    await fs.writeFile(path.join(out, 'scan-interaction-browser.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
