import { useEffect, useRef, useState } from 'react';
import { Bell, CalendarDays, Plus, X } from 'lucide-react';
import { useMyMedicines, type MyMedicine } from '../lib/my-medicines';
import { useAuth } from '../lib/auth';
import { clearForegroundNotifications, dueReminders, getReminderState, makeReminderCalendar, notificationAccess, requestReminderPermission, showForegroundReminder, type NotificationAccess, type ReminderMedicine, type ReminderState } from '../lib/reminders';
import { clearNativeReminders, reminderRuntime, requestExactReminderPermission, requestNativeReminderPermission, syncNativeReminders, type NativeReminderResult } from '../lib/native-reminders';
import { useCurrentTime } from '../lib/use-current-time';
import '../reminders.css';

const DELIVERED_KEY = 'yakbang.reminders.delivered-minute';
let memoryMinute = '';
const messageOf = (error: unknown) => error instanceof Error ? error.message : '알람을 저장하지 못했어요. 다시 시도해 주세요.';

function claimMinute(userId: string, now: Date) {
  const token = `${userId}:${Math.floor(now.getTime() / 60_000)}`;
  if (memoryMinute === token) return false;
  try {
    if (localStorage.getItem(DELIVERED_KEY) === token) return false;
    localStorage.setItem(DELIVERED_KEY, token);
  } catch { /* Ephemeral deduplication remains available if storage is blocked. */ }
  memoryMinute = token;
  return true;
}

export function ReminderMonitor({ medicines, userId, loading = false }: { medicines: readonly ReminderMedicine[]; userId?: string; loading?: boolean }) {
  const [due, setDue] = useState(false);
  const [error, setError] = useState('');
  const currentUser = useRef(userId); currentUser.current = userId;
  const knownOwner = useRef(userId);
  const runtime = reminderRuntime();
  useEffect(() => {
    let active = true;
    setDue(false); setError('');
    const stillCurrent = () => active && Boolean(userId) && currentUser.current === userId;
    if (knownOwner.current && userId && knownOwner.current !== userId) {
      void clearNativeReminders().catch(() => undefined);
      void clearForegroundNotifications().catch(() => undefined);
    }
    if (userId) knownOwner.current = userId;
    // An unknown session or failed/in-progress medicine read is not an empty plan.
    if (loading) return () => { active = false; };
    if (!userId) {
      knownOwner.current = undefined;
      memoryMinute = '';
      try { localStorage.removeItem(DELIVERED_KEY); } catch { /* No persistent state. */ }
      void clearForegroundNotifications().catch(() => undefined);
      void clearNativeReminders().catch(() => undefined);
      return;
    }
    const tick = async () => {
      if (!stillCurrent() || document.visibilityState !== 'visible') return;
      if (runtime !== 'web') {
        try {
          const result = await syncNativeReminders(medicines, new Date(), stillCurrent);
          if (stillCurrent()) window.dispatchEvent(new CustomEvent('yakbang-reminder-status', { detail: result }));
        } catch (cause) { if (stillCurrent()) setError(messageOf(cause)); }
        return;
      }
      const now = new Date();
      if (!dueReminders(medicines, now).length) return;
      const deliver = async () => {
        if (!stillCurrent() || !claimMinute(userId, now)) return;
        setDue(true);
        try { await showForegroundReminder(String(Math.floor(now.getTime() / 60_000)), stillCurrent); }
        catch { if (stillCurrent()) setError('휴대폰 알림을 띄우지 못했어요. 화면에서 확인해 주세요.'); }
      };
      // One notification across simultaneously open tabs where Web Locks is available.
      if ('locks' in navigator) await navigator.locks.request('yakbang-reminder-delivery', deliver);
      else await deliver();
    };
    const listener = () => { void tick(); };
    void tick();
    const timer = window.setInterval(listener, runtime === 'web' ? 15_000 : 60_000);
    document.addEventListener('visibilitychange', listener);
    window.addEventListener('yakbang-reminder-permission', listener);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', listener); window.removeEventListener('yakbang-reminder-permission', listener); };
  }, [medicines, userId, runtime, loading]);
  if (!userId || (!due && !error)) return null;
  return <div className="reminder-due" role="alert"><Bell size={23} aria-hidden="true" /><span>{error || '약 복용 시간이에요'}</span><button type="button" aria-label="알람 안내 닫기" onClick={() => { setDue(false); setError(''); }}><X size={23} aria-hidden="true" /></button></div>;
}

type TimeDraft = { enabled: boolean; times: string[] };
type TimeEditor = { draft?: TimeDraft; pending?: boolean; message?: string };

function PlanTimes({ medicine, state, editor, update }: {
  medicine: MyMedicine;
  state: ReminderState;
  editor?: TimeEditor;
  update: (changes: Partial<TimeEditor>) => void;
}) {
  const { savePlan } = useMyMedicines();
  const plan = medicine.plan;
  const { draft, pending, message } = editor ?? {};
  const enabled = draft?.enabled ?? plan?.reminderEnabled ?? false;
  const times = draft?.times ?? plan?.reminderTimes ?? [];
  const matchesSaved = (value: TimeDraft) => plan && value.enabled === plan.reminderEnabled
    && value.times.length === plan.reminderTimes.length
    && value.times.every((time, index) => time === plan.reminderTimes[index]);
  const dirty = draft && !matchesSaved(draft);
  const edit = (value: TimeDraft) => {
    update({ draft: matchesSaved(value) ? undefined : value, message: '' });
  };
  const save = async () => {
    if (!plan || !dirty || pending) return;
    if (getReminderState(medicine) === 'expired') { update({ message: '복용 기간이 끝나 다음 알람이 없어요.' }); return; }
    if (enabled && (!times.length || times.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) { update({ message: '복용 시간을 입력해 주세요.' }); return; }
    if (new Set(times).size !== times.length) { update({ message: '같은 시간이 중복됐어요.' }); return; }
    update({ message: '', pending: true });
    try {
      await savePlan(medicine.itemSeq, { ...plan, reminderTimes: times.filter(Boolean).sort(), reminderEnabled: enabled });
      update({ draft: undefined, pending: false, message: '저장했어요' });
    }
    catch (cause) { update({ message: messageOf(cause), pending: false }); }
  };
  return <article className="reminder-card"><h2>{medicine.itemName}</h2>{!plan ? <a href={`#medicine/${medicine.itemSeq}`} className="button secondary">복용 일수 설정</a> : state === 'expired' ? <>
    <p className="reminder-status">복용 기간이 끝나 다음 알람이 없어요.</p>
    <a className="button secondary" href={`#medicine/${medicine.itemSeq}`}>복용 기간 수정</a>
  </> : <>
    {state === 'finished' && <p className="reminder-status">저장된 복용 시간이 모두 지나 다음 알람이 없어요.</p>}
    <label className="reminder-toggle"><span>알람</span><input type="checkbox" disabled={pending} checked={enabled} onChange={event => edit({ enabled: event.target.checked, times })} /></label>
    <div className="reminder-times">{times.map((time, index) => <div key={index}><label>복용 시간 {index + 1}<input type="time" disabled={pending} value={time} aria-label={`${medicine.itemName} 복용 시간 ${index + 1}`} onChange={event => edit({ enabled, times: times.map((value, i) => i === index ? event.target.value : value) })} /></label><button type="button" disabled={pending} className="reminder-delete-time" aria-label={`복용 시간 ${index + 1} 삭제`} onClick={() => edit({ enabled, times: times.filter((_value, i) => i !== index) })}><X size={22} aria-hidden="true" /></button></div>)}</div>
    <div className="reminder-time-actions">{times.length < 12 && <button className="button secondary" type="button" disabled={pending} onClick={() => edit({ enabled: true, times: [...times, ''] })}><Plus size={21} aria-hidden="true" />시간 추가</button>}<button className="button primary" type="button" disabled={pending || !dirty} onClick={() => void save()}>{pending ? '저장 중' : '저장'}</button></div>
    {plan.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone && <p className="reminder-timezone">{new Intl.DateTimeFormat('ko-KR', { timeZone: plan.timezone, timeZoneName: 'short' }).formatToParts(new Date()).find(part => part.type === 'timeZoneName')?.value} 기준</p>}
    {dirty && !pending && <p className="reminder-status" role="status">아직 저장하지 않았어요.</p>}
    {message && <p className="reminder-status" role="status">{message}</p>}
  </>}</article>;
}

export function ReminderSettings({ medicines }: { medicines: readonly MyMedicine[] }) {
  const { user, loading, error, signIn, retry } = useAuth();
  const [connecting, setConnecting] = useState(false);
  if (loading) return <p role="status">로그인 확인 중…</p>;
  if (!user) return <section className="reminder-card">
    <h2>내 약의 알람을 설정하려면 로그인해 주세요</h2>
    {error ? <><p role="alert">{error}</p><button type="button" className="button secondary" onClick={retry}>다시 연결하기</button></> :
      <button type="button" className="button primary" disabled={connecting} onClick={() => {
        setConnecting(true);
        void signIn().catch(() => undefined).finally(() => setConnecting(false));
      }}>{connecting ? '로그인 연결 중…' : '구글 계정으로 계속'}</button>}
  </section>;
  return <AccountReminderSettings key={user.id} userId={user.id} medicines={medicines} />;
}

function AccountReminderSettings({ medicines, userId }: { medicines: readonly MyMedicine[]; userId: string }) {
  const medicineState = useMyMedicines();
  const runtime = reminderRuntime();
  const [access, setAccess] = useState<NotificationAccess>(notificationAccess);
  const [native, setNative] = useState<NativeReminderResult | null>(null);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [editors, setEditors] = useState<Record<string, TimeEditor>>({});
  const updateEditor = (itemSeq: string, changes: Partial<TimeEditor>) => {
    setEditors(previous => ({ ...previous, [itemSeq]: { ...previous[itemSeq], ...changes } }));
  };
  const now = useCurrentTime();
  const rows = medicines.map(medicine => ({ medicine, state: getReminderState(medicine, now) }));
  const hasUpcoming = rows.some(row => row.state === 'upcoming');
  const activeUser = useRef<string | undefined>(userId);
  useEffect(() => {
    activeUser.current = userId;
    const update = (event: Event) => setNative((event as CustomEvent<NativeReminderResult>).detail);
    const permissions = () => setAccess(notificationAccess());
    window.addEventListener('yakbang-reminder-status', update);
    window.addEventListener('focus', permissions);
    return () => { activeUser.current = undefined; window.removeEventListener('yakbang-reminder-status', update); window.removeEventListener('focus', permissions); };
  }, [userId]);
  const allow = async (exact = false) => {
    setMessage(''); setPending(true);
    try {
      const owner = userId;
      const stillCurrent = () => Boolean(owner) && activeUser.current === owner;
      if (runtime === 'web') setAccess(await requestReminderPermission());
      else {
        if (exact) await requestExactReminderPermission(); else await requestNativeReminderPermission();
        if (!stillCurrent()) return;
        const result = await syncNativeReminders(medicines, new Date(), stillCurrent);
        if (stillCurrent()) setNative(result);
      }
      window.dispatchEvent(new Event('yakbang-reminder-permission'));
    } catch (cause) { setMessage(messageOf(cause)); }
    finally { setPending(false); }
  };
  const calendar = async () => {
    setMessage('');
    try {
      const result = makeReminderCalendar(medicines);
      if (!result.count) { setMessage('앞으로 내보낼 일정이 없어요.'); return; }
      const file = new File([result.content], 'yakbang-reminders.ics', { type: 'text/calendar;charset=utf-8' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: '복용 일정' }); setMessage('캘린더에서 가져오기와 알림을 확인해 주세요.'); }
      else { const url = URL.createObjectURL(file); const link = document.createElement('a'); link.href = url; link.download = file.name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); setMessage('파일을 저장했어요. 캘린더에서 가져와 주세요.'); }
    } catch (cause) { if (!(cause instanceof DOMException && cause.name === 'AbortError')) setMessage(messageOf(cause)); }
  };
  if (medicineState.loading && !medicines.length) return <p role="status">불러오는 중</p>;
  if (medicineState.error) return <div className="reminder-settings"><p role="alert">{medicineState.error}</p><button className="button secondary" type="button" onClick={() => void medicineState.refresh()}>다시 불러오기</button></div>;
  return <section className="reminder-settings" aria-label="복용 알람 설정">
    <div className="reminder-device"><Bell size={25} aria-hidden="true" /><div><strong>{runtime === 'web' ? '앱 사용 중 알림' : '복용 알람'}</strong>{runtime === 'web' && <p>{access === 'unsupported' ? '이 브라우저는 휴대폰 알림을 지원하지 않아요.' : access === 'denied' ? '휴대폰 설정에서 알림을 허용해 주세요.' : access === 'granted' ? '앱을 열어 둔 동안 알려줘요.' : '앱을 열어 둔 동안만 알려줘요.'}</p>}{runtime !== 'web' && native?.status === 'scheduled' && <p>{hasUpcoming && native.count ? `${native.count}개 알람 예약됨` : '예약된 알람이 없어요.'}{hasUpcoming && native.hasMore && native.scheduledThrough && <><br />{new Date(native.scheduledThrough).toLocaleDateString('ko-KR')}까지 예약 · 이후 앱을 다시 열어 주세요.</>}</p>}</div></div>
    {runtime === 'web' ? access === 'default' && <button type="button" className="button secondary" disabled={pending} onClick={() => void allow()}>알림 허용</button> : <button type="button" className="button secondary" disabled={pending} onClick={() => void allow(native?.status === 'exact-permission')}>{native?.status === 'exact-permission' ? '정확한 알람 허용' : native?.status === 'scheduled' ? '알람 다시 연결' : '알람 허용'}</button>}
    {rows.length ? rows.map(({ medicine, state }) => <PlanTimes key={medicine.itemSeq} medicine={medicine} state={state}
      editor={editors[medicine.itemSeq]} update={changes => updateEditor(medicine.itemSeq, changes)} />) :
      <a className="button primary" href="#scan">약 먼저 등록</a>}
    {rows.some(row => row.state !== 'off') && <details className="reminder-calendar"><summary><CalendarDays size={22} aria-hidden="true" />캘린더로 내보내기</summary>
      {hasUpcoming ? <><p>가져오기와 알림 허용은 캘린더에서 완료해 주세요. Google 캘린더의 파일 가져오기는 컴퓨터에서 지원돼요.</p><p>약방에서 시간을 바꿔도 가져온 일정은 바뀌지 않아요.</p><button type="button" className="button secondary" onClick={() => void calendar()}>일정 파일 저장</button></> :
        <p>{rows.every(row => row.state === 'expired') ? '복용 기간이 끝나 내보낼 일정이 없어요.' : '앞으로 내보낼 일정이 없어요.'}</p>}
    </details>}
    {message && <p className="reminder-status" role="status">{message}</p>}
  </section>;
}
