export type ReminderPlan = {
  startDate: string;
  daysSupply: number;
  reminderTimes: string[];
  timezone: string;
  reminderEnabled: boolean;
};

export type ReminderMedicine = { itemSeq: string; plan?: ReminderPlan | null };
export type ReminderState = 'off' | 'upcoming' | 'finished' | 'expired';
export type ReminderOccurrence = { key: string; itemSeq: string; date: string; time: string; at: Date };
const DAY_MS = 86_400_000;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string) {
  let result = formatterCache.get(timezone);
  if (!result) {
    result = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    formatterCache.set(timezone, result);
  }
  return result;
}

export function localReminderParts(now: Date, timezone: string) {
  const values = Object.fromEntries(formatter(timezone).formatToParts(now).map(part => [part.type, part.value]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}`, second: values.second };
}

function dateNumber(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return Math.floor(parsed.getTime() / DAY_MS);
}

function validPlan(plan: ReminderPlan | null | undefined): plan is ReminderPlan {
  if (!plan || dateNumber(plan.startDate) === null || !Number.isInteger(plan.daysSupply) || plan.daysSupply < 1 || plan.daysSupply > 365 || !Array.isArray(plan.reminderTimes) || plan.reminderTimes.length > 12) return false;
  try { formatter(plan.timezone); } catch { return false; }
  return plan.reminderTimes.every(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
}

/** A civil wall-clock time may be absent (spring forward) or occur twice (fall back).
 * Skip absent times and choose the earlier instant for duplicate times. */
export function reminderInstant(date: string, time: string, timezone: string): Date | null {
  const day = dateNumber(date);
  if (day === null || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const wall = new Date(`${date}T${time}:00.000Z`).getTime();
  const offsets = new Set<number>();
  try {
    for (const offset of [-DAY_MS, 0, DAY_MS]) {
      const probe = new Date(wall + offset);
      const parts = localReminderParts(probe, timezone);
      offsets.add(new Date(`${parts.date}T${parts.time}:${parts.second}.000Z`).getTime() - probe.getTime());
    }
    const choices = [...offsets].map(offset => new Date(wall - offset)).filter(candidate => {
      const parts = localReminderParts(candidate, timezone);
      return parts.date === date && parts.time === time;
    });
    return choices.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  } catch { return null; }
}

/** Only the current minute is due. Never catch up a day's missed doses on reopening. */
export function dueReminders(medicines: readonly ReminderMedicine[], now = new Date()): ReminderOccurrence[] {
  const result: ReminderOccurrence[] = [];
  for (const medicine of medicines) {
    const plan = medicine.plan;
    if (!validPlan(plan) || !plan.reminderEnabled) continue;
    const parts = localReminderParts(now, plan.timezone);
    const elapsed = dateNumber(parts.date)! - dateNumber(plan.startDate)!;
    if (elapsed < 0 || elapsed >= plan.daysSupply || !plan.reminderTimes.includes(parts.time)) continue;
    const at = reminderInstant(parts.date, parts.time, plan.timezone);
    // At a repeated DST minute, emit only on its first occurrence.
    if (!at || Math.floor(at.getTime() / 60_000) !== Math.floor(now.getTime() / 60_000)) continue;
    result.push({ key: `${medicine.itemSeq}:${parts.date}:${parts.time}`, itemSeq: medicine.itemSeq, date: parts.date, time: parts.time, at });
  }
  return result;
}

export function upcomingReminders(medicines: readonly ReminderMedicine[], now = new Date(), limit = 5000): ReminderOccurrence[] {
  const result: ReminderOccurrence[] = [];
  for (const medicine of medicines) {
    const plan = medicine.plan;
    if (!validPlan(plan) || !plan.reminderEnabled) continue;
    const start = dateNumber(plan.startDate)!;
    const localDay = dateNumber(localReminderParts(now, plan.timezone).date)!;
    let added = 0;
    for (let day = Math.max(0, localDay - start); day < plan.daysSupply && added < limit; day++) {
      const date = new Date((start + day) * DAY_MS).toISOString().slice(0, 10);
      for (const time of new Set(plan.reminderTimes)) {
        const at = reminderInstant(date, time, plan.timezone);
        if (at && at.getTime() > now.getTime()) { result.push({ key: `${medicine.itemSeq}:${date}:${time}`, itemSeq: medicine.itemSeq, date, time, at }); added += 1; }
      }
    }
  }
  return result.sort((a, b) => a.at.getTime() - b.at.getTime() || a.key.localeCompare(b.key)).slice(0, limit);
}

export function nextReminder(medicines: readonly ReminderMedicine[], now = new Date()): ReminderOccurrence | null {
  return upcomingReminders(medicines, now, 1)[0] ?? null;
}

export function getReminderState(medicine: ReminderMedicine, now = new Date()): ReminderState {
  const plan = medicine.plan;
  if (!validPlan(plan)) return 'off';
  const today = dateNumber(localReminderParts(now, plan.timezone).date)!;
  if (today >= dateNumber(plan.startDate)! + plan.daysSupply) return 'expired';
  if (!plan.reminderEnabled || !plan.reminderTimes.length) return 'off';
  return nextReminder([medicine], now) ? 'upcoming' : 'finished';
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** Public notification text contains no product, ingredient, user, or dose information. */
export function makeReminderCalendar(medicines: readonly ReminderMedicine[], now = new Date()): { content: string; count: number } {
  const occurrences = upcomingReminders(medicines, now, 5001);
  if (occurrences.length > 5000) throw new Error('일정이 너무 많아요. 내보낼 약이나 기간을 줄여 주세요.');
  // Several medicines at one time produce one private, generic calendar reminder.
  const instants = [...new Set(occurrences.map(item => item.at.getTime()))];
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Yakbang//Medication reminders//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const instant of instants) {
    const at = new Date(instant);
    lines.push('BEGIN:VEVENT', `UID:yakbang-${stamp(at)}@local`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(new Date(instant + 60_000))}`, 'SUMMARY:약 복용 시간', 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'TRIGGER:PT0S', 'ACTION:DISPLAY', 'DESCRIPTION:약 복용 시간', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return { content: `${lines.join('\r\n')}\r\n`, count: instants.length };
}

export type NotificationAccess = 'granted' | 'denied' | 'default' | 'unsupported';
export function notificationAccess(): NotificationAccess {
  return typeof window !== 'undefined' && window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator ? Notification.permission : 'unsupported';
}

async function notificationWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/reminder-sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
}

/** Must be invoked directly from an explicit user's click, never an effect. */
export async function requestReminderPermission(): Promise<NotificationAccess> {
  if (notificationAccess() === 'unsupported') return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'granted') await notificationWorker();
  return permission;
}

export async function showForegroundReminder(tag: string, stillCurrent: () => boolean = () => true): Promise<void> {
  if (notificationAccess() !== 'granted') return;
  const worker = await notificationWorker();
  if (!stillCurrent()) return;
  await worker.showNotification('약 복용 시간', { body: '등록한 복용 일정을 확인해 주세요.', tag: `yakbang-${tag}`, data: { url: '/#home', kind: 'yakbang-reminder' }, icon: '/favicon.svg' });
}

export async function clearForegroundNotifications(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const worker = await navigator.serviceWorker.getRegistration('/');
  const notifications = await worker?.getNotifications();
  notifications?.filter(notification => notification.data?.kind === 'yakbang-reminder').forEach(notification => notification.close());
}
