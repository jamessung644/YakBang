const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const key = 'pillosuffer.learn.progress.v1';

(async () => {
  await fs.mkdir('artifacts', { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const progress = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  const route = async path => { await page.evaluate(p => { location.hash = p; }, path); await page.waitForFunction(p => location.hash === `#${p}`, path); };
  const noOverflow = async label => {
    const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
    assert.ok(dimensions.scroll <= dimensions.width + 1, `${label} overflow: ${JSON.stringify(dimensions)}`);
  };
  try {
    await page.goto(base);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/home-desktop.png', fullPage: true });
    await noOverflow('desktop home');
    await page.locator('.featured-lessons .bookmark').first().click();
    await route('library');
    await page.getByRole('button', { name: '저장한 학습', exact: true }).click();
    assert.equal(await page.locator('.lesson-card').count(), 1);
    await page.reload();
    assert.equal((await progress()).bookmarks.length, 1);
    await route('home');
    await page.getByRole('button', { name: '오늘의 학습 시작', exact: true }).click();
    await page.getByRole('button', { name: '다음 설명 읽기', exact: true }).waitFor();
    assert.equal(await page.locator('.reading-body').evaluate(el => getComputedStyle(el).fontSize), '22px');
    await page.locator('.desktop-header .text-size-control').click();
    assert.ok(Math.abs(parseFloat(await page.locator('.reading-body').evaluate(el => getComputedStyle(el).fontSize)) - 26) < .02);
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('data-text-size'), 'large');
    await page.locator('.desktop-header .text-size-control').click();
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/lesson-desktop.png', fullPage: true });
    await page.getByRole('button', { name: '다음 설명 읽기', exact: true }).click();
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('radio').first().waitFor({ timeout: 130000 });
    let quiz = (await progress()).quizSets.grapefruit;
    assert.equal(quiz.questions.length, 2);
    assert.ok(quiz.model && quiz.sourceDigest.length === 64);
    assert.equal(await page.getByRole('button', { name: '답 확인하기', exact: true }).isDisabled(), true);
    await page.getByRole('radio').first().focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.getByRole('radio').nth(1).isChecked(), true);
    const q1 = quiz.questions[0];
    await page.getByRole('radio').nth(1 - q1.answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByText('이 부분을 다시 살펴볼까요?', { exact: true }).waitFor();
    assert.ok((await progress()).mistakes.includes(q1.id));
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/feedback-desktop.png', fullPage: true });
    await route('progress');
    await page.locator('.review-list article').waitFor();
    assert.equal(await page.locator('.review-list article').count(), 1);
    await page.reload();
    await page.locator('.review-list article').waitFor();
    await page.getByRole('button', { name: '다시 배우기', exact: true }).click();
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('radio').first().waitFor({ timeout: 130000 });
    assert.equal((await progress()).quizSets.grapefruit.id, quiz.id);
    await page.getByRole('button', { name: '잘 모르겠어요', exact: true }).click();
    await page.getByRole('button', { name: '문제로 돌아가기', exact: true }).click();
    assert.equal(await page.getByRole('heading', { name: q1.prompt, exact: true }).evaluate(el => el === document.activeElement), true);
    await page.getByRole('radio').nth(q1.answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    assert.equal((await progress()).mistakes.includes(q1.id), false);
    await page.getByRole('button', { name: '다음 문제', exact: true }).click();
    await page.getByRole('radio').nth(quiz.questions[1].answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('button', { name: '학습 마치기', exact: true }).click();
    await page.getByRole('heading', { name: '오늘의 학습을 마쳤어요', exact: true }).waitFor();
    assert.deepEqual((await progress()).completed, ['grapefruit']);
    assert.equal((await progress()).resume, null);
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/completed-desktop.png', fullPage: true });
    await route('search');
    await page.getByRole('button', { name: 'Google 계정으로 로그인', exact: true }).waitFor();
    assert.equal(await page.locator('#medicine-query').count(), 0);
    assert.equal((await page.request.get(`${base}/api/catalog/foods?q=우유`)).status(), 401);
    assert.equal((await page.request.post(`${base}/api/photo`, { data: {} })).status(), 401);
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/search-desktop.png', fullPage: true });
    await route('progress');
    await page.getByRole('button', { name: '기록 초기화', exact: true }).click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.getByRole('button', { name: '유지할게요', exact: true }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: '기록 초기화', exact: true }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal((await progress()).completed.length, 1);
    await page.getByRole('button', { name: '기록 초기화', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '기록 초기화', exact: true }).click();
    assert.equal((await progress()).completed.length, 0);
    assert.deepEqual((await progress()).quizSets, {});

    // Live endpoint coverage: every lesson must return actual AI-reviewed questions.
    const ids = ['grapefruit', 'basics', 'vitamin-k', 'supplements', 'read-evidence', 'medicine-list'];
    const generated = [];
    for (const lessonId of ids) {
      const response = await page.request.post(`${base}/api/quiz`, { data: { lessonId }, timeout: 130000 });
      const body = await response.json();
      assert.equal(response.status(), 200, `${lessonId}: ${JSON.stringify(body)}`);
      assert.equal(body.questions.length, 2);
      generated.push({ lessonId, id: body.id, model: body.model, questions: body.questions });
    }
    await fs.writeFile('artifacts/actual-ai-questions.json', JSON.stringify(generated, null, 2));

    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const screen of ['home', 'library', 'search', 'progress', 'lesson/grapefruit']) {
        await route(screen);
        await page.waitForTimeout(100);
        await noOverflow(`${width} ${screen}`);
      }
      await route('lesson/grapefruit');
      const toggle = page.locator(width <= 760 ? '.mobile-header .text-size-control' : '.desktop-header .text-size-control');
      await toggle.click();
      await noOverflow(`${width} large reading`);
      await toggle.click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await route('home');
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/home-mobile.png', fullPage: true });
    await route('lesson/grapefruit');
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/lesson-mobile.png', fullPage: true });
    await page.getByRole('button', { name: '다음 설명 읽기', exact: true }).click();
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('radio').first().waitFor({ timeout: 130000 });
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/quiz-mobile.png', fullPage: true });
    await page.getByRole('button', { name: '잘 모르겠어요', exact: true }).click();
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/feedback-mobile.png', fullPage: true });
    await page.locator('.mobile-header .text-size-control').click();
    await noOverflow('390 large feedback');
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/feedback-mobile-large.png', fullPage: true });
    await page.locator('.mobile-header .text-size-control').click();

    // Deliberately simulated failures verify UX; this is separate from actual AI evidence above.
    const failure = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await failure.route('**/api/quiz', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: '지금은 문제 기능을 사용할 수 없어요. 설명은 계속 읽을 수 있어요.', retryable: false }) }));
    await failure.goto(`${base}/#lesson/basics`);
    await failure.getByRole('button', { name: '다음 설명 읽기', exact: true }).click();
    await failure.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await failure.getByRole('heading', { name: '문제를 준비하지 못했어요', exact: true }).waitFor();
    assert.equal(await failure.getByRole('button', { name: '문제 다시 준비하기', exact: true }).count(), 0);
    assert.equal(await failure.getByRole('radio').count(), 0);
    await failure.getByRole('button', { name: '설명으로 돌아가기', exact: true }).click();
    await failure.locator('.reading-body').waitFor();
    await failure.close();
    assert.deepEqual(errors, []);
    await fs.writeFile('artifacts/browser-verification.json', JSON.stringify({ checkedAt: new Date().toISOString(), base, result: 'passed', liveAiLessons: generated.length, viewports: [1440, 768, 390, 320], flow: ['read', 'AI generation', 'wrong answer', 'review after reload', 'unsure', 'keyboard retry', 'correct', 'complete', 'search', 'reset'], pageErrors: errors }, null, 2));
    console.log('PASS: real AI for all 6 lessons; full learning/search/storage flow; 4 viewports; large text; keyboard; failure handling.');
  } catch (error) {
    await page.waitForTimeout(250); await page.screenshot({ path: 'artifacts/failure.png', fullPage: true });
    console.error(error);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
