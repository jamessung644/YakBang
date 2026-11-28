/** Isolated UI replay. Every authenticated application API is intercepted; no real patient data or DB writes. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = path.resolve('verification/yakbang');
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

async function installTestSession(page) {
  await page.evaluate(() => {
    const encode = value => btoa(JSON.stringify(value));
    const user = { id: '00000000-0000-4000-a000-000000000001', aud: 'authenticated', email: 'ui-test@example.invalid', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, role: 'authenticated', created_at: new Date().toISOString() };
    localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })}.ui-test-signature`, refresh_token: 'not-a-real-refresh-token', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user }));
  });
}

(async () => {
  const fixture = JSON.parse(await fs.readFile(path.join(out, 'personal-learning-live.json'), 'utf8'));
  assert.equal(fixture.status, 'passed');
  const itemSeq = fixture.itemSeq;
  const material = fixture.material;
  const quiz = fixture.quiz;
  const savedMedicine = { itemSeq, itemName: material.lesson.subtitle, manufacturer: 'UI replay fixture', ingredientLabel: 'UI replay fixture', createdAt: new Date().toISOString(), learnedAt: null };
  const report = {
    scope: 'UI-only replay of the saved live MFDS/Gemini public-data artifact. Fake session and intercepted application APIs; no real login, registration, learned record, or database write.',
    fixture: 'verification/yakbang/personal-learning-live.json', checks: [], errors: [], counts: { material: 0, quiz: 0, learned: 0, removed: 0 },
  };
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 390, height: 1000 } });
  let records = [{ ...savedMedicine }];
  let mode = 'ready';
  let releaseMaterial;
  let pendingMaterial;
  const fulfill = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  try {
    await context.route('**/auth/v1/**', route => fulfill(route, {}));
    await context.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/config') return route.continue();
      if (url.pathname === '/api/my-medicines' && request.method() === 'GET') return fulfill(route, records);
      if (url.pathname === '/api/my-medicines/remove' && request.method() === 'POST') {
        report.counts.removed += 1;
        assert.deepEqual(request.postDataJSON(), { itemSeq: '999999990002' });
        records = records.filter(item => item.itemSeq !== '999999990002');
        return fulfill(route, { success: true });
      }
      if (url.pathname === '/api/my-learning') {
        report.counts.material += 1;
        assert.equal(url.searchParams.get('itemSeq'), itemSeq);
        if (mode === 'pending') {
          pendingMaterial?.();
          await new Promise(resolve => { releaseMaterial = resolve; });
          try { return await fulfill(route, material); } catch { return; /* The client deliberately aborts on sign-out. */ }
        }
        return fulfill(route, mode === 'insufficient' ? { status: 'insufficient', reason: 'UI fixture: 짧고 완전한 공식 설명 두 가지가 부족해요.', lesson: { ...material.lesson, cards: [] } } : material);
      }
      if (url.pathname === '/api/my-learning/quiz') {
        report.counts.quiz += 1;
        assert.deepEqual(request.postDataJSON(), { itemSeq });
        return fulfill(route, quiz);
      }
      if (url.pathname === '/api/my-medicines/learned') {
        report.counts.learned += 1;
        assert.deepEqual(request.postDataJSON(), { itemSeq });
        records = records.map(item => item.itemSeq === itemSeq ? { ...item, learnedAt: new Date().toISOString() } : item);
        return fulfill(route, { success: true });
      }
      throw new Error(`Unexpected authenticated API in isolated test: ${request.method()} ${url.pathname}`);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => report.errors.push(error.message));
    const go = async hash => { await page.evaluate(value => { location.hash = value; }, hash); };
    const noOverflow = async label => {
      const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
      assert.ok(dimensions.document <= dimensions.viewport + 1, `${label}: ${JSON.stringify(dimensions)}`);
    };

    await page.goto(`${base}/#home`);
    await page.getByRole('button', { name: '구글 계정으로 시작하기', exact: true }).waitFor();
    await installTestSession(page);
    await page.reload();
    await page.getByRole('link', { name: '이 약 배우기', exact: true }).click();
    await page.getByRole('heading', { name: material.lesson.cards[0].title, exact: true }).waitFor();
    assert.equal(await page.locator('.reading-body').innerText(), material.lesson.cards[0].body);
    assert.equal(report.counts.learned, 0);
    await noOverflow('First reading card mobile');
    await page.getByRole('button', { name: '다음 설명 읽기', exact: true }).click();
    await page.getByRole('heading', { name: material.lesson.cards[1].title, exact: true }).waitFor();
    assert.equal(await page.locator('.reading-body').innerText(), material.lesson.cards[1].body);
    await page.getByRole('button', { name: '문제 풀어보기', exact: true }).click();
    await page.getByRole('radio').first().waitFor();
    const first = quiz.questions[0];
    await page.getByRole('radio').nth(1 - first.answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('heading', { name: '이 부분을 다시 살펴볼까요?', exact: true }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 0, 'Submitted choices are replaced by focused feedback');
    assert.equal(await page.locator('.answer-feedback').evaluate(element => document.activeElement === element), true);
    assert.match(await page.locator('.relearn').innerText(), new RegExp(first.explanation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(report.counts.learned, 0);
    await page.getByRole('button', { name: '다시 답해볼게요', exact: true }).click();
    await page.getByRole('radio').nth(first.answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('heading', { name: '설명을 잘 확인했어요', exact: true }).waitFor();
    await page.getByRole('button', { name: '다음 문제', exact: true }).click();
    await page.getByRole('radio').nth(quiz.questions[1].answerIndex).check();
    await page.getByRole('button', { name: '답 확인하기', exact: true }).click();
    await page.getByRole('heading', { name: '설명을 잘 확인했어요', exact: true }).waitFor();
    assert.equal(report.counts.learned, 0);
    await page.getByRole('button', { name: '학습 마치기', exact: true }).click();
    await page.getByRole('heading', { name: '내 약과 조금 더 친해졌어요', exact: true }).waitFor();
    await page.getByText('이 약을 알아본 기록을 내 계정에 남겼어요.', { exact: true }).waitFor();
    assert.equal(report.counts.learned, 1);
    assert.equal((await page.locator('.completion-stats').innerText()).replace(/\s/g, ''), '2문제확인했어요1문제처음에맞혔어요');
    await page.screenshot({ path: path.join(out, 'ui-only-personal-lesson-complete.png'), fullPage: true });
    await page.getByRole('button', { name: '내 약 목록으로', exact: true }).click();
    await page.getByText('한 번 알아봤어요', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: '이 약 다시 배우기', exact: true }).getAttribute('href'), `#my-lesson/${itemSeq}`);
    const persistentProgress = await page.evaluate(() => localStorage.getItem('pillosuffer.learn.progress.v1'));
    assert.ok(!persistentProgress?.includes(`medicine-${itemSeq}`), 'Personal lesson content must not enter general localStorage progress');
    report.checks.push('Registered medicine → two exact reading cards → incorrect answer → explanation → retry → complete → one learned POST → completed home card');

    // Management is exercised only against in-memory records and an intercepted
    // removal endpoint. The second product is deliberately a fictional identity.
    records = [{ ...savedMedicine }, { ...savedMedicine, itemSeq: '999999990002', itemName: '검증용 가상약 · 실제 복용약 아님' }];
    await page.reload();
    await page.getByRole('heading', { name: '내 약 2개', exact: true }).waitFor();
    assert.equal(await page.locator('.my-medicine-card').count(), 1);
    assert.equal(await page.getByRole('button', { name: '목록에서 삭제', exact: true }).count(), 0);
    await page.getByRole('button', { name: '다른 등록약 보기 (1개)', exact: true }).click();
    assert.equal(await page.locator('.my-medicine-card').count(), 2);
    await page.getByRole('button', { name: '다른 등록약 접기 (1개)', exact: true }).click();
    assert.equal(await page.locator('.my-medicine-card').count(), 1);
    await page.getByRole('button', { name: '목록 관리', exact: true }).click();
    assert.equal(await page.locator('.my-medicine-card').count(), 2);
    assert.equal(await page.getByRole('button', { name: '목록에서 삭제', exact: true }).count(), 2);
    await page.locator('.my-medicine-card').first().getByRole('button', { name: '목록에서 삭제', exact: true }).click();
    await page.getByRole('heading', { name: '이 약을 목록에서 삭제할까요?', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '유지할게요', exact: true }).evaluate(element => document.activeElement === element), true);
    await page.getByRole('button', { name: '유지할게요', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.classList.contains('my-medicine-remove'));
    assert.equal(report.counts.removed, 0, 'Cancel must not submit any removal');
    await page.locator('.my-medicine-card').nth(1).getByRole('button', { name: '목록에서 삭제', exact: true }).click();
    await page.locator('.my-medicine-remove-confirm').getByRole('button', { name: '목록에서 삭제', exact: true }).click();
    await page.getByRole('heading', { name: '내 약 1개', exact: true }).waitFor();
    assert.equal(report.counts.removed, 1);
    assert.equal(records.length, 1);
    await page.getByRole('button', { name: '관리 마치기', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: '목록에서 삭제', exact: true }).count(), 0);
    await page.getByRole('button', { name: '글씨 더 크게', exact: true }).click();
    await noOverflow('Home medicine card with enlarged text');
    await page.getByRole('button', { name: '기본 글씨', exact: true }).click();
    report.checks.push('Two mock medicines: one primary card, disclosure, management-only deletion, cancel focus restoration, one intercepted removal, hidden deletion after management');

    await go('search');
    await page.getByRole('heading', { name: '내 약 찾기', exact: true }).waitFor();
    const extraSearch = page.locator('.medicine-extra-search');
    const summary = extraSearch.locator('summary');
    assert.equal(await extraSearch.evaluate(element => element.open), false);
    for (const [label, inputLabel] of [['음식·영양제', '음식 또는 영양제 이름'], ['성분', '약의 성분명'], ['약 이름', '약봉투나 포장에 적힌 약 이름']]) {
      await summary.focus();
      await summary.press('Enter');
      await extraSearch.getByRole('button', { name: label, exact: true }).click();
      assert.equal(await extraSearch.evaluate(element => element.open), false);
      assert.equal(await summary.evaluate(element => document.activeElement === element), true);
      await page.getByRole('textbox', { name: inputLabel, exact: true }).waitFor();
    }
    await noOverflow('Search method and secondary category disclosure');
    report.checks.push('Native secondary-search disclosure switches food/ingredient/medicine modes, closes, and returns keyboard focus to its summary');

    mode = 'insufficient';
    const quizBeforeInsufficient = report.counts.quiz;
    await go(`my-lesson/${itemSeq}`);
    await page.getByRole('heading', { name: '이 약은 아직 짧은 학습을 준비하지 못했어요', exact: true }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 0);
    assert.equal(report.counts.quiz, quizBeforeInsufficient);
    assert.equal(await page.getByRole('link', { name: '이 약의 공식 설명 보기', exact: true }).getAttribute('href'), `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${itemSeq}`);
    report.checks.push('Insufficient official material shows a fallback and does not request a quiz');

    records = [];
    const materialBeforeUnregistered = report.counts.material;
    const quizBeforeUnregistered = report.counts.quiz;
    await page.reload();
    await page.getByRole('heading', { name: '등록한 내 약에서 시작해요', exact: true }).waitFor();
    assert.equal(report.counts.material, materialBeforeUnregistered);
    assert.equal(report.counts.quiz, quizBeforeUnregistered);
    report.checks.push('Unregistered product ID never requests material or quiz');

    records = [{ ...savedMedicine }]; mode = 'pending';
    const pendingReached = new Promise(resolve => { pendingMaterial = resolve; });
    await page.reload();
    await pendingReached;
    await page.getByText(`${savedMedicine.itemName}의 공식 설명을 찾고 있어요.`, { exact: true }).waitFor();
    const quizBeforeLogout = report.counts.quiz;
    const second = await context.newPage();
    second.on('pageerror', error => report.errors.push(error.message));
    await second.goto(`${base}/#search`);
    await second.getByRole('button', { name: '로그아웃', exact: true }).click();
    await page.getByRole('button', { name: '구글 계정으로 시작하기', exact: true }).waitFor();
    releaseMaterial();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.personal-learning-context').count(), 0);
    assert.equal(await page.locator('.reading-body').count(), 0);
    assert.equal(await page.getByRole('radio').count(), 0);
    assert.equal(report.counts.quiz, quizBeforeLogout);
    assert.equal(report.counts.learned, 1);
    report.checks.push('Cross-tab real UI logout during pending material aborts old content; delayed response never renders or triggers quiz');
    assert.deepEqual(report.errors, []);
    report.passed = true;
    report.checkedAt = new Date().toISOString();
    await fs.writeFile(path.join(out, 'ui-only-personal-lesson-verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { releaseMaterial?.(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
