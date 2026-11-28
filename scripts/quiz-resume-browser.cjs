// Every API response is a local fixture. Run from learn/ with node scripts/quiz-resume-browser.cjs.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { publicLesson: sample, publicQuiz, personal: fixture } = require('./learning-fixture.cjs');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

async function journey(browser, personal) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  try {
    const lesson = personal ? fixture.material.lesson : sample;
    // Previously cached arrays may put the second card's question first.
    let quiz = personal ? fixture.quiz : { ...publicQuiz, questions: [...publicQuiz.questions].reverse().map((q, i) => ({ ...q, id: publicQuiz.id + '-q' + (i + 1) })) };
    const questionFor = index => quiz.questions.find(q => q.evidenceCardIndex === index);
    let quizUnavailable = false;
    const routeHash = personal ? '#my-lesson/' + fixture.itemSeq : '#lesson/' + lesson.id;
    let learned = 0;
    const errors = [];
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const name = url.pathname;
      const fulfill = value => route.fulfill({ json: value });
      if (name === '/api/config') return fulfill({ supabaseUrl: 'https://resume-fixture.example.invalid', supabaseAnonKey: 'public-fixture' });
      if (name === '/api/my-medicines') return fulfill([{ itemSeq: fixture.itemSeq, itemName: lesson.subtitle, learnedAt: learned ? new Date().toISOString() : null, plan: null }]);
      if (name === '/api/my-learning') return fulfill(fixture.material);
      if (name === '/api/quiz' || name === '/api/my-learning/quiz') {
        if (quizUnavailable) return route.fulfill({ status: 503, json: { message: '잠시 후 다시 시도해 주세요.', retryable: true } });
        return fulfill(quiz);
      }
      if (name === '/api/my-medicines/learned') { learned++; return fulfill({ success: true }); }
      if (name.startsWith('/auth/v1/')) return fulfill({});
      if (url.origin !== base || name.startsWith('/api/')) { errors.push(url.origin + name); return route.abort(); }
      return route.continue();
    });
    if (personal) await context.addInitScript(() => {
      const user = { id: sessionStorage.getItem('fixture-account') || 'account-one', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const enc = v => btoa(JSON.stringify(v));
      localStorage.setItem('yakbang.auth', JSON.stringify({ user, access_token: enc({ alg: 'HS256' }) + '.' + enc({ sub: user.id, exp }) + '.fixture', token_type: 'bearer', refresh_token: 'fixture', expires_at: exp }));
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const gauge = async value => assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), String(value));
    const position = async (label, count) => {
      await page.locator('.lesson-position > span').filter({ hasText: label }).waitFor();
      assert.equal(await page.locator('.lesson-position > span').first().innerText(), label);
      await gauge(count);
    };
    const answer = async (index, correct = true) => {
      const question = questionFor(index);
      await page.getByRole('heading', { name: question.prompt, exact: true }).waitFor();
      const choice = question.answerIndex;
      await page.getByRole('radio').nth(correct ? choice : 1 - choice).check();
      await button('답 확인하기').click();
    };
    const reopen = async () => {
      await page.getByRole('link', { name: '문제 목록으로', exact: true }).click();
      await page.locator('a[href="' + routeHash + '"]').click();
    };
    const enter = async () => {
      await position('설명 1 / 2', 0);
      assert.equal(await button('다음 설명 읽기').count(), 0, '첫 번째 설명 다음에는 그 설명에 대한 문제가 나와야 합니다.');
      await button('문제 풀어보기').click();
      await position('문제 1 / 2', 1);
    };
    quizUnavailable = true;
    await page.goto(base + '/' + routeHash);
    await position('설명 1 / 2', 0);
    await button('문제 풀어보기').click();
    await button('문제 다시 준비하기').waitFor();
    await gauge(1);
    await button('두 번째 설명 읽기').click();
    await page.getByRole('heading', { name: lesson.cards[1].title, exact: true }).waitFor();
    assert.equal(await page.getByRole('radio').count(), 0);
    await gauge(1);
    await button('문제로 돌아가기').click();
    await button('설명으로 돌아가기').click();
    await page.getByRole('heading', { name: lesson.cards[0].title, exact: true }).waitFor();
    assert.equal(learned, 0);
    quizUnavailable = false;
    await page.reload();
    await enter();
    await answer(0);
    await button('다음 설명 읽기').click();
    await position('설명 2 / 2', 2);
    await page.reload();
    await position('설명 2 / 2', 2);
    await reopen();
    await position('설명 2 / 2', 2);
    await page.getByRole('heading', { name: lesson.cards[1].title, exact: true }).waitFor();
    await button('문제 풀어보기').click();
    await position('문제 2 / 2', 3);
    await page.reload();
    await position('문제 2 / 2', 3);
    await reopen();
    await position('문제 2 / 2', 3);
    quizUnavailable = true;
    await page.reload();
    await button('문제 다시 준비하기').waitFor();
    await button('첫 번째 설명 읽기').click();
    await page.getByRole('heading', { name: lesson.cards[0].title, exact: true }).waitFor();
    await gauge(3);
    await button('문제로 돌아가기').click();
    await button('설명으로 돌아가기').click();
    await page.getByRole('heading', { name: lesson.cards[1].title, exact: true }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: lesson.cards[1].title, exact: true }).waitFor();
    assert.equal(learned, 0);
    await button('문제 풀어보기').click();
    await button('문제 다시 준비하기').waitFor();
    quizUnavailable = false;
    await button('문제 다시 준비하기').click();
    await position('문제 2 / 2', 3);
    if (personal) {
      for (const account of ['account-two', 'account-one']) {
        await page.evaluate(owner => sessionStorage.setItem('fixture-account', owner), account);
        await page.reload();
        await position(account === 'account-two' ? '설명 1 / 2' : '문제 2 / 2', account === 'account-two' ? 0 : 3);
      }
    }
    await page.getByRole('radio').first().check();
    await button('잘 모르겠어요').click();
    await page.reload();
    await button('문제로 돌아가기').click();
    assert.ok(await page.getByRole('radio').first().isChecked());
    await answer(1, false);
    const correction = page.locator('.answer-feedback');
    const question = questionFor(1);
    assert.ok((await correction.innerText()).includes(question.options[question.answerIndex]));
    assert.ok((await correction.innerText()).includes(question.misconception));
    assert.ok(!(await correction.innerText()).includes(question.options[1 - question.answerIndex]));
    assert.equal(await page.getByRole('radio').count(), 0);
    assert.equal(await button('학습 마치기').count(), 0);
    await page.reload();
    await button('다시 답해볼게요').click();
    await gauge(3);
    await answer(1, false);
    await gauge(3);
    assert.equal(learned, 0);
    await button('다시 답해볼게요').click();
    await button('잘 모르겠어요').click();
    await gauge(3);
    await button('문제로 돌아가기').click();
    await answer(1);
    await page.reload();
    await button('학습 마치기').waitFor();
    await gauge(4);
    assert.equal(learned, 0);
    if (!personal) {
      const answers = await page.evaluate(() => JSON.parse(localStorage.getItem('pillosuffer.learn.progress.v1')).answers);
      assert.equal(answers[questionFor(0).id].attempts, 1);
      assert.equal(answers[questionFor(1).id].attempts, 3);
    } else {
      const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      for (const sensitive of [fixture.itemSeq, lesson.subtitle, lesson.cards[0].body, quiz.questions[0].prompt]) assert.ok(!storage.includes(sensitive));
    }
    await button('학습 마치기').click();
    await page.getByRole('heading', { name: '학습 완료', exact: true }).waitFor();
    if (personal) await page.locator('.personal-saved').waitFor();
    assert.equal(learned, Number(personal));
    await reopen();
    await position('설명 1 / 2', 0);
    await enter();
    await answer(0);
    await button('다음 설명 읽기').click();
    await button('문제 풀어보기').click();
    await position('문제 2 / 2', 3);
    const id = 'quiz-replaced-fixture';
    quiz = { ...quiz, id, questions: quiz.questions.map((q, i) => ({ ...q, id: id + '-q' + (i + 1) })) };
    await page.reload();
    await position('문제 1 / 2', 1);
    assert.equal(await button('답 확인하기').isDisabled(), true);
    assert.equal(learned, Number(personal));
    if (!personal) {
      await page.evaluate(({ lessonId, id, model, sourceDigest }) => {
        const key = 'pillosuffer.learn.progress.v1';
        const progress = JSON.parse(localStorage.getItem(key));
        // In the older reader the index meant array order, and both cards had been read.
        progress.quizSessions[lessonId] = { quizId: id, model, sourceDigest, questionIndex: 1, selection: 0, checked: true, showSource: false };
        progress.resume = { lessonId, cardIndex: 1, readCount: 2 };
        localStorage.setItem(key, JSON.stringify(progress));
      }, quiz);
      await page.reload();
      await position('문제 1 / 2', 1);
      assert.ok(await button('답 확인하기').isDisabled());
      assert.equal(await button('학습 마치기').count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log((personal ? 'Personal' : 'Public') + ' quiz resumed after reload and list return; selections, feedback, completion and changed quiz checked.');
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const results = await Promise.allSettled([journey(browser, false), journey(browser, true)]);
    for (const result of results) if (result.status === 'rejected') { console.error(result.reason); process.exitCode = 1; }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
