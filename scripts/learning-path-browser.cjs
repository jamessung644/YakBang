/** Fictional session + public saved learning fixture. No real account, database, or AI writes. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const out = path.resolve(process.env.LEARNING_PATH_OUT || 'verification/cognitive-learning-2026-11-19/path');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

(async () => {
  await fs.mkdir(out, { recursive: true });
  const { personal: { material, quiz, itemSeq } } = require('./learning-fixture.cjs');
  const report = { scope: 'Mock Google session and intercepted APIs using saved public MFDS learning material; no real account or clinical evaluation.', checks: [], errors: [], learned: 0 };
  const browser = await chromium.launch({ headless: true, executablePath });
  const setup = async (width, large, reducedMotion) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : route.abort());
    const item = { itemSeq, itemName: material.lesson.subtitle, manufacturer: '검증용', ingredientLabel: '', createdAt: new Date().toISOString(), learnedAt: null, plan: null };
    const fulfill = (route, value) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    await context.route('**/auth/v1/**', route => fulfill(route, {}));
    await context.route('**/api/**', route => {
      const name = new URL(route.request().url()).pathname;
      if (name === '/api/config') return fulfill(route, { supabaseUrl: 'https://learning-fixture.example.invalid', supabaseAnonKey: 'public-fixture-not-a-real-key' });
      if (name === '/api/my-medicines') return fulfill(route, [item]);
      if (name === '/api/my-learning') return fulfill(route, material);
      if (name === '/api/my-learning/quiz') return fulfill(route, quiz);
      if (name === '/api/my-medicines/learned') { report.learned++; item.learnedAt = new Date().toISOString(); return fulfill(route, item); }
      report.errors.push(`Unexpected API blocked: ${name}`);
      return fulfill(route, {});
    });
    await context.addInitScript(({ large }) => {
      const user = { id: '00000000-0000-4000-a000-000000000099', aud: 'authenticated', email: 'learning-fixture@example.invalid', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, role: 'authenticated', created_at: new Date().toISOString() };
      const enc = value => btoa(JSON.stringify(value));
      const exp = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: user.id, exp })}.fixture`, refresh_token: 'fixture-only', expires_at: exp, expires_in: 3600, token_type: 'bearer', user }));
      localStorage.setItem('pillosuffer.learn.largeText', String(large));
    }, { large });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => report.errors.push(error.message));
    const go = async () => {
      await page.goto(`${base}/#my-lesson/${itemSeq}`);
      await page.getByRole('heading', { name: material.lesson.cards[0].title, exact: true }).waitFor();
    };
    return { context, page, go };
  };
  const verifyGauge = async (page, count) => {
    assert.equal(Number(await page.getByRole('progressbar', { name: '확인한 학습 단계' }).getAttribute('aria-valuenow')), count);
    assert.equal(Number(await page.getByRole('progressbar').getAttribute('aria-valuemax')), material.lesson.cards.length + quiz.questions.length);
  };
  const capture = async (page, name) => { await page.waitForTimeout(750); await page.screenshot({ path: path.join(out, name), fullPage: true }); };
  const noOverflow = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  try {
    const { page, context, go } = await setup(390, false, 'no-preference');
    await go(); await verifyGauge(page, 0);
    assert.equal(await page.locator('.learning-step.is-done').count(), 0);
    assert.equal(await page.locator('.learning-step').first().getAttribute('aria-current'), 'step');
    assert.notEqual(await page.locator('.learning-step.is-current .learning-stone').evaluate(el => getComputedStyle(el).animationName), 'none');
    await capture(page, 'reading-390.png');
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('heading', { name: quiz.questions[0].prompt, exact: true }).waitFor();
    await verifyGauge(page, 1);
    await noOverflow(page);
    const helpBounds = await page.getByRole('button', { name: /잘 모르겠어요/ }).boundingBox();
    assert.ok(helpBounds.y >= 0 && helpBounds.y + helpBounds.height <= page.viewportSize().height, 'Help must be entirely visible on the first 390 × 844 quiz screen');
    await capture(page, 'quiz-390.png');
    await page.getByRole('radio').nth(1 - quiz.questions[0].answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('heading', { name: '이 부분을 다시 살펴볼까요?', exact: true }).waitFor();
    await verifyGauge(page, 1);
    assert.equal(await page.locator('.learning-path.is-reviewing').count(), 1);
    assert.equal(report.learned, 0);
    await capture(page, 'retry-390.png');
    await page.getByRole('button', { name: '다시 답해볼게요', exact: true }).click();
    await verifyGauge(page, 1);
    for (let i = 0; i < quiz.questions.length; i++) {
      if (i === 1) {
        await page.getByRole('radio').nth(quiz.questions[i].answerIndex).check();
        await page.getByRole('button', { name: /잘 모르겠어요/ }).click();
        const source = material.lesson.cards[quiz.questions[i].evidenceCardIndex];
        assert.ok(await page.getByRole('heading', { name: source.title, exact: true }).isVisible(), 'Help should open the current question’s actual source card');
        assert.equal(await page.getByText(source.body, { exact: true }).isVisible(), true);
        await verifyGauge(page, 3);
        assert.equal(report.learned, 0);
        await capture(page, 'source-help-390.png');
        await page.getByRole('button', { name: '문제로 돌아가기', exact: true }).click();
        assert.equal(await page.getByRole('heading', { name: quiz.questions[i].prompt, exact: true }).isVisible(), true);
        assert.equal(await page.getByRole('radio').nth(quiz.questions[i].answerIndex).isChecked(), true);
      }
      await page.getByRole('radio').nth(quiz.questions[i].answerIndex).check();
      await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
      await page.getByRole('heading', { name: '설명을 잘 확인했어요', exact: true }).waitFor();
      await verifyGauge(page, 2 * (i + 1));
      assert.equal(await page.locator('.learning-path.is-complete').count(), 0);
      await page.getByRole('button', { name: i + 1 < quiz.questions.length ? '다음 설명 읽기' : '학습 마치기', exact: true }).click();
      if (i === 0) {
        await page.getByRole('heading', { name: material.lesson.cards[1].title, exact: true }).waitFor();
        assert.equal(await page.locator('.reading-body').innerText(), material.lesson.cards[1].body);
        await verifyGauge(page, 2);
        await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
        await page.getByRole('heading', { name: quiz.questions[1].prompt, exact: true }).waitFor();
      }
    }
    await page.getByRole('heading', { name: '학습 완료', exact: true }).waitFor();
    await page.getByRole('status').filter({ hasText: '학습 완료' }).waitFor();
    assert.equal(report.learned, 1);
    assert.equal(await page.locator('.learning-step.is-done').count(), 3);
    await capture(page, 'completed-390.png');
    report.checks.push('Read 1 → question 1 → feedback → read 2 → question 2 → feedback → explicit finish. Wrong answers add no progress and completion records once.');
    await context.close();

    const small = await setup(320, true, 'reduce');
    await small.go(); await verifyGauge(small.page, 0); await noOverflow(small.page);
    assert.equal(await small.page.locator('.learning-step.is-current .learning-stone').evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await small.page.locator('.learning-gauge>span').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    assert.equal(await small.page.locator('.reading-body').evaluate(el => getComputedStyle(el).fontSize), '26px');
    await capture(small.page, 'reading-large-320-reduced-motion.png');
    await small.page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await small.page.getByRole('radio').first().waitFor(); await noOverflow(small.page);
    await capture(small.page, 'quiz-large-320-reduced-motion.png');
    const help = small.page.getByRole('button', { name: /잘 모르겠어요/ });
    assert.ok((await help.boundingBox()).height >= 56);
    await help.click();
    await noOverflow(small.page); await verifyGauge(small.page, 1);
    await small.page.getByRole('button', { name: '문제로 돌아가기', exact: true }).click();
    assert.equal(await small.page.getByRole('button', { name: '답 확인하기' }).isDisabled(), true);
    report.checks.push('Source help is reachable without guessing, returns to the same question and selection, and never advances or completes either lesson');
    report.checks.push('320px large text keeps 26px reading, no horizontal overflow; reduced-motion disables stone animation and gauge transition; 390px normal motion is present');
    await small.context.close();
    assert.deepEqual(report.errors, []); report.passed = true;
  } catch (error) { report.passed = false; report.errors.push(String(error)); process.exitCode = 1; }
  finally { await browser.close(); await fs.writeFile(path.join(out, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); }
})();
