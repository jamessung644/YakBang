/** Private learning UI replay with a fake session and intercepted APIs, never real account writes. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const path = require('node:path');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = process.env.VERIFICATION_DIR || 'verification/cognitive-learning-2026-11-19/mobile';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
(async () => {
  const { personal: fixture } = require('./learning-fixture.cjs');
  const { material, quiz, itemSeq } = fixture;
  const report = { scope: 'Fictional account, saved public MFDS material and local practice questions. API responses intercepted.', checks: [], errors: [], learned: 0 };
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const item = { itemSeq, itemName: material.lesson.subtitle, manufacturer: '검증용', ingredientLabel: '', createdAt: new Date().toISOString(), learnedAt: null, plan: null };
  const fulfill = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
    await context.route('**/auth/v1/**', route => fulfill(route, {}));
    await context.route('**/api/**', route => {
      const name = new URL(route.request().url()).pathname;
      if (name === '/api/config') return fulfill(route, { supabaseUrl: 'https://mobile-learning.example.invalid', supabaseAnonKey: 'fictional-public-key' });
      if (name === '/api/my-medicines') return fulfill(route, [item]);
      if (name === '/api/my-learning') return fulfill(route, material);
      if (name === '/api/my-learning/quiz') return fulfill(route, quiz);
      if (name === '/api/my-medicines/learned') { report.learned++; item.learnedAt = new Date().toISOString(); return fulfill(route, item); }
      throw new Error(`Unexpected API ${name}`);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => report.errors.push(error.message));
    await page.goto(base + '/#home');
    await page.evaluate(() => {
      const user = { id: '00000000-0000-4000-a000-000000000042', aud: 'authenticated', email: 'mobile-test@example.invalid', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, role: 'authenticated', created_at: new Date().toISOString() };
      const enc = value => btoa(JSON.stringify(value));
      localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture`, refresh_token: 'fixture-only', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user }));
    });
    await page.reload();
    await page.getByRole('link', { name: '문제 풀기', exact: true }).click();
    await page.locator(`a[href="#my-lesson/${itemSeq}"]`).click();
    await page.getByRole('heading', { name: material.lesson.cards[0].title, exact: true }).waitFor();
    assert.equal(await page.locator('.reading-body').innerText(), material.lesson.cards[0].body);
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('radio').nth(1 - quiz.questions[0].answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('heading', { name: '이 부분을 다시 살펴볼까요?', exact: true }).waitFor();
    await page.getByText(quiz.questions[0].misconception, { exact: true }).waitFor();
    assert.ok((await page.locator('.answer-feedback').innerText()).includes(quiz.questions[0].options[quiz.questions[0].answerIndex]));
    assert.equal(report.learned, 0);
    await page.getByRole('button', { name: '다시 답해볼게요', exact: true }).click();
    for (let i = 0; i < quiz.questions.length; i++) {
      await page.getByRole('radio').nth(quiz.questions[i].answerIndex).check();
      await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
      await page.getByRole('heading', { name: '설명을 잘 확인했어요', exact: true }).waitFor();
      await page.getByRole('button', { name: i + 1 < quiz.questions.length ? '다음 설명 읽기' : '학습 마치기', exact: true }).click();
      if (i === 0) {
        assert.equal(await page.locator('.reading-body').innerText(), material.lesson.cards[1].body);
        await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
      }
    }
    await page.getByRole('heading', { name: '학습 완료', exact: true }).waitFor();
    await page.getByRole('status').filter({ hasText: '학습 완료' }).waitFor();
    assert.equal(report.learned, 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByRole('button', { name: '홈으로', exact: true }).click();
    await page.locator('.home-actions').waitFor();
    assert.equal(await page.locator('.home-actions a').count(), 3);
    await page.getByRole('link', { name: '문제 풀기', exact: true }).click();
    assert.ok((await page.locator(`a[href="#my-lesson/${itemSeq}"]`).innerText()).includes('다시 풀기'));
    report.checks.push('Home → registered medicine → read → answer → correction → retry → next source → answer → complete → one save → revisit');
    assert.deepEqual(report.errors, []);
    report.passed = true;
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, 'learning.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
