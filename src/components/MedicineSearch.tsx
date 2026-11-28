import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, CheckCheck, ChevronDown, ChevronRight, ExternalLink, FileImage, Package, Pill, Search, ScanLine, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ApiRequestError, authorizedRequest } from '../lib/api';
import { useMyMedicines } from '../lib/my-medicines';
import type { DrugCandidate, DrugDetail } from '../../server/medicine-service';
import type { PhotoResult } from '../../server/photo-service';
import type { InteractionResult } from '../../server/catalog-service';
import { MedicineLabel } from './MedicineLabel';
import '../scan.css';

const messageOf = (error: unknown) => error instanceof Error ? error.message : '다시 시도해 주세요.';
const PHOTO_KINDS = [{ id: 'bag', label: '약봉투', icon: FileImage }, { id: 'box', label: '약 상자', icon: Package }, { id: 'pill', label: '알약', icon: Pill }] as const;
type PhotoKind = typeof PHOTO_KINDS[number]['id'];
type PreparedPhoto = { base64: string; mimeType: string; preview: string };
type EvidenceResult = InteractionResult;
type LookupEvidence = { food: string; results: EvidenceResult[]; failed: string[] };
const SCAN_STEPS = ['photo', 'names', 'matches', 'confirm', 'saved'] as const;
type ScanStep = typeof SCAN_STEPS[number];

function SourceLink({ source, url }: { source: string | null; url?: string | null }) {
  let href: string | undefined;
  try { const parsed = new URL(url || ''); if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) href = parsed.href; } catch { /* Missing sources remain explicitly missing. */ }
  return href ? <a className="scan-source" href={href} target="_blank" rel="noreferrer">{source || '자료 출처'}<ExternalLink size={17} aria-hidden="true" /></a> : <p className="scan-note">출처: {source || '원문에 기재되지 않았어요'}</p>;
}
function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path fill="#4285f4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.2 3-7.4Z"/><path fill="#34a853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1a6 6 0 0 1-5.7-4.2H3v2.6A10 10 0 0 0 12 22Z"/><path fill="#fbbc05" d="M6.3 13.9a6 6 0 0 1 0-3.8V7.5H3a10 10 0 0 0 0 9l3.3-2.6Z"/><path fill="#ea4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.8-2.8A9.6 9.6 0 0 0 12 2a10 10 0 0 0-9 5.5l3.3 2.6A6 6 0 0 1 12 5.9Z"/></svg>;
}
function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (auth.error) setBusy(false); }, [auth.error]);
  if (auth.loading) return <p className="scan-status" role="status">잠시만 기다려 주세요.</p>;
  if (auth.user) return <div key={auth.user.id}>{children}</div>;
  if (auth.error) return <section className="scan-login"><p className="scan-error" role="alert">{auth.error}</p><button className="scan-button primary" onClick={auth.retry}>다시 연결</button></section>;
  return <section className="scan-login"><p>내 약을 확인하려면 로그인해 주세요.</p><button className="scan-button scan-google" disabled={busy} onClick={() => { setBusy(true); setError(''); void auth.signIn().catch(cause => { setError(messageOf(cause)); setBusy(false); }); }}><GoogleMark />{busy ? '이동 중…' : 'Google로 계속'}</button>{(error || auth.error) && <p role="alert" className="scan-error">{error || auth.error}</p>}</section>;
}
export function ScanFlow() { return <div className="scan-flow"><AuthGate><SignedInScan /></AuthGate></div>; }
export function InteractionFlow() { return <div className="scan-flow"><AuthGate><SignedInInteractions /></AuthGate></div>; }
/** Kept for old links while App routes move to the dedicated mobile flows. */
export function MedicineSearch() { return <ScanFlow />; }

function DrugOptions({ items, busy, onChoose, compact = false }: { items: DrugCandidate[]; busy: boolean; onChoose: (item: DrugCandidate) => void; compact?: boolean }) {
  return <div className={compact ? "scan-results interaction-options" : "scan-results"} aria-label={compact ? "약 검색 결과" : undefined} tabIndex={compact && items.length ? 0 : undefined}>{items.length ? items.map(item => <button className="scan-product" key={item.itemSeq} aria-label={compact ? `${item.itemName}, ${item.manufacturer || '제조사 정보 없음'}` : undefined} disabled={busy} onClick={() => onChoose(item)}><span>{compact ? <MedicineLabel name={item.itemName} showSecondary /> : <strong>{item.itemName}</strong>}<span>{item.manufacturer || '제조사 정보 없음'}</span>{item.ingredientLabel && !compact && <small>성분 · {item.ingredientLabel}</small>}</span><ChevronRight size={23} aria-hidden="true" /></button>) : <div className="scan-empty"><Search size={30} aria-hidden="true" /><p>일치하는 약을 찾지 못했어요.</p><p className="scan-note">포장에 적힌 약 이름과 함량을 확인해 주세요.</p></div>}</div>;
}
function OfficialDescription({ detail }: { detail: DrugDetail }) {
  const sections = [
    { key: 'efficacy', label: '어떤 약인가요?' }, { key: 'warnings', label: '꼭 확인할 경고' },
    { key: 'precautions', label: '복용 전 주의사항' }, { key: 'interactions', label: '함께 먹을 때 주의사항' },
    { key: 'sideEffects', label: '부작용' }, { key: 'storage', label: '보관 방법' }, { key: 'usage', label: '일반적인 사용법' },
  ] as const;
  return <details className="scan-official scan-description"><summary>약 설명 더 보기</summary><p className="scan-note">식약처의 일반 허가사항이에요. 내 복용법은 처방·약봉투를 확인해 주세요.</p>{sections.map(section => detail.sections[section.key] ? <details key={section.key}><summary>{section.label}</summary><p>{detail.sections[section.key]}</p></details> : null)}{detail.detailStatus !== 'available' && <p className="scan-note">일부 설명을 확인하지 못했어요. 식약처 공식 제품 정보에서 확인해 주세요.</p>}</details>;
}
function MedicineNameForm({ value, onChange, onSearch, busy, id = 'scan-name', label = '약 이름' }: { value: string; onChange: (value: string) => void; onSearch: () => void; busy: boolean; id?: string; label?: string }) {
  return <form className="scan-form" onSubmit={event => { event.preventDefault(); onSearch(); }}><label htmlFor={id}>{label}</label><input id={id} value={value} maxLength={100} disabled={busy} onChange={event => onChange(event.target.value)} placeholder="예: 타이레놀정 500mg" autoComplete="off" /><button className="scan-button secondary" disabled={busy || !value.trim()}><Search size={21} aria-hidden="true" />약 찾기</button></form>;
}
async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('JPG, PNG, WebP 사진을 골라 주세요. HEIC는 JPG로 저장해 주세요.');
  if (file.size > 20 * 1024 * 1024) throw new Error('20MB보다 작은 사진을 골라 주세요.');
  const localUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('사진을 읽지 못했어요. 다른 사진을 골라 주세요.')); image.src = localUrl; });
    const scale = Math.min(1, 2200 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d'); if (!context) throw new Error('이 브라우저에서 사진을 준비하지 못했어요.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const preview = canvas.toDataURL('image/jpeg', 0.9); const base64 = preview.split(',')[1];
    if (!base64 || base64.length * 0.75 > 3 * 1024 * 1024) throw new Error('약 이름 부분만 잘라 다시 골라 주세요.');
    return { base64, mimeType: 'image/jpeg', preview };
  } finally { URL.revokeObjectURL(localUrl); }
}
function SignedInScan() {
  const medicines = useMyMedicines();
  const [step, setStep] = useState<ScanStep>('photo');
  const [scanId] = useState(() => Math.random().toString(36).slice(2));
  const [kind, setKind] = useState<PhotoKind>('bag');
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [recognized, setRecognized] = useState<PhotoResult | null>(null);
  const [query, setQuery] = useState('');
  const [searchedName, setSearchedName] = useState('');
  const [matches, setMatches] = useState<DrugCandidate[]>([]);
  const [detail, setDetail] = useState<DrugDetail | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const camera = useRef<HTMLInputElement>(null); const album = useRef<HTMLInputElement>(null); const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef(0);
  useEffect(() => {
    // History holds only step markers. Photos, OCR, and medicine identities stay in component state.
    history.replaceState({ ...history.state, scan: { id: scanId, step: 'photo' } }, '');
    const restore = (event: PopStateEvent) => {
      const destination = event.state?.scan;
      if (destination?.id === scanId && SCAN_STEPS.includes(destination.step)) showStep(destination.step);
    };
    window.addEventListener('popstate', restore);
    return () => { request.current += 1; window.removeEventListener('popstate', restore); };
  }, [scanId]);
  useEffect(() => { heading.current?.focus(); }, [step]);
  function showStep(next: ScanStep) {
    request.current += 1; setBusy(''); setError(''); setConfirmed(false); setStep(next);
  }
  function advance(next: ScanStep) {
    history.pushState({ ...history.state, scan: { id: scanId, step: next } }, '');
    showStep(next);
  }
  function backTo(previous: ScanStep) {
    history.go(SCAN_STEPS.indexOf(previous) - SCAN_STEPS.indexOf(step));
  }
  async function choosePhoto(file?: File) {
    if (!file) return;
    const id = ++request.current; setBusy('사진을 준비하고 있어요.'); setError(''); setPhoto(null); setRecognized(null);
    try { const prepared = await preparePhoto(file); if (id === request.current) setPhoto(prepared); }
    catch (cause) { if (id === request.current) setError(messageOf(cause)); }
    finally { if (id === request.current) setBusy(''); }
  }
  async function recognize() {
    if (!photo) return;
    const id = ++request.current; setBusy('사진의 글자를 읽고 있어요.'); setError('');
    try { const result = await authorizedRequest<PhotoResult>('/api/photo', { imageBase64: photo.base64, mimeType: photo.mimeType }); if (id === request.current) { setRecognized(result); setQuery(''); setPhoto(null); advance('names'); } }
    catch (cause) { if (id === request.current) {
      if (cause instanceof ApiRequestError && cause.status === 422) { setRecognized({ rawText: '', candidates: [], imprints: [], provider: 'Google Cloud Vision' }); setQuery(''); setPhoto(null); advance('names'); }
      else setError(messageOf(cause));
    } }
    finally { if (id === request.current) setBusy(''); }
  }
  async function search(name = query) {
    if (!name.trim()) { setError('약 이름을 입력해 주세요.'); return; }
    const submittedName = name.trim();
    const id = ++request.current; setBusy('같은 이름의 약을 찾고 있어요.'); setError('');
    try { const result = await authorizedRequest<DrugCandidate[]>(`/api/medicines/search?q=${encodeURIComponent(submittedName)}`); if (id === request.current) { setSearchedName(submittedName); setMatches(result); advance('matches'); } }
    catch (cause) { if (id === request.current) setError(messageOf(cause)); }
    finally { if (id === request.current) setBusy(''); }
  }
  async function chooseDrug(item: DrugCandidate) {
    const id = ++request.current; setBusy('공식 제품 정보를 확인하고 있어요.'); setError(''); setConfirmed(false);
    try { const result = await authorizedRequest<DrugDetail>(`/api/medicines/detail?id=${encodeURIComponent(item.itemSeq)}`); if (id === request.current) { setDetail(result); advance('confirm'); } }
    catch (cause) { if (id === request.current) setError(messageOf(cause)); }
    finally { if (id === request.current) setBusy(''); }
  }
  async function save() {
    if (!detail || !confirmed) return;
    const id = ++request.current; setBusy('내 약에 저장하고 있어요.'); setError('');
    try { await medicines.add(detail.itemSeq); if (id === request.current) { setPhoto(null); advance('saved'); } }
    catch (cause) { if (id === request.current) setError(messageOf(cause)); }
    finally { if (id === request.current) setBusy(''); }
  }
  const stageIndex = step === 'photo' ? 0 : step === 'saved' ? 2 : 1;
  return <div className="scan-content">
    <ol className="scan-steps" aria-label="약 등록 단계">{['사진 읽기', '약 확인', '저장'].map((label, index) => <li key={label} aria-current={index === stageIndex ? 'step' : undefined} className={index <= stageIndex ? 'active' : ''}><span>{index < stageIndex ? <Check size={14} /> : index + 1}</span>{label}</li>)}</ol>
    {step === 'photo' && <>
      <h2 ref={heading} tabIndex={-1}>무엇을 찍을까요?</h2>
      <div className="scan-kind" aria-label="사진 종류">{PHOTO_KINDS.map(option => <button key={option.id} aria-pressed={kind === option.id} disabled={Boolean(busy)} onClick={() => { setKind(option.id); setPhoto(null); setError(''); }}><option.icon size={27} aria-hidden="true" /><span>{option.label}</span></button>)}</div>
      <p className="scan-hint">{kind === 'pill' ? '알약 앞뒤의 글자가 선명하게 보이게 찍어 주세요. 모양만으로 약을 확정하지 않아요.' : '약 이름과 함량이 선명하게 보이게 찍어 주세요.'}</p>
      <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="scan-file" aria-label="약 사진 촬영" tabIndex={-1} onChange={event => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} />
      <input ref={album} type="file" accept="image/jpeg,image/png,image/webp" className="scan-file" aria-label="약 사진 앨범" tabIndex={-1} onChange={event => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} />
      {photo ? <div className="scan-preview"><img src={photo.preview} alt="글자를 읽을 약 사진" /><button disabled={Boolean(busy)} onClick={() => setPhoto(null)} aria-label="선택한 사진 지우기"><X size={20} /></button></div> : <div className="scan-viewfinder" aria-hidden="true"><ScanLine size={58} /><span>{kind === 'pill' ? '알약의 글자·각인' : '약 이름이 보이는 부분'}</span></div>}
      <div className="scan-photo-actions"><button className={`scan-button ${photo ? 'secondary' : 'primary'}`} disabled={Boolean(busy)} onClick={() => camera.current?.click()}><Camera size={22} />촬영</button><button className="scan-button secondary" disabled={Boolean(busy)} onClick={() => album.current?.click()}><FileImage size={22} />앨범</button></div>
      <p className="scan-privacy">이름·주민번호는 가려 주세요. ‘사진 읽기’를 누르면 Google로 전송돼요. 약방은 사진을 저장하지 않아요.</p>
      {photo && <button className="scan-button primary" disabled={Boolean(busy)} onClick={() => void recognize()}>사진 읽기<ArrowRight size={22} /></button>}
      <button className="scan-text-button" disabled={Boolean(busy)} onClick={() => { setPhoto(null); setRecognized(null); setQuery(''); advance('names'); }}>약 이름 직접 입력</button>
    </>}
    {step === 'names' && <>
      <button className="scan-back" disabled={Boolean(busy)} onClick={() => backTo('photo')}><ArrowLeft size={20} />다시 찍기</button>
      <h2 ref={heading} tabIndex={-1}>{recognized?.candidates.length ? '읽힌 이름을 확인해 주세요' : '약 이름을 알려 주세요'}</h2>
      {kind === 'pill' && Boolean(recognized?.candidates.length) && <p className="scan-callout">각인·제품 확인이 필요해요. 읽힌 이름만으로 약을 확정할 수 없어요. 포장과 비교하거나 약사에게 확인해 주세요.</p>}
      {recognized?.candidates.length ? <><p className="scan-hint">잘못 읽힌 글자는 고쳐 주세요.</p>{recognized.candidates.map((candidate, index) => <form className="scan-name-card" key={index} onSubmit={event => { event.preventDefault(); void search(`${candidate.name}${candidate.strength ? ` ${candidate.strength}` : ''}`); }}><label htmlFor={`read-name-${index}`}>약 이름 {recognized.candidates.length > 1 ? index + 1 : ''}<input id={`read-name-${index}`} value={candidate.name} maxLength={100} onChange={event => setRecognized(previous => previous && ({ ...previous, candidates: previous.candidates.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item) }))} /></label><label htmlFor={`read-strength-${index}`}>표기 함량<input id={`read-strength-${index}`} value={candidate.strength ?? ''} maxLength={40} placeholder="포장에 적혀 있을 때만 입력" onChange={event => setRecognized(previous => previous && ({ ...previous, candidates: previous.candidates.map((item, itemIndex) => itemIndex === index ? { ...item, strength: event.target.value } : item) }))} /></label><button className="scan-button primary" disabled={Boolean(busy) || !candidate.name.trim()}>이 이름으로 약 찾기<ArrowRight size={21} /></button></form>)}</> : recognized && <div className="scan-callout"><strong>{kind === 'pill' ? '각인·제품 확인이 필요해요' : '약 이름을 읽지 못했어요'}</strong><p>{kind === 'pill' ? '사진의 모양이나 글자만으로 약을 확정할 수 없어요. 약봉투나 상자를 찍거나 약사에게 확인해 주세요.' : '약 이름이 보이는 부분을 다시 찍거나 직접 입력해 주세요.'}</p>{kind === 'pill' && <>{Boolean(recognized.imprints?.length) && <p>읽힌 글자 (미확인): <b>{recognized.imprints?.join(' · ')}</b></p>}<a className="scan-source" href="https://nedrug.mfds.go.kr/searchDrug" target="_blank" rel="noreferrer">식약처 낱알검색 열기<ExternalLink size={17} /></a><small>열린 화면에서 ‘낱알검색’을 선택해 주세요.</small></>}</div>}
      <MedicineNameForm value={query} onChange={setQuery} onSearch={() => void search()} busy={Boolean(busy)} label={recognized?.candidates.length ? '다른 약 이름 직접 입력' : '포장에 적힌 약 이름'} />
    </>}
    {step === 'matches' && <><button className="scan-back" disabled={Boolean(busy)} onClick={() => backTo('names')}><ArrowLeft size={20} />이름 다시 입력</button><h2 ref={heading} tabIndex={-1}>같은 약을 골라 주세요</h2><p className="scan-hint">이름·함량·제조사를 포장과 비교해 주세요.</p><p className="scan-query">‘{searchedName}’ 검색 결과 {matches.length}개</p><DrugOptions items={matches} busy={Boolean(busy)} onChoose={item => void chooseDrug(item)} /></>}
    {step === 'confirm' && detail && <><button className="scan-back" disabled={Boolean(busy)} onClick={() => backTo('matches')}><ArrowLeft size={20} />다른 약 고르기</button><h2 ref={heading} tabIndex={-1}>내 약이 맞나요?</h2><section className="scan-confirm"><span className="scan-pill-icon"><Pill size={30} /></span><h3>{detail.itemName}</h3><dl><div><dt>제조사</dt><dd>{detail.manufacturer || '공식 자료에 없어요'}</dd></div><div><dt>성분</dt><dd>{detail.ingredientLabel || '공식 자료에 없어요'}</dd></div></dl><SourceLink source="식약처 공식 제품 정보" url={detail.sourceUrl} /><OfficialDescription detail={detail} /></section><label className="scan-confirm-check"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={Boolean(busy)} /><span>이름·함량·제조사가 내 약과 같아요</span></label><button className="scan-button primary" disabled={!confirmed || Boolean(busy)} onClick={() => void save()}>{medicines.items.some(item => item.itemSeq === detail.itemSeq) ? '등록된 내 약 확인' : '내 약에 저장'}<Check size={22} /></button><p className="scan-note">복용 시간과 개수는 저장 후 직접 설정해요.</p></>}
    {step === 'saved' && detail && <section className="scan-success"><span><CheckCheck size={40} /></span><h2 ref={heading} tabIndex={-1}>내 약에 저장했어요</h2><p>{detail.itemName}</p><a className="scan-button primary" href={`#medicine/${detail.itemSeq}`}>복용 일수 설정<ArrowRight size={22} /></a><button className="scan-text-button" onClick={() => backTo(recognized?.candidates.length ? 'names' : 'photo')}>다른 약도 저장</button></section>}
    {busy && <p className="scan-status" role="status">{busy}</p>}{error && <p className="scan-error" role="alert">{error}</p>}
  </div>;
}

function lookupSummary(evidence: LookupEvidence, count: number) {
  if (!evidence.results.length) return {
    title: '성분을 하나도 조회하지 못했어요',
    note: '이번 조회로는 이 약과 음식을 함께 먹어도 되는지 알 수 없어요.',
  };
  if (evidence.failed.length) return {
    title: '일부 성분만 조회했어요',
    note: count ? `조회된 성분에서 ‘${evidence.food}’ 관련 자료 ${count}건을 찾았어요.` : '조회된 성분에서는 해당 음식 자료를 찾지 못했어요.',
  };
  return count
    ? { title: `‘${evidence.food}’ 관련 자료 ${count}건`, note: '자료가 내 복용 상황에 적용되는지 확인이 필요해요.' }
    : { title: '해당 자료를 찾지 못했어요', note: '검색 결과가 없다고 안전하다는 뜻은 아니에요.' };
}

function SignedInInteractions() {
  const medicines = useMyMedicines();
  const [pickerOpen, setPickerOpen] = useState(true);
  const [mode, setMode] = useState<'saved' | 'search'>('saved');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<DrugCandidate[] | null>(null);
  const [selected, setSelected] = useState<DrugDetail | null>(null);
  const [food, setFood] = useState('');
  const [evidence, setEvidence] = useState<LookupEvidence | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0); const resultHeading = useRef<HTMLHeadingElement>(null); const foodInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { sequence.current += 1; }, []);
  useEffect(() => { if (evidence) resultHeading.current?.focus(); }, [evidence]);
  useEffect(() => { if (selected) foodInput.current?.focus(); }, [selected]);
  function clear() { setPickerOpen(true); sequence.current += 1; setSelected(null); setMatches(null); setEvidence(null); setError(''); setBusy(''); }
  async function search() {
    if (!query.trim()) return;
    const id = ++sequence.current; setBusy('약 이름을 찾고 있어요.'); setError(''); setMatches(null); setEvidence(null);
    try { const result = await authorizedRequest<DrugCandidate[]>(`/api/medicines/search?q=${encodeURIComponent(query.trim())}`); if (id === sequence.current) setMatches(result); }
    catch (cause) { if (id === sequence.current) setError(messageOf(cause)); }
    finally { if (id === sequence.current) setBusy(''); }
  }
  async function choose(itemSeq: string) {
    const id = ++sequence.current; setBusy('약의 성분을 확인하고 있어요.'); setError(''); setSelected(null); setEvidence(null);
    try { const detail = await authorizedRequest<DrugDetail>(`/api/medicines/detail?id=${encodeURIComponent(itemSeq)}`); if (id === sequence.current) { setSelected(detail); setPickerOpen(false); } }
    catch (cause) { if (id === sequence.current) setError(messageOf(cause)); }
    finally { if (id === sequence.current) setBusy(''); }
  }
  async function checkFood() {
    if (!selected || !food.trim() || !selected.ingredientEng.length) return;
    const id = ++sequence.current; const submittedFood = food.trim(); setBusy('등록된 음식 주의사항을 찾고 있어요.'); setError(''); setEvidence(null);
    const settled = await Promise.allSettled(selected.ingredientEng.map(ingredient => authorizedRequest<EvidenceResult>(`/api/catalog/interactions?ingredient=${encodeURIComponent(ingredient)}&food=${encodeURIComponent(submittedFood)}`)));
    if (id !== sequence.current) return;
    const results: EvidenceResult[] = []; const failed: string[] = [];
    settled.forEach((result, index) => { if (result.status === 'fulfilled') results.push(result.value); else failed.push(selected.ingredientEng[index]); });
    setEvidence({ food: submittedFood, results, failed }); setBusy('');
  }
  const count = evidence?.results.reduce((sum, result) => sum + result.items.length, 0) ?? 0;
  const summary = evidence && lookupSummary(evidence, count);
  return <div className="scan-content">
    <form className="interaction-form" onSubmit={event => { event.preventDefault(); void checkFood(); }}>
      <div className="interaction-pair">
        <div className="interaction-field interaction-drug-field"><span id="interaction-drug-label">약</span><button type="button" className="interaction-drug-select" aria-label={selected ? `약 선택, ${selected.itemName}` : '약 선택'} aria-expanded={pickerOpen} aria-controls="interaction-picker" disabled={Boolean(busy)} onClick={() => { setPickerOpen(value => !value); setEvidence(null); }}><span id="interaction-drug-name">{selected ? <MedicineLabel name={selected.itemName} /> : '약 선택'}</span><ChevronDown size={19} aria-hidden="true" /></button></div>
        <label className="interaction-field" htmlFor="interaction-food"><span>음식</span><input ref={foodInput} id="interaction-food" value={food} maxLength={80} placeholder="예: 자몽" disabled={Boolean(busy)} onChange={event => { setFood(event.target.value); setEvidence(null); }} /></label>
      </div>
      {selected && <details key={selected.itemSeq} className="interaction-full-name"><summary>약 이름 전체 보기</summary><p>{selected.itemName}</p></details>}
      <button className="scan-button primary" disabled={Boolean(busy) || !selected || !food.trim() || !selected.ingredientEng.length}>함께 먹을 때 확인<Search size={22} /></button>
    </form>
    {pickerOpen && <section id="interaction-picker" className="interaction-picker"><h2>약 선택</h2><div className="scan-tabs" aria-label="약 선택 방법"><button aria-pressed={mode === 'saved'} onClick={() => { clear(); setMode('saved'); }} disabled={Boolean(busy)}>내 약에서 선택</button><button aria-pressed={mode === 'search'} onClick={() => { clear(); setMode('search'); }} disabled={Boolean(busy)}>이름으로 찾기</button></div>
      {mode === 'saved' ? <>{medicines.loading && <p className="scan-status" role="status">내 약을 불러오고 있어요.</p>}{medicines.error && <p className="scan-error" role="alert">{medicines.error}</p>}{!medicines.loading && !medicines.error && !medicines.items.length && <div className="scan-empty"><Pill size={32} /><p>아직 등록한 약이 없어요.</p><button className="scan-button secondary" onClick={() => setMode('search')}>약 이름으로 찾기</button></div>}<div className="scan-results interaction-options" aria-label="등록한 약 목록" tabIndex={medicines.items.length ? 0 : undefined}>{medicines.items.map(item => <button className="scan-product" key={item.itemSeq} aria-label={`${item.itemName}, ${item.manufacturer || '제조사 정보 없음'}`} aria-pressed={selected?.itemSeq === item.itemSeq} disabled={Boolean(busy)} onClick={() => void choose(item.itemSeq)}><span><MedicineLabel name={item.itemName} showSecondary /><span>{item.manufacturer || '제조사 정보 없음'}</span></span>{selected?.itemSeq === item.itemSeq ? <Check size={23} aria-hidden="true" /> : <ChevronRight size={23} aria-hidden="true" />}</button>)}</div></> : <><MedicineNameForm id="interaction-medicine" value={query} onChange={value => { setQuery(value); setMatches(null); }} onSearch={() => void search()} busy={Boolean(busy)} />{matches && <><p className="scan-note">이름·함량·제조사가 같은 제품을 골라 주세요.</p><DrugOptions compact items={matches} busy={Boolean(busy)} onChoose={item => void choose(item.itemSeq)} /></>}</>}
    </section>}
    {selected && <>
      {!selected.ingredientEng.length && <p className="scan-callout">공식 성분을 연결하지 못했어요. 약사에게 확인해 주세요.</p>}
      {evidence && summary && <section className="scan-evidence">
        <h2 ref={resultHeading} tabIndex={-1}>{summary.title}</h2>
        <div className="scan-callout"><strong>함께 복용할지는 약사에게 확인해 주세요.</strong><p>{summary.note}</p></div>
        {evidence.failed.length > 0 && <>
          <p className="scan-error" role="alert">조회하지 못한 성분 · {evidence.failed.join(', ')}</p>
          <button className="scan-button secondary" onClick={() => void checkFood()} disabled={Boolean(busy)}>다시 조회하기</button>
        </>}
        {evidence.results.map(result => <div className="scan-evidence-group" key={result.ingredient}><h3>성분 · {result.ingredient}</h3>{result.items.length ? result.items.map(item => <article className="scan-evidence-card" key={item.id}>{item.description.length <= 240 ? <p className="scan-evidence-text" lang={/[가-힣]/.test(item.description) ? 'ko' : 'en'}>{item.description}</p> : <details><summary>주의사항 원문 펼치기</summary><p className="scan-evidence-text" lang={/[가-힣]/.test(item.description) ? 'ko' : 'en'}>{item.description}</p></details>}<SourceLink source={item.source} url={item.sourceUrl} />{item.sourceReference && !item.sourceUrl && <details><summary>출처 자세히</summary><p className="scan-note">{item.sourceReference}</p></details>}</article>) : <p className="scan-note">{result.status === 'ingredient_not_found' ? 'DrugBank 보관본에서 이 성분을 연결하지 못했어요.' : '이 성분에서 해당 음식 자료를 찾지 못했어요.'}</p>}{result.mappingSource && <details><summary>성분 연결 근거</summary><p className="scan-note">{result.ingredient} → {result.matchedIngredient}</p><SourceLink source="DrugBank 성분 정보" url={result.mappingSource} /></details>}{result.truncated && <p className="scan-note">등록된 자료 일부만 확인했어요.</p>}</div>)}{count > 0 && <p className="scan-note">DrugBank 보관본의 원문이에요. 영문 자료는 영어로 표시돼요.</p>}{selected.sections.interactions && <details className="scan-official scan-korean-precautions"><summary>식약처 복용 주의사항</summary><p className="scan-note">이 제품 전체의 공식 안내예요. 검색한 음식만의 결론은 아니에요.</p><p className="scan-evidence-text">{selected.sections.interactions}</p><SourceLink source="식약처 제품 정보" url={selected.sourceUrl} /></details>}</section>}
      <details className="scan-official"><summary>약의 공식 성분 정보</summary><p>{selected.itemName}</p><p>{selected.manufacturer}</p><p>{selected.ingredientLabel || '자료에 표시되지 않았어요.'}</p><SourceLink source="식약처 제품 정보" url={selected.sourceUrl} /></details>
    </>}
    {busy && <p className="scan-status" role="status">{busy}</p>}{error && <p className="scan-error" role="alert">{error}</p>}
  </div>;
}
