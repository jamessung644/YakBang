import { useEffect, useState } from 'react';
import { Check, ChevronRight, Trash2 } from 'lucide-react';
import { FeatureIllustration } from './FeatureIllustration';
import { useAuth } from '../lib/auth';
import { useMyMedicines } from '../lib/my-medicines';
import { getLocalDate, getRemainingMedication, type MedicationPlan } from '../lib/medication-plan';
import { getReminderState } from '../lib/reminders';
import { useCurrentTime } from '../lib/use-current-time';

export function MobileDashboard() {
  const auth = useAuth();
  const { items, loading, error, refresh } = useMyMedicines();
  const now = useCurrentTime();
  const reminderStates = items.map(item => getReminderState(item, now));
  const scheduled = reminderStates.filter(state => state === 'upcoming').length;
  let alarmStatus = '꺼짐';
  if (auth.loading) alarmStatus = '로그인 확인 중';
  else if (!auth.user) alarmStatus = '로그인 후 설정';
  else if (loading) alarmStatus = '알람 확인 중';
  else if (error) alarmStatus = '알람 상태 확인 필요';
  else if (scheduled) alarmStatus = `${scheduled}개 약 · 시간 설정됨`;
  else if (reminderStates.length && reminderStates.every(state => state === 'expired')) alarmStatus = '복용 기간 종료 · 다음 알람 없음';
  else if (reminderStates.some(state => state === 'finished' || state === 'expired')) alarmStatus = '다음 알람 없음';
  return <div className="mobile-dashboard">
    <nav className="home-actions" aria-label="주요 기능">
      <a href="#scan" className="home-action scan"><span className="action-art"><FeatureIllustration kind="scan" /></span><span>약 스캔</span></a>
      <a href="#questions" className="home-action questions"><span className="action-art"><FeatureIllustration kind="questions" /></span><span>문제 풀기</span></a>
      <a href="#interactions" className="home-action interactions" aria-label="약과 음식 상호작용 확인"><span className="action-art"><FeatureIllustration kind="interactions" /></span><span>약·음식</span></a>
    </nav>
    <section className="mobile-card medicine-wallet" aria-labelledby="my-list-title"><div className="wallet-title"><h2 id="my-list-title">내 약</h2>{items.length > 0 && <span>{items.length}</span>}</div>
      {loading ? <p className="quiet-empty" role="status">불러오는 중…</p> : error ? <div className="mobile-error" role="alert"><p>{error}</p><button onClick={() => void refresh()} className="button secondary">다시 불러오기</button></div> : items.length ? <div className="wallet-list">{items.map(medicine => {
        const remaining = medicine.plan ? getRemainingMedication(medicine.plan, now) : null;
        return <a className="wallet-medicine" href={`#medicine/${medicine.itemSeq}`} key={medicine.itemSeq}><span className="wallet-pill"><FeatureIllustration kind="pill" /></span><span className="wallet-name"><strong>{medicine.itemName}</strong>{remaining && <small>{!remaining.started ? `${medicine.plan!.startDate} 시작` : remaining.remainingDays ? `예상 ${remaining.remainingDays}일분` : '예정 기간 종료'}</small>}</span><span className="wallet-balance">{remaining ? <><strong>{remaining.remainingUnits === null ? remaining.remainingDays : remaining.remainingUnits}<small>{remaining.remainingUnits === null ? '일분' : medicine.plan!.unitLabel}</small></strong><span>예상 잔량</span></> : <span>일수 설정</span>}</span><ChevronRight className="wallet-chevron" size={18} aria-hidden="true" /></a>;
      })}</div> : <p className="quiet-empty">{auth.user ? '등록한 약 없음' : '로그인하면 내 약을 저장해요'}</p>}
    </section>
    <a className="mobile-card alarm-entry" href="#reminders"><span className="alarm-symbol"><FeatureIllustration kind="alarm" /></span><span><strong>복용 알람</strong><small>{alarmStatus}</small></span><ChevronRight size={22} aria-hidden="true" /></a>
  </div>;
}

export function MedicinePlanEditor({ itemSeq }: { itemSeq: string }) {
  const { items, loading, error: listError, savePlan, remove } = useMyMedicines();
  const medicine = items.find(item => item.itemSeq === itemSeq);
  const plan = medicine?.plan;
  const [hydrated, setHydrated] = useState(false);
  const [days, setDays] = useState('');
  const [start, setStart] = useState(() => getLocalDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone));
  const [doses, setDoses] = useState('');
  const [units, setUnits] = useState('');
  const [unitLabel, setUnitLabel] = useState<NonNullable<MedicationPlan['unitLabel']>>('정');
  const [countEnabled, setCountEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => {
    if (!medicine || hydrated) return;
    if (plan) { setDays(String(plan.daysSupply)); setStart(plan.startDate); setDoses(plan.dosesPerDay === null ? '' : String(plan.dosesPerDay)); setUnits(plan.unitsPerDose === null ? '' : String(plan.unitsPerDose)); setUnitLabel(plan.unitLabel ?? '정'); setCountEnabled(plan.unitsPerDose !== null); }
    setHydrated(true);
  }, [medicine, plan, hydrated]);
  if (loading && !medicine) return <p role="status">불러오는 중…</p>;
  if (!medicine) return <section className="mobile-card"><p role={listError ? 'alert' : undefined}>{listError || '등록한 약이 없어요.'}</p><a className="button primary wide" href="#scan">약 스캔</a></section>;
  const save = async () => {
    setBusy(true); setError('');
    try {
      await savePlan(itemSeq, { startDate: start, daysSupply: Number(days), dosesPerDay: countEnabled ? Number(doses) : null, unitsPerDose: countEnabled ? Number(units) : null, unitLabel: countEnabled ? unitLabel : null, timezone: plan?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, reminderTimes: plan?.reminderTimes ?? [], reminderEnabled: plan?.reminderEnabled ?? false });
      window.location.hash = 'home';
    } catch (cause) { setError(cause instanceof Error ? cause.message : '저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  };
  return <div className="mobile-plan-editor"><section className="mobile-card"><h2>{medicine.itemName}</h2><p className="manufacturer-line">{medicine.manufacturer}</p><form onSubmit={event => { event.preventDefault(); void save(); }}>
    <label className="plan-field" htmlFor="days-supply">며칠분인가요?<span className="unit-input"><input id="days-supply" type="number" inputMode="numeric" min="1" max="365" step="1" value={days} placeholder="예: 7" required onChange={event => setDays(event.target.value)} /><span>일분</span></span></label>
    <label className="plan-field" htmlFor="start-date">시작일<input id="start-date" type="date" value={start} required onChange={event => setStart(event.target.value)} /></label>
    <label className="count-toggle"><input type="checkbox" checked={countEnabled} onChange={event => setCountEnabled(event.target.checked)} /><span>남은 개수도 계산</span></label>
    {countEnabled && <div className="count-fields"><label className="plan-field" htmlFor="daily-doses">하루 몇 번<input id="daily-doses" type="number" inputMode="numeric" min="1" max="12" step="1" required value={doses} onChange={event => setDoses(event.target.value)} /></label><label className="plan-field" htmlFor="dose-units">한 번에 몇 개<input id="dose-units" type="number" inputMode="decimal" min="0.5" max="10" step="0.5" required value={units} onChange={event => setUnits(event.target.value)} /></label><label className="plan-field" htmlFor="dose-unit">단위<select id="dose-unit" aria-label="단위" value={unitLabel} onChange={event => setUnitLabel(event.target.value as NonNullable<MedicationPlan['unitLabel']>)}><option value="정">정</option><option value="캡슐">캡슐</option><option value="포">포</option><option value="회">회</option></select></label></div>}
    <p className="field-note">약봉투에 적힌 복용법대로 입력해 주세요.</p>
    {error && <p className="mobile-error" role="alert">{error}</p>}<button className="button primary wide" disabled={busy}>{busy ? '저장 중…' : '저장'}<Check size={22} /></button>
  </form></section>
  <a className="mobile-card mobile-list-link" href="#reminders"><span>복용 알람</span><ChevronRight size={22} /></a>
  <details className="mobile-card medicine-more"><summary>약 정보</summary>{medicine.ingredientLabel && <p>{medicine.ingredientLabel}</p>}<a href={`https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${itemSeq}`} target="_blank" rel="noreferrer">식약처 원문</a></details>
  {confirmRemove ? <section className="mobile-card remove-confirm" aria-label="삭제 확인"><h2>내 약에서 삭제할까요?</h2><div><button className="button secondary" disabled={busy} autoFocus onClick={() => setConfirmRemove(false)}>취소</button><button className="button danger" disabled={busy} onClick={() => { setBusy(true); setError(''); void remove(itemSeq).then(() => { window.location.hash = 'home'; }).catch(cause => setError(cause instanceof Error ? cause.message : '삭제하지 못했어요.')).finally(() => setBusy(false)); }}>삭제</button></div></section> : <button className="remove-medicine-link" onClick={() => setConfirmRemove(true)}><Trash2 size={19} />내 약에서 삭제</button>}
  </div>;
}
