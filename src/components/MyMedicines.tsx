import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, CirclePlus, Pill, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useMyMedicines } from '../lib/my-medicines';
import type { MyMedicine } from '../../server/my-medicines-service';
import '../personal.css';

const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : '내 약 목록을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';

/** Account-specific medicines are never replaced with example or recommended products. */
export function MyMedicines({ compact = false }: { compact?: boolean }) {
  const auth = useAuth();
  const medicines = useMyMedicines();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState('');
  const [managing, setManaging] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const listId = useId();
  const sortedItems = [...medicines.items].sort((left, right) => Number(Boolean(left.learnedAt)) - Number(Boolean(right.learnedAt)));
  useEffect(() => { if (auth.error) setPending(false); }, [auth.error]);
  const signIn = async () => {
    setLocalError(''); setPending(true);
    try { await auth.signIn(); } catch (cause) { setLocalError(errorMessage(cause)); setPending(false); }
  };
  const refresh = async () => {
    setLocalError(''); setPending(true);
    try { await medicines.refresh(); } catch (cause) { setLocalError(errorMessage(cause)); }
    finally { setPending(false); }
  };

  if (auth.loading) return <section className="my-medicines my-medicines-loading" aria-label="내 약"><Pill size={24} aria-hidden="true" /><p role="status">내 약을 확인하고 있어요.</p></section>;

  if (!auth.user) return <section className={`my-medicines my-medicines-guest${compact ? ' is-compact' : ''}`} aria-labelledby={titleId}>
    <div className="my-medicines-intro"><div className="my-medicines-symbol" aria-hidden="true"><Pill size={33} /><span><BookOpen size={17} /></span></div><div><span className="my-medicines-eyebrow">내 약과 친해지는 시간</span><h2 id={titleId}>내가 먹는 약부터,<br />하나씩 알아가요</h2><p>내 약을 등록하면 성분·보관법 등 확인된 정보를 읽고, 이해한 내용을 확인할 수 있어요.</p></div></div>
    <button className="button primary" onClick={() => void signIn()} disabled={pending}>{pending ? '구글 로그인으로 이동하고 있어요' : '구글 계정으로 시작하기'}<ArrowRight size={22} aria-hidden="true" /></button>
    <p className="my-medicines-note">내 약을 등록하기 전에도 아래의 기본 약 상식은 배울 수 있어요.</p>
    {(localError || auth.error) && <p className="my-medicines-error" role="alert">{localError || auth.error}</p>}
  </section>;

  return <section className={`my-medicines${medicines.items.length ? ' has-medicines' : ''}${compact ? ' is-compact' : ''}`} aria-labelledby={titleId}>
    <div className="my-medicines-heading"><div><span className="my-medicines-eyebrow">내가 등록한 약으로 배우기</span><h2 id={titleId} ref={title} tabIndex={-1}>내 약 {medicines.items.length > 0 && `${medicines.items.length}개`}</h2></div>{medicines.items.length > 0 && <div className="my-medicines-tools"><a className="my-medicines-add" href="#search"><CirclePlus size={22} aria-hidden="true" />약 추가</a><button className="button secondary medicine-management-toggle" aria-pressed={managing} onClick={() => setManaging(value => !value)}>{managing ? '관리 마치기' : '목록 관리'}</button></div>}</div>
    {(localError || medicines.error) && <div className="my-medicines-error" role="alert"><p>{localError || medicines.error}</p><button onClick={() => void refresh()} disabled={pending || medicines.loading}><RefreshCw size={20} aria-hidden="true" />목록 다시 불러오기</button></div>}
    {medicines.loading ? <p className="my-medicines-status" role="status">내 계정에 등록한 약을 불러오고 있어요.</p> : medicines.items.length > 0 ? <>
      <p className="my-medicines-description">어떤 약인지 읽어보고, 헷갈린 내용은 다시 확인해요. {sortedItems.some(medicine => !medicine.learnedAt) ? '아직 살펴보지 않은 약부터 모았어요.' : '전에 배운 내용도 편할 때 다시 살펴보세요.'}</p>
      <div className="my-medicine-grid"><MedicineCard key={sortedItems[0].itemSeq} medicine={sortedItems[0]} first={!sortedItems[0].learnedAt} managing={managing} onRemoved={() => title.current?.focus()} /></div>
      {sortedItems.length > 1 && <><button className="button secondary other-medicines-toggle" aria-expanded={managing || showOthers} aria-controls={listId} disabled={managing} onClick={() => setShowOthers(value => !value)}>{managing ? `다른 등록약 (${sortedItems.length - 1}개)` : showOthers ? `다른 등록약 접기 (${sortedItems.length - 1}개)` : `다른 등록약 보기 (${sortedItems.length - 1}개)`}</button><div className="other-medicines-list" id={listId} hidden={!managing && !showOthers}>{(managing || showOthers) && sortedItems.slice(1).map(medicine => <MedicineCard key={medicine.itemSeq} medicine={medicine} first={false} managing={managing} onRemoved={() => title.current?.focus()} />)}</div></>}
      <p className="my-medicines-privacy"><ShieldCheck size={21} aria-hidden="true" /><span>등록한 약 이름은 내 계정에 저장돼요. 목록에서 삭제할 수 있어요.</span></p>
    </> : !medicines.error && <div className="my-medicines-empty"><p>아직 등록한 약이 없어요.<br />약 이름이나 약봉투 사진으로 찾아보세요.</p><a className="button primary" href="#search">내가 먹는 약 등록하기<ArrowRight size={22} aria-hidden="true" /></a><p className="my-medicines-note">제품명·함량·제조사를 확인한 뒤 등록해 주세요.</p></div>}
  </section>;
}

function MedicineCard({ medicine, first, managing, onRemoved }: { medicine: MyMedicine; first: boolean; managing: boolean; onRemoved: () => void }) {
  const { remove } = useMyMedicines();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const cancelButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const confirmId = useId();
  useEffect(() => { if (confirm) cancelButton.current?.focus(); }, [confirm]);
  useEffect(() => { if (!managing) { setConfirm(false); setError(''); } }, [managing]);
  const cancel = () => { setConfirm(false); setError(''); requestAnimationFrame(() => removeButton.current?.focus()); };
  const confirmRemoval = async () => {
    setError(''); setPending(true);
    try { await remove(medicine.itemSeq); onRemoved(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setPending(false); }
  };
  return <article className={`my-medicine-card${first ? ' is-first' : ''}`}>
    {first && <span className="my-medicine-card-status">먼저 알아볼 내 약</span>}
    {medicine.learnedAt && <span className="my-medicine-card-status is-learned"><Check size={18} aria-hidden="true" />한 번 알아봤어요</span>}
    <span className="my-medicine-card-icon" aria-hidden="true"><Pill size={27} /></span>
    <div className="my-medicine-card-copy"><h3>{medicine.itemName}</h3><p>{medicine.manufacturer || '제조사 정보가 제공되지 않았어요.'}</p>{medicine.ingredientLabel && <p className="my-medicine-ingredient"><span>성분</span>{medicine.ingredientLabel}</p>}</div>
    <a className="button primary my-medicine-learn" href={`#my-lesson/${encodeURIComponent(medicine.itemSeq)}`}>{medicine.learnedAt ? '이 약 다시 배우기' : '이 약 배우기'}<ArrowRight size={22} aria-hidden="true" /></a>
    {managing && (confirm ? <div className="my-medicine-remove-confirm" role="group" aria-labelledby={confirmId}>
      <h4 id={confirmId}>이 약을 목록에서 삭제할까요?</h4><p>삭제는 약방의 내 약 목록에만 적용돼요.</p><div><button ref={cancelButton} className="button secondary" onClick={cancel} disabled={pending}>유지할게요</button><button className="button my-medicine-remove-yes" onClick={() => void confirmRemoval()} disabled={pending}>{pending ? '삭제하고 있어요' : '목록에서 삭제'}</button></div>{error && <p className="my-medicines-error" role="alert">{error}</p>}
    </div> : <button className="my-medicine-remove" ref={removeButton} onClick={() => setConfirm(true)} aria-expanded={false}><Trash2 size={18} aria-hidden="true" />목록에서 삭제</button>)}
  </article>;
}

export function RegisterMedicineButton({ itemSeq }: { itemSeq: string }) {
  const { items, loading, add, error: listError } = useMyMedicines();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const registered = items.some(medicine => medicine.itemSeq === itemSeq);
  const register = async () => {
    setError(''); setPending(true);
    try { await add(itemSeq); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setPending(false); }
  };
  return <div className="medicine-register">
    {registered ? <><p className="medicine-register-status" role="status"><Check size={23} aria-hidden="true" />복용 중인 약으로 등록했어요</p><a className="button primary" href={`#my-lesson/${encodeURIComponent(itemSeq)}`}>이 약 배우기<ArrowRight size={22} aria-hidden="true" /></a></> : <button className="button primary" onClick={() => void register()} disabled={pending || loading}><CirclePlus size={22} aria-hidden="true" />{pending ? '내 약으로 등록하고 있어요' : loading ? '내 약 목록을 확인하고 있어요' : '복용 중인 약으로 등록'}</button>}
    <p className="medicine-register-privacy">선택한 약 이름은 내 계정에 저장돼요. 등록한 약으로 효능과 주의사항을 배워요.</p>
    {(error || listError) && <p className="my-medicines-error" role="alert">{error || listError}</p>}
  </div>;
}
