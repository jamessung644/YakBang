/** Real app routes, synthetic Google session, in-memory medicine writes. */
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
let browser;
before(async () => { browser = await chromium.launch({ executablePath }); });
after(async () => { await browser?.close(); });

function medicine(id, name, startDate, reminderTimes = []) {
  return { itemSeq: id, itemName: name, manufacturer: null, ingredientLabel: null, createdAt: '2026-01-01T00:00:00Z', learnedAt: null,
    plan: { daysSupply: 7, startDate, timezone: 'Asia/Seoul', dosesPerDay: null, unitLabel: null, unitsPerDose: null, reminderTimes, reminderEnabled: Boolean(reminderTimes.length) } };
}

async function fixture(t, items, guest = false) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Seoul', serviceWorkers: 'block' });
  const errors = [], writes = [];
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  page.on('pageerror', err => errors.push(err.message));
  await page.clock.setFixedTime(new Date('2026-11-19T03:00:00Z'));
  if (!guest) await context.addInitScript(() => {
    const user = { id: '00000000-0000-4000-a000-000000000043', aud: 'authenticated', email: 'fixture@example.invalid', role: 'authenticated', app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
    const enc = value => btoa(JSON.stringify(value));
    const exp = Math.floor(Date.now() / 1000) + 86400;
    localStorage.setItem('yakbang.auth', JSON.stringify({ access_token: enc({ alg: 'HS256', typ: 'JWT' }) + '.' + enc({ sub: user.id, exp }) + '.fixture', token_type: 'bearer', refresh_token: 'fixture', expires_in: 86400, expires_at: exp, user }));
  });
  const failures = { writes: 0, reads: 0 };
  const heldWrites = new Map();
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === base) {
      if (url.pathname === '/api/config') return route.fulfill({ json: { supabaseUrl: 'https://fixture.invalid', supabaseAnonKey: 'fixture-only' } });
      if (url.pathname === '/api/my-medicines' && route.request().method() === 'GET') {
        if (failures.reads > 0) { failures.reads--; return route.fulfill({ status: 503, json: { message: '목록 읽기 실패' } }); }
        return route.fulfill({ json: items });
      }
      if (url.pathname === '/api/my-medicines/plan' && route.request().method() === 'POST') {
        const { itemSeq, plan } = route.request().postDataJSON();
        writes.push(itemSeq);
        if (heldWrites.has(itemSeq)) await heldWrites.get(itemSeq);
        if (failures.writes > 0) { failures.writes--; return route.fulfill({ status: 503, json: { message: '저장 요청 실패' } }); }
        const item = items.find(row => row.itemSeq === itemSeq);
        item.plan = plan;
        return route.fulfill({ json: item });
      }
      if (!url.pathname.startsWith('/api/')) return route.continue();
    }
    errors.push(url.pathname);
    return route.abort();
  });
  await page.goto(base + (guest ? '/#home' : '/#reminders'));
  const card = name => page.locator('.reminder-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  return { page, card, writes, failures, heldWrites };
}

async function enterTime(card, time) {
  await card.getByRole('button', { name: '시간 추가' }).click();
  await card.locator('input[type=time]').fill(time);
}

test('saving B leaves A editable, marked unsaved, and absent from the saved schedule', async t => {
  const a = medicine('999000001', '가상약 A', '2026-11-19'), b = medicine('999000002', '가상약 B', '2026-11-19');
  const { page, card, writes, failures } = await fixture(t, [a, b]);
  const first = card(a.itemName), second = card(b.itemName);
  await enterTime(first, '08:00');
  await enterTime(second, '10:00');
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/my-medicines')), second.getByRole('button', { name: '저장', exact: true }).click()]);
  await second.getByText('저장했어요', { exact: true }).waitFor();
  assert.equal(await first.locator('input[type=time]').inputValue(), '08:00');
  assert.equal(await first.getByRole('checkbox').isChecked(), true);
  assert.match(await first.innerText(), /아직 저장하지 않았어요/);
  assert.deepEqual(writes, [b.itemSeq]);
  assert.deepEqual(a.plan.reminderTimes, []);
  assert.deepEqual(b.plan.reminderTimes, ['10:00']);
  await page.getByText('캘린더로 내보내기', { exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '일정 파일 저장' }).click()]);
  const calendar = await fs.readFile(await download.path(), 'utf8');
  assert.equal(download.suggestedFilename(), 'yakbang-reminders.ics');
  assert.match(calendar, /DTSTART:20261120T010000Z/); // Saved 10:00 in Seoul.
  assert.doesNotMatch(calendar, /T230000Z/); // Unsaved 08:00 in Seoul.
  failures.writes = 1;
  await first.getByRole('button', { name: '저장', exact: true }).click();
  await first.getByText('저장 요청 실패').waitFor();
  assert.match(await first.innerText(), /아직 저장하지 않았어요/);
  await first.getByRole('button', { name: '저장', exact: true }).click();
  await first.getByText('저장했어요', { exact: true }).waitFor();
  await page.reload();
  assert.equal(await first.locator('input[type=time]').inputValue(), '08:00');
  assert.equal(await second.locator('input[type=time]').inputValue(), '10:00');
  assert.doesNotMatch(await first.innerText(), /아직 저장하지 않았어요/);
});

test('an independent draft survives a list-read failure after a successful write and retry', async t => {
  const a = medicine('999000001', '가상약 A', '2026-11-19'), b = medicine('999000002', '가상약 B', '2026-11-19');
  const { page, card, failures, writes } = await fixture(t, [a, b]);
  await enterTime(card(a.itemName), '08:00');
  await enterTime(card(b.itemName), '10:00');
  failures.reads = 1;
  await card(b.itemName).getByRole('button', { name: '저장', exact: true }).click();
  await page.getByRole('button', { name: '다시 불러오기' }).click();
  assert.equal(await card(a.itemName).locator('input[type=time]').inputValue(), '08:00');
  assert.match(await card(a.itemName).innerText(), /아직 저장하지 않았어요/);
  assert.equal(await card(b.itemName).locator('input[type=time]').inputValue(), '10:00');
  assert.deepEqual(writes, [b.itemSeq]);
});

test('an in-flight save stays locked when another save forces a list retry', async t => {
  const a = medicine('999000001', '가상약 A', '2026-11-19'), b = medicine('999000002', '가상약 B', '2026-11-19');
  const { page, card, failures, writes, heldWrites } = await fixture(t, [a, b]);
  let release;
  heldWrites.set(a.itemSeq, new Promise(resolve => { release = resolve; }));
  const first = card(a.itemName), second = card(b.itemName);
  await enterTime(first, '08:00');
  await enterTime(second, '10:00');
  await first.getByRole('button', { name: '저장', exact: true }).click();
  try {
    failures.reads = 1;
    await second.getByRole('button', { name: '저장', exact: true }).click();
    await page.getByRole('button', { name: '다시 불러오기' }).click();
    const input = first.locator('input[type=time]');
    await input.waitFor();
    assert.equal(await input.isDisabled(), true);
    assert.equal(await input.inputValue(), '08:00');
    assert.equal(await second.locator('input[type=time]').isEnabled(), true);
  } finally { release(); }
  await first.getByText('저장했어요', { exact: true }).waitFor();
  assert.deepEqual(writes, [a.itemSeq, b.itemSeq]);
});

test('expired saved 09:00 has no active editor, future alarm or calendar download', async t => {
  const item = medicine('999000003', '기간이 끝난 가상약', '2026-01-01', ['09:00']);
  const { page, card, writes } = await fixture(t, [item]);
  const expired = card(item.itemName);
  await expired.waitFor();
  assert.match(await expired.innerText(), /복용 기간이 끝나.*알람이 없어요/);
  assert.equal(await expired.getByRole('checkbox', { checked: true }).count(), 0);
  assert.equal(await expired.getByRole('button', { name: '저장', exact: true }).count(), 0);
  assert.equal(await expired.getByRole('link', { name: '복용 기간 수정' }).getAttribute('href'), '#medicine/' + item.itemSeq);
  await page.getByText('캘린더로 내보내기', { exact: true }).click();
  assert.match(await page.locator('.reminder-calendar').innerText(), /내보낼 일정이 없어요/);
  assert.equal(await page.getByRole('button', { name: '일정 파일 저장' }).count(), 0);
  await page.getByRole('link', { name: '홈으로' }).click();
  await page.locator('.wallet-medicine').waitFor();
  assert.match(await page.locator('.alarm-entry').innerText(), /기간 종료.*알람 없음/);
  assert.deepEqual(writes, []);
});

test('guest alarm entry explains the sign-in requirement at the dedicated route', async t => {
  const { page, writes } = await fixture(t, [], true);
  const entry = page.locator('.alarm-entry');
  await entry.getByText('로그인 후 설정', { exact: true }).waitFor();
  await entry.click();
  await page.getByRole('heading', { name: /알람.*로그인/ }).waitFor();
  assert.equal(new URL(page.url()).hash, '#reminders');
  assert.equal(await page.getByRole('button', { name: /구글 계정/ }).count(), 1);
  assert.equal(await page.locator('.reminder-card input').count(), 0);
  assert.deepEqual(writes, []);
});
