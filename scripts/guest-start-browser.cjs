// The quiz is replayed from a public sample. Nothing is sent to a real account or AI provider.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { publicLesson, publicQuiz: quiz } = require('./learning-fixture.cjs');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  const out = process.env.VERIFICATION_DIR;
  if (out) await fs.mkdir(out, { recursive: true });
  try {
    for (const [width, large] of [[320, true], [390, true], [390, false]]) {
      const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width, height: 720 }, serviceWorkers: 'block' });
      const unexpected = [];
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === new URL(base).origin) {
          if (url.pathname === '/api/config') return route.fulfill({ json: { supabaseUrl: 'https://example.invalid', supabaseAnonKey: 'guest-fixture' } });
          if (url.pathname === '/api/quiz' && route.request().postDataJSON()?.lessonId === 'grapefruit') return route.fulfill({ json: quiz });
          if (!url.pathname.startsWith('/api/')) return route.continue();
        }
        unexpected.push(url.pathname);
        return route.abort();
      });
      await context.addInitScript(value => localStorage.setItem('pillosuffer.learn.largeText', String(value)), large);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', e => unexpected.push(e.message));
      await page.goto(base);
      const actions = page.getByRole('navigation', { name: '주요 기능' });
      assert.equal(await actions.getByRole('link').count(), 3);
      await actions.getByRole('link', { name: '문제 풀기' }).click();
      const main = page.getByRole('main');
      await main.getByRole('button', { name: 'Google로 계속' }).waitFor();
      const first = main.locator('a:visible, button:visible, summary:visible').first();
      assert.equal(await first.getAttribute('href'), '#lesson/grapefruit', 'first available action must start a public example, not ask for login');
      assert.ok((await first.boundingBox()).y < 720);
      assert.equal(await main.locator('a[href="#lesson/grapefruit"]').count(), 1);
      const topics = main.locator('details');
      await topics.locator('summary').click();
      assert.equal(await topics.getByRole('link').count(), 5);
      await topics.locator('summary').click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (out) await page.screenshot({ path: path.join(out, 'guest-start-' + width + (large ? '-large' : '') + '.png') });
      await first.click();
      await main.getByRole('button', { name: '문제 풀어보기' }).click();
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('pillosuffer.learn.progress.v1')));
      const before = await saved();
      await main.getByRole('heading', { name: quiz.questions[0].prompt, exact: true }).waitFor();
      await main.getByRole('button', { name: /잘 모르겠어요/ }).click();
      await main.getByRole('heading', { name: publicLesson.cards[0].title, exact: true }).waitFor();
      await main.getByText(publicLesson.cards[0].body, { exact: true }).waitFor();
      await main.getByRole('button', { name: '문제로 돌아가기' }).click();
      await main.getByRole('heading', { name: quiz.questions[0].prompt, exact: true }).waitFor();
      const afterHelp = await saved();
      assert.deepEqual(afterHelp.answers, before.answers);
      assert.deepEqual(afterHelp.mistakes, before.mistakes);
      for (const [i, question] of quiz.questions.entries()) {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Question fits the viewport');
        if (large) assert.ok(await page.locator('.quiz-prompt').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 26));
        await main.getByRole('radio').nth(question.answerIndex).check();
        await main.getByRole('button', { name: '답 확인하기' }).click();
        await main.getByRole('button', { name: i === 0 ? '다음 설명 읽기' : '학습 마치기' }).click();
        if (i === 0) {
          await main.getByRole('heading', { name: publicLesson.cards[1].title, exact: true }).waitFor();
          await main.getByRole('button', { name: '문제 풀어보기' }).click();
        }
      }
      await main.getByRole('heading', { name: '학습 완료', exact: true }).waitFor();
      const completed = await saved();
      assert.deepEqual(completed.completed, ['grapefruit']);
      for (const { id } of quiz.questions) assert.deepEqual(completed.answers[id], { attempts: 1, correct: true });
      assert.deepEqual(unexpected, []);
      await context.close();
      console.log('PASS guest learning ' + width + 'px, ' + (large ? 'large' : 'normal') + ' text');
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
