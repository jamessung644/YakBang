/** Fake sessions + intercepted APIs only. Never writes a real medicine/account. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = path.resolve(process.env.VERIFICATION_DIR || 'verification/mobile');
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const owner = '00000000-0000-4000-a000-000000000001';
const medicineName = '검증용 가상약 A 10밀리그램';
const itemSeq = '999000001';

(async () => {
  await fs.mkdir(out, { recursive: true });
  const report = { scope: 'Mobile UI replay with fictional medicines and fake authentication; every API including config/auth is mocked; no real DB or account writes.', checks: [], errors: [], planRequests: [], realWrites: 0 };
  let records = [
    { itemSeq, itemName: medicineName, manufacturer: '검증용 가상 제조사', ingredientLabel: '가상 성분', createdAt: '2026-11-07T00:00:00Z', learnedAt: null, plan: null },
    { itemSeq: '999000002', itemName: '검증용 가상약 B', manufacturer: null, ingredientLabel: null, createdAt: '2026-11-07T00:00:00Z', learnedAt: null, plan: null },
  ];
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Seoul', isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const fulfill = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => report.errors.push(error.message));
  try {
    await context.route('**/auth/v1/**', route => fulfill(route, {}));
    await context.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/config') return fulfill(route, { supabaseUrl: 'https://yakbang-auth-fixture.example.invalid', supabaseAnonKey: 'public-test-key-not-a-real-credential' });
      assert.match(request.headers().authorization || '', /^Bearer /);
      if (url.pathname === '/api/my-medicines' && request.method() === 'GET') return fulfill(route, records);
      if (url.pathname === '/api/my-medicines/plan' && request.method() === 'POST') {
        const body = request.postDataJSON();
        assert.deepEqual(Object.keys(body).sort(), ['itemSeq', 'plan']);
        assert.equal(body.itemSeq, itemSeq);
        report.planRequests.push(body);
        records = records.map(item => item.itemSeq === body.itemSeq ? { ...item, plan: body.plan } : item);
        return fulfill(route, records.find(item => item.itemSeq === body.itemSeq));
      }
      report.errors.push(`Unexpected API blocked: ${request.method()} ${url.pathname}`);
      return fulfill(route, { error: 'Unexpected API in isolated test' }, 500);
    });
    await page.clock.setFixedTime(new Date('2026-11-07T03:00:00Z'));
    const go = hash => page.evaluate(value => { location.hash = value; }, hash);
    const noOverflow = async label => {
      const bounds = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
      const configuredWidth = page.viewportSize().width;
      assert.ok(bounds.document <= configuredWidth + 1, `${label}: configured ${configuredWidth}, ${JSON.stringify(bounds)}`);
    };
    const wallet = () => page.locator(`.wallet-medicine[href="#medicine/${itemSeq}"]`);
    const balance = () => wallet().locator('.wallet-balance strong');
    const expectBalance = async text => { await page.waitForFunction(({ itemSeq, text }) => document.querySelector(`.wallet-medicine[href="#medicine/${itemSeq}"] .wallet-balance strong`)?.textContent === text, { itemSeq, text }); };

    await page.goto(`${base}/#home`);
    await page.getByText('로그인하면 내 약을 저장해요', { exact: true }).waitFor();
    const nav = page.getByRole('navigation', { name: '주요 기능', exact: true });
    assert.equal(await nav.getByRole('link').count(), 3);
    assert.deepEqual(await nav.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))), ['#scan', '#questions', '#interactions']);
    await nav.getByRole('link', { name: '약 스캔', exact: true }).click();
    await page.getByRole('heading', { name: '약 스캔', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Google로 계속', exact: true }).waitFor();
    await go('questions');
    await page.getByRole('heading', { name: '내 약 문제', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Google로 계속', exact: true }).waitFor();
    await go('interactions');
    await page.getByRole('heading', { name: '약·음식 확인', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Google로 계속', exact: true }).waitFor();
    report.checks.push('Home has exactly 3 primary actions; scan, medicine questions, and interaction routes render their own login gates');

    await page.evaluate(owner => {
      const encode = value => btoa(JSON.stringify(value));
      const user = { id: owner, aud: 'authenticated', email: 'mobile-ui-test@example.invalid', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, role: 'authenticated', created_at: new Date().toISOString() };
      const exp = Math.floor(Date.now() / 1000) + 90 * 86400;
      localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: owner, exp })}.test-only-signature`, refresh_token: 'test-only-refresh-token', expires_at: exp, expires_in: 90 * 86400, token_type: 'bearer', user }));
    }, owner);
    await go('home'); await page.reload();
    await wallet().waitFor();
    assert.equal(await page.locator('.wallet-medicine').count(), 2);
    await noOverflow('Home 390px');
    await wallet().click();
    await page.getByRole('heading', { name: medicineName, exact: true }).waitFor();
    assert.equal(await page.getByLabel('며칠분인가요?').inputValue(), '');
    assert.equal(await page.getByLabel('남은 개수도 계산', { exact: true }).isChecked(), false);
    await page.getByLabel('며칠분인가요?').fill('7');
    await page.getByLabel('시작일', { exact: true }).fill('2026-11-07');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expectBalance('7일분');
    assert.equal(report.planRequests.length, 1);
    assert.deepEqual(report.planRequests[0].plan, { startDate: '2026-11-07', daysSupply: 7, dosesPerDay: null, unitsPerDose: null, unitLabel: null, timezone: 'Asia/Seoul', reminderTimes: [], reminderEnabled: false });
    await page.reload(); await expectBalance('7일분');
    assert.equal(report.planRequests.length, 1);
    report.checks.push('Days-only plan starts with 7 days, preserves null quantity fields, and reload causes no decrement or write');

    await wallet().click();
    await page.getByLabel('남은 개수도 계산', { exact: true }).check();
    await page.getByLabel('하루 몇 번', { exact: true }).fill('2');
    await page.getByLabel('한 번에 몇 개', { exact: true }).fill('1.5');
    await page.getByRole('combobox').selectOption('정');
    await noOverflow('Plan form 390px');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expectBalance('21정');
    assert.equal(report.planRequests.length, 2);
    assert.equal(report.planRequests[1].plan.dosesPerDay, 2);
    assert.equal(report.planRequests[1].plan.unitsPerDose, 1.5);
    await page.screenshot({ path: path.join(out, 'mock-mobile-home-with-plan.png'), fullPage: true });
    await page.clock.setFixedTime(new Date('2026-11-07T14:59:59Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectBalance('21정');
    await page.clock.setFixedTime(new Date('2026-11-07T15:00:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectBalance('18정');
    assert.match(await wallet().innerText(), /예상 6일분/);
    await page.reload(); await expectBalance('18정');
    assert.equal(report.planRequests.length, 2);
    report.checks.push('Confirmed 2 doses × 1.5 tablets × 7 days = 21; Seoul midnight becomes 18/6 days; same-day reload stays 18 without a write');

    await page.clock.setFixedTime(new Date('2026-11-13T15:00:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectBalance('0정');
    assert.match(await wallet().innerText(), /예정 기간 종료/);
    await page.clock.setFixedTime(new Date('2026-11-06T14:59:59Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectBalance('21정');
    assert.match(await wallet().innerText(), /2026-11-07 시작/);
    report.checks.push('Exhausted supply floors at zero; a future start retains full supply and explicitly shows the start date');

    await go('questions');
    await page.getByRole('link', { name: `${medicineName} 문제 만들기`, exact: true }).waitFor();
    await go('scan');
    await page.getByRole('heading', { name: '무엇을 찍을까요?', exact: true }).waitFor();
    await go('interactions');
    await page.getByRole('heading', { name: '약 선택', exact: true }).waitFor();
    await noOverflow('Interaction selector 390px');
    report.checks.push('Authenticated actions show the scan start, account medicine questions, and explicit medicine selection for interactions');

    await go('account');
    await page.getByRole('button', { name: '큰 글씨', exact: true }).click();
    await go('home'); await wallet().waitFor(); await noOverflow('Enlarged-text home 390px');
    for (const width of [320, 375, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await noOverflow(`Enlarged-text home ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    report.checks.push('Home avoids horizontal overflow at mobile widths 320, 375, 390, 430, including enlarged text');

    // A second tab signs out through the real UI; the first must hide its private list.
    const second = await context.newPage();
    second.on('pageerror', error => report.errors.push(error.message));
    await second.clock.setFixedTime(new Date('2026-11-07T03:00:00Z'));
    await second.goto(`${base}/#account`);
    await second.getByRole('button', { name: '로그아웃', exact: true }).click();
    await page.getByText('로그인하면 내 약을 저장해요', { exact: true }).waitFor();
    assert.equal(await page.locator('.wallet-medicine').count(), 0);
    assert.equal(await page.getByText(medicineName, { exact: true }).count(), 0);
    await go(`medicine/${itemSeq}`);
    await page.getByText('등록한 약이 없어요.', { exact: true }).waitFor();
    assert.equal(await page.locator('#days-supply').count(), 0);
    assert.equal(report.planRequests.length, 2);
    report.checks.push('Cross-tab UI sign-out clears medicine names, counts and plan editor; no mutation occurs after logout');
    assert.deepEqual(report.errors, []);
    report.passed = true;
    report.checkedAt = new Date().toISOString();
    await fs.writeFile(path.join(out, 'mock-mobile-home-verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    report.passed = false; report.errors.push(String(error));
    await page.screenshot({ path: path.join(out, 'mock-mobile-home-failure.png'), fullPage: true }).catch(() => {});
    await fs.writeFile(path.join(out, 'mock-mobile-home-verification.json'), JSON.stringify(report, null, 2));
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
