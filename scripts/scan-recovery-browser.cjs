/** Read-only browser regression fixtures for scan navigation and interaction lookup. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const output = process.env.VERIFICATION_DIR;
const medicine = {
  itemSeq: '900000001', itemName: '이름이아주길어표시영역보다긴가상의검증용서방정500mg(검증용성분)',
  manufacturer: '가상 제조사', ingredientEng: ['fixture-a', 'fixture-b'],
  ingredientLabel: '가상 성분', sections: {}, plan: null, learnedAt: null,
};
let browser;
before(async () => { browser = await chromium.launch({ executablePath }); });
after(async () => { await browser?.close(); });

async function fixture(t, routeName) {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 }, serviceWorkers: 'block' });
  t.after(() => context.close());
  const state = { mode: 'offline', ingredients: [], errors: [], uploadedPhoto: null };
  await context.addInitScript(() => {
    const user = { id: '00000000-0000-4000-a000-000000000099', aud: 'authenticated', app_metadata: {}, user_metadata: {}, role: 'authenticated' };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const encode = value => btoa(JSON.stringify(value));
    localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: user.id, exp }), 'fixture'].join('.'), refresh_token: 'fixture', expires_at: exp, expires_in: 3600, token_type: 'bearer', user }));
    localStorage.setItem('pillosuffer.learn.largeText', 'true');
    window.fixtureHistoryWrites = [];
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method].bind(history);
      history[method] = (...args) => {
        window.fixtureHistoryWrites.push(JSON.stringify(args));
        return original(...args);
      };
    }
  });
  await context.route('**/auth/v1/**', route => route.fulfill({ json: {} }));
  await context.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const ok = json => route.fulfill({ json });
    if (url.pathname === '/api/photo' && route.request().method() === 'POST') {
      state.uploadedPhoto = route.request().postDataJSON().imageBase64;
      return ok({ provider: 'Google Cloud Vision', rawText: 'fixture-raw-ocr', candidates: [{ name: '가상판독명', strength: '500mg' }], imprints: [] });
    }
    if (route.request().method() === 'GET') {
      if (url.pathname === '/api/config') return ok({ supabaseUrl: 'https://scan-test.example.invalid', supabaseAnonKey: 'fictional-public-key' });
      if (url.pathname === '/api/my-medicines') return ok([medicine]);
      if (url.pathname === '/api/medicines/search') return ok([medicine]);
      if (url.pathname === '/api/medicines/detail') return ok(medicine);
      if (url.pathname === '/api/catalog/interactions') {
        const ingredient = url.searchParams.get('ingredient');
        state.ingredients.push(ingredient);
        if (state.mode === 'offline' || (state.mode === 'partial' && ingredient === 'fixture-b')) {
          return route.fulfill({ status: 503, json: { message: '시험용 오류' } });
        }
        return ok({ ingredient, foodQuery: url.searchParams.get('food'), status: 'food_not_found', items: [], truncated: false });
      }
    }
    state.errors.push('Unexpected ' + route.request().method() + ' ' + url.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror', error => state.errors.push(error.message));
  t.after(() => assert.deepEqual(state.errors, []));
  await page.goto(base + '/#home');
  await page.locator('.home-action[href="#' + routeName + '"]').click();
  return { page, state };
}
async function capture(page, filename) {
  if (!output) return;
  await fs.mkdir(output, { recursive: true });
  await page.screenshot({ path: path.join(output, filename + '.png'), fullPage: true });
}

test('Back and Forward preserve the candidate list and typed name within a scan', async t => {
  const { page } = await fixture(t, 'scan');
  await page.getByRole('button', { name: '약 이름 직접 입력' }).click();
  const input = page.getByLabel('포장에 적힌 약 이름');
  await input.fill('가상 입력 이름');
  await page.getByRole('button', { name: '약 찾기' }).click();
  await page.getByRole('button', { name: new RegExp(medicine.itemName.slice(0, 10)) }).click();
  const confirm = page.getByRole('heading', { name: '내 약이 맞나요?' });
  await confirm.waitFor();
  await page.getByRole('checkbox').check();
  await page.goBack();
  await page.getByRole('heading', { name: '같은 약을 골라 주세요' }).waitFor();
  assert.match(await page.locator('.scan-query').innerText(), /가상 입력 이름/);
  await capture(page, 'scan-back-to-candidates');
  await page.goForward();
  await confirm.waitFor();
  assert.equal(await page.getByRole('checkbox').isChecked(), false);
  await page.getByRole('button', { name: '다른 약 고르기' }).click();
  await page.getByRole('heading', { name: '같은 약을 골라 주세요' }).waitFor();
  await page.goBack();
  assert.equal(await input.inputValue(), '가상 입력 이름');
  await input.fill('고친 입력 이름');
  await page.goForward();
  assert.match(await page.locator('.scan-query').innerText(), /가상 입력 이름/);
  await page.goBack();
  assert.equal(await input.inputValue(), '고친 입력 이름');
  await page.goBack();
  await page.getByRole('heading', { name: '무엇을 찍을까요?' }).waitFor();
  await page.goBack();
  await page.locator('.home-action.scan').waitFor();
});

test('Back retains corrected OCR input in memory and never puts the image or identity into history or web storage', async t => {
  const { page, state } = await fixture(t, 'scan');
  await page.getByLabel('약 사진 앨범', { exact: true }).setInputFiles(path.join(__dirname, '../verification/yakbang/photo-synthetic.png'));
  await page.getByRole('button', { name: '사진 읽기', exact: true }).click();
  const name = page.getByLabel('약 이름', { exact: true });
  await name.fill('가상판독명수정');
  await page.getByLabel('표기 함량').fill('250mg');
  await page.getByRole('button', { name: '이 이름으로 약 찾기' }).click();
  await page.locator('.scan-product').first().click();
  await page.getByRole('heading', { name: '내 약이 맞나요?' }).waitFor();
  await page.goBack();
  assert.match(await page.locator('.scan-query').innerText(), /가상판독명수정 250mg/);
  await page.goBack();
  assert.equal(await name.inputValue(), '가상판독명수정');
  assert.equal(await page.getByLabel('표기 함량').inputValue(), '250mg');
  const persisted = await page.evaluate(() => JSON.stringify([window.fixtureHistoryWrites, localStorage, sessionStorage, location.href]));
  assert.ok(state.uploadedPhoto.length > 100);
  for (const value of [state.uploadedPhoto.slice(0, 100), 'fixture-raw-ocr', '가상판독명', medicine.itemName, 'data:image/']) {
    assert.ok(!persisted.includes(value), 'Photo, OCR, and identity must stay out of persisted navigation');
  }
  await page.reload();
  await page.getByRole('heading', { name: '무엇을 찍을까요?' }).waitFor();
  assert.equal(await page.locator('.scan-preview').count(), 0);
});

test('A total lookup failure, partial response, and completed empty lookup have distinct results on retry', async t => {
  const { page, state } = await fixture(t, 'interactions');
  await page.locator('.interaction-options button').first().click();
  await page.getByLabel('음식').fill('가상음식');
  await page.getByRole('button', { name: '함께 먹을 때 확인' }).click();
  const evidence = page.locator('.scan-evidence');
  await evidence.waitFor();
  assert.match(await evidence.locator('h2').innerText(), /하나도 조회하지 못했어요/);
  assert.doesNotMatch(await evidence.innerText(), /일부|검색 결과가 없다고|찾지 못했어요/);
  assert.match(await evidence.innerText(), /약사에게 확인/);
  await capture(page, 'all-lookups-failed');
  const retry = evidence.getByRole('button', { name: '다시 조회하기' });
  state.mode = 'partial';
  await retry.click();
  await evidence.getByText('일부 성분만 조회했어요', { exact: true }).waitFor();
  assert.match(await evidence.innerText(), /fixture-b/);
  assert.equal(await evidence.locator('.scan-evidence-group').count(), 1);
  state.mode = 'empty';
  await retry.click();
  await evidence.getByRole('heading', { name: '해당 자료를 찾지 못했어요' }).waitFor();
  assert.match(await evidence.innerText(), /없다고 안전하다는 뜻은 아니에요/);
  assert.equal(await retry.count(), 0);
  assert.deepEqual(state.ingredients.sort(), ['fixture-a', 'fixture-a', 'fixture-a', 'fixture-b', 'fixture-b', 'fixture-b']);
});

test('A clipped selected name can be disclosed at 320px large text without opening the picker', async t => {
  const { page } = await fixture(t, 'interactions');
  await page.locator('.interaction-options button').first().click();
  await page.waitForSelector('.interaction-drug-select [data-overflow="true"]');
  const summary = page.getByText('약 이름 전체 보기', { exact: true });
  await summary.focus();
  await summary.press('Enter');
  const fullName = page.locator('details[open]').getByText(medicine.itemName, { exact: true });
  await fullName.waitFor();
  assert.equal(await fullName.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  assert.equal(await page.locator('.interaction-drug-select').getAttribute('aria-expanded'), 'false');
  const pair = await page.locator('.interaction-field').evaluateAll(fields => fields.map(el => ({ left: el.offsetLeft, top: el.offsetTop })));
  assert.ok(pair[0].left < pair[1].left);
  assert.equal(pair[0].top, pair[1].top);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await capture(page, 'full-name-large-320');
});
