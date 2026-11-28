import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLocalDate, getRemainingMedication, parseMedicationPlan, MedicationPlanError, type MedicationPlan } from '../src/lib/medication-plan';

const plan: MedicationPlan = { startDate: '2026-11-07', daysSupply: 7, dosesPerDay: 3, unitsPerDose: 0.5, unitLabel: '정', reminderTimes: ['08:00', '20:00'], timezone: 'Asia/Seoul', reminderEnabled: true };

test('calendar estimates start with full supply, floor at zero and never decrement by opening again', () => {
  const before = getRemainingMedication(plan, new Date('2026-11-06T14:59:59Z'));
  assert.deepEqual(before, { remainingDays: 7, remainingUnits: 10.5, totalUnits: 10.5, elapsedDays: 0, started: false });
  const start = new Date('2026-11-06T15:00:00Z');
  assert.equal(getRemainingMedication(plan, start).started, true);
  assert.equal(getRemainingMedication(plan, start).remainingUnits, 10.5);
  const next = new Date('2026-11-07T15:00:00Z');
  const expected = { remainingDays: 6, remainingUnits: 9, totalUnits: 10.5, elapsedDays: 1, started: true };
  assert.deepEqual(getRemainingMedication(plan, next), expected);
  assert.deepEqual(getRemainingMedication(plan, next), expected);
  assert.equal(getRemainingMedication(plan, new Date('2026-11-13T15:00:00Z')).remainingUnits, 0);
  assert.equal(getRemainingMedication(plan, new Date('2027-01-01T00:00:00Z')).remainingDays, 0);
  assert.equal(plan.daysSupply, 7);
});

test('local midnight rather than elapsed 24 hours handles both DST transitions and leap days', () => {
  const spring = { ...plan, startDate: '2026-03-08', timezone: 'America/New_York' };
  assert.equal(getRemainingMedication(spring, new Date('2026-03-09T03:59:59Z')).elapsedDays, 0);
  assert.equal(getRemainingMedication(spring, new Date('2026-03-09T04:00:00Z')).elapsedDays, 1);
  const fall = { ...plan, startDate: '2026-11-01', timezone: 'America/New_York' };
  assert.equal(getRemainingMedication(fall, new Date('2026-11-02T04:59:59Z')).elapsedDays, 0);
  assert.equal(getRemainingMedication(fall, new Date('2026-11-02T05:00:00Z')).elapsedDays, 1);
  assert.equal(getRemainingMedication({ ...plan, startDate: '2028-02-28' }, new Date('2028-02-29T15:00:00Z')).elapsedDays, 2);
  assert.equal(getLocalDate(new Date('2026-11-07T15:00:00Z'), 'Asia/Seoul'), '2026-11-08');
  assert.equal(getLocalDate(new Date('2026-11-07T15:00:00Z'), 'America/New_York'), '2026-11-07');
});

test('days-only or incomplete quantities never invent a remaining count', () => {
  for (const unknown of [{ dosesPerDay: null }, { unitsPerDose: null }, { unitLabel: null }, { dosesPerDay: null, unitsPerDose: null, unitLabel: null }]) {
    const remaining = getRemainingMedication({ ...plan, ...unknown }, new Date('2026-11-07T15:00:00Z'));
    assert.equal(remaining.remainingDays, 6); assert.equal(remaining.remainingUnits, null); assert.equal(remaining.totalUnits, null);
  }
  assert.equal(parseMedicationPlan({ ...plan, reminderEnabled: false, reminderTimes: [] }).reminderEnabled, false);
  assert.deepEqual(parseMedicationPlan({ ...plan, reminderEnabled: false }).reminderTimes, plan.reminderTimes);
});

test('untrusted plans reject impossible dates, unsafe ranges, invalid zones and ambiguous reminders', () => {
  const invalid = [null, [], {}, { ...plan, extra: 'injected' }, { ...plan, startDate: '2026-02-29' }, { ...plan, startDate: '2026-13-01' }, { ...plan, startDate: '2026-1-01' }, { ...plan, daysSupply: 0 }, { ...plan, daysSupply: 366 }, { ...plan, daysSupply: 1.5 }, { ...plan, daysSupply: '7' }, { ...plan, dosesPerDay: 13 }, { ...plan, dosesPerDay: 1.5 }, { ...plan, unitsPerDose: 0.25 }, { ...plan, unitsPerDose: 10.5 }, { ...plan, unitsPerDose: NaN }, { ...plan, unitLabel: 'mg' }, { ...plan, reminderTimes: ['24:00'] }, { ...plan, reminderTimes: ['8:00'] }, { ...plan, reminderTimes: ['08:00', '08:00'] }, { ...plan, reminderTimes: [] }, { ...plan, reminderEnabled: 1 }, { ...plan, timezone: 'Not/A_Zone' }, { ...plan, timezone: '+09:00' }];
  for (const value of invalid) assert.throws(() => parseMedicationPlan(value), MedicationPlanError);
  assert.throws(() => getLocalDate(new Date(NaN), 'Asia/Seoul'), MedicationPlanError);
  const unordered = { ...plan, reminderTimes: ['20:00', '08:00'] };
  assert.deepEqual(parseMedicationPlan(unordered).reminderTimes, ['08:00', '20:00']);
  assert.deepEqual(unordered.reminderTimes, ['20:00', '08:00']);
  assert.equal(parseMedicationPlan({ ...plan, timezone: 'asia/seoul' }).timezone, 'Asia/Seoul');
});
