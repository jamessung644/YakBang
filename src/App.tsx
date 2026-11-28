import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, LogOut, Pill, UserRound } from 'lucide-react';
import { lessons } from './data/content';
import { STORAGE_KEY, parseProgress, createProgress } from './lib/progress';
import { ScanFlow, InteractionFlow } from './components/MedicineSearch';
import { LessonView } from './components/LessonView';
import { PersonalLesson } from './components/PersonalLesson';
import { MobileDashboard, MedicinePlanEditor } from './components/MobileDashboard';
import { ReminderMonitor, ReminderSettings } from './components/ReminderSettings';
import { useAuth } from './lib/auth';
import { useMyMedicines } from './lib/my-medicines';
import type { Progress } from './types';

type View = 'home' | 'scan' | 'questions' | 'interactions' | 'account' | 'reminders' | 'medicine';
type Route = { view: View; lessonId?: string; itemSeq?: string };
const titles: Record<View, string> = { home: '약방', scan: '약 스캔', questions: '문제 풀기', interactions: '약·음식 확인', account: '내 계정', reminders: '복용 알람', medicine: '복용 설정' };
function readRoute(): Route {
  const [key, id] = window.location.hash.slice(1).split('/');
  if (key === 'lesson' && lessons.some(lesson => lesson.id === id)) return { view: 'questions', lessonId: id };
  if (key === 'my-lesson' && /^\d{6,12}$/.test(id ?? '')) return { view: 'questions', itemSeq: id };
  if (key === 'medicine' && /^\d{6,12}$/.test(id ?? '')) return { view: 'medicine', itemSeq: id };
  if (key === 'search') return { view: 'scan' };
  if (key === 'library' || key === 'progress') return { view: 'questions' };
  return { view: Object.prototype.hasOwnProperty.call(titles, key) ? key as View : 'home' };
}

export function SignInButton({ secondary = false }: { secondary?: boolean } = {}) {
  const auth = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return <><button className={`button ${secondary ? 'secondary' : 'primary'} wide`} disabled={pending || auth.loading} onClick={() => {
    setPending(true); setError('');
    void auth.signIn().catch(cause => { setError(cause instanceof Error ? cause.message : '로그인을 다시 시도해 주세요.'); setPending(false); });
  }}>{pending ? '연결 중…' : 'Google로 계속'}</button>{(error || auth.error) && <p className="mobile-error" role="alert">{error || auth.error}</p>}</>;
}

function Questions() {
  const { user, loading: authLoading } = useAuth();
  const { items, loading, error, refresh } = useMyMedicines();
  const sample = lessons.find(lesson => lesson.id === 'grapefruit');
  const topics = !user && sample ? lessons.filter(lesson => lesson.id !== sample.id) : lessons;
  return <div className="mobile-question-list">
    {!user && sample && <section className="mobile-card guest-sample" aria-labelledby="sample-title">
      <h2 id="sample-title">{sample.title}</h2>
      <a className="button primary wide" href={`#lesson/${sample.id}`}>로그인 없이 예시 풀기<ChevronRight size={22} aria-hidden="true" /></a>
    </section>}
    {user && <section className="mobile-card"><h2>내 약 문제</h2>{loading ? <p role="status">불러오는 중…</p> : error ? <><p className="mobile-error" role="alert">{error}</p><button className="button secondary" onClick={() => void refresh()}>다시 불러오기</button></> : items.length ? items.map(medicine => <a className="mobile-list-link question-path-link" key={medicine.itemSeq} href={`#my-lesson/${medicine.itemSeq}`}><span className={`question-path-mark${medicine.learnedAt ? ' is-done' : ''}`} aria-hidden="true">{medicine.learnedAt ? <Check /> : <Pill />}</span><span><strong>{medicine.itemName}</strong><small>{medicine.learnedAt ? '다시 풀기' : '문제 만들기'}</small></span><ChevronRight size={22} aria-hidden="true" /></a>) : <a className="mobile-list-link" href="#scan"><span>약 스캔하고 시작</span><ChevronRight size={22} /></a>}</section>}
    <details className="mobile-card common-question-list" open={Boolean(user && !loading && items.length === 0)}><summary>{user ? '기본 문제' : '다른 기본 문제'}</summary>{topics.map(lesson => <a className="mobile-list-link" href={`#lesson/${lesson.id}`} key={lesson.id}><span>{lesson.title}</span><ChevronRight size={22} aria-hidden="true" /></a>)}</details>
    {!user && !authLoading && <section className="mobile-card"><h2>내 약 문제</h2><SignInButton secondary /></section>}
  </div>;
}

function Account({ largeText, onTextSize }: { largeText: boolean; onTextSize: () => void }) {
  const auth = useAuth();
  return <div className="mobile-account-page"><section className="mobile-card">{auth.user ? <><p className="account-email">{auth.user.email}</p><button className="button secondary wide" onClick={() => void auth.signOut()}><LogOut size={22} />로그아웃</button>{auth.error && <p role="alert" className="mobile-error">{auth.error}</p>}</> : <SignInButton />}</section><section className="mobile-card"><button className="mobile-setting-row" aria-pressed={largeText} onClick={onTextSize}><span>큰 글씨</span><span className={`mobile-switch ${largeText ? 'on' : ''}`} aria-hidden="true" /></button></section></div>;
}

export default function App() {
  const auth = useAuth();
  const medicines = useMyMedicines();
  const [route, setRoute] = useState(readRoute);
  const [progress, setProgress] = useState<Progress>(() => { try { return parseProgress(localStorage.getItem(STORAGE_KEY)); } catch { return createProgress(); } });
  const [storageError, setStorageError] = useState(false);
  const [largeText, setLargeText] = useState(() => { try { return localStorage.getItem('pillosuffer.learn.largeText') === 'true'; } catch { return false; } });
  useEffect(() => { const handler = () => { setRoute(readRoute()); window.scrollTo({ top: 0 }); }; window.addEventListener('hashchange', handler); return () => window.removeEventListener('hashchange', handler); }, []);
  useEffect(() => { document.documentElement.dataset.textSize = largeText ? 'large' : 'normal'; try { localStorage.setItem('pillosuffer.learn.largeText', String(largeText)); } catch { /* In-memory setting remains usable. */ } }, [largeText]);
  useEffect(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); setStorageError(false); } catch { setStorageError(true); } }, [progress]);
  useEffect(() => { document.title = `${titles[route.view]}${route.view === 'home' ? '' : ' · 약방'}`; }, [route.view]);
  const lesson = lessons.find(item => item.id === route.lessonId);
  const inLesson = Boolean(lesson || route.view === 'questions' && route.itemSeq);
  const pageTitle = useRef<HTMLHeadingElement>(null);
  const routeKey = [route.view, route.lessonId, route.itemSeq].join('/');
  const previousRoute = useRef(routeKey);
  useLayoutEffect(() => {
    if (previousRoute.current === routeKey) return;
    previousRoute.current = routeKey;
    if (!inLesson) pageTitle.current?.focus({ preventScroll: true });
  }, [routeKey, inLesson]);
  return <div className="phone-app">
    <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>본문으로</a>
    <header className="phone-header">{route.view === 'home' ? <>
      <h1 className="phone-brand" ref={pageTitle} tabIndex={-1}><span><Pill size={24} /></span>약방</h1>
      <button type="button" className="home-text-size" aria-pressed={largeText} onClick={() => setLargeText(value => !value)}>큰 글씨</button>
      <a href="#account" className="phone-account" aria-label="내 계정"><UserRound size={25} /></a>
    </> : <><a href={inLesson ? '#questions' : '#home'} className="phone-back" aria-label={inLesson ? '문제 목록으로' : '홈으로'}><ArrowLeft size={25} /></a><h1 ref={pageTitle} tabIndex={-1}>{titles[route.view]}</h1></>}</header>
    <main id="main-content" tabIndex={-1} className={`phone-content${inLesson ? ' is-lesson' : ''}`}>
      {storageError && route.view === 'questions' && <p className="mobile-error" role="alert">이 기기에 학습 기록을 저장할 수 없어요.</p>}
      {route.view === 'medicine' && route.itemSeq ? <MedicinePlanEditor key={`${auth.user?.id ?? 'guest'}-${route.itemSeq}`} itemSeq={route.itemSeq} /> : route.view === 'questions' && route.itemSeq ? <PersonalLesson key={`${auth.user?.id ?? 'guest'}-${route.itemSeq}`} itemSeq={route.itemSeq} /> : lesson ? <LessonView key={lesson.id} lesson={lesson} progress={progress} onProgress={setProgress} /> : route.view === 'home' ? <MobileDashboard /> : route.view === 'scan' ? <ScanFlow /> : route.view === 'interactions' ? <InteractionFlow /> : route.view === 'questions' ? <Questions /> : route.view === 'reminders' ? <ReminderSettings medicines={medicines.items} /> : <Account largeText={largeText} onTextSize={() => setLargeText(value => !value)} />}
    </main>
    <ReminderMonitor medicines={medicines.items} userId={auth.user?.id} loading={auth.loading || medicines.loading || Boolean(medicines.error)} />
  </div>;
}
