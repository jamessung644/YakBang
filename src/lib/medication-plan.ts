/** A schedule entered by the user, never inferred from a medicine's approved usage. */
export interface MedicationPlan {
  startDate: string;
  daysSupply: number;
  dosesPerDay: number | null;
  unitsPerDose: number | null;
  unitLabel: '정' | '캡슐' | '포' | '회' | null;
  reminderTimes: string[];
  timezone: string;
  reminderEnabled: boolean;
}

export class MedicationPlanError extends Error {
  constructor(message: string) { super(message); this.name = 'MedicationPlanError'; }
}
const KEYS = ['startDate', 'daysSupply', 'dosesPerDay', 'unitsPerDose', 'unitLabel', 'reminderTimes', 'timezone', 'reminderEnabled'];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const ZONE = /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/;
const fail = (message: string): never => { throw new MedicationPlanError(message); };
const boundedInteger = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

function dateOrdinal(date: string): number {
  if (typeof date !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return fail('시작 날짜를 다시 확인해 주세요.');
  const [year, month, day] = date.split('-').map(Number);
  const instant = new Date(Date.UTC(year, month - 1, day));
  if (instant.getUTCFullYear() !== year || instant.getUTCMonth() !== month - 1 || instant.getUTCDate() !== day) return fail('실제로 있는 날짜를 입력해 주세요.');
  return instant.getTime() / 86_400_000;
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  if (typeof timeZone !== 'string' || timeZone.length > 100 || !ZONE.test(timeZone)) return fail('알림에 사용할 지역 시간을 다시 확인해 주세요.');
  try {
    return new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch { return fail('알림에 사용할 지역 시간을 다시 확인해 주세요.'); }
}

/** Validate untrusted API/DB data and copy only the documented fields. */
export function parseMedicationPlan(value: unknown): MedicationPlan {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('복용 계획을 다시 입력해 주세요.');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== KEYS.length || !KEYS.every(key => Object.hasOwn(row, key))) return fail('복용 계획의 입력 항목을 다시 확인해 주세요.');
  dateOrdinal(row.startDate as string);
  if (!boundedInteger(row.daysSupply, 1, 365)) return fail('약을 받은 일수는 1일부터 365일까지 입력해 주세요.');
  if (row.dosesPerDay !== null && !boundedInteger(row.dosesPerDay, 1, 12)) return fail('하루 복용 횟수는 1회부터 12회까지 입력해 주세요.');
  if (row.unitsPerDose !== null && (typeof row.unitsPerDose !== 'number' || !Number.isFinite(row.unitsPerDose) || row.unitsPerDose < 0.5 || row.unitsPerDose > 10 || !Number.isInteger(row.unitsPerDose * 2))) return fail('한 번에 먹는 수량은 0.5부터 10까지, 0.5 단위로 입력해 주세요.');
  if (row.unitLabel !== null && !['정', '캡슐', '포', '회'].includes(row.unitLabel as string)) return fail('수량의 단위를 선택해 주세요.');
  if (!Array.isArray(row.reminderTimes) || row.reminderTimes.length > 12 || !row.reminderTimes.every(time => typeof time === 'string' && TIME.test(time)) || new Set(row.reminderTimes).size !== row.reminderTimes.length) return fail('알림 시간을 중복 없이 시와 분으로 입력해 주세요.');
  if (typeof row.reminderEnabled !== 'boolean' || (row.reminderEnabled && row.reminderTimes.length === 0)) return fail('알림을 켜려면 시간을 하나 이상 선택해 주세요.');
  const timezone = formatter(row.timezone as string).resolvedOptions().timeZone;
  return {
    startDate: row.startDate as string, daysSupply: row.daysSupply,
    dosesPerDay: row.dosesPerDay as number | null, unitsPerDose: row.unitsPerDose as number | null,
    unitLabel: row.unitLabel as MedicationPlan['unitLabel'], reminderTimes: [...row.reminderTimes].sort(),
    timezone, reminderEnabled: row.reminderEnabled,
  };
}

export function getLocalDate(now: Date, timeZone: string): string {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return fail('현재 날짜를 확인하지 못했어요.');
  const parts = formatter(timeZone).formatToParts(now);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? '';
  const date = `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  dateOrdinal(date);
  return date;
}

/** Calendar-day estimate, not a record of doses actually taken. No stored decrement. */
export function getRemainingMedication(plan: MedicationPlan, now = new Date()): {
  remainingDays: number; remainingUnits: number | null; totalUnits: number | null; elapsedDays: number; started: boolean;
} {
  const valid = parseMedicationPlan(plan);
  const delta = dateOrdinal(getLocalDate(now, valid.timezone)) - dateOrdinal(valid.startDate);
  const elapsedDays = Math.max(0, delta);
  const remainingDays = Math.max(0, valid.daysSupply - elapsedDays);
  const dailyUnits = valid.dosesPerDay !== null && valid.unitsPerDose !== null && valid.unitLabel !== null ? valid.dosesPerDay * valid.unitsPerDose : null;
  return { remainingDays, remainingUnits: dailyUnits === null ? null : remainingDays * dailyUnits, totalUnits: dailyUnits === null ? null : valid.daysSupply * dailyUnits, elapsedDays, started: delta >= 0 };
}
