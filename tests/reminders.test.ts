import test from 'node:test';
import assert from 'node:assert/strict';
import { dueReminders, getReminderState, localReminderParts, makeReminderCalendar, nextReminder, reminderInstant, upcomingReminders, type ReminderMedicine } from '../src/lib/reminders';
import { createNativeReminderAdapter, NATIVE_REMINDER_LIMIT } from '../src/lib/native-reminders';

const medicine = (overrides: Partial<NonNullable<ReminderMedicine['plan']>> = {}): ReminderMedicine => ({ itemSeq: '202106092', plan: { startDate: '2026-11-07', daysSupply: 3, reminderTimes: ['08:00', '20:00'], timezone: 'Asia/Seoul', reminderEnabled: true, ...overrides } });

test('reminder status distinguishes upcoming, disabled, last time passed, and expiration in the plan timezone', () => {
  const item = medicine({ daysSupply: 1 });
  const beforeStart = new Date('2026-11-06T00:00:00Z');
  const beforeLast = new Date('2026-11-07T10:59:59Z');
  const afterLast = new Date('2026-11-07T11:01:00Z');
  const nextDay = new Date('2026-11-07T15:00:00Z');
  assert.equal(getReminderState(item, beforeStart), 'upcoming');
  assert.equal(getReminderState(item, beforeLast), 'upcoming');
  assert.equal(getReminderState(item, afterLast), 'finished');
  assert.equal(getReminderState(item, nextDay), 'expired');
  assert.equal(getReminderState(medicine({ daysSupply: 1, reminderEnabled: false }), nextDay), 'expired');
  assert.equal(getReminderState(medicine({ reminderEnabled: false }), beforeLast), 'off');
  assert.equal(getReminderState(medicine({ timezone: 'Unknown/Zone' }), beforeLast), 'off');
  assert.equal(makeReminderCalendar([item], afterLast).count, 0);
  assert.equal(makeReminderCalendar([item], nextDay).count, 0);
});

test('current-minute reminders use the plan timezone, include the start date, and end after the last date', () => {
  assert.equal(dueReminders([medicine()], new Date('2026-11-06T23:00:35Z')).length, 1);
  assert.equal(dueReminders([medicine()], new Date('2026-11-05T23:00:35Z')).length, 0);
  assert.equal(dueReminders([medicine()], new Date('2026-11-08T23:00:35Z')).length, 1);
  assert.equal(dueReminders([medicine()], new Date('2026-11-09T23:00:35Z')).length, 0);
  assert.equal(dueReminders([medicine()], new Date('2026-11-07T00:15:00Z')).length, 0, 'no catch-up notification after opening late');
  assert.deepEqual(localReminderParts(new Date('2026-11-06T23:00:35Z'), 'Asia/Seoul'), { date: '2026-11-07', time: '08:00', second: '35' });
});

test('invalid, disabled, unknown, and empty plans never become reminders', () => {
  const now = new Date('2026-11-06T23:00:00Z');
  for (const input of [medicine({ reminderEnabled: false }), medicine({ timezone: 'Wrong/Zone' }), medicine({ startDate: '2026-02-30' }), medicine({ daysSupply: 0 }), medicine({ daysSupply: 366 }), medicine({ reminderTimes: ['25:00'] }), { itemSeq: '1', plan: null }]) {
    assert.deepEqual(dueReminders([input], now), []);
    assert.deepEqual(upcomingReminders([input], now), []);
  }
});

test('DST nonexistent times are skipped, and duplicated fall-back times notify only once', () => {
  assert.equal(reminderInstant('2026-03-08', '02:30', 'America/New_York'), null);
  assert.equal(reminderInstant('2026-11-01', '01:30', 'America/New_York')?.toISOString(), '2026-11-01T05:30:00.000Z');
  const item = medicine({ startDate: '2026-11-01', daysSupply: 1, reminderTimes: ['01:30'], timezone: 'America/New_York' });
  assert.equal(dueReminders([item], new Date('2026-11-01T05:30:10Z')).length, 1);
  assert.equal(dueReminders([item], new Date('2026-11-01T06:30:10Z')).length, 0);
});

test('next reminder chooses the nearest future time across different timezones and unordered times', () => {
  const first = medicine({ reminderTimes: ['20:00', '08:00'] });
  const second = { ...medicine({ timezone: 'Asia/Taipei', reminderTimes: ['07:30'] }), itemSeq: '202410001' };
  assert.equal(nextReminder([first, second], new Date('2026-11-06T23:01:00Z'))?.at.toISOString(), '2026-11-06T23:30:00.000Z');
  assert.equal(nextReminder([first], new Date('2026-11-09T12:00:00Z')), null);
});

test('calendar export carries actual UTC instants across DST and no drug/account data', () => {
  const item = medicine({ startDate: '2026-03-07', daysSupply: 3, reminderTimes: ['08:00'], timezone: 'America/New_York' });
  const result = makeReminderCalendar([item, { ...item, itemSeq: '999999999' }], new Date('2026-03-07T00:00:00Z'));
  assert.equal(result.count, 3, 'medicines at the same time produce one generic event');
  assert.match(result.content, /DTSTART:20260307T130000Z/);
  assert.match(result.content, /DTSTART:20260308T120000Z/);
  assert.match(result.content, /DTSTART:20260309T120000Z/);
  assert.equal((result.content.match(/BEGIN:VALARM/g) ?? []).length, 3);
  assert.match(result.content, /CLASS:PRIVATE/);
  assert.ok(result.content.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(result.content, /202106092|999999999|itemSeq|Asia\/|America\/|dose|userId/);
});

function device() {
  type Port = Parameters<typeof createNativeReminderAdapter>[0];
  let pending: Awaited<ReturnType<Port['getPending']>>['notifications'] = [{ id: 5, title: 'unrelated', body: 'unrelated', extra: { kind: 'other' } }];
  let permissions: 'granted' | 'denied' = 'granted';
  let exact: 'granted' | 'denied' = 'granted';
  let scheduleCalls = 0;
  let permissionRequests = 0;
  const port: Port = {
    checkPermissions: async () => ({ display: permissions }),
    requestPermissions: async () => { permissionRequests += 1; return { display: permissions }; },
    checkExactNotificationSetting: async () => ({ exact_alarm: exact }),
    changeExactNotificationSetting: async () => ({ exact_alarm: exact }),
    createChannel: async () => undefined,
    getPending: async () => ({ notifications: pending }),
    cancel: async ({ notifications }) => { pending = pending.filter(item => !notifications.some(removed => item.id === removed.id)); },
    schedule: async ({ notifications }) => { scheduleCalls += 1; pending.push(...notifications); return { notifications: notifications.map(({ id }) => ({ id })) }; },
  };
  return { port, setPermission: (value: typeof permissions) => { permissions = value; }, setExact: (value: typeof exact) => { exact = value; }, get pending() { return pending; }, get scheduleCalls() { return scheduleCalls; }, get permissionRequests() { return permissionRequests; } };
}

test('native scheduling verifies pending items, replaces only owned reminders, and clears disabled plans', async () => {
  const fixture = device(); const adapter = createNativeReminderAdapter(fixture.port, 'ios');
  const result = await adapter.sync([medicine()], new Date('2026-11-06T22:00:00Z'));
  assert.equal(result.status, 'scheduled'); assert.equal(result.count, 6);
  assert.equal(fixture.pending.length, 7);
  assert.ok(fixture.pending.every(notification => notification.title === '약 복용 시간' || notification.id === 5));
  await adapter.sync([medicine({ reminderEnabled: false })], new Date('2026-11-06T22:00:00Z'));
  assert.deepEqual(fixture.pending.map(item => item.id), [5]);
  assert.equal(fixture.permissionRequests, 0, 'effects must never ask for OS permission');
});

test('denied notifications and denied Android exact alarms never silently schedule', async () => {
  const fixture = device(); const adapter = createNativeReminderAdapter(fixture.port, 'android');
  fixture.setPermission('denied');
  assert.equal((await adapter.sync([medicine()])).status, 'permission');
  fixture.setPermission('granted'); fixture.setExact('denied');
  assert.equal((await adapter.sync([medicine()])).status, 'exact-permission');
  assert.equal(fixture.scheduleCalls, 0); assert.equal(fixture.permissionRequests, 0);
});

test('native capacity is explicit and never claims the unqueued remainder is scheduled', async () => {
  const fixture = device(); const adapter = createNativeReminderAdapter(fixture.port, 'ios');
  const result = await adapter.sync([medicine({ daysSupply: 100 })], new Date('2026-11-06T22:00:00Z'));
  assert.equal(result.count, NATIVE_REMINDER_LIMIT); assert.equal(result.hasMore, true);
  assert.equal(result.scheduledThrough, '2026-12-06T11:00:00.000Z');
  assert.equal(fixture.pending.filter(item => item.id !== 5).length, NATIVE_REMINDER_LIMIT);
});

test('refreshing an unchanged native plan keeps existing alarms and schedules only new instants', async () => {
  const fixture = device(); const adapter = createNativeReminderAdapter(fixture.port, 'ios');
  let cancellations = 0;
  const cancel = fixture.port.cancel;
  fixture.port.cancel = async options => { cancellations += options.notifications.length; return cancel(options); };
  const now = new Date('2026-11-06T22:00:00Z');
  await adapter.sync([medicine()], now);
  const firstIds = fixture.pending.map(item => item.id);
  await adapter.sync([medicine()], new Date(now.getTime() + 60_000));
  assert.deepEqual(fixture.pending.map(item => item.id), firstIds);
  assert.equal(cancellations, 0); assert.equal(fixture.scheduleCalls, 1);
  await adapter.sync([medicine({ reminderTimes: ['08:00', '12:00', '20:00'] })], now);
  assert.equal(cancellations, 0); assert.equal(fixture.scheduleCalls, 2);
  assert.ok(firstIds.every(id => fixture.pending.some(item => item.id === id)));
});

test('native per-medicine lookahead selects the global earliest sixty unique instants across unsorted overlapping plans', async () => {
  const fixture = device(); const adapter = createNativeReminderAdapter(fixture.port, 'ios');
  const korea = medicine({ daysSupply: 365, reminderTimes: ['20:00', '08:00'] });
  const taiwan = { ...medicine({ daysSupply: 365, timezone: 'Asia/Taipei', reminderTimes: ['19:00', '07:00'] }), itemSeq: '202100002' };
  const interleaved = { ...medicine({ daysSupply: 365, reminderTimes: ['22:30', '06:30', '12:30'] }), itemSeq: '202100003' };
  const now = new Date('2026-11-06T20:00:00Z');
  // The first two medicines share UTC times. The third interleaves three others.
  const expected = Array.from({ length: 12 }, (_unused, day) => [21.5, 23, 27.5, 35, 37.5].map(hour => Date.UTC(2026, 10, 6 + day) + hour * 3_600_000)).flat();
  const result = await adapter.sync([taiwan, interleaved, korea], now);
  const actual = fixture.pending.filter(item => item.id !== 5).map(item => new Date(item.schedule!.at!).getTime());
  assert.deepEqual(actual, expected);
  assert.equal(result.count, 60); assert.equal(result.hasMore, true);
  assert.equal(result.scheduledThrough, new Date(expected.at(-1)!).toISOString());
  await adapter.sync([korea, taiwan, interleaved], now);
  assert.equal(fixture.scheduleCalls, 1, 'changing medicine order must not replace unchanged pending alarms');
});

test('logout during OS scheduling cancels the stale result before the operation resolves', async () => {
  const fixture = device(); let current = true;
  const schedule = fixture.port.schedule;
  fixture.port.schedule = async options => { const result = await schedule(options); current = false; return result; };
  const adapter = createNativeReminderAdapter(fixture.port, 'ios');
  const result = await adapter.sync([medicine()], new Date('2026-11-06T22:00:00Z'), () => current);
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(fixture.pending.map(item => item.id), [5]);
});
