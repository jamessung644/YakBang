import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationsPlugin } from '@capacitor/local-notifications';
import { upcomingReminders, type ReminderMedicine } from './reminders';

export const NATIVE_REMINDER_LIMIT = 60;
const KIND = 'yakbang-medication-reminder';
export type ReminderRuntime = 'web' | 'ios' | 'android';
export const reminderRuntime = (): ReminderRuntime => Capacitor.isNativePlatform() ? Capacitor.getPlatform() as 'ios' | 'android' : 'web';
type Port = Pick<LocalNotificationsPlugin, 'checkPermissions' | 'requestPermissions' | 'checkExactNotificationSetting' | 'changeExactNotificationSetting' | 'getPending' | 'cancel' | 'schedule' | 'createChannel'>;
export type NativeReminderResult = { status: 'scheduled' | 'permission' | 'exact-permission' | 'unsupported' | 'cancelled'; count: number; scheduledThrough: string | null; hasMore: boolean };
const empty = (status: NativeReminderResult['status']): NativeReminderResult => ({ status, count: 0, scheduledThrough: null, hasMore: false });

export function createNativeReminderAdapter(port: Port, platform: 'ios' | 'android') {
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = <T,>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; };
  const clear = async () => {
    const { notifications } = await port.getPending();
    const owned = notifications.filter(notification => notification.extra?.kind === KIND).map(({ id }) => ({ id }));
    if (owned.length) await port.cancel({ notifications: owned });
  };
  return {
    clear: () => serialized(clear),
    requestPermission: () => port.requestPermissions(),
    requestExact: () => platform === 'android' ? port.changeExactNotificationSetting() : Promise.resolve({ exact_alarm: 'granted' as const }),
    sync(medicines: readonly ReminderMedicine[], now = new Date(), isCurrent: () => boolean = () => true) {
      return serialized(async (): Promise<NativeReminderResult> => {
        if (!isCurrent()) return empty('cancelled');
        const permission = await port.checkPermissions();
        if (!isCurrent()) return empty('cancelled');
        if (permission.display !== 'granted') { await clear(); return empty('permission'); }
        if (platform === 'android' && (await port.checkExactNotificationSetting()).exact_alarm !== 'granted') { await clear(); return empty('exact-permission'); }
        // One extra future instant per medicine proves whether more remain;
        // no medicine needs a whole year's calendar materialized for this queue.
        const occurrences = medicines.flatMap(medicine => upcomingReminders([medicine], now, NATIVE_REMINDER_LIMIT + 1));
        const instants = [...new Set(occurrences.map(item => item.at.getTime()))].sort((left, right) => left - right);
        const selected = instants.slice(0, NATIVE_REMINDER_LIMIT);
        if (!selected.length) { await clear(); return empty('scheduled'); }
        if (!isCurrent()) return empty('cancelled');
        const notifications = selected.map(instant => ({
          // Stable by UTC minute: unchanged times stay queued across refreshes.
          id: 1_000_000_000 + ((Math.floor(instant / 60_000) % 1_000_000_000) + 1_000_000_000) % 1_000_000_000, title: '약 복용 시간', body: '등록한 복용 일정을 확인해 주세요.',
          schedule: { at: new Date(instant), allowWhileIdle: true },
          extra: { kind: KIND }, sound: 'default', channelId: 'yakbang-reminders',
          foreground: true, isExactNotification: true, isExactMandatory: true,
        }));
        if (new Set(notifications.map(notification => notification.id)).size !== notifications.length) throw new Error('알람 날짜 범위를 다시 확인해 주세요.');
        const before = await port.getPending();
        const owned = before.notifications.filter(notification => notification.extra?.kind === KIND);
        const wanted = new Set(notifications.map(notification => notification.id));
        const obsolete = owned.filter(notification => !wanted.has(notification.id)).map(({ id }) => ({ id }));
        const existing = new Set(owned.map(notification => notification.id));
        const missing = notifications.filter(notification => !existing.has(notification.id));
        if (!isCurrent()) return empty('cancelled');
        if (obsolete.length) await port.cancel({ notifications: obsolete });
        if (missing.length) {
          if (platform === 'android') await port.createChannel({ id: 'yakbang-reminders', name: '복용 알람', importance: 4, visibility: 0, vibration: true });
          if (!isCurrent()) return empty('cancelled');
          const scheduled = await port.schedule({ notifications: missing });
          if (!isCurrent()) { await clear(); return empty('cancelled'); }
          if (scheduled.warning) { await clear(); return empty('exact-permission'); }
        }
        const pending = await port.getPending();
        const known = new Set(pending.notifications.filter(notification => notification.extra?.kind === KIND).map(notification => notification.id));
        if (notifications.some(notification => !known.has(notification.id))) throw new Error('일부 알람을 저장하지 못했어요. 다시 시도해 주세요.');
        return { status: 'scheduled', count: notifications.length, scheduledThrough: new Date(selected[selected.length - 1]).toISOString(), hasMore: instants.length > selected.length };
      });
    },
  };
}

let adapter: ReturnType<typeof createNativeReminderAdapter> | undefined;
function deviceAdapter() {
  const platform = reminderRuntime();
  if (platform === 'web') return undefined;
  return adapter ??= createNativeReminderAdapter(LocalNotifications, platform);
}
export const syncNativeReminders = (medicines: readonly ReminderMedicine[], now = new Date(), isCurrent?: () => boolean) => deviceAdapter()?.sync(medicines, now, isCurrent) ?? Promise.resolve(empty('unsupported'));
export const clearNativeReminders = () => deviceAdapter()?.clear() ?? Promise.resolve();
export const requestNativeReminderPermission = () => deviceAdapter()?.requestPermission() ?? Promise.resolve({ display: 'denied' as const });
export const requestExactReminderPermission = () => deviceAdapter()?.requestExact() ?? Promise.resolve({ exact_alarm: 'denied' as const });
